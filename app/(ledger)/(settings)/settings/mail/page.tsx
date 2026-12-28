import { PageHead } from "@/components/page"
import { requireUser } from "@/lib/auth"
import { readMail, type MailChannel } from "@/lib/notify-channels"
import { lastSent, waiting } from "../channel-state"
import { MailForm } from "../mail-form"

function mailFields({ config }: MailChannel) {
  return { host: config.host ?? "", port: String(config.port ?? 465), security: config.security ?? "ssl", username: config.username ?? "", from: config.from === config.username ? "" : config.from ?? "", to: (config.to ?? []).join(", ") }
}

export default async function MailPage() {
  await requireUser()
  const [mail, pending] = await Promise.all([readMail(), waiting("邮件")]), state = lastSent(mail)
  return <><PageHead title="邮件" description="通过自己的邮箱接收到期提醒。"/>
    {/* The password stays on the server. */}
    <MailForm mail={mailFields(mail)} enabled={mail.enabled} hasSecret={Boolean(mail.secret)} problem={state.problem} status={[state.status, pending].filter(Boolean).join(" · ")}/></>
}
