import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { contractPdf, pdfResponse } from "@/lib/pdf";

export const runtime = "nodejs";
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const contract = await db.contract.findUnique({ where: { id: (await params).id } });
  if (!contract?.body) return new Response("找不到合同正文", { status: 404 });
  return pdfResponse(await contractPdf(contract), [contract.title, contract.number].filter(Boolean).join(" "), !new URL(request.url).searchParams.has("preview"));
}
