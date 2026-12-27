import type { AuditLog, PrismaClient } from "@prisma/client";
import { AUDITED, CURRENCY_OF, HISTORIES, QUIET, REFERS, SECRET } from "./audit-labels";
import { formatMoney } from "./money";

type Column = { name: string; type: string; pk: bigint };
const columnsOf = (db: Pick<PrismaClient, "$queryRawUnsafe">, model: string) => db.$queryRawUnsafe<Column[]>(`SELECT name, type, pk FROM pragma_table_info('${model}') ORDER BY cid`);
const loud = (model: string, name: string) => !QUIET.has(name) && !QUIET.has(`${model}.${name}`);
const text = (value: string) => `'${value.replaceAll("'", "''")}'`;

/** How a column goes into the log: secrets only as changed, account numbers as their last digits, amounts exactly and with their currency. */
function valueOf(model: string, { name, type }: Column, row: "OLD" | "NEW") {
  const column = `${row}."${name}"`;
  if (SECRET.has(name)) return `CASE WHEN ${column} = '' THEN '' ELSE ${text(row === "OLD" ? "（不显示）" : "（已设置，不显示）")} END`;
  if (name === "accountNumber") return `CASE WHEN ${column} = '' THEN '' ELSE '…' || substr(${column}, -4) END`;
  if (type === "BIGINT") return `CAST(${column} AS TEXT) || ' ' || COALESCE(${(CURRENCY_OF[`${model}.${name}`] ?? "''").replaceAll("@", row)}, '')`;
  return column;
}
function triggersOf(model: string, columns: Column[]) {
  const logged = columns.filter(c => loud(model, c.name)), key = columns.filter(c => c.pk);
  const write = (event: string, row: "OLD" | "NEW", action: string, value: (c: Column) => string, when: (c: Column) => string) => `CREATE TRIGGER "audit_${model}_${event}" AFTER ${event} ON "${model}"${event === "UPDATE" ? ` WHEN ${logged.map(when).join(" OR ")}` : ""} BEGIN
    INSERT INTO "AuditLog" ("at", "model", "recordId", "action", "title", "changes")
    SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER), ${text(model)}, ${key.map(c => `${row}."${c.name}"`).join(" || ' ' || ")}, ${action}, COALESCE(${AUDITED[model].title.replaceAll("@", row)}, ''), json_group_object(k, json(v))
    FROM (${logged.map(c => `SELECT ${text(c.name)} AS k, json_array(${value(c)}) AS v WHERE ${when(c)}`).join(" UNION ALL ")}); END`;
  const filled = (row: string) => (c: Column) => `COALESCE(${row}."${c.name}", '') <> ''`;
  // Records in the ledger are mostly marked as deleted, not removed.
  const action = columns.some(c => c.name === "deleted") ? "CASE WHEN NEW.deleted AND NOT OLD.deleted THEN '删除' WHEN OLD.deleted AND NOT NEW.deleted THEN '恢复' ELSE '修改' END" : "'修改'";
  return [
    ...HISTORIES.has(model) ? [] : [write("INSERT", "NEW", "'新增'", c => `NULL, ${valueOf(model, c, "NEW")}`, filled("NEW"))],
    write("UPDATE", "NEW", action, c => `${valueOf(model, c, "OLD")}, ${valueOf(model, c, "NEW")}`, c => `OLD."${c.name}" IS NOT NEW."${c.name}"`),
    write("DELETE", "OLD", "'删除'", c => `${valueOf(model, c, "OLD")}, NULL`, filled("OLD")),
  ];
}
/**
 * The log is written by the database itself, so no change can bypass it, whichever page or job makes it, and a change that is rolled back leaves no line.
 * The triggers are built from the tables as they are at start-up. scripts/prepare-db.mjs removes them before migrations.
 */
