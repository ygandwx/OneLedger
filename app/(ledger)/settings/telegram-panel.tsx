"use client";

import { useState, useTransition, type FormEvent } from "react";
import { addTelegramBot, changeTelegram, findChats, testTelegramBot, type ChannelResult } from "./actions";

type Bot = { id: string; name: string; username: string; chat: string; chatId: string; status: string; problem: string };
type Props = { enabled: boolean; fromEnv: boolean; defaultId: string; waiting: string; bots: Bot[] };
const offline = (): ChannelResult => ({ ok: false, message: "没有连上服务器，请重试" });
const Outcome = ({ result }: { result: ChannelResult }) => <p className={result.ok ? "notice" : "notice error"} role={result.ok ? "status" : "alert"}>{result.message}</p>;

export function TelegramPanel({ enabled, fromEnv, defaultId, waiting, bots }: Props) {
  // The outcome shows next to the bot it is about; an empty id is the whole panel.
  const [result, setResult] = useState<(ChannelResult & { bot: string }) | null>(null);
  const [removing, setRemoving] = useState("");
  const [busy, start] = useTransition();
  function run(bot: string, action: () => Promise<ChannelResult>) {
    setResult(null);
    start(async () => {
      const answer = await action().catch(offline);
      setResult({ ...answer, bot });
      setRemoving("");
    });
  }
  const heir = bots.find(bot => bot.id !== removing);
  return <section className="panel channel" id="telegram">
    <div className="channel-head"><h2>Telegram 通知</h2><span className={"badge" + (enabled && bots.length ? " good" : "")}>{!bots.length ? "未配置" : enabled ? "已启用" : "已停用"}</span>
      {bots.length > 0 && <button type="button" className="link" disabled={busy} onClick={() => run("", () => changeTelegram({ enabled: !enabled }))}>{enabled ? "停用" : "启用"}</button>}</div>
    <p className="muted">{bots.length ? "到期提醒只由默认机器人发送。" : "还没有绑定机器人。"}{fromEnv && "目前使用 .env 文件里的机器人，在这里绑定后以这里的为准。"}</p>
    {bots.length > 0 && <ul className="bots" aria-label="已绑定的机器人">{bots.map(bot => {
      const label = bot.name || "机器人（暂时读不到名称）";
      return <li key={bot.id}>
        <div className="bot"><strong>{label}</strong>{bot.username && <> · <a href={"https://t.me/" + bot.username} target="_blank" rel="noopener noreferrer">@{bot.username}</a></>}{bot.id === defaultId && <span className="badge good">默认</span>}
          <small>发送到 {bot.chat ? `${bot.chat} · ${bot.chatId}` : `会话 ${bot.chatId}`}</small>
          {bot.problem ? <small className="bad">{bot.problem}</small> : bot.status && <small>{bot.status}</small>}</div>
        {removing === bot.id
          ? <div className="channel-foot"><span>{bot.id !== defaultId ? "删除后不能再用它发送。" : heir ? `删除后默认改为 ${heir.name || "另一个机器人"}（${heir.chat || heir.chatId}）。` : "删除后不再发送 Telegram 提醒。"}</span>
            <button type="button" className="danger" disabled={busy} onClick={() => run("", () => changeTelegram({ remove: bot.id }))}>确认删除</button><button type="button" className="secondary" disabled={busy} onClick={() => setRemoving("")}>取消</button></div>
          : <div className="channel-foot"><button type="button" className="secondary" disabled={busy} aria-label={"发送测试：" + label} onClick={() => run(bot.id, () => testTelegramBot(bot.id))}>发送测试</button>
            {bot.id !== defaultId && <button type="button" className="secondary" disabled={busy} aria-label={"设为默认：" + label} onClick={() => run(bot.id, () => changeTelegram({ setDefault: bot.id }))}>设为默认</button>}
            {!fromEnv && <button type="button" className="link danger-link" disabled={busy} aria-label={"删除：" + label} onClick={() => { setResult(null); setRemoving(bot.id); }}>删除</button>}</div>}
        {result?.bot === bot.id && <Outcome result={result}/>}
      </li>;
    })}</ul>}
    {waiting && <p className="muted">{waiting}</p>}
    {result?.bot === "" && <Outcome result={result}/>}
    <AddBot first={!bots.length} onAdded={answer => setResult({ ...answer, bot: "" })}/>
  </section>;
}

function AddBot({ first, onAdded }: { first: boolean; onAdded: (answer: ChannelResult) => void }) {
  const [open, setOpen] = useState(first);
  const [token, setToken] = useState("");
  const [chatId, setChatId] = useState("");
  const [found, setFound] = useState<Awaited<ReturnType<typeof findChats>> | null>(null);
  const [result, setResult] = useState<ChannelResult | null>(null);
  const [busy, start] = useTransition();
  function submit(event: FormEvent) {
    event.preventDefault();
    setResult(null);
    start(async () => {
      const answer = await addTelegramBot(token, chatId).catch(offline);
      if (!answer.ok) setResult(answer);
      else { onAdded(answer); setToken(""); setChatId(""); setFound(null); setOpen(false); }
    });
  }
  const look = () => start(async () => setFound(await findChats(token).catch(() => ({ chats: [], message: "没有连上服务器，请重试" }))));
  return <details className="add" open={open} onToggle={event => setOpen(event.currentTarget.open)}><summary>绑定新机器人</summary><form onSubmit={submit}>
      <p className="muted">在 Telegram 里找 <a href="https://t.me/BotFather" target="_blank" rel="noopener noreferrer">@BotFather</a> 发送 /newbot 创建机器人，填入它给的令牌。然后给新机器人发一条消息，再点「查找会话 ID」。</p>
      <div className="grid"><label>机器人令牌<input type="password" autoComplete="new-password" required maxLength={250} value={token} onChange={event => { setToken(event.target.value); setFound(null); }}/><small>保存后不再显示。</small></label>
        <div><label>会话 ID<input required maxLength={65} autoComplete="off" value={chatId} onChange={event => setChatId(event.target.value)}/></label>
          <button type="button" className="link" disabled={busy} onClick={look}>查找会话 ID</button>
          {found?.message && <p className="muted" role="status">{found.message}</p>}
          {found && found.chats.length > 0 && <div className="segments" role="group" aria-label="找到的会话">{found.chats.map(chat =>
            <button type="button" key={chat.id} aria-pressed={chat.id === chatId} onClick={() => setChatId(chat.id)}>{chat.name}（{chat.id}）</button>)}</div>}</div></div>
      {result && <Outcome result={result}/>}
      <div className="channel-foot"><button disabled={busy}>{busy ? "请稍候…" : "绑定"}</button></div>
    </form></details>;
}
