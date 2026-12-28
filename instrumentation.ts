export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    // The usual quarter of a second for each address is too short for far-away servers and gives up on them at random.
    const { setDefaultAutoSelectFamilyAttemptTimeout } = await import("node:net");
    setDefaultAutoSelectFamilyAttemptTimeout(3000);
    const { db } = await import("./lib/db");
    await db.$queryRawUnsafe("PRAGMA journal_mode=WAL");
    const { installAudit } = await import("./lib/audit");
    // The ledger stays usable without its log. The page of the log says when it is not running.
    await installAudit(db).catch(error => console.error("操作日志启动失败", error instanceof Error ? error.message : "未知错误"));
    const { startJobs } = await import("./lib/jobs");
    startJobs();
  }
}
