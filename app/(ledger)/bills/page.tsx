import Link from "next/link";
import { BusinessForm, Facts } from "@/components/business";
import { DataTable } from "@/components/data-table";
import { ConfirmBusiness, DeleteRecord } from "@/components/delete-record";
import { Drawer } from "@/components/drawer";
import { FilterForm } from "@/components/filter-form";
import { Badge, PageHead, Tabs } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { accountCurrencies } from "@/lib/account-currencies";
import { billState, billTotals, TO_FILL_IN } from "@/lib/bill-terms";
import { ENDED, lastDay, readDraft, RUNNING } from "@/lib/bill-plans";
import { leaseCharge, nextNumber, payToText } from "@/lib/bills";
import { addDays, todayLocal } from "@/lib/calendar";
import { db } from "@/lib/db";
import { formatMoney, fromMinor } from "@/lib/money";
import { accountName } from "@/lib/payment";
import { cycleName } from "@/lib/business-terms";
import { closedCardStatuses } from "@/lib/records";
import { BillFields, type BillDraft, type Schedule } from "./fields";

type Query = { open?: string; edit?: string; copy?: string; lease?: string; customer?: string; plan?: string; contract?: string; view?: string; q?: string; notice?: string };
const nowrap = { whiteSpace: "nowrap" } as const;
const views = { "": "待收款", late: "已逾期", paid: "已付", void: "已作废", all: "全部", plans: "循环账单" } as const;

