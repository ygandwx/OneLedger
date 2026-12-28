/** Where a form about a period or fee may return to: the item, plan or contract it was opened from. */
export const isBack = (path: string) => /^\/(recurring|compliance|contracts)\?(open|plan)=[\w-]+$/.test(path);
