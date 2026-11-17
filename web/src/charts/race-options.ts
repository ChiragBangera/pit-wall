import { onGround, type Theme } from "@/lib/colors";
import { formatLapAxis, formatLapTime } from "@/lib/format";
import { compoundOf, isRepresentative, type LapPoint } from "@/lib/race";
import type { Neutralisation, RaceResponse } from "@/lib/types";
import type { EChartsOption } from "./echarts";
import type { ChartPalette } from "./palette";
import { END_LABELS, endLabelSeries, lastPoint, tooltipName } from "./series-label";

type Groups = Map<string, LapPoint[]>;

function neutralBands(neutralisations: Neutralisation[], pal: ChartPalette) {
  return {
    silent: true,
    animation: false,
    label: { show: true, position: "insideTop" as const, color: pal.ink2, fontSize: 12, fontFamily: pal.font },
    itemStyle: { color: pal.ink, opacity: 0.07 },
    data: neutralisations.map((n) => [
      { xAxis: n.start_lap, name: n.kind === "RED" ? "Red flag" : n.kind },
      { xAxis: n.end_lap + 1 },
    ]),
  };
}

/** Teammates share a colour, so the second driver of a team is drawn dashed. */
function styleFor(race: RaceResponse, theme: Theme) {
  const seen = new Map<string, number>();
  const out = new Map<string, { color: string; dash: boolean }>();
  for (const d of [...race.drivers].sort((a, b) => (a.position ?? 99) - (b.position ?? 99))) {
    const index = seen.get(d.team) ?? 0;
    seen.set(d.team, index + 1);
    out.set(d.abbr, { color: onGround(d.color, theme), dash: index > 0 });
  }
  return out;
}

export function buildLapChart(race: RaceResponse, groups: Groups, selected: string[], pal: ChartPalette, theme: Theme, width: number): { option: EChartsOption; height: number } {
  const styles = styleFor(race, theme);
  const drivers = race.drivers.length;
  const height = Math.max(420, drivers * 22 + 90);
  const focus = selected.length > 0;
  const order = [...race.drivers].sort((a, b) => (a.position ?? 99) - (b.position ?? 99));
  const series: object[] = order.map((d, i) => {
    const points = (groups.get(d.abbr) ?? []).filter((p) => p.position != null);
    const on = !focus || selected.includes(d.abbr);
    const style = styles.get(d.abbr)!;
    return {
      name: d.abbr,
      type: "line",
      showSymbol: false,
      silent: true,
      z: on ? 4 : 2,
      data: points.map((p) => [p.lap, p.position]),
      lineStyle: { width: on ? (focus ? 3 : 2) : 1.2, color: style.color, opacity: on ? 1 : 0.28, type: style.dash ? "dashed" : "solid" },
      markArea: i === 0 ? neutralBands(race.neutralisations, pal) : undefined,
    };
  });
  // Pit stops as hollow rings on the driver's line.
  const pitPoints: object[] = [];
  for (const p of race.pit_stops) {
    const pos = (groups.get(p.driver) ?? []).find((l) => l.lap === p.lap)?.position;
    if (pos == null) continue;
    if (focus && !selected.includes(p.driver)) continue;
    pitPoints.push({ value: [p.lap, pos], itemStyle: { color: pal.sheet, borderColor: styles.get(p.driver)?.color, borderWidth: 2 } });
  }
  series.push({ name: "Pit stop", type: "scatter", symbolSize: 8, z: 6, silent: true, data: pitPoints });
  // Driver names sit above the pit-stop rings: a car that retires mid-race has its name inside the
  // plot, where the next lap's rings would otherwise cover the first letters.
  if (width > 560) {
    const ends = order.flatMap((d) => {
      const end = lastPoint((groups.get(d.abbr) ?? []).map((p) => [p.lap, p.position] as [number, number | null]));
      const on = !focus || selected.includes(d.abbr);
      return end ? [{ name: d.abbr, x: end[0], y: end[1], color: styles.get(d.abbr)?.color, muted: !on, weight: on ? 700 : 500 }] : [];
    });
    series.push(endLabelSeries(ends, pal));
  }

  const option: EChartsOption = {
    animation: false,
    textStyle: { fontFamily: pal.font },
    grid: { left: 40, right: width > 560 ? 54 : 16, top: 22, bottom: 34 },
    xAxis: { type: "value", min: 1, max: race.total_laps, interval: 5, axisLabel: { color: pal.ink2, fontSize: 12 }, splitLine: { lineStyle: { color: pal.rule, opacity: 0.5 } }, axisLine: { lineStyle: { color: pal.rule } }, name: "lap", nameLocation: "end", nameTextStyle: { color: pal.ink3, fontSize: 12 } },
    yAxis: { type: "value", inverse: true, min: 1, max: drivers, interval: 1, axisLabel: { color: pal.ink2, fontSize: 12, formatter: (v: number) => (v === 1 || v % 5 === 0 ? `P${v}` : "") }, splitLine: { lineStyle: { color: pal.rule, opacity: 0.4 } }, axisLine: { show: false } },
    series,
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "line", lineStyle: { color: pal.ink, width: 1 } },
      backgroundColor: pal.sheet,
      borderColor: pal.rule,
      padding: [8, 10],
      confine: true,
      formatter: (params: unknown) => {
        const list = (params as { seriesName: string; value: number[] }[]).filter((p) => p.seriesName !== "Pit stop" && p.seriesName !== END_LABELS && p.value);
        if (!list.length) return "";
        const lap = list[0]!.value[0];
        const rows = [...list].sort((a, b) => (a.value[1] ?? 0) - (b.value[1] ?? 0)).map((p) => `<div style="display:flex;gap:8px"><span style="width:22px;text-align:right;color:${pal.ink2}">P${p.value[1]}</span>${tooltipName(p.seriesName, styles.get(p.seriesName)?.color, styles.get(p.seriesName)?.dash)}</div>`).join("");
        return `<div style="font-size:12px;color:${pal.ink};column-count:2;column-gap:18px"><div style="font-weight:600;margin-bottom:4px;column-span:all">Order at the end of lap ${lap}</div>${rows}</div>`;
      },
    },
  };
  return { option, height };
}

