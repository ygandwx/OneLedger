import { ExpenseScreen } from "../expense-screen";

export default async function EditExpense({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ preview?: string }> }) {
  const { preview } = await searchParams;
  return <ExpenseScreen id={(await params).id} preview={typeof preview === "string" ? preview : ""} />;
}
