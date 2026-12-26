import type { Prisma } from "@prisma/client"
import { db } from "@/lib/db"
import { defaultTemplate, type Template } from "@/lib/notify-template"

export async function readTemplate(reader: Prisma.TransactionClient = db): Promise<Template> {
  return await reader.notifyTemplate.findUnique({ where: { id: 1 }, select: { subject: true, body: true, item: true } }) ?? defaultTemplate
}
/** Without a template the built-in wording applies again. */
export async function saveTemplate(template: Template | null) {
  if (template) await db.notifyTemplate.upsert({ where: { id: 1 }, create: { id: 1, ...template }, update: template })
  else await db.notifyTemplate.deleteMany()
}
