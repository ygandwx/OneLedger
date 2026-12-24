"use client";

import { useState } from "react";
import { holdsSeveral } from "@/lib/account-currencies";
import { cardGroups, cardStatuses, closedCardStatuses, currencies } from "@/lib/records";

type Props = {
  entities: {id:string; name:string; currency:string}[];
  editing: boolean;
  initialEntityId: string;
  initialType: string;
  initialCurrency: string;
  fixedTermsCurrency: string | null;
  historicalTerms: boolean;
  name: string;
  issuer: string;
  last4: string;
  accountNumber: string;
  extraCurrencies: string[];
  expiresOn: string;
  status: string;
  notes: string;
  creditLimit: string;
  annualFee: string;
  statementDay: number | null;
  paymentDay: number | null;
  annualFeeDate: string | null;
  network: string;
  address: string;
};

export function CardFields(props: Props) {
  const [type, setType] = useState(props.initialType);
  const [currency, setCurrency] = useState(props.initialCurrency);
  const [currencyTouched, setCurrencyTouched] = useState(false);
  const [creditLimit, setCreditLimit] = useState(props.creditLimit);
  const [annualFee, setAnnualFee] = useState(props.annualFee);
  const [fullNumber, setFullNumber] = useState(Boolean(props.accountNumber));
  const [extras, setExtras] = useState(props.extraCurrencies);
  const [status, setStatus] = useState(props.status);
  const unit = props.fixedTermsCurrency || currency;
  const group = cardGroups.find(g => g.types.includes(type)) ?? cardGroups[0];
  const bankCard = group.name === "银行卡";
  // A value saved earlier stays visible, because leaving its field out would clear it.
  const showIssuer = bankCard || group.name === "银行账户" || group.name === "其他" || type === "交易所账户" || Boolean(props.issuer);
  const bankAccount = type === "银行账户";
  const showLast4 = bankCard || Boolean(props.last4);
  const showExpiry = bankCard || Boolean(props.expiresOn);
  function selectEntity(id: string) {
    if (props.editing || currencyTouched || creditLimit.trim() || annualFee.trim()) return;
    const entity = props.entities.find(entity => entity.id === id);
    if (entity) setCurrency(entity.currency);
  }
  return <>
    <section className="form-section"><h3>账户类型</h3>
      <div className="segments" role="group" aria-label="账户类别">{cardGroups.map(g =>
        <button type="button" key={g.name} aria-pressed={g === group} onClick={() => { if (g !== group) setType(g.types[0]); }}>{g.name}</button>)}</div>
      {group.types.length > 1 ? <div className="segments" role="group" aria-label="具体类型" style={{ marginTop: 8 }}>{group.types.map(t =>
        <button type="button" key={t} aria-pressed={t === type} onClick={() => setType(t)}>{t}</button>)}</div> : null}
      <input type="hidden" name="type" value={type}/>
    </section>
    <section className="form-section"><h3>基本信息</h3><div className="grid">
      <label className="wide"><span className="required">账户名称</span><input name="name" required defaultValue={props.name} placeholder={group.example}/></label>
      <label><span className="required">所属主体</span><select name="entityId" defaultValue={props.initialEntityId} onChange={event => selectEntity(event.target.value)} required>
        <option value="" disabled>请选择</option>
        {props.entities.map(entity => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
      </select></label>
      <label>默认币种<select name="currency" value={currency} onChange={event => { setCurrency(event.target.value); setCurrencyTouched(true); }}>
        {currencies.map(value => <option key={value}>{value}</option>)}
      </select></label>
      {showIssuer && <label>{type === "交易所账户" ? "交易所" : bankCard ? "发卡行" : "开户行或机构"}<input name="issuer" defaultValue={props.issuer}/></label>}
      {bankAccount && <fieldset className="wide"><legend>银行账号</legend>
        <div className="segments" role="group" aria-label="账号填写方式"><button type="button" aria-pressed={!fullNumber} onClick={() => setFullNumber(false)}>只填后四位</button><button type="button" aria-pressed={fullNumber} onClick={() => setFullNumber(true)}>填写完整账号</button></div>
        <input type="hidden" name="numberMode" value={fullNumber ? "full" : "last4"}/>
        {fullNumber ? <label style={{ marginTop: 8 }}><input name="accountNumber" required autoComplete="off" maxLength={40} aria-label="完整账号" placeholder="完整账号或 IBAN" defaultValue={props.accountNumber}/><small>列表和选项里只显示后四位，完整账号仅在这里可见。</small></label>
          : <label style={{ marginTop: 8 }}><input name="last4" inputMode="numeric" pattern="[0-9]{4}" title="四位数字" maxLength={4} aria-label="账号后四位" placeholder="后四位数字" defaultValue={props.last4}/>{props.accountNumber && <small>保存后会清除已填的完整账号，只留后四位。</small>}</label>}
      </fieldset>}
      {!bankAccount && showLast4 && <label>{bankCard ? "卡号后四位" : "账号后四位"}<input name="last4" inputMode="numeric" pattern="[0-9]{4}" title="四位数字" maxLength={4} defaultValue={props.last4}/></label>}
      {showExpiry && <label>有效期最后一天<input name="expiresOn" type="date" defaultValue={props.expiresOn}/></label>}
      {holdsSeveral(type) && <fieldset className="wide"><legend>还可使用的币种</legend>
        <div className="actions" style={{ gap: "8px 18px" }}>{currencies.filter(c => c !== currency).map(c => <label key={c}><input type="checkbox" name="extraCurrencies" value={c} checked={extras.includes(c)}
          onChange={event => setExtras(event.target.checked ? [...extras, c] : extras.filter(x => x !== c))}/>{c}</label>)}</div>
        <small>多币种账户请勾选。记账时交易币种在其中，就按该币种入账，不折算成默认币种。</small></fieldset>}
      {type === "链上钱包" && <>
        <label>网络<input name="network" list="networks" maxLength={40} placeholder="例如 TRC20" defaultValue={props.network}/></label>
        <datalist id="networks">{["TRC20", "ERC20", "BEP20", "Solana", "Polygon", "Arbitrum", "Monero"].map(value => <option key={value} value={value}/>)}</datalist>
        <label className="wide">收款地址<input name="address" maxLength={200} autoComplete="off" defaultValue={props.address}/><small>请勿填写私钥或助记词。</small></label>
      </>}
    </div></section>
    {type === "信用卡" && <section className="form-section"><h3>信用卡条款</h3><p className="muted">选填。填写还款日和年费日期后，会提前提醒。</p><div className="grid">
      <input type="hidden" name="termsUnit" value={unit}/>
      <label>信用额度（{unit}）<input name="creditLimit" inputMode="decimal" value={creditLimit} onChange={event => setCreditLimit(event.target.value)}/></label>
      <label>年费（{unit}）<input name="annualFee" inputMode="decimal" value={annualFee} onChange={event => setAnnualFee(event.target.value)}/></label>
      <label>每月账单日<input type="number" name="statementDay" min={1} max={31} defaultValue={props.statementDay ?? ""}/></label>
      <label>每月还款日<input type="number" name="paymentDay" min={1} max={31} defaultValue={props.paymentDay ?? ""}/></label>
      <label>首次年费日期<input name="annualFeeDate" type="date" defaultValue={props.annualFeeDate ?? ""}/></label>
      {props.initialType !== "信用卡" && props.historicalTerms && <label className="wide">
        <input type="checkbox" name="reviewTerms" required/>已核对保留的信用卡条款和提醒日期
      </label>}
    </div></section>}
    <section className="form-section"><h3>{props.editing ? "状态与备注" : "备注"}</h3><div className="grid">
      {props.editing ? <label>状态<select name="status" value={status} onChange={event => setStatus(event.target.value)}>{[...new Set([...cardStatuses, props.status])].map(value => <option key={value}>{value}</option>)}</select></label>
        : <input type="hidden" name="status" value={status}/>}
      {status !== props.status && <label>变更原因<input name="reason" placeholder="选填"/></label>}
      {status !== props.status && closedCardStatuses.includes(status) && type === "信用卡" && props.paymentDay && <label className="wide"><input type="checkbox" name="outstanding"/>还有未还清的账单，再提醒最近一次还款</label>}
      <label className="wide"><span>{props.editing ? "备注" : "备注内容"}</span><textarea name="notes" defaultValue={props.notes}/></label>
    </div></section>
  </>;
}