export function buildGapChart(race: RaceResponse, groups: Groups, selected: string[], pal: ChartPalette, theme: Theme): { option: EChartsOption; height: number } {
  const styles = styleFor(race, theme);
  const series: object[] = selected.map((abbr, i) => {
    const style = styles.get(abbr)!;
    return {
      name: abbr,
      type: "line",
      showSymbol: false,
      silent: true,
      data: (groups.get(abbr) ?? []).filter((p) => p.gap != null).map((p) => [p.lap, p.gap]),
      lineStyle: { width: 2, color: style.color, type: style.dash ? "dashed" : "solid" },
      markArea: i === 0 ? neutralBands(race.neutralisations, pal) : undefined,
    };
  });
  series.push(
    endLabelSeries(
      selected.flatMap((abbr) => {
        const end = lastPoint((groups.get(abbr) ?? []).map((p) => [p.lap, p.gap] as [number, number | null]));
        return end ? [{ name: abbr, x: end[0], y: end[1], color: styles.get(abbr)?.color }] : [];
      }),
      pal,
    ),
  );
  const option: EChartsOption = {
    animation: false,
    textStyle: { fontFamily: pal.font },
    grid: { left: 52, right: 56, top: 22, bottom: 34 },
    xAxis: { type: "value", min: 1, max: race.total_laps, interval: 5, axisLabel: { color: pal.ink2, fontSize: 12 }, splitLine: { lineStyle: { color: pal.rule, opacity: 0.5 } }, axisLine: { lineStyle: { color: pal.rule } }, name: "lap", nameLocation: "end", nameTextStyle: { color: pal.ink3, fontSize: 12 } },
    yAxis: { type: "value", inverse: true, min: 0, axisLabel: { color: pal.ink2, fontSize: 12, formatter: (v: number) => `${v} s` }, splitLine: { lineStyle: { color: pal.rule, opacity: 0.5 } }, axisLine: { show: false }, name: "gap to the leader", nameLocation: "end", nameTextStyle: { color: pal.ink3, fontSize: 12, align: "left" } },
    series,
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "line", lineStyle: { color: pal.ink, width: 1 } },
      backgroundColor: pal.sheet,
      borderColor: pal.rule,
      padding: [8, 10],
      confine: true,
      formatter: (params: unknown) => {
        const list = (params as { seriesName: string; value: number[] }[]).filter((p) => p.seriesName !== END_LABELS);
        if (!list.length) return "";
        const rows = list.map((p) => `<div>${tooltipName(p.seriesName, styles.get(p.seriesName)?.color, styles.get(p.seriesName)?.dash)} &nbsp;${(p.value[1] ?? 0).toFixed(1)} s</div>`).join("");
        return `<div style="font-size:12px;color:${pal.ink}"><div style="font-weight:600;margin-bottom:4px">Gap to the leader, end of lap ${list[0]?.value[0]}</div>${rows}</div>`;
      },
    },
  };
  return { option, height: 340 };
}

