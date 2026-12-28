import { PageHead } from "@/components/page"
import { requireUser } from "@/lib/auth"
import { RATE_STEPS, rateSchedule, readRateSettings } from "@/lib/rate-schedule"
import { updateRateSettings } from "../actions"
import { showTime, zone } from "../channel-state"

export default async function RateSettingsPage({ searchParams }: { searchParams: Promise<{ notice?: string }> }) {
  await requireUser()
  const { notice } = await searchParams, rates = await readRateSettings()
  return <><PageHead title="汇率自动更新" description="按设定的时间从公开来源获取报价，用于折算报表。"/>
    {notice && <p className="notice" role="status">{notice}</p>}
    <section className="panel" id="rates">
      <p className="muted">当前：{rateSchedule(rates)}{rates.lastAt && ` · 上次成功：${showTime(rates.lastAt)}`}</p>
      {rates.on && rates.lastError && <p className="notice" role="alert">{rates.lastError}，半小时后重试。</p>}
      <form action={updateRateSettings}>
        <label className="check"><input type="checkbox" name="on" defaultChecked={rates.on}/>自动更新汇率</label>
        <div className="grid" style={{ margin: "12px 0" }}>
          <label>更新频率<select name="every" defaultValue={String(rates.every)}>{Object.entries(RATE_STEPS).reverse().map(([hours, name]) => <option key={hours} value={hours}>{name}</option>)}</select></label>
          <label>更新时间<input type="time" name="time" required defaultValue={rates.time}/><small>时区 {zone()}。一天更新多次时，从这个时间起算。</small></label>
        </div>
        <label className="check"><input type="checkbox" name="coins" defaultChecked={rates.coins}/>包含虚拟货币（USDT、USDC、XMR）</label>
        <p className="muted">每个日期保留一条报价，当天的虚拟货币为最新价，次日更新为收盘价。手动录入的报价不会被覆盖。</p>
        <button>保存</button>
      </form>
    </section>
  </>
}
