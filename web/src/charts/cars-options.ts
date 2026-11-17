import { formatDelta } from "@/lib/format";
import { escapeHtml as esc } from "@/lib/escape";
import type { CarTeam } from "@/lib/types";
import { onGround, type Theme } from "@/lib/colors";
import type { EChartsOption } from "./echarts";
import type { ChartPalette } from "./palette";
import { END_LABELS, endLabelSeries, lastPoint, tooltipName } from "./series-label";

const ROW = 34;

/** Gap to the fastest car, split by kind of stretch (bars) with the net gap marked (diamond). */
export function buildGapOption(teams: CarTeam[], labels: string[], pal: ChartPalette, theme: Theme): { option: EChartsOption; height: number } {
  const rich: Record<string, object> = { name: { color: pal.ink, fontSize: 13, fontFamily: pal.font, padding: [0, 0, 0, 2] } };
  teams.forEach((t, i) => {
    rich[`d${i}`] = { color: onGround(t.color, theme), fontSize: 13, padding: [0, 4, 0, 0] };
  });
  const names = teams.map((t, i) => `{d${i}|●}{name|${t.team}}`);
  const extent = Math.max(0.2, ...teams.flatMap((t) => [Math.abs(t.gap), ...t.vs_reference.map(Math.abs)]));
  const height = teams.length * ROW + 64;
  const option: EChartsOption = {
    animation: false,
    textStyle: { fontFamily: pal.font },
    grid: { left: 150, right: 64, top: 14, bottom: 30 },
    xAxis: {
      type: "value",
      min: (v: { min: number }) => Math.min(-0.1, Math.floor((v.min - 0.05) * 10) / 10),
      max: Math.ceil((extent + 0.3) * 5) / 5 + 0.3,
      axisLabel: { color: pal.ink2, fontSize: 12, fontFamily: pal.font, formatter: (v: number) => formatDelta(v, 1) },
      splitLine: { lineStyle: { color: pal.rule, opacity: 0.6 } },
      axisLine: { show: false },
      name: "seconds slower than the fastest car",
      nameLocation: "middle",
      nameGap: 24,
      nameTextStyle: { color: pal.ink2, fontSize: 12, fontFamily: pal.font },
    },
    yAxis: {
      type: "category",
      inverse: true,
      data: teams.map((t) => t.team),
      axisTick: { show: false },
      axisLine: { lineStyle: { color: pal.ink3 } },
      axisLabel: { formatter: (_: string, i: number) => names[i] ?? "", rich, color: pal.ink },
    },
    series: [
      ...labels.map((label, k) => ({
        name: label,
        type: "bar" as const,
        stack: "gap",
        barWidth: 14,
        itemStyle: { color: pal.stretch[k], borderColor: pal.sheet, borderWidth: 1 },
        data: teams.map((t) => t.vs_reference[k] ?? 0),
        z: 2,
      })),
      {
        name: "Net gap",
        type: "scatter" as const,
        symbol: "diamond",
        symbolSize: 11,
        itemStyle: { color: pal.ink, borderColor: pal.sheet, borderWidth: 1.5 },
        z: 5,
        label: { show: true, position: "right", distance: 8, color: pal.ink, fontSize: 12, fontFamily: pal.font, fontWeight: 600, formatter: (p: { value: number[] }) => ((p.value[0] ?? 0) === 0 ? "reference" : formatDelta(p.value[0] ?? 0, 3)) },
        data: teams.map((t, i) => [t.gap, i]),
        encode: { x: 0, y: 1 },
      },
    ],
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "shadow", shadowStyle: { color: pal.ink, opacity: 0.06 } },
      backgroundColor: pal.sheet,
      borderColor: pal.rule,
      padding: [8, 10],
      confine: true,
      formatter: (params: unknown) => {
        const first = (params as { dataIndex: number }[])[0];
        const t = teams[first?.dataIndex ?? 0];
        if (!t) return "";
        const rows = labels
          .map((label, k) => `<div><span style="display:inline-block;width:10px;height:10px;background:${pal.stretch[k]};margin-right:6px"></span>${esc(label)} &nbsp;<b>${formatDelta(t.vs_reference[k] ?? 0, 3)}</b> s</div>`)
          .join("");
        return `<div style="font-size:12px;color:${pal.ink}"><div style="font-weight:600;margin-bottom:4px">${esc(t.team)}, ${esc(t.counted.join(" & "))}</div>${rows}<div style="margin-top:4px">Net <b>${formatDelta(t.gap, 3)}</b> s</div></div>`;
      },
    },
  };
  return { option, height };
}

