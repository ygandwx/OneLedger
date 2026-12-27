import Link from "next/link";
import { BusinessForm } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { DeleteRecord } from "@/components/delete-record";
import { Drawer } from "@/components/drawer";
import { PageHead } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { LANGUAGES } from "@/lib/bill-terms";
import { builtInTemplates, CONTRACT_FIELDS, SIGN_HERE } from "@/lib/contract-text";
import { db } from "@/lib/db";

export default async function Templates({ searchParams }: { searchParams: Promise<{ edit?: string; from?: string; notice?: string }> }) {
  await requireUser();
  const query = await searchParams, own = await db.contractTemplate.findMany({ orderBy: { name: "asc" } });
  const record = own.find(t => t.id === query.edit), source = record ?? builtInTemplates.find(t => t.id === query.from) ?? own.find(t => t.id === query.from), name = (language: string) => LANGUAGES.find(([key]) => key === language)?.[1] ?? language;
  return <><PageHead title="合同模板" description="生成合同时使用的正文，资料会自动填入花括号里的项目。"><Link className="btn secondary" href="/contracts">返回合同</Link><Link className="btn" href="/contracts/templates?edit=new" scroll={false}>新建模板</Link></PageHead>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    <section className="panel flush"><DataTable headers={["模板", "语言", "来源", "操作"]} rows={[...own.map(t => [<strong key="name">{t.name}</strong>, name(t.language), "我的模板", <span key="actions" className="row-actions"><Link href={"/contracts/templates?edit=" + t.id} scroll={false}>编辑</Link><Link href={"/contracts/templates?edit=new&from=" + t.id} scroll={false}>复制</Link></span>]),
      ...builtInTemplates.map(t => [<strong key="name">{t.name}</strong>, name(t.language), "内置", <Link key="copy" href={"/contracts/templates?edit=new&from=" + t.id} scroll={false}>复制后修改</Link>])]}/>
      <p className="muted" style={{ paddingTop: 12 }}>内置模板只是起草用的参考文本，不是法律意见，正式使用前请律师审阅。</p></section>
    {query.edit && (record || query.edit === "new") && <Drawer key={query.edit + query.from} wide title={record ? "编辑模板" : "新建模板"} description={record?.name} closeHref="/contracts/templates">
      <section><BusinessForm kind="template" op="save" id={record?.id} submitLabel="保存模板" cancelHref="/contracts/templates"><div className="grid">
        <label><span className="required">模板名称</span><input name="name" required maxLength={100} defaultValue={record?.name ?? (source ? "我的" + source.name : "")}/></label>
        <label><span className="required">语言</span><select name="language" defaultValue={source?.language ?? "zh"}>{LANGUAGES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label className="wide"><span className="required">正文</span><textarea name="body" required maxLength={60000} rows={24} defaultValue={source?.body}/><small># 开头为标题，## 开头为小标题，- 开头为条目。</small></label></div>
        <p className="muted">可用项目：{[...CONTRACT_FIELDS.map(f => `{${f}}`), SIGN_HERE].join("  ")}</p></BusinessForm></section>
      {record && <section><h3>删除</h3><p className="muted">已经生成的合同不受影响。</p><DeleteRecord kind="template" id={record.id} name={record.name}/></section>}</Drawer>}
  </>;
}
