import type { LineStyle } from "@/lib/colors";
import { escapeHtml as esc } from "@/lib/escape";
import { formatDelta } from "@/lib/format";
import type { CircuitWindow, Corner, DuelResponse } from "@/lib/types";
import type { EChartsOption } from "./echarts";
import type { ChartPalette } from "./palette";
import { endLabelSeries, lastPoint } from "./series-label";

const GAP = 34;
const TITLE_OFFSET = 22;

export interface DuelLayout {
  left: number;
  right: number;
  grids: { top: number; height: number }[];
  total: number;
}

export function duelLayout(lapCount: number, width: number): DuelLayout {
  const narrow = width < 640;
  const heights = narrow ? [190, 130, 70, 16 * lapCount + 10, 64] : [230, 150, 84, 18 * lapCount + 10, 76];
  let top = 14 + TITLE_OFFSET - 10;
  const grids = heights.map((height) => {
    const grid = { top, height };
    top += height + GAP;
    return grid;
  });
  return { left: narrow ? 44 : 64, right: narrow ? 40 : 56, grids, total: top + 26 };
}

export function nearestCorner(corners: Corner[], s: number): { label: string; offset: number } | null {
  let best: Corner | null = null;
  for (const corner of corners) if (!best || Math.abs(corner.s - s) < Math.abs(best.s - s)) best = corner;
  if (!best || Math.abs(best.s - s) > 250) return null;
  return { label: `T${best.number}${best.letter}`, offset: s - best.s };
}

export function windowAt(windows: CircuitWindow[], s: number): CircuitWindow | null {
  return windows.find((w) => s >= w.start && s < w.end) ?? null;
}

/** Brake-on stretches as [start, end] distances for one lap. */
export function brakeZones(s: number[], brake: number[]): [number, number][] {
  const zones: [number, number][] = [];
  let start: number | null = null;
  for (let i = 0; i < brake.length; i++) {
    const on = brake[i] === 1;
    if (on && start === null) start = s[i] ?? 0;
    if (!on && start !== null) {
      zones.push([start, s[i] ?? start]);
      start = null;
    }
  }
  if (start !== null) zones.push([start, s[s.length - 1] ?? start]);
  return zones;
}

export function tooltipHtml(
  data: DuelResponse,
  styles: LineStyle[],
  index: number,
  corners: Corner[],
  windows: CircuitWindow[],
  pal: ChartPalette,
): string {
  const s = data.s[index] ?? 0;
  const inside = windowAt(windows, s);
  const near = nearestCorner(corners, s);
  const where = inside ? ` / ${esc(inside.name)}` : near ? ` / near ${esc(near.label)}` : "";
  const header = `<div style="font-weight:600;margin-bottom:4px">${Math.round(s)} m${where}</div>`;
  const rows = data.laps
    .map((lap, i) => {
      const style = styles[i];
      const swatch = `<span style="display:inline-block;width:14px;height:0;border-top:2px ${style?.dash ? "dashed" : "solid"} ${style?.color};margin-right:6px;vertical-align:middle"></span>`;
      const delta = i === 0 ? "" : ` &nbsp;<b>${formatDelta(data.delta[i - 1]?.[index] ?? null)}</b> s`;
      const throttle = lap.throttle[index];
      return `<div>${swatch}${esc(lap.label)} &nbsp;${lap.speed[index]?.toFixed(0) ?? "–"} km/h &nbsp;${throttle == null ? "–" : `${throttle}%`} &nbsp;${lap.brake[index] ? "brake" : ""} &nbsp;G${lap.gear[index]}${delta}</div>`;
    })
    .join("");
  return `<div style="font-size:12px;color:${pal.ink}">${header}${rows}</div>`;
}

