import { ExpenseScreen } from "../expense-screen";

export default async function NewExpense({ searchParams }: { searchParams: Promise<{ copy?: string; kind?: string }> }) {
  const { copy, kind } = await searchParams;
  // The form keeps its own state, so switching between spending and income starts a fresh one.
  return <ExpenseScreen key={kind} copy={copy === "last"} kind={kind} />;
}
