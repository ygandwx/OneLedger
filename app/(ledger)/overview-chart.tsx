"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const amount = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 12 });
const short = new Intl.NumberFormat("zh-CN", { notation: "compact", maximumFractionDigits: 1 });

/** Income beside spending for each month or year. */
export function OverviewChart({ points, currency, label }: { points: { key: string; income: number; expense: number }[]; currency: string; label: string }) {
  return <div role="group" aria-label={label} style={{ width: "100%", minWidth: 0, height: 260 }}>
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={points} margin={{ top: 10, right: 8, left: 0, bottom: 0 }} barGap={2} barCategoryGap="24%" accessibilityLayer>
        <CartesianGrid stroke="#e1e5eb" vertical={false}/>
        <XAxis dataKey="key" tick={{ fontSize: 12, fill: "#5b6778" }} axisLine={{ stroke: "#c5ccd6" }} tickLine={false} minTickGap={8}/>
        <YAxis tick={{ fontSize: 12, fill: "#5b6778" }} axisLine={false} tickLine={false} width={56} tickFormatter={value => short.format(value)}/>
        <Tooltip isAnimationActive={false} cursor={{ fill: "#eef1f5" }} formatter={(value, name) => [`${amount.format(Number(value))} ${currency}`, name]}
          contentStyle={{ borderRadius: 6, borderColor: "#c5ccd6", fontSize: 13 }} itemStyle={{ color: "#17202e" }}/>
        <Bar dataKey="income" name="收入" fill="var(--income)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false}/>
        <Bar dataKey="expense" name="支出" fill="var(--expense)" radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false}/>
      </BarChart>
    </ResponsiveContainer>
  </div>;
}