export default async function Bills({ searchParams }: { searchParams: Promise<Query> }) {
  await requireUser();
  const query = await searchParams, today = todayLocal(), view = Object.hasOwn(views, query.view ?? "") ? query.view as keyof typeof views ?? "" : "", search = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const id = query.edit === "new" || query.plan === "new" ? query.copy : query.edit || query.open, filling = Boolean(query.edit || query.plan);
  const [bills, record, entities, customers, cards, picked, plans, contracts] = await Promise.all([
    db.bill.findMany({ where: search ? { OR: (["number", "ourName", "otherName"] as const).map(key => ({ [key]: { contains: search } })) } : {}, include: { entity: true, lines: true }, orderBy: [{ issuedOn: "desc" }, { createdAt: "desc" }] }),
    id ? db.bill.findUnique({ where: { id }, include: { entity: true, customer: true, leases: { select: { id: true } }, lines: { orderBy: { position: "asc" } } } }) : null,
    filling ? db.entity.findMany({ include: { profile: true, bills: { select: { number: true } } }, orderBy: [{ type: "asc" }, { name: "asc" }] }) : [],
    filling ? db.customer.findMany({ orderBy: { name: "asc" } }) : [],
    filling ? db.card.findMany({ where: { archived: false, status: { notIn: closedCardStatuses }, type: { in: ["银行账户", "链上钱包"] } }, include: { bank: true, entity: { include: { profile: true } } }, orderBy: { name: "asc" } }) : [],
    query.edit === "new" && query.lease ? db.lease.findMany({ where: { id: { in: query.lease.split(",").slice(0, 100) } }, include: { uses: { where: { releasedOn: null }, include: { resource: true } } }, orderBy: { expiresOn: "asc" } }) : [],
    db.billPlan.findMany({ where: search ? { OR: [{ customer: { OR: [{ name: { contains: search } }, { company: { contains: search } }] } }, { entity: { name: { contains: search } } }, { contract: { title: { contains: search } } }] } : {}, include: { entity: true, customer: true, contract: true, bills: { orderBy: { planDue: "desc" }, include: { lines: true } } }, orderBy: [{ status: "desc" }, { nextDue: "asc" }] }),
    query.plan ? db.contract.findMany({ where: { archived: false, status: "有效" }, orderBy: { title: "asc" } }) : [],
  ]);
  // One bill has one issuer, one customer and one currency.
  const leases = picked.length === query.lease?.split(",").length && picked.every(l => (["entityId", "customerId", "currency"] as const).every(key => l[key] === picked[0][key])) ? picked : [], lease = leases[0];
  const plan = query.plan && query.plan !== "new" ? await db.billPlan.findUnique({ where: { id: query.plan }, include: { contract: true, bills: { orderBy: { planDue: "desc" }, include: { lines: true } } } }) : null, said = plan && readDraft(plan);
  const inView = (b: { status: string; dueOn: string | null }, name: string) => name === "all" || (name === "paid" ? b.status === "已付" : name === "void" ? b.status === "已作废" : name === "late" ? billState(b, today) === "已逾期" : b.status === "未付");
  const at = (changes: Record<string, string> = {}) => "/bills?" + new URLSearchParams({ ...(view && { view }), ...(search && { q: search }), ...changes });
  const amount = (b: { lines: { quantity: string; unitPrice: bigint }[]; taxRate: string; currency: string }) => formatMoney(billTotals(b.lines, b.taxRate).total, b.currency) + " " + b.currency;
  const owed = new Map<string, bigint>();
  for (const b of bills.filter(b => b.status === "未付")) owed.set(b.currency, (owed.get(b.currency) ?? 0n) + billTotals(b.lines, b.taxRate).total);
  const editing = query.edit && (query.edit === "new" || record?.status === "未付"), old = editing && query.edit !== "new" ? record : null, copied = (editing && query.edit === "new") || query.plan === "new" ? record : null, base = old ?? copied;
  const payAccounts = cards.map(c => { const holder = c.entity.profile?.fullName || c.entity.name; return { id: c.id, entityId: c.entityId, label: accountName(c) + ((c.type === "链上钱包" ? c.address : c.accountNumber) ? "" : "（没有完整账号）"), currencies: accountCurrencies(c), zh: payToText(c, holder, "zh"), en: payToText(c, holder, "en") }; });
  const none = { name: "", number: "", address: "", contact: "" };
  const subjects = entities.filter(e => !e.archived || e.id === (base ?? record ?? plan)?.entityId).map(e => ({ id: e.id, label: e.name, name: e.profile?.fullName || e.name, number: e.profile?.registrationNumber ?? "", address: e.profile?.registeredAddress ?? "", contact: "" }));
  const buyers = customers.filter(c => !c.archived || c.id === (base ?? record ?? plan)?.customerId || c.id === lease?.customerId).map(c => ({ id: c.id, label: c.name + (c.company && `（${c.company}）`), name: c.company || c.name, number: "", address: "", contact: [c.company && c.name, c.email || c.phone].filter(Boolean).join("，") }));
  const year = today.slice(0, 4), numbers: Record<string, string> = { "": nextNumber([], year), ...Object.fromEntries(entities.map(e => [e.id, nextNumber(e.bills.map(b => b.number), year)])) };
  const party = (list: typeof subjects, wanted?: string) => { const found = list.find(x => x.id === wanted); return found ? { name: found.name, number: found.number, address: found.address, contact: found.contact } : none; };
  const buyer = buyers.find(b => b.id === query.customer)?.id ?? "";
  const fresh = (entityId: string, customerId: string): BillDraft => ({ type: "账单", language: "zh", number: numbers[entityId] ?? numbers[""], entityId, customerId, leaseIds: [], issuedOn: today, dueOn: addDays(today, 7), currency: "USD", ours: party(subjects, entityId), other: party(buyers, customerId), payTo: "", taxName: "", taxRate: "0", notes: "", reminderDays: "3,1", lines: [{ description: "", quantity: "1", unitPrice: "" }] });
  const initial: BillDraft = base ? { ...base, leaseIds: old?.leases.map(l => l.id) ?? [], number: old ? old.number : numbers[base.entityId], issuedOn: old ? old.issuedOn : today, dueOn: old ? old.dueOn ?? "" : addDays(today, 7),
      ours: { name: base.ourName, number: base.ourNumber, address: base.ourAddress, contact: base.ourContact }, other: { name: base.otherName, number: base.otherNumber, address: base.otherAddress, contact: base.otherContact },
      lines: base.lines.map(l => ({ description: l.description, quantity: l.quantity, unitPrice: fromMinor(l.unitPrice, base.currency) })) }
    : lease ? { ...fresh(lease.entityId, lease.customerId), leaseIds: leases.map(l => l.id), currency: lease.currency, dueOn: lease.expiresOn >= today ? lease.expiresOn : today, lines: leases.map(l => ({ description: leaseCharge(l, "zh"), quantity: "1", unitPrice: l.amount === null ? "" : fromMinor(l.amount, l.currency) })) } : fresh("", buyer);
  return <><PageHead title="客户账单" description="开给用户的账单和形式发票，只用来催款和对账，不会记录收入。"><Link className="btn secondary" href={at({ view: "plans", plan: "new" })} scroll={false}>新建循环账单</Link><Link className="btn" href={at({ edit: "new" })} scroll={false}>开账单</Link></PageHead>
    {query.notice && <p className="notice" role="status">{query.notice}</p>}
    <Tabs label="账单状态" links={Object.entries(views).map(([key, name]) => ({ href: "/bills?" + new URLSearchParams({ ...(key && { view: key }), ...(search && { q: search }) }), text: `${name} ${key === "plans" ? plans.filter(p => p.status === RUNNING).length : bills.filter(b => inView(b, key)).length}`, active: key === view }))}/>
    <div className="toolbar"><FilterForm className="actions">{view && <input type="hidden" name="view" value={view}/>}<input type="search" name="q" aria-label="查找账单" defaultValue={search} placeholder="编号或双方名称" style={{ width: 240 }}/></FilterForm>
      {owed.size > 0 && <span className="muted">待收 {[...owed].map(([currency, sum]) => `${formatMoney(sum, currency)} ${currency}`).join("，")}</span>}</div>
    {view === "plans" ? <section className="panel flush"><DataTable headers={["用户", "开票主体", "付款日", "下次付款", "金额", "关联合同", "状态", "操作"]} numeric={[4]} fit={[0, 1]} empty={search ? "没有符合条件的循环账单。" : "还没有循环账单。合同约定每月固定日期付款时，可以建一份，到时自动生成账单并提醒。"} rows={plans.map(p => { const d = readDraft(p), last = lastDay(p); return [
      <Link key="open" href={at({ plan: p.id })} scroll={false}><strong>{d.otherName}</strong></Link>, p.entity.name, <span key="day" style={nowrap}>{p.cycleMonths === 1 ? "每月" : cycleName(p.cycleMonths) + "，"} {p.payDay} 日</span>, <span key="next" style={nowrap}>{p.status === RUNNING ? p.nextDue : "—"}{p.status === RUNNING && last && <small>到 {last} 为止</small>}</span>,
      amount({ ...d, lines: d.lines.map(l => ({ ...l, unitPrice: BigInt(l.unitPrice) })) }), p.contract ? <Link key="contract" href={"/contracts?open=" + p.contractId}>{p.contract.title}</Link> : "—", <span key="state"><Badge>{p.status}</Badge>{p.status === RUNNING && d.payTo.includes(TO_FILL_IN) && <small className="bad-text">收款账号未填完整</small>}</span>, <Link key="edit" href={at({ plan: p.id })} scroll={false}>查看</Link>]; })}/></section>
    : <section className="panel flush"><DataTable headers={["账单", "用户", "开票主体", "账单日期", "付款期限", "金额", "状态", "操作"]} numeric={[5]} fit={[1, 2]} empty={search ? "没有符合条件的账单。" : view ? "这里没有账单。" : "没有待收款的账单。可以在租用服务里点「开账单」，内容会自动填好。"} rows={bills.filter(b => inView(b, view)).map(b => [
      <Link key="open" href={at({ open: b.id })} scroll={false}><strong style={nowrap}>{b.number}</strong><small>{b.type}</small></Link>, b.otherName, b.entity.name, <span key="issued" style={nowrap}>{b.issuedOn}</span>, <span key="due" style={nowrap}>{b.dueOn ?? "—"}</span>, amount(b), <Badge key="state">{billState(b, today)}</Badge>,
      <span key="actions" className="row-actions"><a href={"/api/bills/" + b.id}>下载</a>{b.status === "未付" && <Link href={at({ edit: b.id })} scroll={false}>编辑</Link>}</span>])}/></section>}
    {query.plan && <PlanDrawer/>}
    {id && !record && !query.plan && <Drawer title="找不到这份账单" closeHref={at()}><p>记录可能已被删除，请返回列表核对。</p></Drawer>}
    {editing && <Drawer key={"edit" + query.edit + query.copy + query.lease} wide title={old ? "编辑账单" : "开账单"} description={old?.number} closeHref={at()}>
      <section>{!buyers.length && <p className="notice">还没有用户，请先<Link href="/customers?edit=new">添加用户</Link>。</p>}{query.lease && !lease && <p className="notice">找不到所选租用，或它们的主体、用户、币种不同，请手动填写。</p>}
        <BusinessForm kind="bill" op="save" id={old?.id} submitLabel={old ? "保存修改" : "生成账单"} cancelHref={at()}><BillFields initial={initial} entities={subjects} customers={buyers} numbers={numbers} fixed={Boolean(old)}
          accounts={payAccounts}/></BusinessForm></section></Drawer>}
    {id && !editing && !query.plan && record && <Drawer key={"open" + record.id + record.status} wide title={`${record.type} ${record.number}`} description={record.otherName} closeHref={at()}>
      {record.status === "未付" && record.payTo.includes(TO_FILL_IN) && <p className="notice warning">收款账号没有填写完整，账单上留了横线。发给客户前请<Link href={at({ edit: record.id })} scroll={false}>编辑账单</Link>补全。{record.planId && "循环账单也要改，之后生成的才完整。"}</p>}
      <section><Facts items={[["状态", <Badge key="state">{billState(record, today)}</Badge>], ["金额", amount(record)], ["开票主体", record.entity.name], ["账单日期", record.issuedOn], ["付款期限", record.dueOn], [record.status === "已付" ? "付款日期" : "作废日期", record.closedOn], ["说明", record.closeNote]]}/>
        <p className="row-actions"><a href={"/api/bills/" + record.id}>下载 PDF</a>{record.status === "未付" && <Link href={at({ edit: record.id })} scroll={false}>编辑</Link>}<Link href={at({ edit: "new", copy: record.id })} scroll={false}>复制为新账单</Link>{record.planId ? <Link href={at({ view: "plans", plan: record.planId })} scroll={false}>循环账单</Link> : <Link href={at({ view: "plans", plan: "new", copy: record.id })} scroll={false}>设为循环账单</Link>}<Link href={"/customers?open=" + record.customerId}>用户资料</Link>{record.leases.map((l, i) => <Link key={l.id} href={"/leases?open=" + l.id}>租用{record.leases.length > 1 && ` ${i + 1}`}</Link>)}</p></section>
      <section><h3>{record.status === "未付" ? "登记付款" : "状态"}</h3>{record.status === "未付" ? <><BusinessForm kind="bill" op="paid" id={record.id} submitLabel="标为已付" inline><div className="grid">
          <label><span className="required">付款日期</span><input type="date" name="on" required max={today} defaultValue={today}/></label><label>说明<input name="note" maxLength={200} placeholder="选填，例如到账账户"/></label></div>
          <p className="muted">只改变账单状态，不会记录收入，也不会自动续费。</p></BusinessForm><ConfirmBusiness kind="bill" op="void" id={record.id} label="作废这份账单" question={`作废 ${record.number}？作废后不再提醒，之后仍可改回未付。`}/></>
        : <><BusinessForm kind="bill" op="reopen" id={record.id} submitLabel="改回未付" inline/>{record.status === "已作废" && <DeleteRecord kind="bill" id={record.id} name={record.number}/>}</>}</section>
      <section><h3>预览</h3><div className="file-preview"><iframe src={`/api/bills/${record.id}?preview=1`} title={record.number}/></div></section>
    </Drawer>}
  </>;

  function PlanDrawer() {
    if (query.plan !== "new" && !plan) return <Drawer title="找不到这份循环账单" closeHref={at()}><p>记录可能已被删除，请返回列表核对。</p></Drawer>;
    const usable = contracts.filter(c => !c.customerId || buyers.some(b => b.id === c.customerId)), options = [...usable, ...(plan?.contract && !usable.some(c => c.id === plan.contractId) ? [plan.contract] : [])].map(c => ({ id: c.id, label: c.title + (c.number && ` ${c.number}`), entityId: c.entityId, customerId: c.customerId ?? "", currency: c.currency ?? "USD", expiresOn: c.expiresOn ?? "",
      ours: { name: c.ourName, number: c.ourNumber, address: c.ourAddress, contact: c.ourContact }, other: { name: c.otherName, number: c.otherNumber, address: c.otherAddress, contact: c.otherContact }, line: c.amount !== null && c.currency ? { description: `${c.title}，{年月}`, quantity: "1", unitPrice: fromMinor(c.amount, c.currency) } : null }));
    const by = !plan && !record ? options.find(c => c.id === query.contract) : undefined;
    const start: BillDraft = plan && said ? { ...said, number: "", entityId: plan.entityId, customerId: plan.customerId, leaseIds: [], issuedOn: "", dueOn: "",
        ours: { name: said.ourName, number: said.ourNumber, address: said.ourAddress, contact: said.ourContact }, other: { name: said.otherName, number: said.otherNumber, address: said.otherAddress, contact: said.otherContact }, lines: said.lines.map(l => ({ ...l, unitPrice: fromMinor(BigInt(l.unitPrice), said.currency) })) }
      : record ? { ...initial, leaseIds: [] } : by ? { ...fresh(by.entityId, by.customerId), ours: by.ours, other: by.other, ...(by.line && { lines: [by.line], currency: by.currency }) } : fresh("", buyer);
    const schedule: Schedule = plan ? { firstDue: plan.firstDue ?? "", coversFrom: plan.coversFrom ?? "", payDay: String(plan.payDay), cycleMonths: String(plan.cycleMonths), month: plan.nextDue.slice(0, 7), leadDays: String(plan.leadDays), endDate: plan.endDate ?? "", contractId: plan.contractId ?? "" } : { firstDue: "", coversFrom: "", payDay: record?.dueOn ? String(Number(record.dueOn.slice(8))) : "", cycleMonths: "1", month: addDays(today.slice(0, 8) + "01", 31).slice(0, 7), leadDays: "10", endDate: "", contractId: by?.id ?? "" };
    return <Drawer key={"plan" + query.plan + plan?.status + plan?.nextDue} wide title={plan ? "循环账单" : "新建循环账单"} description={said?.otherName} closeHref={at()}>
      {plan && <section><Facts items={[["状态", <Badge key="state">{plan.status}</Badge>], ["下次付款", plan.status === RUNNING ? plan.nextDue : ""], ["下次生成账单", plan.status === RUNNING ? addDays(plan.nextDue, -plan.leadDays) : ""]]}/></section>}
      {plan && <section><h3>已生成的账单</h3><DataTable compact headers={["账单", "付款日", "金额", "状态"]} numeric={[2]} empty="还没有生成账单。" rows={plan.bills.map(b => [<Link key="open" href={"/bills?view=all&open=" + b.id} scroll={false}>{b.number}</Link>, b.dueOn ?? "—", amount(b), <Badge key="state">{billState(b, today)}</Badge>])}/></section>}
      <section>{plan ? <h3>设置</h3> : <p className="muted">到时自动生成账单并通知您。只用来催款和对账，不会记录收入，也不会给租用服务续费。</p>}{!buyers.length && <p className="notice">还没有用户，请先<Link href="/customers?edit=new">添加用户</Link>。</p>}
        {plan && <p className="muted">修改只影响之后生成的账单，已生成的不变。</p>}
        <BusinessForm kind="plan" op="save" id={plan?.id} submitLabel={plan ? "保存修改" : "保存循环账单"} cancelHref={at()}><BillFields initial={start} entities={subjects} customers={buyers} numbers={{}} fixed schedule={schedule} contracts={options} accounts={payAccounts}/></BusinessForm></section>
      {plan && <section><h3>停止或删除</h3>{plan.status === RUNNING ? <ConfirmBusiness kind="plan" op="stop" id={plan.id} label="停止循环" question="停止后不再生成新账单，之后仍可恢复。要停止吗？"/> : <><p className="muted">{plan.status === ENDED ? "已过结束日期，或合同、用户、主体已停用。续签时更新合同到期日，会自动继续；也可以修改上面的结束日期或关联的合同并保存。" : "恢复后从今天之后的付款日继续，中间错过的不补。"}</p>{plan.status !== ENDED && <BusinessForm kind="plan" op="resume" id={plan.id} submitLabel="恢复循环" inline/>}</>}<DeleteRecord kind="plan" id={plan.id} name="这份循环账单"/></section>}
    </Drawer>;
  }
}
