"use client";

import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { clearNotifyChannel, findChats, saveNotifyChannel, type ChannelResult } from "./actions";

type Common = { enabled: boolean; hasSecret: boolean; fromEnv: boolean; status: string; problem: string };

/** What was typed stays in place when saving fails; the token or password is emptied once it is stored. */
function ChannelForm({ id, title, intro, enabled, hasSecret, fromEnv, status, problem, connected, onSaved, children }: Common & { connected?: ReactNode; id: string; title: string; intro: ReactNode; onSaved: () => void; children: ReactNode }) {
  const [on, setOn] = useState(enabled || !hasSecret);
  const [result, setResult] = useState<ChannelResult | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, start] = useTransition();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    setResult(null);
    start(async () => {
      const answer = await saveNotifyChannel(form).catch(() => ({ ok: false, message: "没有连上服务器，请重试" }) as ChannelResult);
      setResult(answer);
      if (answer.saved) onSaved();
    });
  }
  function clear() {
    start(async () => {
      const answer = await clearNotifyChannel(id).catch(() => ({ ok: false, message: "没有连上服务器，请重试" }) as ChannelResult);
      setResult(answer);
      setConfirming(false);
      if (answer.ok) setOn(true);
    });
  }
  const configured = hasSecret && !fromEnv;
  return <section className="panel channel" id={id === "邮件" ? "mail" : "telegram"}>
    <div className="channel-head"><h2>{title}</h2><span className={"badge" + (enabled && hasSecret ? " good" : "")}>{!hasSecret ? "未配置" : enabled ? "已启用" : "已停用"}</span></div>
    <p className="muted">{intro}</p>
    {fromEnv && <p className="muted">目前使用 .env 文件里的配置。在这里保存后，以这里的为准。</p>}
    {hasSecret && connected}
    <form onSubmit={submit}>
      <input type="hidden" name="channel" value={id}/>
      <div className="grid">{children}</div>
      <label className="check"><input type="checkbox" name="enabled" checked={on} onChange={event => setOn(event.target.checked)}/>启用，把到期提醒发到这里</label>
      {status && <p className="muted">{status}</p>}
      {problem && !result && <p className="notice error" role="alert">{problem}</p>}
      {result && <p className={result.ok ? "notice" : "notice error"} role={result.ok ? "status" : "alert"}>{result.message}</p>}
      <div className="channel-foot"><button name="intent" value="save" disabled={busy}>保存</button>
        <button className="secondary" name="intent" value="test" disabled={busy}>{busy ? "请稍候…" : "保存并发送测试"}</button>
        {configured && !confirming && <button type="button" className="link danger-link" disabled={busy} onClick={() => setConfirming(true)}>清除配置</button>}
        {confirming && <><span>清除后不再发送，保存的密码或令牌也会删除。</span><button type="button" className="danger" disabled={busy} onClick={clear}>确认清除</button><button type="button" className="secondary" onClick={() => setConfirming(false)}>取消</button></>}</div>
    </form>
  </section>;
}

function SecretField({ label, hasSecret, value, onChange, hint }: { label: string; hasSecret: boolean; value: string; onChange: (value: string) => void; hint: string }) {
  return <label>{label}<input type="password" name="secret" autoComplete="new-password" maxLength={500} required={!hasSecret} value={value} placeholder={hasSecret ? "已保存，留空则不修改" : ""} onChange={event => onChange(event.target.value)}/><small>{hint}</small></label>;
}

