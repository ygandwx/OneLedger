import { InvalidRecord } from "./invalid-record";
import { MAX_TABLE_FILE } from "./table-file";

/** Reads an upload form that this site sent, without taking in more than a table may hold. Returns a response when the request is not one. */
export async function readTableForm(request: Request): Promise<FormData | Response> {
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== request.headers.get("host")) return new Response("请求来源无效", { status: 403 });
  if (!request.headers.get("content-type")?.startsWith("multipart/form-data;") || !request.body) return new Response("请使用上传表单", { status: 400 });
  const limit = MAX_TABLE_FILE + 512 * 1024, tooLarge = () => new InvalidRecord("文件超过 8 MB，请减少内容后再试");
  if (Number(request.headers.get("content-length")) > limit) throw tooLarge();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let total = 0;
  for (const reader = request.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) { await reader.cancel(); throw tooLarge(); }
    chunks.push(new Uint8Array(value));
  }
  return new Response(new Blob(chunks), { headers: { "content-type": request.headers.get("content-type")! } }).formData();
}
