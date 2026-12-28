import { Notes } from "@/components/notes";
import Link from "next/link";
import { DataTable } from "@/components/data-table";
import { Badge, PageHead, Tabs } from "@/components/page";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { ProfileEditor } from "./editor";
import { optionalFields, profileFields } from "./fields";
import { registeredIn } from "@/lib/jurisdictions";
import { todayLocal } from "@/lib/calendar";
import { formatMoney } from "@/lib/money";

type Query = {entityId?:string; edit?:string; archived?:string; saved?:string};
function companyUrl(entityId:string, edit=false) {
  return "/companies?" + new URLSearchParams(edit ? {entityId,edit:"1"} : {entityId});
}

export default async function Companies({searchParams}:{searchParams:Promise<Query>}) {
  await requireUser();
  const query = await searchParams;
  const archived = query.archived === "1", today = todayLocal();
  if (!query.entityId) {
    const entities = await db.entity.findMany({where:{type:"公司",archived},include:{profile:{include:{agentSite:true}}},orderBy:{name:"asc"}});
    return <>
      <PageHead title="个人与公司" description="收支归属的主体，也就是本人和各家公司。"><Link className="btn" href="/records?tab=entities&edit=new&type=company">添加公司</Link></PageHead>
      <Tabs label="个人与公司" links={[{href:"/records?tab=entities",text:"全部主体",active:false},{href:"/companies",text:"公司档案",active:true}]}/>
      <div className="toolbar"><span/><Link href={archived ? "/companies" : "/companies?archived=1"}>{archived ? "返回使用中" : "查看已归档"}</Link></div>
      <section className="panel flush"><DataTable empty={archived ? "没有已归档的公司。" : "添加公司后，即可填写注册资料并关联文件。"} headers={["主体名称","注册地","注册代理服务商","到期时间","费用","财年结束日","操作"]} numeric={[4]} rows={entities.map(x=>[
        <span key="name"><strong>{x.name}</strong>{!x.profile && <small>尚未建档</small>}</span>, registeredIn(x.profile) || "—", x.profile?.agentSite?.name || x.profile?.secretaryCompany || "—",
        x.profile?.agentExpiresOn ? <span key="expires">{x.profile.agentExpiresOn}{!archived && x.profile.agentExpiresOn < today && <> <Badge>已过期</Badge></>}</span> : "—",
        x.profile && x.profile.agentFee !== null ? `${formatMoney(x.profile.agentFee,x.profile.agentCurrency)} ${x.profile.agentCurrency}` : "—", x.profile?.fiscalYearEnd || "—",
        <Link key={x.id} href={companyUrl(x.id,!x.profile && !archived)}>{x.profile || archived ? "查看档案" : "建立档案"}</Link>
      ])}/></section>
    </>;
  }

  const entity = await db.entity.findFirst({where:{id:query.entityId,type:"公司"},include:{profile:{include:{agentSite:true}}}});
  if (!entity) return <><h1>找不到公司主体</h1><Link href="/companies">返回公司列表</Link></>;
  const {profile} = entity, editing = query.edit === "1" && !entity.archived;
  const websites = editing ? await db.website.findMany({where:{OR:[{archived:false},{id:profile?.agentSiteId ?? ""}]},orderBy:{name:"asc"},select:{id:true,name:true,category:true}}) : [];
  return <>
    <p><Link href={entity.archived ? "/companies?archived=1" : "/companies"}>返回公司档案</Link></p>
    <PageHead title={entity.name} description={profile && profile.fullName !== entity.name ? profile.fullName : undefined}>
      <Link className="btn secondary" href={"/records?"+new URLSearchParams({tab:"entities",edit:entity.id})}>主体设置</Link>
      <Link className="btn secondary" href={"/resources?"+new URLSearchParams({owner:entity.id})}>公司资源</Link>
      <Link className="btn secondary" href={"/files?"+new URLSearchParams({entityId:entity.id})}>公司文件</Link>
    </PageHead>
    {query.saved === "1" && <p className="notice" role="status">档案已保存。</p>}
    {editing ? <ProfileEditor entityId={entity.id} name={entity.name} profile={profile} websites={websites}/> :
      <section className="panel"><div className="panel-head"><h2>注册与治理资料</h2>
      {!entity.archived && <Link className="btn" href={companyUrl(entity.id,true)}>{profile ? "编辑档案" : "建立档案"}</Link>}
      {entity.archived && <Badge>已归档</Badge>}</div>
      {profile ? <dl className="facts">{profileFields.filter(({key})=>(key !== "state" || profile.jurisdiction === "美国") && (!optionalFields.has(key) || (key === "agentFee" ? profile.agentFee !== null : profile[key]))).map(({key,label})=><div key={key}>
        <dt>{label}</dt><dd>{key === "notes" && profile.notes ? <Notes>{profile.notes}</Notes> : key === "agentSiteId" ? profile.agentSite?.name : key === "agentFee" ? `${formatMoney(profile.agentFee ?? 0n,profile.agentCurrency)} ${profile.agentCurrency}` : profile[key] || "—"}</dd>
      </div>)}</dl> : <p>尚未填写公司档案。</p>}
    </section>}
  </>;
}
