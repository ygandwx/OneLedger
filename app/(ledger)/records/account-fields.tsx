"use client";

import { SiteOptions } from "@/components/site-options";
import { NotesField } from "@/components/notes-field";
import { useState } from "react";
import { accountStatuses } from "@/lib/records";

type Option = { id: string; label: string };
export function AccountFields({ websites, entities, cards, initial }: {
  websites: { id: string; name: string; category: string }[]; entities: Option[]; cards: Option[];
  initial: { websiteId: string; identifier: string; entityId: string; cardId: string; status: string; notes: string };
}) {
  const [website, setWebsite] = useState(initial.websiteId || (websites.length ? "" : "new"));
  return <>
    <section className="form-section"><h3>账号信息</h3><div className="grid">
      <label className="wide"><span className="required">所属网站</span><select name="websiteId" required value={website} onChange={e => setWebsite(e.target.value)}>
        <option value="" disabled>请选择</option>
        <SiteOptions sites={websites}/>
        <option value="new">＋ 添加新网站</option>
      </select></label>
      {website === "new" && <>
        <label><span className="required">网站名称</span><input name="newWebsite" required maxLength={200} placeholder="例如 阿里云"/></label>
        <label>网址<input name="newWebsiteUrl" type="url" placeholder="https://"/></label>
      </>}
      <label><span className="required">登录账号</span><input name="identifier" required defaultValue={initial.identifier} placeholder="邮箱、用户名或 ID"/></label>
      <label><span className="required">所属主体</span><select name="entityId" required defaultValue={initial.entityId}>
        <option value="" disabled>请选择</option>{entities.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}
      </select></label>
    </div></section>
    <section className="form-section"><h3>付款与状态</h3><div className="grid">
      <label className="wide">默认扣款账户<select name="cardId" defaultValue={initial.cardId}>
        <option value="">不设置</option>{cards.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
      </select><small>记支出时选中这个账号，会自动填入。更换后从今天起生效，过去的记录不变。</small></label>
      <label>状态<select name="status" defaultValue={initial.status}>{accountStatuses.map(s => <option key={s}>{s}</option>)}</select></label>
      <NotesField initial={initial.notes}/>
    </div></section>
  </>;
}
