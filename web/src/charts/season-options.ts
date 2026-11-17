import { onGround, type Theme } from "@/lib/colors";
import { escapeHtml as esc } from "@/lib/escape";
import { completedRounds } from "@/lib/season";
import type { SeasonResponse } from "@/lib/types";
import type { EChartsOption } from "./echarts";
import type { ChartPalette } from "./palette";
import { END_LABELS, endLabelSeries, lastPoint, tooltipName } from "./series-label";

function styleFor(season: SeasonResponse, theme: Theme) {
  const seen = new Map<string, number>();
  const out = new Map<string, { color: string; dash: boolean }>();
  for (const d of season.drivers) {
    const index = seen.get(d.team) ?? 0;
    seen.set(d.team, index + 1);
    out.set(d.code, { color: onGround(d.color ?? season.team_colors[d.team], theme), dash: index > 0 });
  }
  return out;
}

const axisLabel = (pal: ChartPalette) => ({ color: pal.ink2, fontSize: 12, fontFamily: pal.font });

/** Cumulative championship points after each round. */
export function buildPointsOption(season: SeasonResponse, codes: string[], pal: ChartPalette, theme: Theme): { option: EChartsOption; height: number } {
  const rounds = completedRounds(season);
  const styles = styleFor(season, theme);
  const option: EChartsOption = {
    animation: false,
    textStyle: { fontFamily: pal.font },
    grid: { left: 52, right: 56, top: 20, bottom: 34 },
    xAxis: { type: "value", min: 1, max: rounds[rounds.length - 1]?.round ?? 1, interval: 1, axisLabel: { ...axisLabel(pal) }, splitLine: { lineStyle: { color: pal.rule, opacity: 0.45 } }, axisLine: { lineStyle: { color: pal.rule } }, name: "round", nameLocation: "end", nameTextStyle: { color: pal.ink3, fontSize: 12 } },
    yAxis: { type: "value", min: 0, axisLabel: { ...axisLabel(pal) }, splitLine: { lineStyle: { color: pal.rule, opacity: 0.45 } }, axisLine: { show: false } },
    series: [
      ...codes.map((code) => {
        const style = styles.get(code) ?? { color: pal.ink3, dash: false };
        return {
          name: code,
          type: "line",
          showSymbol: true,
          symbolSize: 5,
          data: rounds.map((r) => [r.round, r.driver_points?.[code] ?? null]),
          lineStyle: { width: 2, color: style.color, type: style.dash ? "dashed" : "solid" },
          itemStyle: { color: style.color },
        };
      }),
      endLabelSeries(
        codes.flatMap((code) => {
          const end = lastPoint(rounds.map((r) => [r.round, r.driver_points?.[code] ?? null] as [number, number | null]));
          return end ? [{ name: code, x: end[0], y: end[1], color: styles.get(code)?.color }] : [];
        }),
        pal,
      ),
    ],
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "line", lineStyle: { color: pal.ink, width: 1 } },
      backgroundColor: pal.sheet,
      borderColor: pal.rule,
      padding: [8, 10],
      confine: true,
      formatter: (params: unknown) => {
        const list = (params as { seriesName: string; value: [number, number | null] }[]).filter((p) => p.seriesName !== END_LABELS && p.value?.[1] != null);
        if (!list.length) return "";
        const round = rounds.find((r) => r.round === list[0]!.value[0]);
        const rows = [...list].sort((a, b) => (b.value[1] ?? 0) - (a.value[1] ?? 0)).map((p) => `<div>${tooltipName(p.seriesName, styles.get(p.seriesName)?.color, styles.get(p.seriesName)?.dash)} &nbsp;${p.value[1]}</div>`).join("");
        return `<div style="font-size:12px;color:${pal.ink}"><div style="font-weight:600;margin-bottom:4px">After ${esc(round?.name ?? `round ${list[0]!.value[0]}`)}</div>${rows}</div>`;
      },
    },
  };
  return { option, height: 340 };
}

