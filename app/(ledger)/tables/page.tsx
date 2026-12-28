import { PageHead } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { TABLE_KINDS, type TableKind } from "@/lib/table-fields";
import { templateHref } from "@/lib/table-templates";
import { TableImport } from "./review";

export default async function Tables() {
  await requireUser();
  const entities = await db.entity.findMany({ where: { archived: false }, select: { id: true, name: true }, orderBy: [{ type: "asc" }, { name: "asc" }] });
  return <><PageHead title="表格导入" description="上传租用、IP、域名、公司或用户的 Excel 或 CSV，与系统逐项核对后再写入。"/><section className="panel"><h2>CSV 模板</h2><p className="muted">没有现成表格时，下载对应的模板，用 Excel 填写后上传。第二行是示例，没有改动时不会导入；不用的列可以留空。电话、编号等较长或以 0 开头的数字，请先把整列设为文本格式。</p>
    <p className="row-actions" style={{ flexWrap: "wrap" }}>{(Object.keys(TABLE_KINDS) as TableKind[]).map(kind => <a key={kind} href={templateHref(kind)} download>{TABLE_KINDS[kind]}</a>)}</p></section><TableImport entities={entities}/></>;
}
