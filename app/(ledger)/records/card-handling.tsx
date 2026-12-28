"use client";

import { useState } from "react";
import { ActionForm } from "@/components/action-form";
import { handleCard } from "./actions";

type Props = {
  id: string; name: string; expiresOn: string | null; today: string; cancelHref: string; uses: string[]; finalRepayment: string | null;
  others: { id: string; label: string }[];
};
const ways = {
  renew: ["同卡续期", "续期", "银行寄来新卡，卡号没变。只更新有效期，原有效期会留在记录里。"],
  replace: ["已更换新卡", "确认更换", "卡号变了。旧卡标为已更换并链接到新卡，过往收支仍显示旧卡。"],
  destroy: ["已销毁", "确认销毁", "不再使用，也没有新卡。停止到期和年费提醒，过往收支完整保留。"],
} as const;

export function CardHandling({ id, name, expiresOn, today, cancelHref, uses, finalRepayment, others }: Props) {
  const [way, setWay] = useState<keyof typeof ways>("renew");
  const [fresh, setFresh] = useState(true);
  return <>
    <div className="segments" role="group" aria-label="处理方式">{(Object.keys(ways) as (keyof typeof ways)[]).map(key =>
      <button type="button" key={key} aria-pressed={key === way} onClick={() => setWay(key)}>{ways[key][0]}</button>)}</div>
    <p className="muted">{ways[way][2]}</p>
    <ActionForm key={way} action={handleCard} submitLabel={ways[way][1]} cancelHref={cancelHref}>
      <input type="hidden" name="id" value={id}/><input type="hidden" name="op" value={way}/>
      {way === "renew" && <div className="grid"><label><span className="required">新有效期最后一天</span><input type="date" name="expiresOn" required min={today}/>{expiresOn && <small>原有效期 {expiresOn}</small>}</label></div>}
      {way === "replace" && <section className="form-section"><h3>新卡</h3>
        <div className="segments" role="group" aria-label="新卡来源" style={{ marginBottom: 12 }}>
          <button type="button" aria-pressed={fresh} onClick={() => setFresh(true)}>添加新卡</button>
          <button type="button" aria-pressed={!fresh} onClick={() => setFresh(false)}>选已有账户</button></div>
        {fresh ? <div className="grid">
          <label className="wide"><span className="required">新卡名称</span><input name="newName" required defaultValue={name}/><small>所属主体、币种、额度和还款日沿用旧卡，之后可以修改。</small></label>
          <label>卡号<input name="newNumber" inputMode="numeric" autoComplete="off" maxLength={30} placeholder="后四位或完整卡号"/><small>请勿填写安全码（CVV）和密码。</small></label>
          <label>有效期最后一天<input type="date" name="newExpiresOn" min={today}/></label>
        </div> : <label><span className="required">改用</span><select name="newId" required defaultValue=""><option value="" disabled>请选择</option>{others.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}</select></label>}
      </section>}
      {way !== "renew" && <>
        {uses.length > 0 && <section className="form-section"><h3>{way === "replace" ? "将一起转到新卡" : "仍在用这张卡扣款"}</h3>
          <ul>{uses.map(use => <li key={use}>{use}</li>)}</ul>
          {way === "destroy" && <p className="muted">保存后可以为它们选择其他扣款账户。</p>}</section>}
        <section className="form-section"><h3>处理记录</h3><div className="grid">
          <label><span className="required">{way === "replace" ? "更换日期" : "销毁日期"}</span><input type="date" name="on" required max={today} defaultValue={today}/></label>
          <label>备注<input name="reason" maxLength={200} placeholder="选填"/></label>
          {finalRepayment && <label className="wide"><input type="checkbox" name="outstanding"/>还有未还清的账单，{finalRepayment} 还款日前再提醒</label>}
        </div></section></>}
    </ActionForm>
  </>;
}
