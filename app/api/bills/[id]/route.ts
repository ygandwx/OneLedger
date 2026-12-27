import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { billPdf, pdfResponse } from "@/lib/pdf";

export const runtime = "nodejs";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const bill = await db.bill.findUnique({ where: { id: (await params).id }, include: { lines: true } });
  if (!bill) return new Response("找不到账单", { status: 404 });
  return pdfResponse(await billPdf(bill), `${bill.number} ${bill.otherName}`, !new URL(request.url).searchParams.has("preview"));
}
