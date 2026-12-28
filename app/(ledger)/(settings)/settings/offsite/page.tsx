import { PageHead } from "@/components/page"
import { requireUser } from "@/lib/auth"
import { offsiteProblem, readOffsite } from "@/lib/offsite"
import { showTime } from "../channel-state"
import { OffsiteForm } from "../offsite-form"

export default async function OffsitePage() {
  await requireUser()
  const offsite = await readOffsite()
  const fields = { kind: offsite?.kind ?? "S3", endpoint: "", region: "", bucket: "", prefix: "", keyId: "", url: "", username: "", ...(offsite ? JSON.parse(offsite.config) : {}) }
  const status = offsite?.lastAt ? `上次成功：${showTime(offsite.lastAt)}，${(Number(offsite.lastSize) / 1048576).toFixed(1)} MB` : offsite ? "还没有上传过" : ""
  return <><PageHead title="异地备份" description="把每天的备份加密后，另存一份到自己的存储。"/><OffsiteForm fields={fields} enabled={offsite?.enabled ?? false} saved={Boolean(offsite)} status={status} problem={offsiteProblem(offsite)}/></>
}
