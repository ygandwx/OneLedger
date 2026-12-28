import { ExpenseScreen } from "../expense-screen";

export default async function NewExpense({ searchParams }: { searchParams: Promise<{ copy?: string; kind?: string; term?: string; back?: string }> }) {
  const { copy, kind, term, back } = await searchParams;
  // The form keeps its own state, so switching between spending and income starts a fresh one.
  return <ExpenseScreen key={`${kind} ${term}`} copy={copy === "last"} kind={kind} term={term} back={back} />;
}
