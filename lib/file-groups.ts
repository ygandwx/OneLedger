export const FILE_GROUPS = { month: "按月份", entity: "按公司或个人", category: "按文件分类", kind: "按收入与支出" } as const;
export type FileGroup = keyof typeof FILE_GROUPS;
export const fileGroup = (value: unknown): FileGroup => typeof value === "string" && Object.hasOwn(FILE_GROUPS, value) ? value as FileGroup : "month";

type Groupable = {
  invoiceDate: string | null; uploadedAt: Date; category: string;
  entity: { id: string; name: string }; expense: { date: string; kind: string } | null;
};

/** An invoice belongs to the day it was issued, any other attachment to its transaction, and the rest to the day of upload. */
export function fileDate(file: Pick<Groupable, "invoiceDate" | "uploadedAt" | "expense">) {
  return file.invoiceDate ?? file.expense?.date
    ?? new Intl.DateTimeFormat("en-CA", { timeZone: process.env.TZ || "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).format(file.uploadedAt);
}

export function periodLabel(period: string) {
  const [year, month] = period.split("-");
  return month ? `${year} 年 ${Number(month)} 月` : `${year} 年`;
}

/** The years and months that have files, newest first, each year ahead of its months. */
export function filePeriods(files: Parameters<typeof fileDate>[0][]) {
  const months = [...new Set(files.map(f => fileDate(f).slice(0, 7)))].sort().reverse();
  return [...new Set(months.map(m => m.slice(0, 4)))].flatMap(year => [year, ...months.filter(m => m.startsWith(year))]);
}

export function groupFiles<T extends Groupable>(files: T[], by: FileGroup) {
  const groups = new Map<string, { id: string; title: string; files: T[] }>();
  for (const file of [...files].sort((a, b) => fileDate(b).localeCompare(fileDate(a)))) {
    const month = fileDate(file).slice(0, 7);
    const [id, title] = by === "month" ? [month, periodLabel(month)] : by === "entity" ? [file.entity.id, file.entity.name]
      : by === "category" ? [file.category, file.category] : [file.expense?.kind ?? "", file.expense?.kind ?? "未关联收支"];
    const group = groups.get(id);
    if (group) group.files.push(file);
    else groups.set(id, { id, title, files: [file] });
  }
  const list = [...groups.values()];
  if (by === "month") return list;
  if (by === "kind") return list.sort((a, b) => ["支出", "收入", ""].indexOf(a.id) - ["支出", "收入", ""].indexOf(b.id));
  return list.sort((a, b) => a.title.localeCompare(b.title, "zh"));
}
