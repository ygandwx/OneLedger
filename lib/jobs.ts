import cron from "node-cron";
import { notifyTick } from "./reminders";
import { nightlyBackup } from "./offsite";
import { updateRatesIfDue } from "./rate-schedule";
import { checkDomains } from "./domains";
import { syncDue } from "./whmcs";

const state = globalThis as typeof globalThis & { ledgerJobsStarted?: boolean };
export function startJobs() {
  if (state.ledgerJobsStarted) return;
  const timezone = process.env.TZ || "Asia/Shanghai";
  const jobs: [string, string, () => Promise<unknown>][] = [
    // The times are chosen in the settings.
    ["检查到期和发送通知", "* * * * *", () => notifyTick()],
    // Before the usual time of the reminders, so that a renewal that has gone through is not announced.
    ["检查域名和证书", process.env.DOMAIN_CRON || "30 8 * * *", checkDomains],
    ["备份账本", process.env.BACKUP_CRON || "30 3 * * *", nightlyBackup],
    ["同步 WHMCS", process.env.WHMCS_CRON || "20 * * * *", () => syncDue()],
    // The time is chosen in the settings.
    ["更新汇率", "*/5 * * * *", () => updateRatesIfDue()],
  ];
  for (const [name, expression] of jobs) {
    if (!cron.validate(expression)) throw new Error(name + "的 cron 表达式无效");
  }
  new Intl.DateTimeFormat("zh-CN", { timeZone: timezone });
  for (const [name, expression, job] of jobs) {
    cron.schedule(expression, async () => {
      try { await job(); }
      catch (error) { console.error(name + "失败", error instanceof Error ? error.message : "未知错误"); }
    }, { name, timezone, noOverlap: true });
  }
  state.ledgerJobsStarted = true;
}