/** Corner speed (x) against top speed (y): how each car trades downforce for low drag. */
export function buildTradeoffOption(teams: CarTeam[], pal: ChartPalette, theme: Theme): { option: EChartsOption; height: number } {
  const usable = teams.filter((t) => t.corner_speed.all != null && t.top_speed != null);
  const mid = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
  const mx = mid(usable.map((t) => t.corner_speed.all as number));
  const my = mid(usable.map((t) => t.top_speed as number));
  const xs = usable.map((t) => t.corner_speed.all as number);
  const ys = usable.map((t) => t.top_speed as number);
  const option: EChartsOption = {
    animation: false,
    textStyle: { fontFamily: pal.font },
    grid: { left: 56, right: 40, top: 24, bottom: 50 },
    xAxis: {
      type: "value",
      min: Math.floor(Math.min(...xs) - 2),
      max: Math.ceil(Math.max(...xs) + 2),
      name: "Average slowest speed through corners, km/h (more = more grip)",
      nameLocation: "middle",
      nameGap: 30,
      nameTextStyle: { color: pal.ink2, fontSize: 12, fontFamily: pal.font },
      axisLabel: { color: pal.ink2, fontSize: 12 },
      splitLine: { lineStyle: { color: pal.rule, opacity: 0.55 } },
    },
    yAxis: {
      type: "value",
      min: Math.floor(Math.min(...ys) - 3),
      max: Math.ceil(Math.max(...ys) + 3),
      name: "Top speed, km/h (more = less drag)",
      nameLocation: "end",
      nameTextStyle: { color: pal.ink2, fontSize: 12, fontFamily: pal.font, align: "left" },
      axisLabel: { color: pal.ink2, fontSize: 12 },
      splitLine: { lineStyle: { color: pal.rule, opacity: 0.55 } },
    },
    series: [
      {
        type: "scatter",
        symbolSize: 13,
        data: usable.map((t) => ({
          name: t.team,
          value: [t.corner_speed.all, t.top_speed],
          itemStyle: { color: onGround(t.color, theme), borderColor: pal.sheet, borderWidth: 2 },
          label: { show: true, formatter: t.team, position: "right", color: pal.ink, fontSize: 12, fontFamily: pal.font },
        })),
        markLine: {
          silent: true,
          symbol: "none",
          lineStyle: { color: pal.ink3, type: "dashed", opacity: 0.6 },
          label: { show: false },
          data: [{ xAxis: mx }, { yAxis: my }],
        },
      },
    ],
    tooltip: {
      trigger: "item",
      backgroundColor: pal.sheet,
      borderColor: pal.rule,
      padding: [8, 10],
      formatter: (p: unknown) => {
        const d = p as { name: string; value: number[] };
        return `<div style="font-size:12px;color:${pal.ink}"><b>${esc(d.name)}</b><br/>corners ${Math.round(d.value[0] ?? 0)} km/h<br/>top speed ${Math.round(d.value[1] ?? 0)} km/h</div>`;
      },
    },
  };
  return { option, height: 380 };
}

export const ACCEL_BANDS: { key: "60" | "100" | "150" | "200" | "250" | "300"; label: string }[] = [
  { key: "60", label: "60–100" },
  { key: "100", label: "100–150" },
  { key: "150", label: "150–200" },
  { key: "200", label: "200–250" },
  { key: "250", label: "250–300" },
  { key: "300", label: "300+" },
];