export function buildDuelOption(
  data: DuelResponse,
  styles: LineStyle[],
  corners: Corner[],
  windows: CircuitWindow[],
  activeWindow: number | null,
  pal: ChartPalette,
  width: number,
): { option: EChartsOption; height: number } {
  const layout = duelLayout(data.laps.length, width);
  const { left, right } = layout;
  const count = data.laps.length;
  const reference = data.laps[0];
  const s = data.s;
  const axisText = { color: pal.ink2, fontSize: 12, fontFamily: pal.font };
  const last = layout.grids.length - 1;
  const metresPerPixel = data.length / Math.max(width - left - right, 200);
  // Corner windows are shaded; the label only appears where the band is wide enough to hold it.
  const bands = windows
    .filter((w) => w.kind === "corner")
    .map((w) => [
      {
        xAxis: w.start,
        name: (w.end - w.start) / metresPerPixel >= 30 ? w.name.replace(/^T/, "").replace("–T", "–") : "",
        itemStyle: { color: pal.ink, opacity: w.index === activeWindow ? 0.16 : 0.05 },
      },
      { xAxis: w.end },
    ]);
  const bandArea = (labels: boolean) => ({
    silent: true,
    animation: false,
    label: { show: labels, position: "insideTop" as const, color: pal.ink2, fontSize: 12, fontFamily: pal.font },
    data: bands,
  });

  const grid = layout.grids.map((g) => ({ left, right, top: g.top, height: g.height }));
  const xAxis = layout.grids.map((_, i) => ({
    type: "value" as const,
    gridIndex: i,
    min: 0,
    max: data.length,
    interval: 500,
    axisLine: { lineStyle: { color: pal.rule } },
    axisTick: { show: i === last, lineStyle: { color: pal.rule } },
    axisLabel: { show: i === last, showMaxLabel: false, ...axisText },
    splitLine: { show: true, lineStyle: { color: pal.rule, opacity: 0.55, type: "solid" as const } },
    axisPointer: {
      show: true,
      lineStyle: { color: pal.ink, width: 1, type: "solid" as const },
      label: { show: i === last, backgroundColor: pal.ink, color: pal.sheet, formatter: (p: { value: number | string }) => `${Math.round(Number(p.value))} m` },
    },
  }));

  const yBase = {
    axisLine: { show: false },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: pal.rule, opacity: 0.55 } },
    axisLabel: axisText,
  };
  const speedValues = data.laps.flatMap((l) => l.speed.filter((v): v is number => v != null));
  const yAxis = [
    { ...yBase, type: "value" as const, gridIndex: 0, min: Math.floor((Math.min(...speedValues) - 10) / 20) * 20, max: Math.ceil((Math.max(...speedValues) + 5) / 20) * 20, interval: 40 },
    { ...yBase, type: "value" as const, gridIndex: 1, scale: true, axisLabel: { ...axisText, formatter: (v: number) => formatDelta(v, 1) } },
    { ...yBase, type: "value" as const, gridIndex: 2, min: 0, max: 100, interval: 50 },
    { ...yBase, type: "value" as const, gridIndex: 3, min: 0, max: count, show: false, splitLine: { show: false } },
    { ...yBase, type: "value" as const, gridIndex: 4, min: 1, max: 8, interval: 1, axisLabel: { ...axisText, formatter: (v: number) => (v % 2 === 0 ? `${v}` : "") } },
  ];

  const pairs = (values: (number | null)[]) => values.map((v, i) => [s[i], v]);
  const strokeOf = (lap: number, widthPx = 2) => ({ width: widthPx, color: styles[lap]?.color, type: styles[lap]?.dash ? ("dashed" as const) : ("solid" as const) });
  const line = (lap: number, xi: number, values: (number | null)[], extra: object = {}) => ({
    type: "line" as const,
    xAxisIndex: xi,
    yAxisIndex: xi,
    showSymbol: false,
    silent: true,
    data: pairs(values),
    lineStyle: strokeOf(lap),
    itemStyle: { color: styles[lap]?.color },
    z: 3,
    ...extra,
  });

  const series: object[] = [];
  data.laps.forEach((lap, i) => {
    series.push(
      line(i, 0, lap.speed, {
        name: lap.label,
        markArea: i === 0 ? bandArea(true) : undefined,
      }),
    );
  });

  // Time gap against the first lap: above zero the first lap is ahead. With two laps the gap is one
  // neutral line and the fill says who is ahead; with more, each lap gets its own line.
  if (count === 2) {
    const d = data.delta[0] ?? [];
    const ribbon = (values: number[], color: string | undefined) => ({
      type: "line" as const,
      xAxisIndex: 1,
      yAxisIndex: 1,
      showSymbol: false,
      silent: true,
      data: pairs(values),
      lineStyle: { width: 0 },
      areaStyle: { color, opacity: 0.3, origin: "auto" as const },
      z: 1,
    });
    series.push(ribbon(d.map((v) => Math.max(v, 0)), styles[0]?.color));
    series.push(ribbon(d.map((v) => Math.min(v, 0)), styles[1]?.color));
    series.push({
      ...line(1, 1, d, { name: "gap" }),
      lineStyle: { width: 1.6, color: pal.ink, type: "solid" as const },
      itemStyle: { color: pal.ink },
      markArea: bandArea(false),
    });
  } else {
    data.delta.forEach((values, k) => series.push(line(k + 1, 1, values, { name: `${data.laps[k + 1]?.label} gap` })));
  }

  data.laps.forEach((lap, i) =>
    series.push(line(i, 2, lap.throttle, { lineStyle: strokeOf(i, 1.6), markArea: i === 0 ? bandArea(false) : undefined })),
  );

  data.laps.forEach((lap, i) => {
    const lane = count - 1 - i;
    series.push({
      type: "line" as const,
      xAxisIndex: 3,
      yAxisIndex: 3,
      silent: true,
      data: [],
      markArea: {
        silent: true,
        itemStyle: { color: styles[i]?.color, opacity: 0.85 },
        data: brakeZones(s, lap.brake).map(([a, b]) => [{ xAxis: a, yAxis: lane + 0.12 }, { xAxis: b, yAxis: lane + 0.88 }]),
      },
    });
  });

  data.laps.forEach((lap, i) => series.push({ ...line(i, 4, lap.gear, { lineStyle: strokeOf(i, 1.6) }), step: "end" }));
  const speedEnds = data.laps.flatMap((lap, i) => {
    const end = lastPoint(pairs(lap.speed) as [number, number | null][]);
    return end ? [{ name: lap.label, x: end[0], y: end[1], color: styles[i]?.color, weight: 600 }] : [];
  });
  series.push(endLabelSeries(speedEnds, pal, { xAxisIndex: 0, yAxisIndex: 0 }));

  const text = (value: string, x: number, y: number, color: string, align: "left" | "right" = "left") => ({
    type: "text" as const,
    silent: true,
    x: align === "left" ? x : undefined,
    right: align === "right" ? x : undefined,
    top: y,
    style: { text: value, fill: color, font: `600 12px ${pal.font}` },
  });
  const titleY = (index: number) => layout.grids[index]!.top - TITLE_OFFSET;
  const graphic: object[] = [
    text("Speed, km/h", left, titleY(0), pal.ink2),
    text(`Time gap to ${reference?.label}, s`, left, titleY(1), pal.ink2),
    text("Throttle, %", left, titleY(2), pal.ink2),
    text("Braking", left, titleY(3), pal.ink2),
    text("Gear", left, titleY(4), pal.ink2),
    text("Distance, m", right, layout.grids[4]!.top + layout.grids[4]!.height + 6, pal.ink2, "right"),
  ];
  if (count === 2) {
    // Key for the gap fill: a swatch in each lap's colour, the words in ink (team colours are too
    // light to read as text). The group is right-aligned as a whole; the estimate only spaces items.
    const children: object[] = [];
    let x = 0;
    for (const i of [0, 1]) {
      const label = `${data.laps[i]?.label} ahead`;
      children.push(
        { type: "rect", shape: { x, y: 2, width: 10, height: 10, r: 2 }, style: { fill: styles[i]?.color ?? pal.ink3 } },
        { type: "text", x: x + 15, y: 0, style: { text: label, fill: pal.ink2, font: `600 12px ${pal.font}` } },
      );
      x += 15 + label.length * 7 + 18;
    }
    graphic.push({ type: "group", silent: true, right, top: titleY(1), children });
  }

  const option: EChartsOption = {
    animation: false,
    textStyle: { fontFamily: pal.font },
    grid,
    xAxis,
    yAxis,
    series,
    graphic,
    tooltip: {
      trigger: "axis",
      confine: true,
      backgroundColor: pal.sheet,
      borderColor: pal.rule,
      padding: [8, 10],
      extraCssText: "box-shadow: 0 8px 28px rgb(0 0 0 / 0.18); border-radius: 6px;",
      axisPointer: { type: "line", link: [{ xAxisIndex: "all" }], lineStyle: { color: pal.ink, width: 1 } },
      formatter: (params: unknown) => {
        const value = (params as { axisValue?: number }[])[0]?.axisValue;
        if (value == null) return "";
        const index = Math.max(0, Math.min(s.length - 1, Math.round(value / data.step)));
        return tooltipHtml(data, styles, index, corners, windows, pal);
      },
    },
    axisPointer: { link: [{ xAxisIndex: "all" }] },
    dataZoom: [{ type: "inside", xAxisIndex: [0, 1, 2, 3, 4], filterMode: "none", zoomOnMouseWheel: "ctrl", moveOnMouseMove: true, moveOnMouseWheel: false }],
  };
  return { option, height: layout.total };
}
