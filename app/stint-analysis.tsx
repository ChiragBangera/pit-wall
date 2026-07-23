"use client";

import { useEffect, useMemo, useRef } from "react";
import type { RacePaceDriver, RacePaceLap } from "./race-pace-chart";

type StintLap = RacePaceLap & { stintLap: number };
type Stint = {
  compound: string | null;
  driver: RacePaceDriver;
  endLap: number;
  index: number;
  laps: StintLap[];
  representativeLaps: StintLap[];
  startLap: number;
};

function formatLapTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds % 60).toFixed(3).padStart(6, "0")}`;
}

function isRepresentative(lap: RacePaceLap) {
  return !lap.is_neutralised && !lap.is_pit_in_lap && !lap.is_pit_out_lap;
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function standardDeviation(values: number[]) {
  if (values.length < 2) return null;
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance = values.reduce((sum, value) => sum + (value - average) ** 2, 0) / values.length;
  return Math.sqrt(variance);
}

function trendPerLap(laps: StintLap[]) {
  if (laps.length < 3) return null;
  const meanX = laps.reduce((sum, lap) => sum + lap.stintLap, 0) / laps.length;
  const meanY = laps.reduce((sum, lap) => sum + lap.lap_duration, 0) / laps.length;
  const denominator = laps.reduce((sum, lap) => sum + (lap.stintLap - meanX) ** 2, 0);
  if (!denominator) return null;
  return laps.reduce(
    (sum, lap) => sum + (lap.stintLap - meanX) * (lap.lap_duration - meanY),
    0,
  ) / denominator;
}

function driverStints(driver: RacePaceDriver): Stint[] {
  const ordered = [...driver.laps]
    .filter((lap) => lap.lap_duration > 0)
    .sort((a, b) => a.lap_number - b.lap_number);
  const groups: RacePaceLap[][] = [];

  for (const lap of ordered) {
    const current = groups.at(-1);
    const previous = current?.at(-1);
    const startsNewStint = !current
      || lap.is_pit_out_lap
      || previous?.is_pit_in_lap
      || lap.lap_number > (previous?.lap_number ?? lap.lap_number) + 1
      || Boolean(
        previous?.tyre_compound
        && lap.tyre_compound
        && previous.tyre_compound !== lap.tyre_compound,
      );
    if (startsNewStint) groups.push([lap]);
    else current.push(lap);
  }

  return groups.map((laps, index) => {
    const withAge = laps.map((lap, lapIndex) => ({ ...lap, stintLap: lapIndex + 1 }));
    return {
      compound: withAge.find((lap) => lap.tyre_compound)?.tyre_compound ?? null,
      driver,
      endLap: withAge.at(-1)?.lap_number ?? 0,
      index: index + 1,
      laps: withAge,
      representativeLaps: withAge.filter(isRepresentative),
      startLap: withAge[0]?.lap_number ?? 0,
    };
  });
}

function compoundClass(compound: string | null) {
  return (compound ?? "unknown").toLowerCase().replace(/[^a-z]/g, "");
}

export function StintAnalysis({ drivers }: { drivers: RacePaceDriver[] }) {
  const chartRef = useRef<HTMLDivElement>(null);
  const stints = useMemo(() => drivers.flatMap(driverStints), [drivers]);

  useEffect(() => {
    const element = chartRef.current;
    if (!element || !stints.length) return;
    let disposed = false;
    let chart: { dispose: () => void; resize: () => void; setOption: (option: unknown) => void } | null = null;

    void import("./echarts-client").then(({ echarts }) => {
      if (disposed) return;
      chart = echarts.init(element, undefined, { renderer: "canvas" });
      const representativeDurations = stints.flatMap((stint) =>
        stint.representativeLaps.map((lap) => lap.lap_duration)
      );
      const fastest = representativeDurations.length ? Math.min(...representativeDurations) : 0;
      const slowest = representativeDurations.length ? Math.max(...representativeDurations) : 0;
      const padding = Math.max(0.5, (slowest - fastest) * 0.08);
      const dashTypes = ["solid", "dashed", "dotted"] as const;

      chart.setOption({
        animationDuration: 350,
        grid: { top: 34, right: 32, bottom: 66, left: 86 },
        tooltip: {
          trigger: "axis",
          confine: true,
          backgroundColor: "#ffffff",
          borderColor: "#cbd3df",
          borderWidth: 1,
          padding: 12,
          textStyle: { color: "#172033", fontFamily: "monospace", fontSize: 12 },
          axisPointer: { type: "line", snap: true, lineStyle: { color: "#748197", type: "dashed" } },
          formatter: (raw: unknown) => {
            const params = Array.isArray(raw) ? raw as Array<{
              color?: string;
              data?: { lap?: StintLap; value?: [number, number] };
              seriesName?: string;
            }> : [];
            const stintLap = Number(params[0]?.data?.value?.[0]);
            if (!Number.isFinite(stintLap)) return "";
            const rows = params.flatMap((item) => {
              const lap = item.data?.lap;
              if (!lap) return [];
              const flags = [
                lap.is_neutralised ? "NEUTRALISED" : null,
                lap.is_pit_in_lap ? "PIT IN" : null,
                lap.is_pit_out_lap ? "PIT OUT" : null,
              ].filter(Boolean).join(" · ");
              return [[
                `<span style="color:${item.color}">●</span> <strong>${item.seriesName}</strong>`,
                `<strong style="float:right;margin-left:24px">${formatLapTime(lap.lap_duration)}</strong>`,
                `<br/><span style="margin-left:17px;color:#6b7586">Race lap ${lap.lap_number}${flags ? ` · ${flags}` : ""}</span>`,
              ].join("")];
            });
            return [`<strong>Observed stint lap ${stintLap}</strong>`, ...rows].join("<br/>");
          },
        },
        xAxis: {
          type: "value",
          name: "OBSERVED STINT LAP",
          nameLocation: "middle",
          nameGap: 40,
          min: 1,
          minInterval: 1,
          axisLine: { lineStyle: { color: "#aeb8c6" } },
          axisTick: { show: false },
          axisLabel: {
            color: "#5e697b",
            fontFamily: "monospace",
            fontSize: 11,
            formatter: (value: number) => Number.isInteger(value) ? String(value) : "",
          },
          splitLine: { lineStyle: { color: "#e5e9ef" } },
        },
        yAxis: {
          type: "value",
          name: "LAP TIME",
          nameGap: 58,
          nameLocation: "middle",
          min: representativeDurations.length ? Math.max(0, fastest - padding) : undefined,
          max: representativeDurations.length ? slowest + padding : undefined,
          nameTextStyle: { color: "#667085", fontFamily: "monospace", fontSize: 10, fontWeight: 700 },
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: {
            color: "#5e697b",
            fontFamily: "monospace",
            fontSize: 11,
            formatter: (value: number) => formatLapTime(value),
          },
          splitLine: { lineStyle: { color: "#dde3eb" } },
        },
        series: stints.map((stint) => ({
          name: `${stint.driver.acronym} · S${stint.index} · ${stint.compound ?? "N/A"}`,
          type: "line",
          data: stint.laps.map((lap) => ({
            lap,
            value: [lap.stintLap, isRepresentative(lap) ? lap.lap_duration : null],
            symbol: isRepresentative(lap) ? "circle" : "diamond",
            symbolSize: isRepresentative(lap) ? 6 : 8,
          })),
          connectNulls: false,
          lineStyle: {
            color: stint.driver.color,
            opacity: Math.max(0.45, 1 - (stint.index - 1) * 0.16),
            type: dashTypes[(stint.index - 1) % dashTypes.length],
            width: 2.4,
          },
          itemStyle: {
            color: "#ffffff",
            borderColor: stint.driver.color,
            borderWidth: 2,
          },
          emphasis: { focus: "series", lineStyle: { opacity: 1, width: 4 } },
        })),
      });
    });

    const resize = () => chart?.resize();
    window.addEventListener("resize", resize);
    return () => {
      disposed = true;
      window.removeEventListener("resize", resize);
      chart?.dispose();
    };
  }, [stints]);

  return (
    <>
      <div className="stint-analysis-chart" ref={chartRef} role="img" aria-label="Representative lap times plotted by observed lap within each tyre stint" />
      <div className="stint-driver-groups">
        {drivers.map((driver) => {
          const driverRuns = stints.filter((stint) => stint.driver.acronym === driver.acronym);
          return <section className="stint-driver-group" key={driver.acronym} style={{ "--driver-color": driver.color } as React.CSSProperties}>
            <div className="stint-driver-heading">
              <i />
              <div><strong>{driver.acronym}</strong><small>{driver.fullName} · {driver.teamName}</small></div>
              <span>{driverRuns.length} stint{driverRuns.length === 1 ? "" : "s"}</span>
            </div>
            <div className="stint-card-row">
              {driverRuns.map((stint) => {
                const durations = stint.representativeLaps.map((lap) => lap.lap_duration);
                const representative = median(durations);
                const consistency = standardDeviation(durations);
                const trend = trendPerLap(stint.representativeLaps);
                return <article className="stint-card" key={`${driver.acronym}:${stint.index}`}>
                  <div className="stint-card-heading">
                    <span>Stint {stint.index}</span>
                    <b className={`tyre-badge tyre-${compoundClass(stint.compound)}`}><i />{stint.compound ?? "TYRE N/A"}</b>
                  </div>
                  <strong>L{stint.startLap}–L{stint.endLap}</strong>
                  <div className="stint-metrics">
                    <div><span>Representative</span><b>{representative === null ? "—" : formatLapTime(representative)}</b></div>
                    <div><span>Consistency</span><b>{consistency === null ? "—" : `±${consistency.toFixed(3)}s`}</b></div>
                    <div><span>Raw pace trend</span><b>{trend === null ? "—" : `${trend >= 0 ? "+" : ""}${trend.toFixed(3)}s/lap`}</b></div>
                    <div><span>Representative laps</span><b>{stint.representativeLaps.length} / {stint.laps.length}</b></div>
                  </div>
                </article>;
              })}
            </div>
          </section>;
        })}
      </div>
    </>
  );
}