export function TelegramForm({ chatId: savedChat, bot, chat, ...common }: Common & { chatId: string; bot?: { name: string; username: string }; chat?: string }) {
  const [secret, setSecret] = useState("");
  const [chatId, setChatId] = useState(savedChat);
  const [found, setFound] = useState<Awaited<ReturnType<typeof findChats>> | null>(null);
  const [looking, look] = useTransition();
  return <ChannelForm {...common} id="Telegram" title="Telegram 通知" onSaved={() => { setSecret(""); setFound(null); }}
    connected={<dl className="facts connected">
      <div><dt>已绑定的机器人</dt><dd>{bot ? <>{bot.name}{bot.username && <> · <a href={"https://t.me/" + bot.username} target="_blank" rel="noopener noreferrer">@{bot.username}</a></>}</> : "暂时读不到，请核对令牌或稍后刷新"}</dd></div>
      <div><dt>发送到</dt><dd>{chat ? `${chat} · ${savedChat}` : `会话 ${savedChat}`}</dd></div></dl>}
    intro={<>在 Telegram 里找 <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">@BotFather</a> 发送 /newbot 创建机器人，填入它给的令牌。然后给新机器人发一条消息，再点「查找会话 ID」。</>}>
    <SecretField label="机器人令牌" hasSecret={common.hasSecret} value={secret} onChange={setSecret} hint="保存后不再显示。"/>
    <div><label>会话 ID<input name="chatId" required maxLength={65} autoComplete="off" value={chatId} onChange={event => setChatId(event.target.value)}/></label>
      <button type="button" className="link" disabled={looking} onClick={() => look(async () => setFound(await findChats(secret).catch(() => ({ chats: [], message: "没有连上服务器，请重试" }))))}>{looking ? "正在查找…" : "查找会话 ID"}</button>
      {found?.message && <p className="muted" role="status">{found.message}</p>}
      {found && found.chats.length > 0 && <div className="segments" role="group" aria-label="找到的会话">{found.chats.map(chat =>
        <button type="button" key={chat.id} aria-pressed={chat.id === chatId} onClick={() => setChatId(chat.id)}>{chat.name}（{chat.id}）</button>)}</div>}</div>
  </ChannelForm>;
}

const providers = [
  ["QQ 邮箱", "smtp.qq.com"], ["163 邮箱", "smtp.163.com"], ["腾讯企业邮箱", "smtp.exmail.qq.com"], ["阿里企业邮箱", "smtp.qiye.aliyun.com"], ["Gmail", "smtp.gmail.com"],
];
type Mail = { host: string; port: string; security: string; username: string; from: string; to: string };
export function MailForm({ mail, ...common }: Common & { mail: Mail }) {
  const [secret, setSecret] = useState("");
  const [value, setValue] = useState(mail);
  const set = (change: Partial<Mail>) => setValue(current => ({ ...current, ...change }));
  return <ChannelForm {...common} id="邮件" title="邮件通知（SMTP）" onSaved={() => setSecret("")}
    intro="用您自己的邮箱发送提醒。先在邮箱设置里开启 SMTP。QQ、163 要用授权码，Gmail 要用应用专用密码，不能用登录密码。">
    <div className="wide"><p className="muted">常用邮箱（点一下填好服务器）</p><div className="segments" role="group" aria-label="常用邮箱">{providers.map(([name, host]) =>
      <button type="button" key={host} aria-pressed={value.host === host} onClick={() => set({ host, port: "465", security: "ssl" })}>{name}</button>)}</div></div>
    <label>服务器地址<input name="host" required maxLength={253} autoComplete="off" placeholder="smtp.example.com" value={value.host} onChange={event => set({ host: event.target.value })}/></label>
    <label>加密方式<select name="security" value={value.security} onChange={event => set({ security: event.target.value, port: event.target.value === "ssl" ? "465" : "587" })}><option value="ssl">SSL/TLS（常用端口 465）</option><option value="starttls">STARTTLS（常用端口 587）</option></select></label>
    <label>端口<input name="port" required inputMode="numeric" maxLength={5} value={value.port} onChange={event => set({ port: event.target.value })}/></label>
    <label>用户名<input name="username" required maxLength={200} autoComplete="off" placeholder="通常是完整邮箱地址" value={value.username} onChange={event => set({ username: event.target.value })}/></label>
    <SecretField label="密码或授权码" hasSecret={common.hasSecret} value={secret} onChange={setSecret} hint="保存后不再显示。"/>
    <label>发件地址<input name="from" maxLength={254} autoComplete="off" placeholder="留空则与用户名相同" value={value.from} onChange={event => set({ from: event.target.value })}/></label>
    <label className="wide">收件地址<input name="to" required maxLength={2000} autoComplete="off" placeholder="多个地址用逗号分隔" value={value.to} onChange={event => set({ to: event.target.value })}/></label>
  </ChannelForm>;
}
