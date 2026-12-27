import type { CompanyProfile, Prisma } from "@prisma/client";
import { addDays, dateInMonth, validDate } from "./calendar";
import { InvalidRecord } from "./invalid-record";
import { ENDED_STATUSES } from "./recurring-lifecycle";

type Profile = Pick<CompanyProfile, "jurisdiction" | "state" | "fullName" | "incorporationDate" | "fiscalYearEnd"> & { agentExpiresOn?: string | null };
export type Filing = {
  key: string; type: string; title: string; frequency: "每年" | "每季" | "每月"; note: string; source?: string;
  /** The next date it falls due. Null while the profile lacks what it is counted from. */
  due: string | null; needs?: string; anchorDay?: number; optional?: boolean; reminderDays?: string;
};

const MONTH_END = 31;
const parts = (date: string) => date.split("-").map(Number);
const lastDay = (date: string) => addDays(date, 1).endsWith("-01");

/** Filings a company of this kind usually has. They are a starting point to check against the registry or the agent, not advice. */
export function filings(profile: Profile, today: string): Filing[] {
  const born = profile.incorporationDate, bornYear = born ? parts(born)[0] : 0, year = parts(today)[0];
  const next = (dates: (y: number) => string, ok: (y: number) => boolean = () => true) => {
    for (let y = Math.max(year - 3, bornYear); y <= year + 4; y++) { const date = dates(y); if (date >= today && ok(y)) return date; }
    return null;
  };
  /** Counted from the day of incorporation, from the first anniversary on. */
  const anniversary = (shift: (date: string) => string = d => d) => born ? next(y => shift(dateInMonth(y, parts(born)[1], parts(born)[2])), y => y > bornYear) : null;
  /** Counted in months from the end of a financial year. */
  const yearEnd = (y: number) => { const [m, d] = parts(profile.fiscalYearEnd!); return dateInMonth(y, m, d); };
  const endOnLast = Boolean(profile.fiscalYearEnd && lastDay(yearEnd(2001)));
  const afterYear = (months: number, extra = 0) => profile.fiscalYearEnd ? next(y => {
    const [, m, d] = parts(yearEnd(y));
    return addDays(dateInMonth(y, m + months, endOnLast ? MONTH_END : d), extra);
  }, y => !born || yearEnd(y) > born) : null;
  /** A fixed day of the year, from the year after incorporation. */
  const fixed = (month: number, day: number, first = bornYear + 1) => next(y => dateInMonth(y, month, day), y => y >= first);
  const bornNeed = born ? undefined : "成立日期", yearNeed = profile.fiscalYearEnd ? undefined : "财年结束日";
  const monthEnd = endOnLast ? MONTH_END : undefined;
  const agent = (title: string): Filing => ({ key: "agent", type: "地址续费", title, frequency: "每年", reminderDays: "30,7,1", optional: true,
    ...(profile.agentExpiresOn && profile.agentExpiresOn >= today ? { due: profile.agentExpiresOn, note: "公司档案里填写的注册代理到期日。" } : { due: anniversary(), needs: bornNeed, note: "先按成立周年日填写，请改成代理账单上的到期日。" }) });
  const llc = /\bL\.?\s?L\.?\s?C\b/i.test(profile.fullName);

  switch (profile.jurisdiction) {
    case "中国香港": return [
      { key: "hk-nar1", type: "年报", title: "周年申报表（NAR1）", frequency: "每年", due: anniversary(d => addDays(d, 42)), needs: bornNeed, reminderDays: "42,14,3,1", note: "私人公司在成立周年日后 42 天内交公司注册处，逾期费用会大幅提高。", source: "https://www.cr.gov.hk/sc/compliance/annual-return/private-company.htm" },
      { key: "hk-br", type: "年审", title: "商业登记证续期", frequency: "每年", due: anniversary(), needs: bornNeed, reminderDays: "30,7,1", note: "按一年期证书计算。如果领的是三年期证书，请改成证书上的届满日期。", source: "https://www.ird.gov.hk/chs/tax/bus.htm" },
      { key: "hk-profits", type: "税务申报", title: "利得税报税表", frequency: "每年", due: next(y => `${y}-05-02`, y => !born || `${y}-05-02` >= dateInMonth(bornYear, parts(born)[1] + 18, parts(born)[2])), reminderDays: "30,7,1", note: "税务局每年 4 月初发出，一般须在发出后 1 个月内交回，可申请延期。新公司的首份通常在成立约 18 个月后收到，请以报税表上的日期为准。", source: "https://www.gov.hk/sc/residents/taxes/taxfiling/filing/types/profitstax.htm" },
      agent("公司秘书和注册地址续费"),
    ];
    case "新加坡": return [
      { key: "sg-ar", type: "年报", title: "ACRA 年度申报（Annual Return）", frequency: "每年", due: afterYear(7), anchorDay: monthEnd, needs: yearNeed, reminderDays: "30,7,1", note: "非上市公司在财年结束后 7 个月内提交。", source: "https://www.acra.gov.sg/how-to-guides/filing-annual-returns-ars/what-is-an-annual-return" },
      { key: "sg-tax", type: "税务申报", title: "IRAS 公司所得税申报（Form C-S / C）", frequency: "每年", due: fixed(11, 30), anchorDay: MONTH_END, reminderDays: "30,7,1", note: "每年 11 月 30 日前提交。", source: "https://www.iras.gov.sg/taxes/corporate-income-tax" },
      { key: "sg-eci", type: "税务申报", title: "IRAS 预估应税收入（ECI）", frequency: "每年", due: afterYear(3), anchorDay: monthEnd, needs: yearNeed, optional: true, note: "财年结束后 3 个月内提交。营业额和预估应税收入符合条件时可以免报，请先核对。", source: "https://www.iras.gov.sg/taxes/corporate-income-tax/estimated-chargeable-income-(eci)-filing" },
      { key: "sg-agm", type: "年审", title: "年度股东大会（AGM）", frequency: "每年", due: afterYear(6), anchorDay: monthEnd, needs: yearNeed, optional: true, note: "财年结束后 6 个月内召开。符合条件的私人公司可以不开。", source: "https://www.acra.gov.sg/how-to-guides/annual-general-meetings/what-is-an-agm" },
      agent("公司秘书和注册地址续费"),
    ];
    case "英国": return [
      { key: "uk-cs", type: "年审", title: "确认声明（Confirmation Statement）", frequency: "每年", due: anniversary(d => addDays(d, 13)), needs: bornNeed, reminderDays: "14,7,1", note: "每 12 个月一次，周期结束后 14 天内提交。如果曾提前提交，周期会改变，请以 Companies House 显示的日期为准。", source: "https://www.gov.uk/guidance/filing-your-companys-confirmation-statement" },
      { key: "uk-accounts", type: "年报", title: "年度账目（Companies House）", frequency: "每年", due: afterYear(9), anchorDay: monthEnd, needs: yearNeed, reminderDays: "30,14,3,1", note: "财年结束后 9 个月内提交。成立后的首份账目期限不同，通常为成立后 21 个月。逾期会自动罚款。", source: "https://www.gov.uk/prepare-file-annual-accounts-for-limited-company" },
      { key: "uk-ctpay", type: "税务申报", title: "缴纳公司税（Corporation Tax）", frequency: "每年", due: afterYear(9, 1), needs: yearNeed, reminderDays: "30,7,1", note: "会计期间结束后 9 个月零 1 天前缴纳，或告知税局无须缴税。", source: "https://www.gov.uk/prepare-file-annual-accounts-for-limited-company" },
      { key: "uk-ct600", type: "税务申报", title: "公司税申报（CT600）", frequency: "每年", due: afterYear(12), anchorDay: monthEnd, needs: yearNeed, reminderDays: "30,7,1", note: "会计期间结束后 12 个月内提交。", source: "https://www.gov.uk/prepare-file-annual-accounts-for-limited-company" },
      agent("注册地址续费"),
    ];
    case "爱沙尼亚": return [
      { key: "ee-report", type: "年报", title: "年度报告（Annual Report）", frequency: "每年", due: afterYear(6), anchorDay: monthEnd, needs: yearNeed, reminderDays: "60,30,7,1", note: "财年结束后 6 个月内在 e-Business Register 提交，没有业务也要提交。", source: "https://www.rik.ee/en/e-business-register/annual-report" },
      { key: "ee-vat", type: "税务申报", title: "增值税月报（KMD）", frequency: "每月", due: monthly(today, 20), anchorDay: 20, optional: true, reminderDays: "5,1", note: "只有登记了增值税号才需要，每月 20 日前申报上月。请向会计确认。", source: "https://www.emta.ee/en" },
      agent("联系人和法定地址续费"),
    ];
    case "中国大陆": return [
      { key: "cn-report", type: "年报", title: "工商年报（企业信用信息公示）", frequency: "每年", due: fixed(6, 30), anchorDay: 30, reminderDays: "60,30,7,1", note: "每年 1 月 1 日至 6 月 30 日报送上一年度，新公司从成立次年开始。", source: "https://www.gov.cn/zhengce/2014-08/23/content_2739774.htm" },
      { key: "cn-cit", type: "税务申报", title: "企业所得税汇算清缴", frequency: "每年", due: fixed(5, 31), anchorDay: MONTH_END, reminderDays: "60,30,7,1", note: "年度结束后 5 个月内办理。", source: "https://jiangsu.chinatax.gov.cn/col/col9657/index.html" },
      { key: "cn-quarter", type: "税务申报", title: "季度报税（企业所得税预缴、增值税等）", frequency: "每季", due: quarterly(today, 15), anchorDay: 15, reminderDays: "10,3,1", note: "季度结束后 15 日内。遇节假日会顺延，以税务局公布的征期为准。一般纳税人的增值税按月申报，请另加事项。", source: "https://fgk.chinatax.gov.cn/" },
      agent("注册地址或代账服务续费"),
    ];
    case "美国": return [
      { key: "us-5472", type: "税务申报", title: "联邦申报（Form 5472 + 1120）", frequency: "每年", due: fixed(4, 15), reminderDays: "60,30,7,1", optional: !llc, note: llc ? "适用于由一位外国人或一家外国公司全资持有、未选择按公司纳税的 LLC，每年 4 月 15 日前报上一年度，漏报罚款很重。其他情况请向会计确认。" : "公司类型不同，表格和期限也不同，请向会计确认。", source: "https://www.irs.gov/forms-pubs/about-form-5472" },
      ...stateFilings(),
      agent("注册代理（Registered Agent）续费"),
    ];
    default: return [
      { key: "annual", type: "年审", title: "年审或政府年费", frequency: "每年", due: anniversary(), needs: bornNeed, reminderDays: "60,30,7,1", note: "这个注册地没有预设规则，先按成立周年日填写。请向注册代理核对日期和要求。" },
      agent("注册代理和注册地址续费"),
    ];
  }

  function stateFilings(): Filing[] {
    const { state } = profile, month = born ? parts(born)[1] : 0;
    if (state === "科罗拉多州") return [{ key: "us-co", type: "年报", title: "科罗拉多州定期报告（Periodic Report）", frequency: "每年", due: born ? next(y => dateInMonth(y, month + 2, MONTH_END), y => y > bornYear) : null, anchorDay: MONTH_END, needs: bornNeed, reminderDays: "60,30,7,1", note: "默认在成立月份之后第 2 个月的月底前提交，逾期会变为不合规并加收费用。", source: "https://www.coloradosos.gov/pubs/business/FAQs/reports.html" }];
    if (state === "怀俄明州") return [{ key: "us-wy", type: "年报", title: "怀俄明州年报（Annual Report）", frequency: "每年", due: born ? next(y => dateInMonth(y, month, 1), y => y > bornYear) : null, anchorDay: 1, needs: bornNeed, reminderDays: "30,7,1", note: "每年成立月份的第一天前提交并缴费，长期不交会被解散。", source: "https://wyobiz.wyo.gov/" }];
    if (llc && ["新墨西哥州", "俄亥俄州"].includes(state)) return [];
    return [{ key: "us-state", type: "年报", title: `${state || "注册州"}年报或特许税`, frequency: "每年", due: anniversary(), needs: bornNeed, reminderDays: "60,30,7,1", optional: true, note: (state ? "" : "档案里还没有填写注册州。") + "各州的要求和日期不同，这里先按成立周年日填写，请在州政府网站核对。" }];
  }
}
/** What needs no filing is worth saying too, since letters asking for payment are common. */
export const filingNote = (profile: Profile) => profile.jurisdiction === "美国" && ["新墨西哥州", "俄亥俄州"].includes(profile.state) && /\bL\.?\s?L\.?\s?C\b/i.test(profile.fullName) ? `${profile.state}不要求 LLC 提交州年报。收到要求缴纳「年报费」的信件时，请先核对真伪。` : "";

