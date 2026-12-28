import { NotesField } from "@/components/notes-field";
import { Fragment } from "react";
import type { CompanyProfile } from "@prisma/client";
import { ActionForm } from "@/components/action-form";
import { JurisdictionField } from "@/components/jurisdiction-field";
import { profileFields } from "./fields";
import { saveProfile } from "./actions";
import { SiteOptions } from "@/components/site-options";
import { CURRENCIES, fromMinor } from "@/lib/money";
import { AGENTS } from "@/lib/site-categories";

export function ProfileEditor({entityId,name,profile,websites}:{entityId:string; name:string; profile:CompanyProfile | null; websites:{id:string;name:string;category:string}[]}) {
  return <section className="panel"><h2>{profile ? "编辑档案" : "建立档案"}</h2>
    <ActionForm action={saveProfile} submitLabel="保存档案" cancelHref={"/companies?"+new URLSearchParams({entityId})}>
      <input type="hidden" name="entityId" value={entityId}/>
      <div className="grid">{profileFields.map(({key,label,multiline}) => {
        if (key === "agentSiteId") return <label key={key}>{label}<select name={key} defaultValue={profile?.agentSiteId ?? ""}><option value="">未指定</option><SiteOptions sites={websites} first={AGENTS}/></select><small>在「网站与账号」里添加，分类选「{AGENTS}」。</small></label>;
        if (key === "agentFee") return <Fragment key={key}><label>{label}<input name={key} inputMode="decimal" defaultValue={profile && profile.agentFee !== null ? fromMinor(profile.agentFee,profile.agentCurrency) : ""}/><small>每年续费的金额。只作参考，不计入支出。</small></label>
          <label>费用币种<select name="agentCurrency" defaultValue={profile?.agentCurrency ?? "USD"}>{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label></Fragment>;
        const value = profile?.[key] ?? (key === "fullName" ? name : "");
        if (key === "jurisdiction") return <JurisdictionField key={key} initial={value} initialState={profile?.state ?? ""}/>;
        if (key === "state") return null;
        if (key === "notes") return <NotesField key={key} initial={value}/>;
        return <label key={key}><span className={key === "fullName" ? "required" : undefined}>{label}</span>
          {multiline ? <textarea name={key} defaultValue={value} placeholder={key === "arinInfo" ? "已分配的地址段、申请人、电话、排队时间等" : undefined}/> :
            <input name={key} required={key === "fullName"} defaultValue={value}
              type={key === "incorporationDate" || key === "agentExpiresOn" ? "date" : "text"}
              placeholder={key === "fiscalYearEnd" ? "12-31" : key === "ein" ? "12-3456789" : key === "asn" ? "例如 AS64500，多个用逗号分开" : undefined}/>}
        </label>;
      })}</div>
    </ActionForm></section>;
}
