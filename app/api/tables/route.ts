import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { InvalidRecord } from "@/lib/invalid-record";
import { applyTable, planTable, planView } from "@/lib/table-import";
import { readTableForm } from "@/lib/table-upload";

export const runtime = "nodejs";
const answer = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
/** Compares an uploaded table with the ledger, or carries out the changes ticked in it. The file itself is never stored. */
export async function POST(request: Request) {
  await requireUser();
  try {
    const form = await readTableForm(request);
    if (form instanceof Response) return form;
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) throw new InvalidRecord("请选择文件");
    const bytes = Buffer.from(await file.arrayBuffer());
    if (form.get("op") !== "apply") return answer({ plan: planView(await db.$transaction(tx => planTable(tx, bytes, form), { timeout: 30000 })) });
    const done = await db.$transaction(tx => applyTable(tx, bytes, form), { timeout: 60000, maxWait: 10000 });
    revalidatePath("/", "layout");
    return answer({ done });
  } catch (error) {
    if (error instanceof InvalidRecord) return answer({ error: error.message }, 400);
    throw error;
  }
}
