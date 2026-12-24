"use client"
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

const amount = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 12 })
const short = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 })

/** Income and spending keep the same colour on every chart; the subject is named in the caption instead. */
export function Trend({ points, currency }: { points: { month: string; income: number; expense: number }[]; currency: string }) {
  const series = [["income", "收入"], ["expense", "支出"]] as const
  return <div style={{ width: "100%", minWidth: 0, height: 220 }}>
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={points} margin={{ top: 10, right: 16, left: 0, bottom: 0 }} accessibilityLayer>
        <CartesianGrid stroke="#e1e5eb" vertical={false} />
        <XAxis dataKey="month" tick={{ fontSize: 12, fill: "#5b6778" }} axisLine={{ stroke: "#c5ccd6" }} tickLine={false} minTickGap={16} />
        <YAxis tick={{ fontSize: 12, fill: "#5b6778" }} axisLine={false} tickLine={false} width={56} tickFormatter={value => short.format(value)} />
        <Tooltip cursor={{ stroke: "#97a2b1" }} formatter={(value, name) => [`${amount.format(Number(value))} ${currency}`, name]}
          contentStyle={{ borderRadius: 6, borderColor: "#c5ccd6", fontSize: 13 }} itemStyle={{ color: "#17202e" }} />
        {series.map(([key, label]) => <Line key={key} dataKey={key} name={label} type="linear" stroke={`var(--${key})`} strokeWidth={2}
          dot={{ r: points.length > 12 ? 0 : 3, fill: `var(--${key})`, stroke: "#fff", strokeWidth: 1 }} activeDot={{ r: 5 }} isAnimationActive={false} />)}
      </LineChart>
    </ResponsiveContainer>
  </div>
}
