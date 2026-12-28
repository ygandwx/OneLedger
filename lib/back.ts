/** Where a form may return to: the list of claims with its filters, or, about a period or fee, the item, plan or contract it was opened from. */
export const isBack = (path: string) => /^\/(recurring|compliance|contracts)\?(open|plan)=[\w-]+$/.test(path) || /^\/petty-cash\?[\w%=&.+-]*$/.test(path);
