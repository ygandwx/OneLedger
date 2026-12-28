import { requireUser } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { FileInputError, MAX_FILE, renewFile, storeUpload } from "@/lib/files";
import { InvalidRecord } from "@/lib/invalid-record";
import { isBack } from "@/lib/back";
import { readTarget } from "@/lib/terms";

export const runtime = "nodejs";
function toLibrary(params: Record<string,string>) {
  return new Response(null, {status:303, headers:{Location: "/files?" + new URLSearchParams(params), "Cache-Control":"no-store"}});
}
export async function POST(request: Request) {
  await requireUser();
  const origin = request.headers.get("origin");
  if (!origin || new URL(origin).host !== request.headers.get("host")) return new Response("请求来源无效", {status:403});
  // Allow multipart metadata in addition to the 25 MiB file. Count streamed bytes even without a Content-Length.
  const maxRequest = MAX_FILE + 256 * 1024;
  if (Number(request.headers.get("content-length")) > maxRequest) return toLibrary({error:"文件超过 25 MB。"});
  const reader = request.body?.getReader();
  if (!reader || !request.headers.get("content-type")?.startsWith("multipart/form-data;")) return new Response("请使用文件上传表单", {status:400});
  let total = 0;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxRequest) { await reader.cancel(); return toLibrary({error:"文件超过 25 MB。"}); }
    chunks.push(new Uint8Array(value));
  }
  let form: FormData;
  try {
    form = await new Response(new Blob(chunks), {headers:{"content-type":request.headers.get("content-type")!}}).formData();
  } catch { return new Response("上传格式无效", {status:400}); }
  const renewOf = String(form.get("renewOf") ?? "");
  if (renewOf) {
    try { await renewFile(renewOf, form); }
    catch (error) {
      if (error instanceof InvalidRecord) return toLibrary({manage:renewOf,error:error.message});
      throw error;
    }
    revalidatePath("/", "layout");
    return toLibrary({manage:renewOf,notice:"已续期，以往各期仍可查看"});
  }
  // Attachments added from a transaction, a contract or a resource return to it. Only those are accepted, never another address.
  const back = String(form.get("back") ?? "");
  const entryPage = /^\/expenses\?[^#\\]*$/.test(back) ? new URLSearchParams(back.slice(back.indexOf("?"))) : null;
  const toEntry = (params: Record<string,string>) => {
    for (const [key, value] of Object.entries(params)) entryPage!.set(key, value);
    return new Response(null, {status:303, headers:{Location: "/expenses?" + entryPage, "Cache-Control":"no-store"}});
  };
  const term = String(form.get("term") ?? ""), schedule = term && readTarget(term) && isBack(back) ? back : "";
  const toTerm = (params: Record<string,string>) => new Response(null, {status:303, headers:{Location: `${schedule}&${new URLSearchParams(params)}${params.files ? "#files" : ""}`, "Cache-Control":"no-store"}});
  const contractId = String(form.get("contractId") ?? ""), resourceId = String(form.get("resourceId") ?? "");
  const owner = contractId ? ["/contracts", contractId] : resourceId ? ["/resources", resourceId] : null;
  const toOwner = (params: Record<string,string>) => new Response(null, {status:303, headers:{Location: owner![0] + "?" + new URLSearchParams({open:owner![1],...params}), "Cache-Control":"no-store"}});
  try {
    const file = await storeUpload(form);
    if (schedule) { revalidatePath("/", "layout"); return toTerm({notice:file.expenseId ? "文件已上传，并放到已关联的那笔收支" : "文件已上传，关联收支后会自动带过去",...(!file.expenseId && {files:term,preview:file.id})}); }
    if (owner) { revalidatePath("/", "layout"); return toOwner({notice:"文件已上传"}); }
    if (entryPage) return toEntry({preview:file.id, fileNotice:"文件已上传"});
    return toLibrary({notice:"文件已上传", ...(file.expenseId ? {expenseId:file.expenseId} : {entityId:file.entityId})});
  } catch (error) {
    if (error instanceof FileInputError && schedule) return toTerm({files:term,fileError:error.message});
    if (error instanceof FileInputError && owner) return toOwner({error:error.message});
    if (error instanceof FileInputError && entryPage) return toEntry({fileError:error.message});
    if (error instanceof FileInputError) return toLibrary({new:"1",error:error.message});
    throw error;
  }
}
