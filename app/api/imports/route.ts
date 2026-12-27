import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createBatch } from "@/lib/imports";
import { InvalidRecord } from "@/lib/invalid-record";
import { MAX_TABLE_FILE } from "@/lib/table-file";

export const runtime = "nodejs";
const back = (params: Record<string, string>) => new Response(null, { status: 303, headers: { Location: "/imports?" + new URLSearchParams(params), "Cache-Control": "no-store" } });
export async function POST(request: Request) {
  await requireUser();
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== request.headers.get("host")) return new Response("请求来源无效", { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data;") || !request.body) return new Response("请使用上传表单", { status: 400 });
  const limit = MAX_TABLE_FILE + 64 * 1024, tooLarge = () => back({ new: "1", error: "文件超过 8 MB，请缩短导出的日期范围" });
  if (Number(request.headers.get("content-length")) > limit) return tooLarge();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  for (const reader = request.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) { await reader.cancel(); return tooLarge(); }
    chunks.push(new Uint8Array(value));
  }
  try {
    const form = await new Response(new Blob(chunks), { headers: { "content-type": request.headers.get("content-type")! } }).formData(), file = form.get("file");
    if (!(file instanceof File) || !file.name) throw new InvalidRecord("请选择文件");
    const batch = await createBatch({ name: file.name, bytes: Buffer.from(await file.arrayBuffer()) }, String(form.get("cardId") ?? ""));
    revalidatePath("/imports");
    return back({ batch: batch.id, ...(batch.repeated && { notice: "这个文件之前已经上传过，继续核对即可" }) });
  } catch (error) {
    if (error instanceof InvalidRecord) return back({ new: "1", error: error.message });
    throw error;
  }
}
