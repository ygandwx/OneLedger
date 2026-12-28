import type { CompanyProfile } from "@prisma/client";

type ProfileField = { key: Exclude<keyof CompanyProfile,"entityId"|"agentCurrency">; label:string; multiline?:boolean };
/** Fields only some companies have, left out of the page while they are empty. */
export const optionalFields = new Set<string>(["agentSiteId", "agentExpiresOn", "agentFee", "ein", "asn", "arinOrg", "arinInfo"]);
export const profileFields: ProfileField[] = [
  { key:"fullName", label:"公司全称" },
  { key:"jurisdiction", label:"注册地" },
  { key:"state", label:"注册州" },
  { key:"registrationNumber", label:"注册编号" },
  { key:"incorporationDate", label:"成立日期" },
  { key:"registeredAddress", label:"注册地址" },
  { key:"officeAddress", label:"办公地址" },
  { key:"fiscalYearEnd", label:"财年结束日（月-日）" },
  { key:"directors", label:"董事", multiline:true },
  { key:"shareholders", label:"股东", multiline:true },
  { key:"secretaryCompany", label:"秘书公司或注册代理" },
  { key:"agentSiteId", label:"注册代理服务商" },
  { key:"agentExpiresOn", label:"注册代理到期日" },
  { key:"agentFee", label:"注册代理费用" },
  { key:"ein", label:"EIN（美国雇主识别号）" },
  { key:"asn", label:"ASN" },
  { key:"arinOrg", label:"IP 注册局组织（ARIN、APNIC、RIPE）" },
  { key:"arinInfo", label:"IP 注册局登记信息", multiline:true },
  { key:"notes", label:"备注", multiline:true },
];