/**
 * Full-throttle acceleration against speed, one line per team. Speed ranges no team has data for
 * are dropped. `relative` shows each team against the median team, which is where differences show.
 */
export function buildAccelOption(teams: CarTeam[], pal: ChartPalette, theme: Theme, relative: boolean): { option: EChartsOption; height: number } {
  const bands = ACCEL_BANDS.filter((b) => teams.some((t) => t.accel?.[b.key] != null));
  const median = (values: number[]) => [...values].sort((x, y) => x - y)[Math.floor(values.length / 2)] ?? 0;
  const reference = new Map(bands.map((b) => [b.key, median(teams.map((t) => t.accel?.[b.key]).filter((v): v is number => v != null))]));
  const usable = teams.filter((t) => bands.some((b) => t.accel?.[b.key] != null));
  const value = (t: CarTeam, key: (typeof ACCEL_BANDS)[number]["key"]) => {
    const v = t.accel?.[key];
    return v == null ? null : relative ? v - (reference.get(key) ?? 0) : v;
  };
  const option: EChartsOption = {
    animation: false,
    textStyle: { fontFamily: pal.font },
    grid: { left: 60, right: 130, top: 24, bottom: 50 },
    xAxis: {
      type: "category",
      data: bands.map((b) => b.label),
      name: "speed range, km/h",
      nameLocation: "middle",
      nameGap: 30,
      nameTextStyle: { color: pal.ink2, fontSize: 12, fontFamily: pal.font },
      axisLabel: { color: pal.ink2, fontSize: 12, fontFamily: pal.font },
      axisLine: { lineStyle: { color: pal.rule } },
      boundaryGap: false,
    },
    yAxis: {
      type: "value",
      min: relative ? undefined : 0,
      name: relative ? "m/s² above or below the median team" : "acceleration, m/s²",
      nameLocation: "end",
      nameTextStyle: { color: pal.ink2, fontSize: 12, fontFamily: pal.font, align: "left" },
      axisLabel: { color: pal.ink2, fontSize: 12, formatter: (v: number) => (relative && v > 0 ? `+${v}` : `${v}`) },
      splitLine: { lineStyle: { color: pal.rule, opacity: 0.55 } },
    },
    series: [
      ...usable.map((t) => {
        const color = onGround(t.color, theme);
        return {
          name: t.team,
          type: "line" as const,
          showSymbol: true,
          symbolSize: 6,
          connectNulls: false,
          data: bands.map((b) => value(t, b.key)),
          lineStyle: { width: 2, color },
          itemStyle: { color },
          emphasis: { focus: "series" as const, lineStyle: { width: 3.5 } },
          blur: { lineStyle: { opacity: 0.25 } },
        };
      }),
      endLabelSeries(
        usable.flatMap((t) => {
          const end = lastPoint(bands.map((b, i) => [i, value(t, b.key)] as [number, number | null]));
          const name = t.team.replace(" Racing", "").replace(" F1 Team", "");
          return end ? [{ name, x: end[0], y: end[1], color: onGround(t.color, theme), weight: 600 }] : [];
        }),
        pal,
      ),
    ],
    tooltip: {
      trigger: "axis",
      backgroundColor: pal.sheet,
      borderColor: pal.rule,
      padding: [8, 10],
      confine: true,
      formatter: (params: unknown) => {
        const list = (params as { seriesName: string; value: number | null; axisValue: string; color: string }[]).filter((p) => p.seriesName !== END_LABELS && p.value != null);
        if (!list.length) return "";
        const rows = [...list].sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).map((p) => `<div>${tooltipName(p.seriesName, p.color)} &nbsp;${relative && (p.value ?? 0) > 0 ? "+" : ""}${(p.value ?? 0).toFixed(2)} m/s²</div>`).join("");
        return `<div style="font-size:12px;color:${pal.ink}"><div style="font-weight:600;margin-bottom:4px">${list[0]?.axisValue} km/h, full throttle</div>${rows}</div>`;
      },
    },
  };
  return { option, height: 400 };
}
