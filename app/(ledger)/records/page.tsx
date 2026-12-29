import { cookies } from "next/headers";
import { FoldAll } from "@/components/fold-all";
import { FOLD_COOKIE } from "@/lib/fold";
import { NotesField } from "@/components/notes-field";
import { Notes } from "@/components/notes";
import Link from "next/link";
import { type ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { DataTable, GroupedTable, type RowGroup } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { Badge, PageHead, Tabs } from "@/components/page";
import { PagedItems } from "@/components/paging";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { bankDefaults, noDetails, pickDetails } from "@/lib/account-details";
import { Facts } from "@/components/business";
import { RegionField } from "@/components/region-field";
import { accountCurrencies, showNumber } from "@/lib/account-currencies";
import { EntityFields } from "./entity-fields";
import { formatMoney, fromMinor } from "@/lib/money";
import { cardExpired, closedCardStatuses, existingTermsCurrency, hasCreditTerms, PETTY_TYPE, recordType, recordTypes, underBank, type RecordType } from "@/lib/records";
import { accountName } from "@/lib/payment";
import { describeReferences, recordReferences } from "@/lib/record-references";
import { balancesOf, drawsOnAccount, owes } from "@/lib/balances";
import { editRecord, saveBalance, saveRecord } from "./actions";
import { SITE_CATEGORIES, siteGroups, UNFILED } from "@/lib/site-categories";
import { AccountFields } from "./account-fields";
import { CardFields } from "./card-fields";
import { CardHandling } from "./card-handling";
import { registeredIn } from "@/lib/jurisdictions";
import { finalRepayment } from "@/lib/card-lifecycle";
import { addDays, todayLocal } from "@/lib/calendar";

type Option = { id: string; label: string };
type Query = Record<string, string | string[] | undefined>;

function Select({name,label,value,options}: {name:string;label:string;value?:string;options:readonly string[] | Option[]}) {
  return <label><span className="required">{label}</span><select name={name} required defaultValue={value ?? ""}>
    <option disabled value="">请选择</option>
    {options.map(option => typeof option === "string" ? <option key={option}>{option}</option> : <option key={option.id} value={option.id}>{option.label}</option>)}
  </select></label>;
}

function ActionFields({tab,id,op}:{tab:RecordType;id?:string;op?:string}) {
  return <><input type="hidden" name="tab" value={tab}/><input type="hidden" name="id" value={id || ""}/>{op && <input type="hidden" name="op" value={op}/>}</>;
}

export default async function Records({searchParams}:{searchParams:Promise<Query>}) {
  await requireUser();
  const query = await searchParams;
  const param = (key: string) => typeof query[key] === "string" ? query[key] : "";
  const tab = recordType(param("tab"));
  const today = todayLocal();
  const handle = tab === "cards" ? param("handle") : "";
  const edit = param("edit") || handle, remove = param("remove"), owner = param("owner"), forOwner = param("for") || owner;
  const selected = remove || edit;
  const showArchived = param("archived") === "1", category = tab === "websites" ? param("category") : "";
  const [entities, websites, accounts, cards, bindings, banks] = await Promise.all([
    db.entity.findMany({include:{profile:{select:{fullName:true,jurisdiction:true,state:true}},_count:{select:{cards:{where:{archived:false}},accounts:{where:{archived:false}}}}},orderBy:[{type:"asc"},{name:"asc"}]}),
    db.website.findMany({include:{_count:{select:{accounts:{where:{archived:false}}}}},orderBy:{name:"asc"}}),
    db.account.findMany({include:{website:true,entity:true},orderBy:{identifier:"asc"}}),
    db.card.findMany({include:{entity:true,replacement:{include:{bank:true}},bank:true},orderBy:[{bank:{name:"asc"}},{name:"asc"}]}),
    db.binding.findMany({include:{account:{include:{website:true}},card:{include:{bank:true}}},orderBy:[{startDate:"desc"},{id:"desc"}]}),
    db.bank.findMany({include:{entities:{select:{id:true,name:true},orderBy:{name:"asc"}}},orderBy:{name:"asc"}}),
  ]);
  const entity = tab === "entities" ? entities.find(x=>x.id===selected) : undefined;
  const website = tab === "websites" ? websites.find(x=>x.id===selected) : undefined;
  const account = tab === "accounts" ? accounts.find(x=>x.id===selected) : undefined;
  const card = tab === "cards" ? cards.find(x=>x.id===selected) : undefined;
  const binding = tab === "bindings" ? bindings.find(x=>x.id===selected) : undefined;
  const bank = tab === "banks" ? banks.find(x=>x.id===selected) : undefined;
  const record = entity || website || account || card || binding || bank;
  const onBanks = tab === "cards" || tab === "banks";
  /** One bank opened on its own, from the list of all of them. */
  const focus = onBanks ? banks.find(x=>x.id===param("bank")) : undefined;
  const into = banks.find(x=>x.id===param("into") && !x.archived) ?? (focus?.archived ? undefined : focus);
  const activeSubjects = entities.filter(x=>!x.archived);
  const soleSubject = activeSubjects.length === 1 ? activeSubjects[0].id : undefined;
  const newOwner = activeSubjects.find(x=>x.id === (forOwner || (into?.entities.length === 1 ? into.entities[0].id : soleSubject)));
  const scope = param("kind") === "other" ? "other" : "bank", newType = scope === "other" ? "微信" : param("kind") === "account" ? "银行账户" : "信用卡";
  const newCard = scope === "other" ? "其他账户" : newType === "银行账户" ? "银行账户" : "银行卡";
  const folded = onBanks && (await cookies()).get(FOLD_COOKIE)?.value === "1";
  const typeLabel = tab === "cards" && !card ? newCard : card && underBank(card.type) ? card.type === "银行账户" ? "银行账户" : "银行卡" : recordTypes[tab];
  const [subs,logs] = card && !remove ? await Promise.all([
    db.recurringItem.findMany({where:{cardId:card.id,status:"有效"},orderBy:{title:"asc"}}),
    db.cardStatusLog.findMany({where:{cardId:card.id},orderBy:{changedAt:"desc"}}),
  ]) : [[],[]];

  /** Keeps the list as the reader left it, whichever record is opened over it. */
  const href = (target: RecordType, changes: Record<string,string> = {}) => "/records?" + new URLSearchParams({
    tab:target, ...(owner && {owner}), ...(showArchived && {archived:"1"}), ...(focus && {bank:focus.id}), ...(category && target === "websites" && {category}), ...changes });
  const listHref = href(tab);
  const accountLabel = (a:typeof accounts[number] | typeof bindings[number]["account"]) => a.website.name + " · " + a.identifier;
  const cardLabel = (c:{name:string;last4:string|null;bank?:{name:string}|null}) => accountName(c) + (c.last4 ? "（" + c.last4 + "）" : "");
  const entityOptions = entities.filter(x=>!x.archived || x.id === account?.entityId).map(x=>({id:x.id,label:x.name}));
  const websiteOptions = websites.filter(x=>!x.archived || x.id === account?.websiteId).map(({id,name,category})=>({id,name,category}));
  const currentCard = new Map(bindings.filter(b=>!b.endDate).map(b=>[b.accountId,b.card]));
  const boundCard = account && currentCard.get(account.id);
  const usable = (keep?: string) => cards.filter(x=>(!x.archived && x.status === "正常") || x.id === keep).map(x=>({id:x.id,label:cardLabel(x)+" · "+x.entity.name}));
  const visible = (x:{archived:boolean}) => x.archived === showArchived;
  const owned = (x:{entityId:string}) => !owner || x.entityId === owner;
  const editLink = (target:RecordType,id:string) => <Link href={href(target,{edit:id})} scroll={false}>编辑</Link>;

  const sites = tab === "accounts" || tab === "websites" || tab === "bindings";
  let list: ReactNode;
  if (tab === "entities") {
    const rows = entities.filter(visible).map(x=>[
      <strong key="name">{x.name}</strong>, x.type, accountCurrencies(x).join("、"), x.type === "公司" ? registeredIn(x.profile) || "—" : "—", `${x._count.cards} 个`, `${x._count.accounts} 个`,
      <span key="actions" className="row-actions">{editLink("entities",x.id)}{x.type === "公司" && <Link href={"/companies?entityId="+x.id}>{x.profile ? "公司档案" : "建立档案"}</Link>}</span>]);
    list = <section className="panel flush"><DataTable headers={["名称","类型","币种","注册地","支付账户","网站账号","操作"]} rows={rows}
      empty={showArchived ? "没有已归档的主体。" : "先添加本人和各家公司，账户和收支都会归到它们名下。"}/></section>;
  } else if (onBanks) {
    const shown = cards.filter(x=>visible(x) && owned(x));
    const uses = (id:string) => bindings.filter(b=>b.cardId===id && !b.endDate).length;
    type Row = typeof cards[number];
    const held = await balancesOf(shown.map(x=>x.id),today);
    /** Where nothing was ever checked, the sum of the records is not yet the balance. */
    const balance = (x:Row):[string,ReactNode] => [owes(x.type) ? "未还金额" : "余额",drawsOnAccount(x) ? <span>计入「{cards.find(c=>c.id===x.drawsOnId)?.name}」</span> : x.type === "借记卡" ? <span>还没有选择扣款的银行账户，点「编辑」补选后计入该账户的余额。</span> : held.get(x.id)?.length ? <Link className="balances" href={href("cards",{balance:x.id})} scroll={false}>{held.get(x.id)!.map(h=>
      <span key={h.currency}><strong>{formatMoney(owes(x.type) ? -h.amount : h.amount,h.currency)} {h.currency}</strong> <small>{h.last ? `${h.last.date} 核对过` : "按记录累计"}{h.waiting.count > 0 && `，${h.waiting.count} 笔待确认未计入`}{h.earlier.count > 0 && `，核对日之前有 ${h.earlier.count} 笔待确认`}{h.late.count > 0 && `，核对后当天又记了 ${h.late.count} 笔，未计入，请重新核对`}{!accountCurrencies(x).includes(h.currency) && "，账户没有这个币种，请点开核对"}</small></span>)}</Link> : null];
    /** One card or account: what it is called, whose it is, and below that only what has been filled in. */
    const item = (x:Row,facts:[string,ReactNode][],empty?:string) => {
      const expired = cardExpired(x,today), paid = uses(x.id), shownFacts = facts.filter(([,value])=>value), money = balance(x);
      return <li key={x.id}>
        <div className="account-head"><div><strong>{x.name}</strong>{x.type !== "银行账户" && <span className="muted">{x.type}</span>}{x.last4 && !x.accountNumber && <span className="muted">尾号 {x.last4}</span>}
          {(x.status !== "正常" || !expired) && <Badge>{x.status}</Badge>}{expired && <Badge>已过期</Badge>}</div>
          <span className="row-actions">{(x.expiresOn || (underBank(x.type) && x.type !== "银行账户")) && !x.archived && !closedCardStatuses.includes(x.status) && <Link href={href("cards",{handle:x.id})} scroll={false}>续期或更换</Link>}{x.type !== "借记卡" && <Link href={href("cards",{balance:x.id})} scroll={false}>余额</Link>}{editLink("cards",x.id)}</span></div>
        <p className="muted">{[focus && x.entity.name,accountCurrencies(x).join("、"),paid && `用于 ${paid} 个网站账号扣款`].filter(Boolean).join(" · ")}</p>
        {x.status === "已更换" && x.replacement && <p className="muted">新卡 {cardLabel(x.replacement)}</p>}
        {money[1] && <Facts items={[money]}/>}
        {shownFacts.length ? <Facts items={shownFacts}/> : empty && <p className="muted">{empty}</p>}</li>;
    };
    const number = (x:Row) => x.accountNumber && showNumber(x.type,x.accountNumber);
    const accountItem = (x:Row) => item(x,[["户名",x.accountHolder],["账号",number(x)],["银行名称",x.bankName],["SWIFT/BIC",x.swift],["路由号码",x.routingNumber],["银行地址",x.bankAddress],["FPS ID",x.fpsId]],"还没有填写户名、SWIFT 和银行地址，点「编辑」补充。");
    const plasticItem = (x:Row) => item(x,[["卡号",number(x)],["到期日期",x.expiresOn],["信用额度",x.creditLimit !== null && formatMoney(x.creditLimit,existingTermsCurrency(x) || x.currency) + " " + (existingTermsCurrency(x) || x.currency)],["账单日",x.statementDay && `每月 ${x.statementDay} 日`],["还款日",x.paymentDay && `每月 ${x.paymentDay} 日`]]);
    const otherItem = (x:Row) => item(x,[["姓名",x.type === PETTY_TYPE && x.accountHolder],["机构",x.issuer],["网络",x.network]]);
    const itemsOf = (rows:Row[]) => <ul className="account-items">{[...rows].sort((a,b)=>Number(a.type !== "银行账户")-Number(b.type !== "银行账户")).map(x=>!underBank(x.type) ? otherItem(x) : x.type === "银行账户" ? accountItem(x) : plasticItem(x))}</ul>;
    const bankPage = (b:typeof banks[number]) => "/records?"+new URLSearchParams({tab:"cards",...(showArchived && {archived:"1"}),bank:b.id});
    /** A bank with what one subject keeps there, or all of it when the bank is opened on its own. */
    const bankPart = (b:typeof banks[number],rows:Row[],subject?:string) => <div className="bank-part" key={b.id}>
      <div className="bank-head"><div><h3>{focus ? b.name : <Link href={bankPage(b)}>{b.name}</Link>}{b.region && <> <small>{b.region}</small></>}{b.archived && <> <Badge>已归档</Badge></>}{!rows.length && <> <small>{showArchived ? "没有已归档的卡或账户" : "还没有卡或账户"}</small></>}</h3>
        {!b.region && !b.archived && <p className="muted">还没有选择所在地区，点「编辑银行」补选。</p>}
        {focus && b.entities.some(e=>!rows.some(x=>x.entityId===e.id)) && rows.length > 0 && <p className="muted">还没有账户的主体：{b.entities.filter(e=>!rows.some(x=>x.entityId===e.id)).map(e=>e.name).join("、")}</p>}
</div>
        <span className="row-actions">{!b.archived && ([["account","添加账户"],["card","添加银行卡"]] as const).map(([kind,text])=><Link key={kind} href={href("cards",{edit:"new",kind,into:b.id,...(subject && {for:subject})})} scroll={false}>{text}</Link>)}<Link href={href("banks",{edit:b.id})} scroll={false}>编辑银行</Link></span></div>
      {b.notes && <Notes>{b.notes}</Notes>}
      {rows.length > 0 && itemsOf(rows)}</div>;
    const subjects = entities.filter(e=>!owner || e.id===owner).map(e=>{
      const own = shown.filter(x=>x.entityId===e.id), loose = own.filter(x=>underBank(x.type) && !banks.some(b=>b.id===x.bankId));
      return {e,own,loose,others:own.filter(x=>!underBank(x.type)),banks:banks.filter(b=>own.some(x=>x.bankId===b.id && underBank(x.type)) || (visible(b) && b.entities.some(o=>o.id===e.id)))};
    }).filter(g=>g.own.length || g.banks.length);
    const unowned = owner ? [] : banks.filter(b=>visible(b) && !b.entities.length && !shown.some(x=>x.bankId===b.id));
    const part = (title:string,rows:Row[]) => rows.length > 0 && <div className="bank-part"><div className="bank-head"><h3>{title}</h3></div>{itemsOf(rows)}</div>;
    if (focus) list = <>
      <p><Link href={"/records?tab=cards"+(showArchived ? "&archived=1" : "")}>返回全部银行与账户</Link></p>
      <section className="panel flush subject">{bankPart(focus,shown.filter(x=>x.bankId===focus.id))}</section></>;
    else list = <>
      <PagedItems unit="个主体" items={subjects.map(g=><details open={!folded} className="panel flush subject" key={g.e.id}>
        <summary><h2>{g.e.name}</h2><span className="muted">{[g.e.type,g.banks.length && `${g.banks.length} 家银行`,`${g.own.length} 个账户或卡`].filter(Boolean).join(" · ")}</span>
          {!g.e.archived && !showArchived && <span className="row-actions"><Link href={href("banks",{edit:"new",for:g.e.id})} scroll={false}>添加银行</Link><Link href={href("cards",{edit:"new",kind:"other",for:g.e.id})} scroll={false}>添加其他账户</Link></span>}</summary>
        {g.banks.map(b=>bankPart(b,g.own.filter(x=>x.bankId===b.id && underBank(x.type)),g.e.archived ? undefined : g.e.id))}
        {part("未归入银行",g.loose)}{part("其他账户",g.others)}</details>)}>
        {unowned.length > 0 && <section className="panel flush subject"><div className="subject-head"><h2>还没有选择主体的银行</h2><span className="muted">点「编辑银行」勾选所属主体</span></div>{unowned.map(b=>bankPart(b,[]))}</section>}</PagedItems>
      {!subjects.length && !unowned.length && <section className="panel flush"><div className="empty"><h2>{showArchived ? "没有已归档的银行或账户" : "还没有银行或账户"}</h2>{!showArchived && "先添加银行，再在它下面添加银行卡和不同币种的账户。微信、支付宝和虚拟货币钱包用「添加其他账户」。"}</div></section>}
    </>;
  } else if (tab === "bindings") {
    list = <section className="panel flush"><DataTable headers={["网站账号","扣款账户","开始日期","结束日期","操作"]} rows={bindings.map(x=>[
      accountLabel(x.account),cardLabel(x.card),x.startDate,x.endDate || <Badge key="now">使用中</Badge>,
      <span key="actions" className="row-actions">{editLink("bindings",x.id)}<Link className="danger-link" href={href("bindings",{remove:x.id})} scroll={false}>删除</Link></span>])}
      empty="还没有扣款绑定。在账号里选择默认扣款账户后，会自动出现在这里。"/></section>;
  } else if (tab === "websites") {
    const shown = siteGroups(websites.filter(visible)).filter(g=>!category || g.name === category).flatMap(g=>g.sites);
    list = <section className="panel flush"><DataTable headers={["网站","分类","网址","账号","操作"]} rows={shown.map(w=>[
      <strong key="name">{w.name}</strong>, w.category || <span key="category" className="muted">{UNFILED}</span>,
      w.url ? <a key="url" href={w.url} target="_blank" rel="noreferrer">{w.url.replace(/^https?:\/\/(www\.)?/,"").replace(/\/$/,"")}</a> : "—", `${w._count.accounts} 个`,
      <span key="actions" className="row-actions">{!w.archived && <Link href={href("accounts",{edit:"new",site:w.id})} scroll={false}>添加账号</Link>}{editLink("websites",w.id)}</span>])}
      empty={showArchived ? "没有已归档的网站。" : category ? "这个分类下没有网站。" : "把常用的平台、供应商和机构记在这里，按分类查看，记账时可以直接选择。"}/></section>;
  } else {
    const shown = accounts.filter(x=>visible(x) && owned(x));
    const groups: RowGroup[] = websites.filter(w=>shown.some(a=>a.websiteId===w.id)).map(w=>({
      id:w.id, title:<><strong>{w.name}</strong>{w.category && <> <small style={{display:"inline"}}>{w.category}</small></>}{w.url && <> <a href={w.url} target="_blank" rel="noreferrer"><small style={{display:"inline"}}>{w.url.replace(/^https?:\/\//,"")}</small></a></>}</>,
      aside:<span className="row-actions">{!w.archived && <Link href={href("accounts",{edit:"new",site:w.id})} scroll={false}>添加账号</Link>}<Link href={href("websites",{edit:w.id})} scroll={false}>编辑网站</Link></span>,
      rows:shown.filter(a=>a.websiteId===w.id).map(a=>{
        const pays = currentCard.get(a.id);
        return {id:a.id,cells:[a.identifier,a.entity.name,
          <span key="card">{pays ? <>{cardLabel(pays)}{(pays.archived || pays.status !== "正常") && <> <Badge>{pays.archived ? "已归档" : pays.status}</Badge></>}</> : <span className="muted">未设置</span>}</span>,
          <Badge key="status">{a.status}</Badge>,editLink("accounts",a.id)]};
      }),
    }));
    list = <section className="panel flush">{groups.length ? <GroupedTable headers={["登录账号","所属主体","默认扣款账户","状态","操作"]} groups={groups}/>
      : <div className="empty"><h2>{showArchived ? "没有已归档的账号" : "还没有网站账号"}</h2>{!showArchived && "把云服务、广告、电商等平台的登录账号记在这里，记账时会自动带出主体和扣款账户。"}</div>}</section>;
  }

  const recordName = entity?.name || website?.name || bank?.name || (account && accountLabel(account)) || (card && cardLabel(card))
    || (binding && (accountLabel(binding.account) + " → " + cardLabel(binding.card)));
  const references = remove && record ? describeReferences(await recordReferences(db,tab,record.id)) : "";
  const currentBindings = card ? bindings.filter(x=>x.cardId===card.id && !x.endDate) : [];
  const cardUnit = card && existingTermsCurrency(card);
  const heading = sites ? { title:"网站与账号", description:"常用的平台、供应商和机构，以及登录账号、归属和默认扣款账户。" }
    : onBanks ? { title:"银行与账户", description:"每个主体的银行账户、银行卡，以及微信、支付宝和虚拟货币钱包。点主体名称可以单独收起，「全部折叠」一次收起所有主体。" }
    : { title:"个人与公司", description:"收支归属的主体，也就是本人和各家公司。" };
  const alert = param("error") && <p className="notice" role="alert">{param("error")}</p>;

  return <>
    <PageHead {...heading}>
      {tab === "accounts" || tab === "websites" ? <><Link className="btn secondary" href={href("websites",{edit:"new"})} scroll={false}>添加网站</Link><Link className="btn" href={href("accounts",{edit:"new"})} scroll={false}>添加账号</Link></>
        : onBanks ? <>{!focus && <FoldAll folded={folded} target="details.subject"/>}{!focus && <Link className="btn secondary" href={href("cards",{edit:"new",kind:"other"})} scroll={false}>添加其他账户</Link>}<Link className="btn" href={href("banks",{edit:"new"})} scroll={false}>添加银行</Link></>
        : <Link className="btn" href={href(tab,{edit:"new"})} scroll={false}>添加{recordTypes[tab]}</Link>}
    </PageHead>
    {sites && <Tabs label="网站与账号" links={[{href:"/records?tab=websites",text:"网站",active:tab==="websites"},{href:"/records?tab=accounts",text:"账号列表",active:tab==="accounts"},{href:"/records?tab=bindings",text:"扣款绑定历史",active:tab==="bindings"}]}/>}
    {tab === "entities" && <Tabs label="个人与公司" links={[{href:"/records?tab=entities",text:"全部主体",active:true},{href:"/companies",text:"公司档案",active:false}]}/>}
    {param("notice") && <p className="notice" role="status">{param("notice")}</p>}
    {!selected && alert}
    {tab !== "bindings" && <div className="toolbar">
      <div className="chips">{tab === "websites" ? [{name:"",count:websites.filter(visible).length},...siteGroups(websites.filter(visible)).map(g=>({name:g.name,count:g.sites.length}))].map(g=>
        <Link key={g.name} href={"/records?"+new URLSearchParams({tab,...(g.name && {category:g.name}),...(showArchived && {archived:"1"})})} aria-current={category===g.name}>{g.name || "全部分类"} {g.count}</Link>) : tab !== "entities" && [{id:"",name:"全部主体"},...entities.filter(x=>!x.archived && (!onBanks || x.id === owner || cards.some(c=>c.entityId===x.id) || banks.some(b=>b.entities.some(e=>e.id===x.id))))].map(x=>
        <Link key={x.id} href={"/records?"+new URLSearchParams({tab,...(x.id && {owner:x.id}),...(showArchived && {archived:"1"})})} aria-current={owner===x.id}>{x.name}</Link>)}</div>
      <Link href={"/records?"+new URLSearchParams({tab,...(owner && {owner}),...(!showArchived && {archived:"1"})})}>{showArchived ? "返回使用中" : "查看已归档"}</Link>
    </div>}
    {list}

    {selected && selected !== "new" && !record && <Drawer title="找不到这条记录" closeHref={listHref}><p>它可能已被删除，请返回列表核对。</p></Drawer>}
    {remove && record && <Drawer key={"remove"+record.id} title={"删除" + typeLabel} description={recordName} closeHref={listHref}>
      {alert}
      {references ? <>
        <p>此记录关联{references}，需保留历史，不能删除。</p>
        {"archived" in record && !record.archived && <p>如果不再使用，可以归档。归档后不会出现在录入选项里，历史记录仍然完整。</p>}
        {binding?.endDate && <p>绑定已于 {binding.endDate} 结束。</p>}
        <div className="form-foot">
          {(("archived" in record && !record.archived) || (binding && !binding.endDate)) && <form action={editRecord}>
            <ActionFields tab={tab} id={record.id} op={binding ? "end" : "archive"}/><button>{binding ? "结束绑定" : "归档"}</button></form>}
          <Link className="btn secondary" href={listHref} scroll={false}>返回列表</Link></div>
      </> : <form action={editRecord}>
        <p>确认永久删除？删除后无法恢复。</p>
        <ActionFields tab={tab} id={record.id} op="delete"/>
        <input type="hidden" name="archived" value={showArchived ? "1" : "0"}/>
        <div className="form-foot"><button className="danger" name="confirm" value="delete">确认删除</button>
          <Link className="btn secondary" href={listHref} scroll={false}>取消</Link></div>
      </form>}
    </Drawer>}
    {tab === "cards" && param("balance") && !selected && <BalanceDrawer/>}
    {handle && !remove && card && <Drawer key={"handle"+card.id} title="续期、更换或销毁" description={recordName} closeHref={listHref}>
      {["已更换","已销毁"].includes(card.status) ? <p>这张卡已标为{card.status}。<Link href={href("cards",{edit:card.id})} scroll={false}>查看记录</Link></p>
        : <CardHandling id={card.id} name={card.name} expiresOn={card.expiresOn} today={today} cancelHref={listHref} finalRepayment={finalRepayment(card,today)}
          uses={[...currentBindings.map(x=>accountLabel(x.account)),...subs.map(x=>x.type+"："+x.title)]} others={usable().filter(x=>x.id!==card.id)}/>}
    </Drawer>}
    {!remove && !handle && (edit==="new" || record) && <Drawer key={[tab,edit,param("kind"),into?.id,forOwner].join()} title={(record ? "编辑" : "添加") + typeLabel} description={record ? recordName : tab === "cards" && scope === "bank" ? into?.name : undefined} closeHref={listHref}>
      {alert}
      {card && (card.status !== "正常" || card.archived) && <section>
        <h3>更换扣款账户</h3>
        {card.replacement && <p>已替换为 {cardLabel(card.replacement)}</p>}
        {currentBindings.length + subs.length ? <>
          <p className="muted">此账户{card.archived ? "已归档" : `状态为${card.status}`}，仍有 {currentBindings.length} 个账号和 {subs.length} 个周期付款在用。</p>
          <ul>{currentBindings.map(x=><li key={x.id}>{accountLabel(x.account)}</li>)}{subs.map(x=><li key={x.id}>{x.type}：{x.title}</li>)}</ul>
          <form action={editRecord}><ActionFields tab={tab} id={card.id} op="replace"/><div className="grid" style={{alignItems:"end"}}>
            <Select label="改用" name="newId" options={usable().filter(x=>x.id!==card.id)}/>
            <button type="submit">全部更换</button></div>
          </form></> : <p className="muted">没有账号或周期付款在使用它。</p>}
      </section>}
      <section>
        <ActionForm action={saveRecord} submitLabel={record ? "保存修改" : "添加" + typeLabel} cancelHref={listHref}>
          <ActionFields tab={tab} id={record?.id}/>
          {showArchived && <input type="hidden" name="archived" value="1"/>}
          {focus && <input type="hidden" name="focusBank" value={focus.id}/>}
          {tab === "banks" && <div className="grid">
            <label className="wide"><span className="required">银行名称</span><input name="name" required maxLength={100} defaultValue={bank?.name} placeholder="例如 汇丰银行"/>{!bank && <small>保存后即可在它下面添加银行卡和账户。</small>}</label>
            <RegionField name="region" initial={bank?.region}/>
            <fieldset className="wide"><legend className="required">所属主体（可多选）</legend>
              <div className="actions currency-choices">{entities.filter(x=>!x.archived || bank?.entities.some(e=>e.id===x.id)).map(x=><label key={x.id}><input type="checkbox" name="entityIds" value={x.id}
                defaultChecked={bank ? bank.entities.some(e=>e.id===x.id) : x.id === (forOwner || soleSubject)}/>{x.name}</label>)}</div>
              <small>{entities.length ? "勾选后，这家银行会显示在对应主体下。已有银行卡或账户的主体会自动保留。" : <>还没有主体，请先<Link href="/records?tab=entities&edit=new">添加主体</Link>。</>}</small></fieldset>
            <NotesField initial={bank?.notes} placeholder={"客服电话: 1234 5678\n网银网址: https://example.com"}/>
          </div>}
          {tab === "entities" && <EntityFields initial={{name:entity?.name ?? "",type:entity?.type || (param("type") === "company" ? "公司" : ""),jurisdiction:entity?.profile?.jurisdiction ?? "",state:entity?.profile?.state ?? "",
            currencies:{currency:entity?.currency || "CNY",extras:entity ? accountCurrencies(entity).slice(1) : []},notes:entity?.notes ?? ""}}/>}
          {tab === "websites" && <div className="grid">
            <label className="wide"><span className="required">网站名称</span><input name="name" required defaultValue={website?.name} placeholder="例如 阿里云"/></label>
            <label className="wide">分类<input name="category" list="site-categories" maxLength={40} defaultValue={website ? website.category : category === UNFILED ? "" : category} placeholder="选择或输入新分类"/>
              <datalist id="site-categories">{[...new Set([...SITE_CATEGORIES,...websites.flatMap(w=>w.category || [])])].map(c=><option key={c} value={c}/>)}</datalist><small>没有合适的可以直接输入新名称，保存后就会出现在分类里。</small></label>
            <label className="wide">网址<input name="url" type="url" placeholder="https://" defaultValue={website?.url}/></label>
            <NotesField initial={website?.notes}/>
          </div>}
          {tab === "accounts" && <AccountFields websites={websiteOptions} entities={entityOptions} cards={usable(boundCard?.id)} initial={{
            websiteId:account?.websiteId || websiteOptions.find(w=>w.id===param("site"))?.id || "", identifier:account?.identifier || "",
            entityId:account?.entityId || (!account && entityOptions.find(e=>e.id===owner)?.id) || "", cardId:boundCard?.id || "", status:account?.status || "正常", notes:account?.notes || "" }}/>}
          {tab === "cards" && <CardFields editing={Boolean(card)} scope={card ? null : scope} banks={banks.filter(x=>!x.archived || x.id === card?.bankId).map(({id,name,region})=>({id,name,region}))} initialBankId={card ? card.bankId ?? "" : into?.id ?? ""} initialEntityId={card?.entityId || newOwner?.id || ""}
            entities={entities.filter(x=>!x.archived || x.id === card?.entityId).map(({id,name,type,currency,profile})=>({id,name,currency,holder:profile?.fullName || name,type,jurisdiction:profile?.jurisdiction ?? ""}))} details={card ? pickDetails(card) : noDetails} bankDefaults={bankDefaults([...cards].sort((a,b)=>Number(a.archived)-Number(b.archived) || (a.id < b.id ? 1 : -1)))}
            initialType={card?.type || newType} initialCurrency={card?.currency || newOwner?.currency || "CNY"}
            name={card?.name ?? ""} issuer={card?.issuer ?? ""} last4={card?.last4 ?? ""} accountNumber={card?.accountNumber ?? ""} extraCurrencies={card ? accountCurrencies(card).slice(1) : []} expiresOn={card?.expiresOn ?? ""} status={card?.status || "正常"} notes={card?.notes ?? ""}
            fixedTermsCurrency={cardUnit ?? null} historicalTerms={card ? hasCreditTerms(card) : false}
            creditLimit={card && card.creditLimit !== null ? fromMinor(card.creditLimit,cardUnit || card.currency) : ""}
            annualFee={card && card.annualFee !== null ? fromMinor(card.annualFee,cardUnit || card.currency) : ""}
            statementDay={card?.statementDay ?? null} paymentDay={card?.paymentDay ?? null} annualFeeDate={card?.annualFeeDate ?? null} drawsOnId={card?.drawsOnId ?? ""} accounts={cards.filter(x=>x.type === "银行账户" && (!x.archived || x.id === card?.drawsOnId)).map(x=>({id:x.id,label:x.name+(x.last4 ? "（"+x.last4+"）" : ""),bankId:x.bankId,entityId:x.entityId}))} network={card?.network ?? ""} address={card?.address ?? ""}/>}
          {tab === "bindings" && <div className="grid">
            <Select label="网站账号" name="accountId" options={accounts.filter(x=>!x.archived || x.id===binding?.accountId).map(x=>({id:x.id,label:accountLabel(x)}))} value={binding?.accountId}/>
            <Select label="扣款账户" name="cardId" options={usable(binding?.cardId)} value={binding?.cardId}/>
            <label><span className="required">开始日期</span><input name="startDate" type="date" required defaultValue={binding?.startDate || today}/></label>
            <label>结束日期<input name="endDate" type="date" defaultValue={binding?.endDate ?? ""}/><small>留空表示仍在使用。</small></label>
          </div>}
        </ActionForm>
      </section>
      {logs.length > 0 && <section><h3>状态变更记录</h3>
        <DataTable headers={["时间","变更","原因"]} rows={logs.map(x=>[x.effectiveOn || x.changedAt.toLocaleString("zh-CN",{timeZone:process.env.TZ || "Asia/Shanghai"}), x.newExpiresOn ? `有效期 ${x.oldExpiresOn || "未填"} → ${x.newExpiresOn}` : x.oldStatus + " → " + x.newStatus,x.reason || "—"])}/>
      </section>}
      {record && <section><h3>{"archived" in record ? "归档或删除" : "结束或删除"}</h3>
        <p className="muted">{"archived" in record ? "不再使用时建议归档，历史记录会完整保留。" : "结束绑定后，历史记录会完整保留。"}</p>
        <div className="actions">{("archived" in record || (binding && !binding.endDate)) && <form action={editRecord}>
          <ActionFields tab={tab} id={record.id} op={"archived" in record ? record.archived ? "restore" : "archive" : "end"}/>
          <button className="secondary">{"archived" in record ? record.archived ? "恢复使用" : "归档" : "结束绑定"}</button>
        </form>}
        <Link className="danger-link" href={href(tab,{remove:record.id})} scroll={false}>删除</Link></div>
      </section>}
    </Drawer>}
  </>;

  async function BalanceDrawer() {
    const x = cards.find(c=>c.id===param("balance"));
    if (!x) return <Drawer title="找不到这个账户" closeHref={listHref}><p>它可能已被删除，请返回列表核对。</p></Drawer>;
    if (x.type === "借记卡") return <Drawer title={cardLabel(x)} closeHref={listHref}><p>{x.drawsOnId ? <>这张卡的收支计入所属银行账户。<Link href={href("cards",{balance:x.drawsOnId})} scroll={false}>查看账户余额</Link></> : <>还没有选择扣款的银行账户。<Link href={href("cards",{edit:x.id})} scroll={false}>补选</Link></>}</p></Drawer>;
    const held = (await balancesOf([x.id],today)).get(x.id)!, all = [...new Set([...accountCurrencies(x),...held.map(h=>h.currency)])];
    const currency = all.find(c=>c===param("currency")) ?? held[0]?.currency ?? x.currency, now = held.find(h=>h.currency===currency), debt = owes(x.type), word = debt ? "未还金额" : "余额";
    const show = (n:bigint) => formatMoney(debt ? -n : n,currency), signed = (n:bigint) => (n > 0n ? "+" : "") + formatMoney(n,currency);
    return <Drawer key={"balance"+x.id+currency+now?.history.length} wide title={`${cardLabel(x)} ${word}`} description={x.entity.name} closeHref={listHref}>
      {alert}
      {all.length > 1 && <Tabs label="币种" links={all.map(c=>({href:href("cards",{balance:x.id,currency:c}),text:c,active:c===currency}))}/>}
      <section><Facts items={[[`当前${word}`,<strong key="now">{show(now?.amount ?? 0n)} {currency}</strong>],["计算方式",now?.last ? `${now.last.date} 核对的 ${show(now.last.amount)}，加上之后的收支和转账` : "还没有核对过，从 0 开始累计所有收支和转账"],
          ["待确认",now?.waiting.count ? `${now.waiting.count} 笔，合计 ${signed(now.waiting.amount)} ${currency}，确认后才计入` : ""]]}/>
        {now && now.earlier.count > 0 && <p className="notice" style={{marginTop:14}}>核对日 {now.last!.date} 及之前还有 {now.earlier.count} 笔待确认，合计 {signed(now.earlier.amount)} {currency}。如果核对时银行已经扣款或到账，直接确认即可；如果还没有，确认时请把日期改为实际日期，否则不会计入余额。</p>}
        {now && now.late.count > 0 && <p className="notice" style={{marginTop:14}}>{now.last!.date} 核对之后，当天又记了 {now.late.count} 笔，合计 {signed(now.late.amount)} {currency}，没有计入余额。请按当天结束时的实际{word}重新核对。</p>}
        {now && !accountCurrencies(x).includes(currency) && <p className="notice" style={{marginTop:14}}>这个账户没有选择 {currency}，但有以 {currency} 入账的记录，可能来自关联的借记卡。如果银行实际从其他币种扣款，请把那些记录的入账金额改为实际扣款的币种；如果账户确实有 {currency}，请在「编辑」里加上。</p>}</section>
      <section><h3>核对{word}</h3><p className="muted">填写银行或平台显示的实际{word}，例如月结单的期末余额。之后从这个数继续计算，并显示与记录相差多少。当天可能还有收支，建议填昨天或更早的数。</p>
        <ActionForm action={saveBalance} submitLabel="保存" inline><input type="hidden" name="id" value={x.id}/><input type="hidden" name="currency" value={currency}/>{focus && <input type="hidden" name="bank" value={focus.id}/>}
          <div className="grid"><label><span className="required">日期（当天结束时）</span><input type="date" name="date" required max={today} defaultValue={addDays(today,-1)}/></label>
            <label><span className="required">实际{word}（{currency}）</span><input name="amount" required inputMode="decimal" autoComplete="off" placeholder="例如 1200.00"/></label>
            <label>备注<input name="notes" maxLength={300} placeholder="例如 11 月月结单"/></label></div></ActionForm>
        {now && now.history.length > 0 && <div style={{marginTop:14}}><DataTable compact headers={["日期",`实际${word}`,"按记录应为","相差","备注","操作"]} numeric={[1,2,3]} rows={now.history.map(h=>[h.date,show(h.amount),h.first ? "—" : show(h.recorded),h.first ? "起点" : h.difference === 0n ? "一致" : `实际${(h.difference > 0n) !== debt ? "多" : "少"} ${formatMoney(h.difference < 0n ? -h.difference : h.difference,currency)}`,h.notes || "—",
          <ActionForm key="delete" action={saveBalance} submitLabel="删除" inline quiet><input type="hidden" name="op" value="delete"/><input type="hidden" name="id" value={x.id}/><input type="hidden" name="check" value={h.id}/><input type="hidden" name="currency" value={currency}/>{focus && <input type="hidden" name="bank" value={focus.id}/>}</ActionForm>])}/></div>}</section>
      <section><h3>{now?.last ? `${now.last.date} 之后的变动` : "全部变动"}</h3>
        <DataTable headers={["日期","内容","变动",word]} numeric={[2,3]} empty="没有收支或转账。" rows={(now?.since ?? []).map(m=>[m.date,<Link key="open" href={m.href}>{m.what}</Link>,signed(m.amount),show(m.balance)])}/></section>
    </Drawer>;
  }
}
