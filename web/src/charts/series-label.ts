import { escapeHtml as esc } from "@/lib/escape";
import type { ChartPalette } from "./palette";

/*
 * Series colours are tuned to read as lines on the plot, not as text: most team colours fall well
 * below 4.5:1 against the chart surface (Mercedes teal is 2.4:1 in the light theme). So a series name
 * is always written in ink, with a mark in the series colour beside it carrying the identity.
 */

/** A series name inside a tooltip: a short line in the series colour (dashed for a team's second car). */
export function tooltipName(name: string, color: string | undefined, dash = false): string {
  const line = `border-top:2px ${dash ? "dashed" : "solid"} ${color ?? "currentColor"}`;
  return `<span style="display:inline-block;width:14px;height:0;${line};margin-right:6px;vertical-align:middle"></span><b>${esc(name)}</b>`;
}

/** The label at the end of a line: a dot in the series colour, then the name in ink (or muted ink). */
export function endLabel(
  text: string,
  color: string | undefined,
  pal: ChartPalette,
  { show = true, muted = false, weight = 700 }: { show?: boolean; muted?: boolean; weight?: number } = {},
) {
  return {
    show,
    formatter: () => `{mark|}{name|${text}}`,
    rich: {
      mark: { width: 8, height: 8, borderRadius: 4, backgroundColor: color ?? pal.ink3 },
      name: {
        color: muted ? pal.ink3 : pal.ink,
        fontSize: 12,
        fontFamily: pal.font,
        fontWeight: weight,
        padding: [0, 0, 0, 4],
        // A halo in the surface colour keeps the name readable where it lands on other lines
        // (drivers who retired mid-race end inside the plot).
        textBorderColor: pal.sheet,
        textBorderWidth: 3,
      },
    },
  };
}

/** Series name of the label layer, so tooltips can leave it out. */
export const END_LABELS = "Line names";

export interface LineEnd {
  name: string;
  x: number | string;
  y: number;
  color: string | undefined;
  muted?: boolean;
  weight?: number;
}

/** The last point of a line that has one: [x, y] of the final non-missing value. */
export function lastPoint<X>(points: [X, number | null | undefined][]): [X, number] | null {
  for (let i = points.length - 1; i >= 0; i--) {
    const [x, y] = points[i]!;
    if (y != null && Number.isFinite(y)) return [x, y];
  }
  return null;
}

/**
 * Names at the ends of lines, drawn as their own layer rather than as each line's end label. ECharts
 * never moves a line's own end label, so names of lines that finish close together sat on top of each
 * other; here they are spread apart vertically, and they sit above every line and marker.
 */
export function endLabelSeries(ends: LineEnd[], pal: ChartPalette, axes: { xAxisIndex?: number; yAxisIndex?: number } = {}) {
  return {
    name: END_LABELS,
    type: "scatter" as const,
    symbolSize: 0,
    z: 7,
    silent: true,
    tooltip: { show: false },
    ...axes,
    // ECharts recomputes a label's position from its anchor on every redraw, which undoes the overlap
    // shift. Pinning each name to where it already is (its left-middle point) keeps the spread.
    labelLayout: (p: { labelRect: { x: number; y: number; height: number } }) => ({
      x: p.labelRect.x,
      y: p.labelRect.y + p.labelRect.height / 2,
      align: "left" as const,
      verticalAlign: "middle" as const,
      moveOverlap: "shiftY" as const,
    }),
    data: ends.map((e) => ({
      value: [e.x, e.y],
      label: { ...endLabel(e.name, e.color, pal, { muted: e.muted, weight: e.weight }), position: "right" as const, distance: 6 },
    })),
  };
}