/** One small chart per driver: lap time against lap, each lap a dot in its tyre compound's colour. */
export function buildLapTimesOption(
  race: RaceResponse,
  abbr: string,
  points: LapPoint[],
  yRange: [number, number],
  showAll: boolean,
  pal: ChartPalette,
): { option: EChartsOption; height: number } {
  const shown = points.filter((p) => p.lap_time != null && (showAll || isRepresentative(p)) && p.lap_time <= yRange[1] + 40);
  const stintLines: object[] = [];
  const byStint = new Map<number, LapPoint[]>();
  for (const p of shown) {
    if (p.stint == null) continue;
    byStint.set(p.stint, [...(byStint.get(p.stint) ?? []), p]);
  }
  for (const [stint, list] of byStint) {
    stintLines.push({ name: `stint ${stint}`, type: "line", showSymbol: false, silent: true, z: 1, lineStyle: { width: 1, color: pal.ink3, opacity: 0.55 }, data: list.map((p) => [p.lap, p.lap_time]) });
  }
  const option: EChartsOption = {
    animation: false,
    textStyle: { fontFamily: pal.font },
    grid: { left: 52, right: 12, top: 26, bottom: 28 },
    xAxis: { type: "value", min: 1, max: race.total_laps, interval: 10, axisLabel: { color: pal.ink2, fontSize: 12 }, splitLine: { lineStyle: { color: pal.rule, opacity: 0.45 } }, axisLine: { lineStyle: { color: pal.rule } } },
    yAxis: { type: "value", min: yRange[0], max: yRange[1], axisLabel: { color: pal.ink2, fontSize: 12, formatter: (v: number) => formatLapAxis(v) }, splitLine: { lineStyle: { color: pal.rule, opacity: 0.45 } }, axisLine: { show: false } },
    graphic: [{ type: "text", left: 52, top: 4, silent: true, style: { text: abbr, fill: pal.ink, font: `700 13px ${pal.font}` } }],
    series: [
      {
        name: "Safety car",
        type: "line",
        silent: true,
        data: [],
        markArea: neutralBands(race.neutralisations, pal),
      },
      ...stintLines,
      {
        name: "laps",
        type: "scatter",
        symbolSize: 7,
        z: 3,
        data: shown.map((p) => ({
          value: [p.lap, p.lap_time, p.compound, p.tyre_life],
          itemStyle: { color: compoundOf(p.compound).fill, borderColor: pal.ink3, borderWidth: 0.8 },
        })),
      },
    ],
    tooltip: {
      trigger: "item",
      backgroundColor: pal.sheet,
      borderColor: pal.rule,
      padding: [6, 9],
      formatter: (p: unknown) => {
        const v = (p as { value: [number, number, string | null, number | null] }).value;
        return `<div style="font-size:12px;color:${pal.ink}"><b>Lap ${v[0]}</b> ${formatLapTime(v[1])}<br/>${compoundOf(v[2]).label}${v[3] != null ? `, ${v[3]} laps old` : ""}</div>`;
      },
    },
  };
  return { option, height: 230 };
}
