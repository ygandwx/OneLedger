import Link from "next/link";
import type { ReactNode } from "react";
import { ActionForm } from "@/components/action-form";
import { DataTable, GroupedTable, type RowGroup } from "@/components/data-table";
import { Drawer } from "@/components/drawer";
import { Badge, PageHead, Tabs } from "@/components/page";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { accountCurrencies } from "@/lib/account-currencies";
import { EntityCurrencies } from "./entity-currencies";
import { fromMinor } from "@/lib/money";
import { cardExpired, cardGroups, closedCardStatuses, existingTermsCurrency, hasCreditTerms, recordType, recordTypes, type RecordType } from "@/lib/records";
import { describeReferences, recordReferences } from "@/lib/record-references";
import { editRecord, saveRecord } from "./actions";
import { AccountFields } from "./account-fields";
import { CardFields } from "./card-fields";
import { CardHandling } from "./card-handling";
import { finalRepayment } from "@/lib/card-lifecycle";
import { todayLocal } from "@/lib/calendar";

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
  const edit = param("edit") || handle, remove = param("remove"), owner = param("owner");
  const selected = remove || edit;
  const showArchived = param("archived") === "1";
  const [entities, websites, accounts, cards, bindings] = await Promise.all([
    db.entity.findMany({include:{profile:{select:{jurisdiction:true}},_count:{select:{cards:{where:{archived:false}},accounts:{where:{archived:false}}}}},orderBy:[{type:"asc"},{name:"asc"}]}),
    db.website.findMany({orderBy:{name:"asc"}}),
    db.account.findMany({include:{website:true,entity:true},orderBy:{identifier:"asc"}}),
    db.card.findMany({include:{entity:true,replacement:true},orderBy:{name:"asc"}}),
    db.binding.findMany({include:{account:{include:{website:true}},card:true},orderBy:[{startDate:"desc"},{id:"desc"}]}),
  ]);
  const entity = tab === "entities" ? entities.find(x=>x.id===selected) : undefined;
  const website = tab === "websites" ? websites.find(x=>x.id===selected) : undefined;
  const account = tab === "accounts" ? accounts.find(x=>x.id===selected) : undefined;
  const card = tab === "cards" ? cards.find(x=>x.id===selected) : undefined;
  const binding = tab === "bindings" ? bindings.find(x=>x.id===selected) : undefined;
  const record = entity || website || account || card || binding;
  const [subs,logs] = card && !remove ? await Promise.all([
    db.recurringItem.findMany({where:{cardId:card.id,status:"有效"},orderBy:{title:"asc"}}),
    db.cardStatusLog.findMany({where:{cardId:card.id},orderBy:{changedAt:"desc"}}),
  ]) : [[],[]];

  /** Keeps the list as the reader left it, whichever record is opened over it. */
  const href = (target: RecordType, changes: Record<string,string> = {}) => "/records?" + new URLSearchParams({
    tab:target, ...(owner && {owner}), ...(showArchived && {archived:"1"}), ...changes });
  const listHref = href(tab);
  const accountLabel = (a:typeof accounts[number] | typeof bindings[number]["account"]) => a.website.name + " · " + a.identifier;
  const cardLabel = (c:{name:string;last4:string|null}) => c.name + (c.last4 ? "（" + c.last4 + "）" : "");
  const entityOptions = entities.filter(x=>!x.archived || x.id === account?.entityId).map(x=>({id:x.id,label:x.name}));
  const websiteOptions = websites.filter(x=>!x.archived || x.id === account?.websiteId).map(x=>({id:x.id,label:x.name}));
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
      <strong key="name">{x.name}</strong>, x.type, accountCurrencies(x).join("、"), x.type === "公司" ? x.profile?.jurisdiction || "—" : "—", `${x._count.cards} 个`, `${x._count.accounts} 个`,
      <span key="actions" className="row-actions">{editLink("entities",x.id)}{x.type === "公司" && <Link href={"/companies?entityId="+x.id}>{x.profile ? "公司档案" : "建立档案"}</Link>}</span>]);
    list = <section className="panel flush"><DataTable headers={["名称","类型","币种","注册地","支付账户","网站账号","操作"]} rows={rows}
      empty={showArchived ? "没有已归档的主体。" : "先添加本人和各家公司，账户和收支都会归到它们名下。"}/></section>;
  } else if (tab === "cards") {
    const shown = cards.filter(x=>visible(x) && owned(x));
    const uses = (id:string) => bindings.filter(b=>b.cardId===id && !b.endDate).length;
    const groups: RowGroup[] = cardGroups.flatMap(g => {
      const rows = shown.filter(x=>g.types.includes(x.type));
      return rows.length ? [{ id:g.name, title:<strong>{g.name}</strong>, aside:<small>{rows.length} 个</small>, rows:rows.map(x=>({id:x.id,cells:[
        <span key="name">{x.name}{(x.issuer || x.network) && <small>{[x.issuer,x.network].filter(Boolean).join(" · ")}</small>}</span>,
        x.type, x.last4 || "—", x.entity.name, accountCurrencies(x).join("、"), uses(x.id) ? `${uses(x.id)} 个账号` : "—",
        <span key="status">{!(x.status === "正常" && cardExpired(x,today)) && <Badge>{x.status}</Badge>}{cardExpired(x,today) && <> <Badge>已过期</Badge></>}{x.status === "已更换" && x.replacement && <small>新卡 {cardLabel(x.replacement)}</small>}</span>,
        <span key="actions" className="row-actions">{editLink("cards",x.id)}{(x.expiresOn || g.name === "银行卡") && !x.archived && !closedCardStatuses.includes(x.status) && <Link href={href("cards",{handle:x.id})} scroll={false}>续期或更换</Link>}</span>]})) }] : [];
    });
    list = <section className="panel flush">{groups.length ? <GroupedTable headers={["账户名称","类型","尾号","所属主体","币种","用于扣款","状态","操作"]} groups={groups}/>
      : <div className="empty"><h2>{showArchived ? "没有已归档的支付账户" : "还没有支付账户"}</h2>{!showArchived && "添加银行卡、公司账户、微信或支付宝后，就能记录每笔钱从哪里出、到哪里去。"}</div>}</section>;
  } else if (tab === "bindings") {
    list = <section className="panel flush"><DataTable headers={["网站账号","扣款账户","开始日期","结束日期","操作"]} rows={bindings.map(x=>[
      accountLabel(x.account),cardLabel(x.card),x.startDate,x.endDate || <Badge key="now">使用中</Badge>,
      <span key="actions" className="row-actions">{editLink("bindings",x.id)}<Link className="danger-link" href={href("bindings",{remove:x.id})} scroll={false}>删除</Link></span>])}
      empty="还没有扣款绑定。在账号里选择默认扣款账户后，会自动出现在这里。"/></section>;
  } else {
    const shown = accounts.filter(x=>visible(x) && owned(x));
    const groups: RowGroup[] = websites.filter(w=>(visible(w) && !owner) || shown.some(a=>a.websiteId===w.id))
      .sort((a,b)=>Number(shown.some(x=>x.websiteId===b.id)) - Number(shown.some(x=>x.websiteId===a.id))).map(w=>({
      id:w.id, title:<><strong>{w.name}</strong>{w.url && <> <a href={w.url} target="_blank" rel="noreferrer"><small style={{display:"inline"}}>{w.url.replace(/^https?:\/\//,"")}</small></a></>}</>,
      aside:<span className="row-actions">{!w.archived && <Link href={href("accounts",{edit:"new",site:w.id})} scroll={false}>添加账号</Link>}<Link href={href("websites",{edit:w.id})} scroll={false}>编辑网站</Link></span>,
      empty:"还没有账号",
      rows:shown.filter(a=>a.websiteId===w.id).map(a=>{
        const pays = currentCard.get(a.id);
        return {id:a.id,cells:[a.identifier,a.entity.name,
          <span key="card">{pays ? <>{cardLabel(pays)}{(pays.archived || pays.status !== "正常") && <> <Badge>{pays.archived ? "已归档" : pays.status}</Badge></>}</> : <span className="muted">未设置</span>}</span>,
          <Badge key="status">{a.status}</Badge>,editLink("accounts",a.id)]};
      }),
    }));
    list = <section className="panel flush">{groups.length ? <GroupedTable headers={["登录账号","所属主体","默认扣款账户","状态","操作"]} groups={groups}/>
      : <div className="empty"><h2>{showArchived ? "没有已归档的网站或账号" : "还没有网站账号"}</h2>{!showArchived && "把云服务、广告、电商等平台的登录账号记在这里，记账时会自动带出主体和扣款账户。"}</div>}</section>;
  }

  const recordName = entity?.name || website?.name || (account && accountLabel(account)) || (card && cardLabel(card))
    || (binding && (accountLabel(binding.account) + " → " + cardLabel(binding.card)));
  const references = remove && record ? describeReferences(await recordReferences(db,tab,record.id)) : "";
  const currentBindings = card ? bindings.filter(x=>x.cardId===card.id && !x.endDate) : [];
  const cardUnit = card && existingTermsCurrency(card);
  const heading = sites ? { title:"网站与账号", description:"各平台的登录账号、归属和默认扣款账户。" }
    : tab === "cards" ? { title:"支付账户", description:"银行卡、公司账户、微信、支付宝和虚拟货币钱包。" }
    : { title:"个人与公司", description:"收支归属的主体，也就是本人和各家公司。" };
  const alert = param("error") && <p className="notice" role="alert">{param("error")}</p>;

  return <>
    <PageHead {...heading}>
      {tab === "accounts" || tab === "websites" ? <><Link className="btn secondary" href={href("websites",{edit:"new"})} scroll={false}>添加网站</Link><Link className="btn" href={href("accounts",{edit:"new"})} scroll={false}>添加账号</Link></>
        : <Link className="btn" href={href(tab,{edit:"new"})} scroll={false}>添加{recordTypes[tab]}</Link>}
    </PageHead>
    {sites && <Tabs label="网站与账号" links={[{href:"/records?tab=accounts",text:"账号列表",active:tab!=="bindings"},{href:"/records?tab=bindings",text:"扣款绑定历史",active:tab==="bindings"}]}/>}
    {tab === "entities" && <Tabs label="个人与公司" links={[{href:"/records?tab=entities",text:"全部主体",active:true},{href:"/companies",text:"公司档案",active:false}]}/>}
    {param("notice") && <p className="notice" role="status">{param("notice")}</p>}
    {!selected && alert}
    {tab !== "bindings" && <div className="toolbar">
      <div className="chips">{tab !== "entities" && [{id:"",name:"全部主体"},...entities.filter(x=>!x.archived)].map(x=>
        <Link key={x.id} href={"/records?"+new URLSearchParams({tab,...(x.id && {owner:x.id}),...(showArchived && {archived:"1"})})} aria-current={owner===x.id}>{x.name}</Link>)}</div>
      <Link href={"/records?"+new URLSearchParams({tab,...(owner && {owner}),...(!showArchived && {archived:"1"})})}>{showArchived ? "返回使用中" : "查看已归档"}</Link>
    </div>}
    {list}

    {selected && selected !== "new" && !record && <Drawer title="找不到这条记录" closeHref={listHref}><p>它可能已被删除，请返回列表核对。</p></Drawer>}
    {remove && record && <Drawer key={"remove"+record.id} title={"删除" + recordTypes[tab]} description={recordName} closeHref={listHref}>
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
    {handle && !remove && card && <Drawer key={"handle"+card.id} title="续期、更换或销毁" description={recordName} closeHref={listHref}>
      {["已更换","已销毁"].includes(card.status) ? <p>这张卡已标为{card.status}。<Link href={href("cards",{edit:card.id})} scroll={false}>查看记录</Link></p>
        : <CardHandling id={card.id} name={card.name} expiresOn={card.expiresOn} today={today} cancelHref={listHref} finalRepayment={finalRepayment(card,today)}
          uses={[...currentBindings.map(x=>accountLabel(x.account)),...subs.map(x=>x.type+"："+x.title)]} others={usable().filter(x=>x.id!==card.id)}/>}
    </Drawer>}
    {!remove && !handle && (edit==="new" || record) && <Drawer key={tab+edit} title={(record ? "编辑" : "添加") + recordTypes[tab]} description={record && recordName} closeHref={listHref}>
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
        <ActionForm action={saveRecord} submitLabel={record ? "保存修改" : "添加" + recordTypes[tab]} cancelHref={listHref}>
          <ActionFields tab={tab} id={record?.id}/>
          {showArchived && <input type="hidden" name="archived" value="1"/>}
          {tab === "entities" && <div className="grid">
            <label className="wide"><span className="required">名称</span><input name="name" required defaultValue={entity?.name} placeholder="例如 本人，或公司简称"/></label>
            <Select label="类型" name="type" options={["个人","公司"]} value={entity?.type || (param("type") === "company" ? "公司" : "")}/>
            <EntityCurrencies initial={{currency:entity?.currency || "CNY",extras:entity ? accountCurrencies(entity).slice(1) : []}}/>
            <label className="wide">备注<textarea name="notes" defaultValue={entity?.notes}/></label>
          </div>}
          {tab === "websites" && <div className="grid">
            <label className="wide"><span className="required">网站名称</span><input name="name" required defaultValue={website?.name} placeholder="例如 阿里云"/></label>
            <label className="wide">网址<input name="url" type="url" placeholder="https://" defaultValue={website?.url}/></label>
            <label className="wide">备注<textarea name="notes" defaultValue={website?.notes}/></label>
          </div>}
          {tab === "accounts" && <AccountFields websites={websiteOptions} entities={entityOptions} cards={usable(boundCard?.id)} initial={{
            websiteId:account?.websiteId || websiteOptions.find(w=>w.id===param("site"))?.id || "", identifier:account?.identifier || "",
            entityId:account?.entityId || (!account && entityOptions.find(e=>e.id===owner)?.id) || "", cardId:boundCard?.id || "", status:account?.status || "正常", notes:account?.notes || "" }}/>}
          {tab === "cards" && <CardFields editing={Boolean(card)} initialEntityId={card?.entityId || entities.find(x=>x.id===owner && !x.archived)?.id || ""}
            entities={entities.filter(x=>!x.archived || x.id === card?.entityId).map(({id,name,currency})=>({id,name,currency}))}
            initialType={card?.type || "信用卡"} initialCurrency={card?.currency || entities.find(x=>x.id===owner)?.currency || "CNY"}
            name={card?.name ?? ""} issuer={card?.issuer ?? ""} last4={card?.last4 ?? ""} accountNumber={card?.accountNumber ?? ""} extraCurrencies={card ? accountCurrencies(card).slice(1) : []} expiresOn={card?.expiresOn ?? ""} status={card?.status || "正常"} notes={card?.notes ?? ""}
            fixedTermsCurrency={cardUnit ?? null} historicalTerms={card ? hasCreditTerms(card) : false}
            creditLimit={card && card.creditLimit !== null ? fromMinor(card.creditLimit,cardUnit || card.currency) : ""}
            annualFee={card && card.annualFee !== null ? fromMinor(card.annualFee,cardUnit || card.currency) : ""}
            statementDay={card?.statementDay ?? null} paymentDay={card?.paymentDay ?? null} annualFeeDate={card?.annualFeeDate ?? null} network={card?.network ?? ""} address={card?.address ?? ""}/>}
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
}
