export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { db } = await import("./lib/db");
    await db.$queryRawUnsafe("PRAGMA journal_mode=WAL");
    const { installAudit } = await import("./lib/audit");
    // The ledger stays usable without its log. The page of the log says when it is not running.
    await installAudit(db).catch(error => console.error("操作日志启动失败", error instanceof Error ? error.message : "未知错误"));
    const { startJobs } = await import("./lib/jobs");
    startJobs();
  }
}
