import Link from "next/link";
import { BusinessForm } from "@/components/business";
import { leaseTitle } from "@/lib/business";
import { builtInTemplates } from "@/lib/contract-text";
import { db } from "@/lib/db";
import { closedCardStatuses } from "@/lib/records";

/** Picks a template and a lease, of one customer when it was opened from their page; everything else comes from the records and can be changed afterwards. */
export async function DraftForm({ lease, customer, cancelHref }: { lease?: string; customer?: string; cancelHref: string }) {
  const [own, accounts, all] = await Promise.all([db.contractTemplate.findMany({ orderBy: { name: "asc" } }), db.card.findMany({ where: { archived: false, type: { in: ["银行账户", "链上钱包"] }, status: { notIn: closedCardStatuses } }, include: { bank: true, entity: true }, orderBy: { name: "asc" } }),
    db.lease.findMany({ where: { status: "租用中" }, include: { customer: true, entity: true, uses: { where: { releasedOn: null }, include: { resource: true } } }, orderBy: { startsOn: "desc" } })]);
  const theirs = all.filter(l => l.customerId === customer), leases = theirs.length ? theirs : all, picked = leases.find(l => l.id === lease) ?? (theirs.length === 1 ? theirs[0] : null);
  if (!leases.length) return <p className="notice">还没有租用中的服务，请先<Link href="/leases?edit=new">登记租用</Link>。</p>;
  return <BusinessForm kind="contract" op="draft" submitLabel="生成合同" cancelHref={cancelHref}><div className="grid">
    <label className="wide"><span className="required">合同模板</span><select name="templateId">{own.length > 0 && <optgroup label="我的模板">{own.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>}<optgroup label="内置模板">{builtInTemplates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup></select></label>
    <label className="wide"><span className="required">租用</span><select name="leaseId" required defaultValue={picked?.id ?? ""}><option value="" disabled>请选择</option>{leases.map(l => <option key={l.id} value={l.id}>{leaseTitle(l)}（{l.entity.name}）</option>)}</select></label>
    <label>合同名称<input name="title" maxLength={200} placeholder="留空则按对方名称命名"/></label>
    <label>合同编号<input name="number" maxLength={100}/></label>
    <label>对方证件或注册编号<input name="otherNumber" maxLength={100}/></label>
    <label>我方联系方式<input name="ourContact" maxLength={200} placeholder="例如 邮箱或电话"/></label>
    <label className="wide">收款账户<select name="accountId"><option value="">不填写</option>{accounts.map(a => <option key={a.id} value={a.id}>{[a.bank?.name, a.name].filter(Boolean).join(" · ")}（{a.entity.name}{a.type === "银行账户" && !a.accountNumber && "，没有完整账号"}）</option>)}</select><small>须属于这份租用的主体。只用于写了 {"{收款账户}"} 的模板。</small></label>
    <label className="wide">对方地址<input name="otherAddress" maxLength={500}/></label></div>
    <p className="muted">我方名称、编号和地址取自公司档案，对方名称和联系方式取自用户资料，没有的内容会留出横线。内置模板只是起草用的参考文本，不是法律意见，正式使用前请律师审阅。</p></BusinessForm>;
}