export async function installAudit(db: PrismaClient) {
  const old = await db.$queryRawUnsafe<{ name: string }[]>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'audit\\_%' ESCAPE '\\'");
  const made = await Promise.all(Object.keys(AUDITED).map(async model => triggersOf(model, await columnsOf(db, model))));
  await db.$transaction([...old.map(t => `DROP TRIGGER "${t.name}"`), ...made.flat()].map(sql => db.$executeRawUnsafe(sql)), { timeout: 30000 } as never);
}
export async function auditRunning(db: PrismaClient) {
  const [{ count }] = await db.$queryRawUnsafe<{ count: bigint }[]>("SELECT count(*) AS count FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'audit\\_%' ESCAPE '\\'");
  return count > 0n;
}

export type Change = { field: string; from: string; to: string };
/** Turns stored values into what the pages show, with names in place of ids. */
export async function describeChanges(db: PrismaClient, logs: AuditLog[]): Promise<Map<number, Change[]>> {
  const models = [...new Set(logs.map(l => l.model))].filter(m => AUDITED[m]);
  const shape = new Map(await Promise.all(models.map(async model => {
    const [columns, keys] = await Promise.all([columnsOf(db, model), db.$queryRawUnsafe<{ from: string; table: string }[]>(`SELECT "from", "table" FROM pragma_foreign_key_list('${model}')`)]);
    const refers = new Map(keys.map(k => [k.from, k.table]));
    for (const { name } of columns) if (REFERS[`${model}.${name}`]) refers.set(name, REFERS[`${model}.${name}`]);
    return [model, { types: new Map(columns.map(c => [c.name, c.type])), refers }] as const;
  })));
  const read = logs.map(log => ({ log, entries: Object.entries(JSON.parse(log.changes) as Record<string, [unknown, unknown]>) }));
  const wanted = new Map<string, Set<string>>();
  for (const { log, entries } of read) for (const [field, values] of entries) {
    const target = shape.get(log.model)?.refers.get(field);
    if (target && AUDITED[target]) for (const id of values) if (typeof id === "string" && id) wanted.set(target, (wanted.get(target) ?? new Set()).add(id));
  }
  const names = new Map<string, string>();
  await Promise.all([...wanted].map(async ([model, ids]) => {
    const list = [...ids], key = model === "CompanyProfile" ? "entityId" : "id", marks = list.map(() => "?").join(",");
    // What has been deleted since is still known by its last name in the log.
    for (const row of await db.$queryRawUnsafe<{ id: string; title: string }[]>(`SELECT recordId AS id, title FROM "AuditLog" WHERE model = '${model}' AND recordId IN (${marks}) ORDER BY id`, ...list)) names.set(model + row.id, row.title);
    for (const row of await db.$queryRawUnsafe<{ id: string; title: string | null }[]>(`SELECT "${key}" AS id, ${AUDITED[model].title.replaceAll("@", `"${model}"`)} AS title FROM "${model}" WHERE "${key}" IN (${marks})`, ...list)) names.set(model + row.id, row.title ?? "");
  }));
  const at = new Intl.DateTimeFormat("zh-CN", { timeZone: process.env.TZ || "Asia/Shanghai", dateStyle: "medium", timeStyle: "short" });
  const show = (model: string, field: string, value: unknown) => {
    const type = shape.get(model)?.types.get(field), target = shape.get(model)?.refers.get(field);
    if (value === null || value === undefined || value === "") return "";
    if (type === "BOOLEAN") return value ? "是" : "否";
    if (type === "DATETIME") return at.format(new Date(Number(value)));
    if (type === "BIGINT") { const [amount, currency] = String(value).split(" "); return currency ? `${formatMoney(BigInt(amount), currency)} ${currency}` : amount; }
    return target ? names.get(target + value) || "（已删除的记录）" : String(value);
  };
  return new Map(read.map(({ log, entries }) => [log.id, entries.map(([field, [from, to]]) => ({ field, from: show(log.model, field, from), to: show(log.model, field, to) }))]));
}
