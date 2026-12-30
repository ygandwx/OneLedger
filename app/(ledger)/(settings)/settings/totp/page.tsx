import { PageHead } from "@/components/page"
import { TotpField } from "@/components/totp-field"
import { currentSessionId, requireUser } from "@/lib/auth"
import { todayLocal } from "@/lib/calendar"
import { pendingTotp } from "@/lib/totp-change"
import { enrollmentQr } from "@/lib/totp-qr"
import { cancelTotp, confirmTotp, startTotp } from "../totp-action"

const messages = new Map([
  ["changed", "已换成新的验证器，其他设备的登录已退出。请删除验证器里旧的 OneLedger 条目，下次登录用新条目的验证码。"],
  ["cancelled", "已取消更换，原来的验证器继续有效。"],
  ["invalid", "请核对当前密码和现有验证器中的六位动态验证码。"],
  ["used", "这组验证码已使用。请等验证器显示下一组数字。"],
  ["limit", "尝试过于频繁，请在 15 分钟后重试。"],
  ["stale", "登录状态或验证码已变化，请刷新页面并使用最新验证码重试。"],
  ["expired", "新的二维码已过期，原来的验证器继续有效。请重新开始。"],
  ["code", "验证码不正确。请输入新条目显示的六位数字，并确认手机已开启自动设置时间。"],
])

export default async function TotpPage({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  await requireUser()
  const { result = "" } = await searchParams, sessionId = await currentSessionId()
  const secret = sessionId && await pendingTotp(sessionId), message = messages.get(result), label = "ledger " + todayLocal()
  const said = message && <p role={["changed", "cancelled"].includes(result) ? "status" : "alert"}>{message}</p>
  return <><PageHead title="二次验证" description="登录时除密码外，还要输入手机验证器上的六位动态验证码。"/>
    {secret ? <section className="panel"><h2>扫描新的二维码</h2>
      <p>用手机验证器扫描，会多出一个名为「OneLedger: {label}」的条目。二维码 30 分钟内有效。</p>
      {/* eslint-disable-next-line @next/next/no-img-element -- drawn on the server and inlined, so the key goes nowhere else */}
      <img className="totp-qr" src={await enrollmentQr(secret, label)} alt="新验证器绑定二维码" width={220} height={220}/>
      <details><summary>无法扫码？手动输入密钥</summary><p>在验证器中手动添加 OneLedger，选择基于时间、SHA-1、6 位数字、30 秒更新。</p><code className="secret">{secret}</code></details>
      <form action={confirmTotp} style={{ marginTop: 14 }}><div className="grid"><TotpField label="新条目显示的验证码"/></div>
        {said || <p className="muted">输入正确后才会更换，在此之前原来的验证器继续有效。更换后，其他设备需要重新登录。</p>}
        <p style={{ marginTop: 14 }}><button>确认更换</button></p></form>
      <form action={cancelTotp} style={{ marginTop: 10 }}><button className="link">取消更换</button></form>
    </section> : <section className="panel"><h2>更换验证器</h2>
      <p className="muted">换手机或换验证器应用时使用。先核对当前密码和现有验证码，再扫描新的二维码。</p>
      <form action={startTotp}><div className="grid">
        <label>当前密码<input type="password" name="currentPassword" autoComplete="current-password" required maxLength={200}/></label>
        <TotpField label="现有验证器的验证码"/></div>
        {said}<p style={{ marginTop: 14 }}><button>下一步，显示新二维码</button></p></form>
    </section>}
  </>
}
