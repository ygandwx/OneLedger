"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { InvalidRecord } from "@/lib/invalid-record";
import { readState } from "@/lib/jurisdictions";
import { isLedgerDate } from "@/lib/expense-date";
import { isCurrency, toMinor } from "@/lib/money";

export async function saveProfile(_error: string, form: FormData): Promise<string> {
  await requireUser();
  const field = (key: string) => String(form.get(key) ?? "").trim();
  const entityId = field("entityId");
  const fullName = field("fullName");
  const incorporationDate = field("incorporationDate") || null;
  const fiscalYearEnd = field("fiscalYearEnd") || null;
  const agentExpiresOn = field("agentExpiresOn") || null;
  const agentSiteId = field("agentSiteId") || null, agentCurrency = field("agentCurrency") || "USD";
  if (!isCurrency(agentCurrency)) return "请选择注册代理费用的币种";
  let agentFee: bigint | null = null;
  try { if (field("agentFee")) agentFee = toMinor(field("agentFee").replaceAll(",", ""), agentCurrency); } catch (error) { return "注册代理费用：" + (error instanceof Error ? error.message : "金额无效"); }
  if (agentFee !== null && agentFee < 0n) return "注册代理费用不能是负数";
  if (!fullName) return "请填写公司全称";
  if (incorporationDate && !isLedgerDate(incorporationDate)) return "请输入有效的成立日期";
  if (agentExpiresOn && !isLedgerDate(agentExpiresOn)) return "请输入有效的注册代理到期日";
  if (fiscalYearEnd && !isLedgerDate("2000-" + fiscalYearEnd)) return "财年结束日请填写有效的月-日，例如 12-31";
  let state = "";
  try { state = readState(field("jurisdiction"), field("state")); } catch (error) { return error instanceof InvalidRecord ? error.message : "注册州无效"; }
  const data = {
    state,
    fullName, incorporationDate, fiscalYearEnd,
    jurisdiction: field("jurisdiction"),
    registrationNumber: field("registrationNumber"),
    registeredAddress: field("registeredAddress"),
    officeAddress: field("officeAddress"),
    directors: field("directors"),
    shareholders: field("shareholders"),
    secretaryCompany: field("secretaryCompany"),
    agentSiteId, agentExpiresOn, agentFee, agentCurrency, ein: field("ein"), asn: field("asn"), arinOrg: field("arinOrg"), arinInfo: field("arinInfo"),
    notes: field("notes"),
  };
  let saved: boolean;
  try {
    saved = await db.$transaction(async tx => {
      const company = await tx.entity.findFirst({where:{id:entityId,type:"公司",archived:false}});
      if (!company) return false;
      await tx.companyProfile.upsert({where:{entityId},create:{entityId,...data},update:data});
      return true;
    });
  } catch {
    return "档案保存失败，请重试";
  }
  if (!saved) return "该主体不是使用中的公司，请核对主体资料";
  revalidatePath("/companies");
  redirect("/companies?" + new URLSearchParams({entityId, saved:"1"}));
}