export type FormMetric = "quali" | "pace";

/** How far each team is from the fastest car, round by round: quicker means lower. */
export function buildFormOption(season: SeasonResponse, teams: string[], metric: FormMetric, pal: ChartPalette, theme: Theme): { option: EChartsOption; height: number } {
  const rounds = completedRounds(season);
  const colors = new Map(teams.map((t) => [t, onGround(season.team_colors[t], theme)]));
  const value = (round: (typeof rounds)[number], team: string): number | null => {
    if (metric === "quali") {
      // A team's qualifying pace is its quicker driver.
      const gaps = (round.quali ?? []).filter((q) => q.team === team && q.gap_pct != null).map((q) => q.gap_pct as number);
      return gaps.length ? Math.min(...gaps) : null;
    }
    const gaps = (round.pace ?? []).filter((p) => p.team === team).map((p) => p.gap_pct);
    return gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
  };
  const max = Math.max(1, ...teams.flatMap((t) => rounds.map((r) => value(r, t) ?? 0)));
  const option: EChartsOption = {
    animation: false,
    textStyle: { fontFamily: pal.font },
    grid: { left: 52, right: 90, top: 20, bottom: 34 },
    xAxis: { type: "value", min: 1, max: rounds[rounds.length - 1]?.round ?? 1, interval: 1, axisLabel: { ...axisLabel(pal) }, splitLine: { lineStyle: { color: pal.rule, opacity: 0.45 } }, axisLine: { lineStyle: { color: pal.rule } }, name: "round", nameLocation: "end", nameTextStyle: { color: pal.ink3, fontSize: 12 } },
    yAxis: { type: "value", inverse: true, min: 0, max: Math.ceil(max * 1.1), axisLabel: { ...axisLabel(pal), formatter: (v: number) => `${v}%` }, splitLine: { lineStyle: { color: pal.rule, opacity: 0.45 } }, axisLine: { show: false }, name: "slower than the quickest car", nameLocation: "end", nameTextStyle: { color: pal.ink3, fontSize: 12, align: "left" } },
    series: [
      ...teams.map((team) => ({
        name: team,
        type: "line",
        showSymbol: true,
        symbolSize: 6,
        connectNulls: false,
        data: rounds.map((r) => [r.round, value(r, team)]),
        lineStyle: { width: 2, color: colors.get(team) },
        itemStyle: { color: colors.get(team) },
      })),
      endLabelSeries(
        teams.flatMap((team) => {
          const end = lastPoint(rounds.map((r) => [r.round, value(r, team)] as [number, number | null]));
          const name = team.replace(" Racing", "").replace(" F1 Team", "");
          return end ? [{ name, x: end[0], y: end[1], color: colors.get(team) }] : [];
        }),
        pal,
      ),
    ],
    tooltip: {
      trigger: "axis",
      axisPointer: { type: "line", lineStyle: { color: pal.ink, width: 1 } },
      backgroundColor: pal.sheet,
      borderColor: pal.rule,
      padding: [8, 10],
      confine: true,
      formatter: (params: unknown) => {
        const list = (params as { seriesName: string; value: [number, number | null] }[]).filter((p) => p.seriesName !== END_LABELS && p.value?.[1] != null);
        if (!list.length) return "";
        const round = rounds.find((r) => r.round === list[0]!.value[0]);
        const rows = [...list].sort((a, b) => (a.value[1] ?? 0) - (b.value[1] ?? 0)).map((p) => `<div>${tooltipName(p.seriesName, colors.get(p.seriesName))} &nbsp;+${(p.value[1] ?? 0).toFixed(2)}%</div>`).join("");
        return `<div style="font-size:12px;color:${pal.ink}"><div style="font-weight:600;margin-bottom:4px">${esc(round?.name ?? "")}</div>${rows}</div>`;
      },
    },
  };
  return { option, height: 360 };
}
