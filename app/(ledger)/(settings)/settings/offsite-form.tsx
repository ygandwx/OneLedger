"use client";

import { useState, useTransition, type FormEvent } from "react";
import type { ChannelResult } from "./actions";
import { clearOffsiteSettings, saveOffsiteSettings } from "./offsite-actions";

const services = [
  ["Cloudflare R2", "https://账户ID.r2.cloudflarestorage.com", "auto"], ["阿里云 OSS", "https://s3.oss-cn-hangzhou.aliyuncs.com", "cn-hangzhou"], ["腾讯云 COS", "https://cos.ap-guangzhou.myqcloud.com", "ap-guangzhou"], ["AWS S3", "https://s3.us-east-1.amazonaws.com", "us-east-1"],
];
type Fields = { kind: string; endpoint: string; region: string; bucket: string; prefix: string; keyId: string; url: string; username: string };
type Props = { fields: Fields; enabled: boolean; saved: boolean; status: string; problem: string };
/** What was typed stays in place when saving fails; the secrets are emptied once they are stored. */
export function OffsiteForm({ fields, enabled, saved, status, problem }: Props) {
  const [on, setOn] = useState(enabled || !saved), [value, setValue] = useState(fields), [secrets, setSecrets] = useState({ secret: "", passphrase: "", confirm: "" });
  const [result, setResult] = useState<ChannelResult | null>(null), [confirming, setConfirming] = useState(false), [busy, start] = useTransition();
  const input = (key: keyof Fields) => ({ name: key, value: value[key], autoComplete: "off", onChange: (event: { target: { value: string } }) => setValue(v => ({ ...v, [key]: event.target.value })) });
  const hidden = (key: keyof typeof secrets) => ({ name: key, type: "password", autoComplete: "new-password", value: secrets[key], onChange: (event: { target: { value: string } }) => setSecrets(s => ({ ...s, [key]: event.target.value })) });
  const offline = (): ChannelResult => ({ ok: false, message: "没有连上服务器，请重试" });
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
    setResult(null);
    start(async () => { const answer = await saveOffsiteSettings(form).catch(offline); setResult(answer); if (answer.saved) setSecrets({ secret: "", passphrase: "", confirm: "" }); });
  }
  const clear = () => start(async () => { const answer = await clearOffsiteSettings().catch(offline); setResult(answer); setConfirming(false); if (answer.ok) setOn(true); });
  const s3 = value.kind === "S3", keep = saved ? "已保存，留空则不修改" : "";
  return <section className="panel channel" id="offsite">
    <div className="channel-head"><h2>存储位置</h2><span className={"badge" + (problem ? " bad" : enabled ? " good" : "")}>{!saved ? "未配置" : problem ? "需要处理" : enabled ? "已启用" : "已停用"}</span></div>
    <p className="muted">每天自动备份后，把账本和附件加密上传到您自己的存储，保留最近 30 份。存储服务只能看到加密后的文件。</p>
    <form onSubmit={submit}><div className="grid">
      <label>存储类型<select {...input("kind")}><option value="S3">对象存储（兼容 S3）</option><option value="WebDAV">WebDAV（坚果云、Nextcloud 等）</option></select></label>
      {s3 ? <>
        <div className="wide"><p className="muted">常用服务（点一下填入示例地址，再改成您自己的区域）</p><div className="segments" role="group" aria-label="常用服务">{services.map(([name, endpoint, region]) =>
          <button type="button" key={name} aria-pressed={value.endpoint === endpoint} onClick={() => setValue(v => ({ ...v, endpoint, region }))}>{name}</button>)}</div></div>
        <label>服务地址<input required maxLength={253} placeholder="https://" {...input("endpoint")}/><small>不含存储桶名称。</small></label>
        <label>区域<input maxLength={40} placeholder="auto" {...input("region")}/></label>
        <label>存储桶<input required maxLength={63} {...input("bucket")}/><small>请使用私有存储桶。</small></label>
        <label>目录<input maxLength={200} placeholder="选填，例如 oneledger" {...input("prefix")}/></label>
        <label>Access Key ID<input required maxLength={200} {...input("keyId")}/></label>
      </> : <>
        <label className="wide">WebDAV 目录地址<input required maxLength={500} placeholder="https://dav.jianguoyun.com/dav/oneledger/" {...input("url")}/><small>目录不存在时会自动创建一级。坚果云要用「安全选项」里生成的应用密码。</small></label>
        <label>用户名<input required maxLength={200} {...input("username")}/></label>
      </>}
      <label>{s3 ? "Secret Access Key" : "密码"}<input maxLength={500} required={!saved} placeholder={keep} {...hidden("secret")}/><small>保存后不再显示。</small></label>
      <label>备份口令<input maxLength={200} minLength={12} required={!saved} placeholder={keep} {...hidden("passphrase")}/><small>至少 12 个字符，用来加密备份。</small></label>
      {(!saved || secrets.passphrase) && <label>再次输入备份口令<input maxLength={200} required {...hidden("confirm")}/></label>}
    </div>
      <p className="notice" style={{ marginTop: 14 }}>请把备份口令另外保存在这台服务器以外的地方。恢复时必须用它，忘记后谁都无法打开备份。更换口令后，旧的备份仍要用旧口令打开。</p>
      <label className="check"><input type="checkbox" name="enabled" checked={on} onChange={event => setOn(event.target.checked)}/>启用，每天备份后自动上传</label>
      {status && <p className="muted">{status}</p>}
      {problem && !result && <p className="notice error" role="alert">{problem}</p>}
      {result && <p className={result.ok ? "notice" : "notice error"} role={result.ok ? "status" : "alert"}>{result.message}</p>}
      <div className="channel-foot"><button name="intent" value="save" disabled={busy}>保存</button>
        <button className="secondary" name="intent" value="run" disabled={busy}>{busy ? "请稍候…" : "保存并立即备份一次"}</button>
        {saved && !confirming && <button type="button" className="link danger-link" disabled={busy} onClick={() => setConfirming(true)}>清除配置</button>}
        {confirming && <><span>清除后不再上传，保存的密钥和口令也会删除。</span><button type="button" className="danger" disabled={busy} onClick={clear}>确认清除</button><button type="button" className="secondary" onClick={() => setConfirming(false)}>取消</button></>}</div>
    </form></section>;
}
