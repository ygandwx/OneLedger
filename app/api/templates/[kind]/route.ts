import { requireUser } from "@/lib/auth";
import { isTemplate, template } from "@/lib/table-templates";

export async function GET(_: Request, { params }: { params: Promise<{ kind: string }> }) {
  await requireUser();
  const { kind } = await params;
  if (!isTemplate(kind)) return new Response("没有这个模板", { status: 404 });
  const { name, body } = template(kind);
  return new Response(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "private, no-store", "Content-Disposition": `attachment; filename="oneledger-${kind}.csv"; filename*=UTF-8''${encodeURIComponent(name)}` } });
}
