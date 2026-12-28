"use client";

import { useState, useTransition, type FormEvent } from "react";
import { clearMailSettings, saveMailSettings, type ChannelResult } from "./actions";

const providers = [
  ["QQ 邮箱", "smtp.qq.com"], ["163 邮箱", "smtp.163.com"], ["腾讯企业邮箱", "smtp.exmail.qq.com"], ["阿里企业邮箱", "smtp.qiye.aliyun.com"], ["Gmail", "smtp.gmail.com"],
];
type Mail = { host: string; port: string; security: string; username: string; from: string; to: string };
type Props = { mail: Mail; enabled: boolean; hasSecret: boolean; status: string; problem: string };
/** What was typed stays in place when saving fails; the password is emptied once it is stored. */
export function MailForm({ mail, enabled, hasSecret, status, problem }: Props) {
  const [on, setOn] = useState(enabled || !hasSecret);
  const [secret, setSecret] = useState("");
  const [value, setValue] = useState(mail);
  const [result, setResult] = useState<ChannelResult | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, start] = useTransition();
  const set = (change: Partial<Mail>) => setValue(current => ({ ...current, ...change }));
  const offline = (): ChannelResult => ({ ok: false, message: "没有连上服务器，请重试" });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    setResult(null);
    start(async () => {
      const answer = await saveMailSettings(form).catch(offline);
      setResult(answer);
      if (answer.saved) setSecret("");
    });
  }
  function clear() {
    start(async () => {
      const answer = await clearMailSettings().catch(offline);
      setResult(answer);
      setConfirming(false);
      if (answer.ok) setOn(true);
    });
  }
  return <section className="panel channel" id="mail">
    <div className="channel-head"><h2>发信服务器（SMTP）</h2><span className={"badge" + (enabled && hasSecret ? " good" : "")}>{!hasSecret ? "未配置" : enabled ? "已启用" : "已停用"}</span></div>
    <p className="muted">用您自己的邮箱发送提醒。先在邮箱设置里开启 SMTP。QQ、163 要用授权码，Gmail 要用应用专用密码，不能用登录密码。</p>
    <form onSubmit={submit}><div className="grid">
    <div className="wide"><p className="muted">常用邮箱（点一下填好服务器）</p><div className="segments" role="group" aria-label="常用邮箱">{providers.map(([name, host]) =>
      <button type="button" key={host} aria-pressed={value.host === host} onClick={() => set({ host, port: "465", security: "ssl" })}>{name}</button>)}</div></div>
    <label>服务器地址<input name="host" required maxLength={253} autoComplete="off" placeholder="smtp.example.com" value={value.host} onChange={event => set({ host: event.target.value })}/></label>
    <label>加密方式<select name="security" value={value.security} onChange={event => set({ security: event.target.value, port: event.target.value === "ssl" ? "465" : "587" })}><option value="ssl">SSL/TLS（常用端口 465）</option><option value="starttls">STARTTLS（常用端口 587）</option></select></label>
    <label>端口<input name="port" required inputMode="numeric" maxLength={5} value={value.port} onChange={event => set({ port: event.target.value })}/></label>
    <label>用户名<input name="username" required maxLength={200} autoComplete="off" placeholder="通常是完整邮箱地址" value={value.username} onChange={event => set({ username: event.target.value })}/></label>
    <label>密码或授权码<input type="password" name="secret" autoComplete="new-password" maxLength={500} required={!hasSecret} value={secret} placeholder={hasSecret ? "已保存，留空则不修改" : ""} onChange={event => setSecret(event.target.value)}/><small>保存后不再显示。</small></label>
    <label>发件地址<input name="from" maxLength={254} autoComplete="off" placeholder="留空则与用户名相同" value={value.from} onChange={event => set({ from: event.target.value })}/></label>
    <label className="wide">收件地址<input name="to" required maxLength={2000} autoComplete="off" placeholder="多个地址用逗号分隔" value={value.to} onChange={event => set({ to: event.target.value })}/></label>
    </div>
      <label className="check"><input type="checkbox" name="enabled" checked={on} onChange={event => setOn(event.target.checked)}/>启用，把到期提醒发到这里</label>
      {status && <p className="muted">{status}</p>}
      {problem && !result && <p className="notice error" role="alert">{problem}</p>}
      {result && <p className={result.ok ? "notice" : "notice error"} role={result.ok ? "status" : "alert"}>{result.message}</p>}
      <div className="channel-foot"><button name="intent" value="save" disabled={busy}>保存</button>
        <button className="secondary" name="intent" value="test" disabled={busy}>{busy ? "请稍候…" : "保存并发送测试"}</button>
        {hasSecret && !confirming && <button type="button" className="link danger-link" disabled={busy} onClick={() => setConfirming(true)}>清除配置</button>}
        {confirming && <><span>清除后不再发送，保存的密码也会删除。</span><button type="button" className="danger" disabled={busy} onClick={clear}>确认清除</button><button type="button" className="secondary" onClick={() => setConfirming(false)}>取消</button></>}</div>
    </form>
  </section>;
}
