import { PageHead } from "@/components/page"
import { requireUser } from "@/lib/auth"
import { readTemplate } from "@/lib/notify-template-store"
import { TemplateForm } from "../template-form"

export default async function TemplatePage() {
  await requireUser()
  return <><PageHead title="通知模板" description="Telegram 和邮件里每日汇总的写法。"/><TemplateForm initial={await readTemplate()}/></>
}
