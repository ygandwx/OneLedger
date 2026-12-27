import { PageHead } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { TableImport } from "./review";

export default async function Tables() {
  await requireUser();
  const entities = await db.entity.findMany({ where: { archived: false }, select: { id: true, name: true }, orderBy: [{ type: "asc" }, { name: "asc" }] });
  return <><PageHead title="表格导入" description="上传租用、IP、域名、公司或用户的 Excel，与系统逐项核对后再写入。"/><TableImport entities={entities}/></>;
}
