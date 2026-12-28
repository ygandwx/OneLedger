import { PageHead } from "@/components/page"
import { TotpField } from "@/components/totp-field"
import { requireUser } from "@/lib/auth"
import { changePassword } from "../password-action"

const passwordMessages = new Map([
  ["changed", "密码已修改。其他设备的登录已退出。"],
  ["length", "新密码须为 12 至 200 个字符。"],
  ["mismatch", "两次输入的新密码不一致。"],
  ["invalid", "请核对当前密码和验证器中的六位动态验证码。"],
  ["used", "这组验证码已使用。请等验证器显示下一组数字。"],
  ["limit", "尝试过于频繁，请在 15 分钟后重试。"],
  ["stale", "登录状态或验证码已变化，请刷新页面并使用最新验证码重试。"],
])

export default async function PasswordPage({ searchParams }: { searchParams: Promise<{ password?: string }> }) {
  await requireUser()
  const { password } = await searchParams
  const passwordMessage = passwordMessages.get(password ?? "")
  return <><PageHead title="修改密码"/>
    <section className="panel" id="password">
      <form action={changePassword}>
        <div className="grid">
          <label>当前密码<input type="password" name="currentPassword" autoComplete="current-password" required maxLength={200}/></label>
          <label>新密码（12 至 200 个字符）<input type="password" name="newPassword" autoComplete="new-password" required minLength={12} maxLength={200}/></label>
          <label>确认新密码<input type="password" name="confirmPassword" autoComplete="new-password" required minLength={12} maxLength={200}/></label>
          <TotpField />
        </div>
        <p className="muted">请使用新一组验证码。保存后，其他设备需要用新密码重新登录。</p>
        {passwordMessage && <p role={password === "changed" ? "status" : "alert"}>{passwordMessage}</p>}
        <button>保存新密码</button>
      </form>
    </section>
  </>
}
