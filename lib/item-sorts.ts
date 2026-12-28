export const ITEM_SORTS = { due: "到期日从早到晚", late: "到期日从晚到早", owner: "按所属主体", title: "按事项名称", type: "按类型" } as const;
export type ItemSort = keyof typeof ITEM_SORTS;
export const readSort = (value: unknown): ItemSort => typeof value === "string" && Object.hasOwn(ITEM_SORTS, value) ? value as ItemSort : "due";

type Sortable = { due: string; owner: string; title: string; type: string };
/** Rows in the chosen order. Those that are equal follow by the day they are due. */
export function sortItems<T>(rows: T[], sort: ItemSort, read: (row: T) => Sortable) {
  const by = (a: Sortable, b: Sortable) => sort === "late" ? b.due.localeCompare(a.due) : sort === "due" ? 0 : a[sort].localeCompare(b[sort], "zh");
  return rows.map(row => ({ row, key: read(row) })).sort((a, b) => by(a.key, b.key) || a.key.due.localeCompare(b.key.due) || a.key.title.localeCompare(b.key.title, "zh")).map(r => r.row);
}
/** The part of a list's address that says what is shown, to go back to after handling an item. */
export function listFilters(text: string) {
  const query = new URLSearchParams(text);
  return new URLSearchParams(["q", "owner", "type", "sort", "view", "todo", "ended"].flatMap(key => query.get(key) ? [[key, query.get(key)!]] : [])).toString();
}