function monthly(today: string, day: number) {
  const [y, m] = parts(today), date = dateInMonth(y, m, day);
  return date >= today ? date : dateInMonth(y, m + 1, day);
}
function quarterly(today: string, day: number) {
  const [y] = parts(today);
  return [1, 4, 7, 10, 13].map(month => dateInMonth(y, month, day)).find(date => date >= today)!;
}

const openItem = { status: { notIn: ENDED_STATUSES } };
/** Takes the choices made for one company: a reminder, not needed, or left for later. */
export async function reviewFilings(tx: Prisma.TransactionClient, entityId: string, form: FormData, today: string) {
  const entity = await tx.entity.findUniqueOrThrow({ where: { id: entityId }, include: { profile: true, recurringItems: { where: { ...openItem, complianceKey: { not: "" } } } } });
  if (!entity.profile || entity.archived) throw new InvalidRecord("请先建立公司档案");
  let added = 0;
  for (const filing of filings(entity.profile, today)) {
    const choice = String(form.get("choice:" + filing.key) ?? ""), key = { entityId, key: filing.key };
    if (!choice || entity.recurringItems.some(i => i.complianceKey === filing.key)) continue;
    if (choice === "skip") { await tx.complianceSkip.upsert({ where: { entityId_key: key }, create: key, update: {} }); continue; }
    await tx.complianceSkip.deleteMany({ where: key });
    if (choice !== "add") continue;
    const nextDue = String(form.get("due:" + filing.key) ?? "");
    if (!validDate(nextDue) || nextDue < today) throw new InvalidRecord(`请填写「${filing.title}」的下次到期日，且不能早于今天`);
    await tx.recurringItem.create({ data: { entityId, complianceKey: filing.key, type: filing.type, title: filing.title, frequency: filing.frequency, nextDue,
      // The usual day only holds while the suggested date is kept.
      anchorDay: nextDue === filing.due && filing.anchorDay ? filing.anchorDay : Number(nextDue.slice(8)), reminderDays: filing.reminderDays ?? "30,7,1", notes: [filing.note, filing.source && `[官方说明](${filing.source})`].filter(Boolean).join("\n\n") } });
    added++;
  }
  return added;
}
