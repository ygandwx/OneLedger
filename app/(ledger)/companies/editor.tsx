import { NotesField } from "@/components/notes-field";
import type { CompanyProfile } from "@prisma/client";
import { ActionForm } from "@/components/action-form";
import { JurisdictionField } from "@/components/jurisdiction-field";
import { profileFields } from "./fields";
import { saveProfile } from "./actions";

export function ProfileEditor({entityId,name,profile}:{entityId:string; name:string; profile:CompanyProfile | null}) {
  return <section className="panel"><h2>{profile ? "编辑档案" : "建立档案"}</h2>
    <ActionForm action={saveProfile} submitLabel="保存档案" cancelHref={"/companies?"+new URLSearchParams({entityId})}>
      <input type="hidden" name="entityId" value={entityId}/>
      <div className="grid">{profileFields.map(({key,label,multiline}) => {
        const value = profile?.[key] ?? (key === "fullName" ? name : "");
        if (key === "jurisdiction") return <JurisdictionField key={key} initial={value} initialState={profile?.state ?? ""}/>;
        if (key === "state") return null;
        if (key === "notes") return <NotesField key={key} initial={value}/>;
        return <label key={key}><span className={key === "fullName" ? "required" : undefined}>{label}</span>
          {multiline ? <textarea name={key} defaultValue={value} placeholder={key === "arinInfo" ? "申请人、电话、首次获取时间、排队时间等" : undefined}/> :
            <input name={key} required={key === "fullName"} defaultValue={value}
              type={key === "incorporationDate" || key === "agentExpiresOn" ? "date" : "text"}
              placeholder={key === "fiscalYearEnd" ? "12-31" : key === "ein" ? "12-3456789" : key === "asn" ? "例如 AS64500，多个用逗号分开" : undefined}/>}
        </label>;
      })}</div>
    </ActionForm></section>;
}
