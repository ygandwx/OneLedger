"use client";

import { NotesField } from "@/components/notes-field";
import { useState } from "react";
import { usesFps, usesRouting, type AccountDetails } from "@/lib/account-details";
import { holdsSeveral } from "@/lib/account-currencies";
import { isMainland } from "@/lib/jurisdictions";
import { bankGroups, cardGroups, PETTY_TYPE, cardStatuses, closedCardStatuses, currencies } from "@/lib/records";
import { RegionField } from "@/components/region-field";
import { CurrencyPicker } from "@/components/currency-picker";

type Props = {
  /** `holder` is the legal name, which the account is usually held in. */
  entities: {id:string; name:string; currency:string; holder:string; type:string; jurisdiction:string}[];
  banks: {id:string; name:string; region:string}[];
  initialBankId: string;
  /** Bank accounts a debit card can take its money from. */
  accounts: {id:string; label:string; bankId:string | null; entityId:string}[];
  drawsOnId: string;
  details: AccountDetails;
  /** What earlier accounts at each bank say about the bank itself. */
  bankDefaults: Record<string, Partial<AccountDetails>>;
  /** Which kinds a new entry offers. An existing one may become any kind. */
  scope: "bank" | "other" | null;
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
  const [bank, setBank] = useState(props.initialBankId || (props.banks.length ? "" : "new"));
  const [newRegion, setNewRegion] = useState("");
  const [status, setStatus] = useState(props.status);
  const [typed, setTyped] = useState<Partial<AccountDetails>>(props.editing ? props.details : {});
  const [entityId, setEntityId] = useState(props.initialEntityId);
  // Suggestions follow the chosen subject and bank until something is typed over them.
  const details: AccountDetails = { ...props.details, accountHolder: props.entities.find(e => e.id === entityId)?.holder ?? "", ...props.bankDefaults[bank], ...typed };
  const detail = (key: keyof AccountDetails) => ({ name: key, value: details[key], autoComplete: "off", onChange: (event: { target: { value: string } }) => { const { value } = event.target; setTyped(current => ({ ...current, [key]: value })); } });
  const subject = props.entities.find(e => e.id === entityId);
  const region = bank === "new" ? newRegion : props.banks.find(b => b.id === bank)?.region ?? "";
  const showRouting = usesRouting({ region, swift: details.swift }) || Boolean(props.details.routingNumber);
  const showFps = usesFps(subject, { region, swift: details.swift, currencies: [currency, ...extras] }) || (subject?.type === "个人" && Boolean(props.details.fpsId));
  const own = props.accounts.filter(a => a.bankId === bank && a.entityId === entityId), [drawsOn, setDrawsOn] = useState<string | null>(props.editing ? props.drawsOnId : null);
  const source = own.some(a => a.id === drawsOn) || drawsOn === "" ? drawsOn! : own.length === 1 ? own[0].id : "";
  const unit = props.fixedTermsCurrency || currency;
  const group = cardGroups.find(g => g.types.includes(type)) ?? cardGroups[0];
  const bankCard = group.name === "银行卡";
  // A value saved earlier stays visible, because leaving its field out would clear it.
  const inBank = bankGroups.includes(group.name);
  const petty = type === PETTY_TYPE;
  const groups = cardGroups.filter(g => (!props.scope || bankGroups.includes(g.name) === (props.scope === "bank")) && (!g.types.includes(PETTY_TYPE) || petty || isMainland(subject)));
  const showIssuer = !inBank && (group.name === "其他" || type === "交易所账户" || Boolean(props.issuer));
  const bankAccount = type === "银行账户";
  const showLast4 = Boolean(props.last4);
  const showExpiry = bankCard || Boolean(props.expiresOn);
  function selectEntity(id: string) {
    setEntityId(id);
    if (props.editing || currencyTouched || creditLimit.trim() || annualFee.trim()) return;
    const entity = props.entities.find(entity => entity.id === id);
    if (entity) setCurrency(entity.currency);
  }
  return <>
    <section className="form-section"><h3>账户类型</h3>
      <div className="segments" role="group" aria-label="账户类别">{groups.map(g =>
        <button type="button" key={g.name} aria-pressed={g === group} onClick={() => { if (g !== group) setType(g.types[0]); }}>{g.name}</button>)}</div>
      {group.types.length > 1 ? <div className="segments" role="group" aria-label="具体类型" style={{ marginTop: 8 }}>{group.types.map(t =>
        <button type="button" key={t} aria-pressed={t === type} onClick={() => setType(t)}>{t}</button>)}</div> : null}
      <input type="hidden" name="type" value={type}/>
    </section>
    <section className="form-section"><h3>基本信息</h3><div className="grid">
      {inBank && <label className={bank === "new" ? undefined : "wide"}><span className="required">所属银行</span><select name="bankId" required value={bank} onChange={event => setBank(event.target.value)}>
        <option value="" disabled>请选择</option>
        {props.banks.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
        <option value="new">＋ 添加新银行</option>
      </select></label>}
      {inBank && bank === "new" && <label><span className="required">银行名称</span><input name="newBank" required maxLength={100} placeholder="例如 汇丰银行"/></label>}
      {inBank && bank === "new" && <RegionField name="newBankRegion" onChange={setNewRegion}/>}
      <label className="wide"><span className="required">{bankCard ? "卡片名称" : "账户名称"}</span><input name="name" required defaultValue={props.name} placeholder={group.example}/></label>
      <label><span className="required">所属主体</span><select name="entityId" defaultValue={props.initialEntityId} onChange={event => selectEntity(event.target.value)} required>
        <option value="" disabled>请选择</option>
        {props.entities.map(entity => <option key={entity.id} value={entity.id}>{entity.name}</option>)}
      </select></label>
      {petty && <label><span className="required">姓名</span><input name="holder" required maxLength={50} defaultValue={props.details.accountHolder}/><small>领用、垫付或借款的人。</small></label>}
      {type === "借记卡" && <label>扣款的银行账户<select name="drawsOnId" value={source} onChange={event => setDrawsOn(event.target.value)}><option value="">{own.length ? "未选择" : "这家银行还没有该主体的账户"}</option>{own.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select><small>选择后，这张卡的收支计入该账户的余额。{props.drawsOnId && source !== props.drawsOnId && <strong>更换后，这张卡过去的收支也会一起改计入新账户。如果只是从某天起换账户，请保留原来的，另外新建一张借记卡。</strong>}</small></label>}
      {!holdsSeveral(type) && <label>币种<select name="currency" value={currency} onChange={event => { setCurrency(event.target.value); setCurrencyTouched(true); }}>
        {currencies.map(value => <option key={value}>{value}</option>)}
      </select></label>}
      {showIssuer && <label>{type === "交易所账户" ? "交易所" : "机构"}<input name="issuer" defaultValue={props.issuer}/></label>}
      {inBank && <fieldset className="wide"><legend>{bankCard ? "卡号" : "银行账号"}</legend>
        <div className="segments" role="group" aria-label="号码填写方式"><button type="button" aria-pressed={!fullNumber} onClick={() => setFullNumber(false)}>只填后四位</button><button type="button" aria-pressed={fullNumber} onClick={() => setFullNumber(true)}>{bankCard ? "填写完整卡号" : "填写完整账号"}</button></div>
        <input type="hidden" name="numberMode" value={fullNumber ? "full" : "last4"}/>
        {fullNumber ? <label style={{ marginTop: 8 }}><input name="accountNumber" required autoComplete="off" maxLength={40} inputMode={bankCard ? "numeric" : undefined} aria-label={bankCard ? "完整卡号" : "完整账号"} placeholder={bankCard ? "完整卡号" : "完整账号或 IBAN"} defaultValue={props.accountNumber}/><small>{bankCard ? "「银行与账户」页面会直接显示完整卡号，其他页面只显示后四位。请勿填写安全码（CVV）和密码。" : "「银行与账户」页面和账单的收款资料会显示完整账号，其他页面只显示后四位。"}</small></label>
          : <label style={{ marginTop: 8 }}><input name="last4" inputMode="numeric" pattern="[0-9]{4}" title="四位数字" maxLength={4} aria-label="后四位" placeholder="后四位数字" defaultValue={props.last4}/>{props.accountNumber && <small>保存后会清除已填的完整号码，只留后四位。</small>}</label>}
      </fieldset>}
      {!inBank && showLast4 && <label>账号后四位<input name="last4" inputMode="numeric" pattern="[0-9]{4}" title="四位数字" maxLength={4} defaultValue={props.last4}/></label>}
      {showExpiry && <label>到期日期<input name="expiresOn" type="date" defaultValue={props.expiresOn}/><small>卡面只有年月时，填该月最后一天。</small></label>}
      {holdsSeveral(type) && <CurrencyPicker value={{ currency, extras }} onChange={next => { setCurrency(next.currency); setExtras(next.extras); setCurrencyTouched(true); }}
        hint="交易币种在其中时，按该币种入账，不折算成默认币种。"/>}
      {type === "链上钱包" && <>
        <label>网络<input name="network" list="networks" maxLength={40} placeholder="例如 TRC20" defaultValue={props.network}/></label>
        <datalist id="networks">{["TRC20", "ERC20", "BEP20", "Solana", "Polygon", "Arbitrum", "Monero"].map(value => <option key={value} value={value}/>)}</datalist>
        <label className="wide">收款地址<input name="address" maxLength={200} autoComplete="off" defaultValue={props.address}/><small>请勿填写私钥或助记词。</small></label>
      </>}
    </div></section>
    {bankAccount && <section className="form-section"><h3>收款资料</h3><p className="muted">选填。填写后直接显示在账户下方，开账单时也会自动带出。</p><div className="grid">
      <label className="wide">户名<input maxLength={200} placeholder="银行登记的账户持有人名称" {...detail("accountHolder")}/></label>
      <label className="wide">银行名称<input maxLength={200} placeholder={props.banks.find(b => b.id === bank)?.name ?? "银行全称"} {...detail("bankName")}/><small>收款用的银行全称，例如英文名称。留空则使用所属银行的名称。</small></label>
      <label>SWIFT/BIC<input maxLength={20} placeholder="8 或 11 位" {...detail("swift")}/></label>
      {showRouting && <label>路由号码<input maxLength={11} inputMode="numeric" placeholder="9 位数字" {...detail("routingNumber")}/><small>美国银行的 Routing Number（ABA）。</small></label>}
      {showFps && <label>FPS ID<input maxLength={100} placeholder="选填" {...detail("fpsId")}/><small>香港转数快识别码。</small></label>}
      <label className="wide">银行地址<textarea maxLength={500} rows={2} {...detail("bankAddress")}/></label>
    </div></section>}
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
    <section className="form-section"><h3>{props.editing ? "状态与备注" : "其他"}</h3><div className="grid">
      {props.editing ? <label>状态<select name="status" value={status} onChange={event => setStatus(event.target.value)}>{[...new Set([...cardStatuses, props.status])].map(value => <option key={value}>{value}</option>)}</select></label>
        : <input type="hidden" name="status" value={status}/>}
      {status !== props.status && <label>变更原因<input name="reason" placeholder="选填"/></label>}
      {status !== props.status && closedCardStatuses.includes(status) && type === "信用卡" && props.paymentDay && <label className="wide"><input type="checkbox" name="outstanding"/>还有未还清的账单，再提醒最近一次还款</label>}
      <NotesField initial={props.notes}/>
    </div></section>
  </>;
}
