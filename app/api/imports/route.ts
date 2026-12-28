import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createBatch } from "@/lib/imports";
import { InvalidRecord } from "@/lib/invalid-record";
import { readTableForm } from "@/lib/table-upload";

export const runtime = "nodejs";
const back = (params: Record<string, string>) => new Response(null, { status: 303, headers: { Location: "/imports?" + new URLSearchParams(params), "Cache-Control": "no-store" } });
export async function POST(request: Request) {
  await requireUser();
  try {
    const form = await readTableForm(request);
    if (form instanceof Response) return form;
    const file = form.get("file");
    if (!(file instanceof File) || !file.name) throw new InvalidRecord("请选择文件");
    const batch = await createBatch({ name: file.name, bytes: Buffer.from(await file.arrayBuffer()) }, String(form.get("cardId") ?? ""));
    revalidatePath("/imports");
    return back({ batch: batch.id, ...(batch.repeated && { notice: "这个文件之前已经上传过，继续核对即可" }) });
  } catch (error) {
    if (error instanceof InvalidRecord) return back({ new: "1", error: error.message });
    throw error;
  }
}
