"use server"
import { refresh } from "next/cache"
import { requireUser } from "@/lib/auth"
import { db } from "@/lib/db"
import { readOffsite, readOffsiteForm, runOffsite, saveOffsite, testOffsite } from "@/lib/offsite"
import { targetProblem } from "@/lib/offsite-target"
import type { ChannelResult } from "./actions"

/** Saves the form. Asked to run, it also tries the service and sends the first copy. */
export async function saveOffsiteSettings(form: FormData): Promise<ChannelResult> {
  await requireUser()
  let saved = false
  try {
    const data = readOffsiteForm(form, await readOffsite())
    await saveOffsite(data)
    saved = true
    if (form.get("intent") !== "run") return { ok: true, saved, message: data.enabled ? "已保存，每天备份后会自动加密上传" : "已保存，目前没有启用" }
    const remark = await testOffsite(data.target)
    const name = await runOffsite()
    return { ok: true, saved, message: `已上传并核对：${name}` + (remark && "。" + remark) + (data.enabled ? "" : "。目前没有启用，不会每天上传") }
  } catch (error) { return { ok: false, saved, message: (saved ? "设置已保存，但备份没有成功：" : "") + (saved ? targetProblem(error) : error instanceof Error ? error.message : "操作失败，请重试") } }
  finally { refresh() }
}
export async function clearOffsiteSettings(): Promise<ChannelResult> {
  await requireUser()
  await db.offsiteBackup.deleteMany()
  refresh()
  return { ok: true, message: "已清除。已经上传的备份仍在原处，没有删除" }
}
