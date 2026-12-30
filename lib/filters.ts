/** Parts of an address that open or close something over a list, rather than change what it lists. */
export const PANELS = ["open", "edit", "log", "new", "preview", "manage", "together", "handle", "remove", "files", "notice", "error", "problem", "resource", "draft", "lease", "copy", "into", "site", "abuse", "months"];

/** The filters in an address in a fixed order, to tell whether two addresses list the same thing. */
export function filterText(query: Iterable<[string, string]>, panels: readonly string[] = PANELS) {
  const all = [...query], adding = all.some(([name]) => name === "edit");
  // "kind" filters 收支明细, but beside "edit" it says what a panel adds.
  return new URLSearchParams(all.filter(([name, value]) => value !== "" && name !== "page" && !panels.includes(name) && !(name === "kind" && adding)).sort(([a, x], [b, y]) => a.localeCompare(b) || x.localeCompare(y))).toString();
}

/** A new start date often passes the old end date; the list waits until both make sense. */
export function rangeProblem(data: Iterable<[string, string]>) {
  const { start, end } = Object.fromEntries(data);
  return start && end && start > end ? "截止日期早于起始日期，请再改一下另一个日期。" : "";
}
