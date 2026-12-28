"use client";

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const day = (time: number) => new Date(time).toISOString().slice(0, 10);

/** Days sit at their true distance, so a gap in the quotes shows as a longer stretch. */
export function RateChart({ points, digits, label }: { points: { date: string; rate: number; source: string }[]; digits: number; label: string }) {
  const data = points.map(point => ({ ...point, time: Date.parse(point.date + "T00:00:00Z") }));
  const sparse = data.length <= 12;
  const years = new Set(points.map(point => point.date.slice(0, 4))).size > 1;
  return <div role="group" aria-label={label + " 走势图"} style={{ width: "100%", minWidth: 0, height: 280 }}>
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 0 }} accessibilityLayer>
        <CartesianGrid stroke="#e1e5eb" vertical={false}/>
        <XAxis dataKey="time" type="number" scale="time" domain={["dataMin", "dataMax"]} ticks={sparse ? data.map(point => point.time) : undefined} tickFormatter={time => day(time).slice(years ? 2 : 5)}
          tick={{ fontSize: 12, fill: "#5b6778" }} axisLine={{ stroke: "#c5ccd6" }} tickLine={false} minTickGap={28}/>
        <YAxis domain={["auto", "auto"]} tickFormatter={value => Number(value).toFixed(digits)} tick={{ fontSize: 12, fill: "#5b6778" }} axisLine={false} tickLine={false} width={72}/>
        <Tooltip isAnimationActive={false} cursor={{ stroke: "#97a2b1" }} labelFormatter={time => day(Number(time))} formatter={(value, _name, item) => [`${Number(value).toFixed(digits)}（${item.payload.source}）`, label]}
          contentStyle={{ borderRadius: 6, borderColor: "#c5ccd6", fontSize: 13 }} itemStyle={{ color: "#17202e" }}/>
        <Line dataKey="rate" type="linear" stroke="var(--brand)" strokeWidth={2} strokeLinejoin="round" dot={sparse ? { r: 4, fill: "var(--brand)", stroke: "#fff", strokeWidth: 2 } : false} activeDot={{ r: 5 }} isAnimationActive={false}/>
      </LineChart>
    </ResponsiveContainer>
  </div>;
}
