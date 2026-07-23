"use client";

import { useEffect, useMemo, useRef } from "react";

export type RacePaceLap = {
  is_neutralised: boolean;
  is_pit_in_lap: boolean;
  is_pit_out_lap: boolean;
  lap_duration: number;
  lap_number: number;
  qualifying_part: number | null;
  tyre_compound: string | null;
};

export type RacePaceDriver = {
  acronym: string;
  color: string;
  fullName: string;
  laps: RacePaceLap[];
  lineType: "solid" | "dashed";
  teamName: string;
};

export type RacePaceFilter = "clean" | "all";

function formatLapTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds % 60).toFixed(3).padStart(6, "0")}`;
}

function lapContext(lap: RacePaceLap) {
  const parts = [
    lap.tyre_compound ?? "TYRE N/A",
    lap.qualifying_part ? `Q${lap.qualifying_part}` : null,
  ].filter(Boolean);
  return parts.join(" · ");
}

function lapStatus(lap: RacePaceLap) {
  return [
    lap.is_neutralised ? "NEUTRALISED" : null,
    lap.is_pit_in_lap ? "PIT IN" : null,
    lap.is_pit_out_lap ? "PIT OUT" : null,
  ].filter(Boolean).join(" · ");
}

function displayedLaps(driver: RacePaceDriver, filter: RacePaceFilter) {
  return driver.laps.filter((lap) => (
    lap.lap_duration > 0
    && (filter === "all" || (
      !lap.is_neutralised
      && !lap.is_pit_in_lap
      && !lap.is_pit_out_lap
    ))
  ));
}

export function RacePaceChart({
  drivers,
  filter,
}: {
  drivers: RacePaceDriver[];
  filter: RacePaceFilter;
}) {
  const chartRef = useRef<HTMLDivElement>(null);
  const visibleByDriver = useMemo(
    () => drivers.map((driver) => displayedLaps(driver, filter)),
    [drivers, filter],
  );

  useEffect(() => {
    const element = chartRef.current;
    if (!element || drivers.length < 2) return;
    let disposed = false;
    let chart: { dispose: () => void; resize: () => void; setOption: (option: unknown) => void } | null = null;

    void import("./echarts-client").then(({ echarts }) => {
      if (disposed) return;
      chart = echarts.init(element, undefined, { renderer: "canvas" });

      const allLaps = visibleByDriver.flat();
      const allTimedLaps = drivers.flatMap((driver) => driver.laps);
      const durations = allLaps.map((lap) => lap.lap_duration);
      const fastest = durations.length ? Math.min(...durations) : 0;
      const slowest = durations.length ? Math.max(...durations) : 0;
      const padding = Math.max(0.5, (slowest - fastest) * 0.08);
      const minLap = allTimedLaps.length ? Math.min(...allTimedLaps.map((lap) => lap.lap_number)) : 1;
      const maxLap = allTimedLaps.length ? Math.max(...allTimedLaps.map((lap) => lap.lap_number)) : 1;

      chart.setOption({
        animationDuration: 350,
        color: drivers.map((driver) => driver.color),
        grid: { top: 32, right: 34, bottom: 64, left: 86, containLabel: false },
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
              data?: { excluded?: boolean; lap?: RacePaceLap; value?: [number, number | null] };
              seriesName?: string;
            }> : [];
            const lapNumber = Number(params[0]?.data?.value?.[0]);
            if (!Number.isFinite(lapNumber)) return "";

            const rows = drivers.map((driver) => {
              const item = params.find((param) => param.seriesName === driver.acronym);
              const lap = item?.data?.lap;
              if (!lap) return `<span style="color:${driver.color}">●</span> <strong>${driver.acronym}</strong> <span style="color:#7a8495">—</span>`;
              const status = lapStatus(lap);
              const statusLine = status
                ? `<br/><span style="display:inline-block;margin:4px 0 0 17px;border-radius:4px;padding:3px 5px;background:#fff0d9;color:#9a4f00;font-weight:700">${status}</span>`
                : "";
              if (item?.data?.excluded) {
                return [
                  `<span style="color:${driver.color}">●</span> <strong>${driver.acronym}</strong>`,
                  `<strong style="float:right;margin-left:24px;color:#7a8495">PACE FILTERED</strong>`,
                  `<br/><span style="color:#6b7586;margin-left:17px">${lapContext(lap)}</span>`,
                  statusLine,
                ].join("");
              }
              return [
                `<span style="color:${driver.color}">●</span> <strong>${driver.acronym}</strong>`,
                `<strong style="float:right;margin-left:24px">${formatLapTime(lap.lap_duration)}</strong>`,
                `<br/><span style="color:#6b7586;margin-left:17px">${lapContext(lap)}</span>`,
                statusLine,
              ].join("");
            });

            return [`<strong>Lap ${lapNumber}</strong>`, ...rows].join("<br/>");
          },
        },
        xAxis: {
          type: "value",
          name: "LAP NUMBER",
          nameLocation: "middle",
          nameGap: 38,
          nameTextStyle: { color: "#667085", fontFamily: "monospace", fontSize: 10, fontWeight: 700 },
          min: Math.max(1, minLap),
          max: Math.max(minLap, maxLap),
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
          nameTextStyle: { color: "#667085", fontFamily: "monospace", fontSize: 10, fontWeight: 700 },
          min: durations.length ? Math.max(0, fastest - padding) : undefined,
          max: durations.length ? slowest + padding : undefined,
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
        series: drivers.map((driver, index) => {
          const laps = visibleByDriver[index];
          const best = laps.length ? Math.min(...laps.map((lap) => lap.lap_duration)) : Number.NaN;
          return {
            name: driver.acronym,
            type: "line",
            data: driver.laps.map((lap) => {
              const flagged = (
                lap.is_neutralised
                || lap.is_pit_in_lap
                || lap.is_pit_out_lap
              );
              const excluded = filter === "clean" && flagged;
              return {
                value: [lap.lap_number, excluded ? null : lap.lap_duration],
                excluded,
                lap,
                symbol: flagged ? "diamond" : "circle",
                symbolSize: !excluded && Math.abs(lap.lap_duration - best) < 0.0005 ? 10 : flagged ? 8 : 6,
                itemStyle: flagged ? {
                  color: "#fff0d9",
                  borderColor: driver.color,
                  borderWidth: 2,
                } : undefined,
              };
            }),
            connectNulls: false,
            showSymbol: true,
            symbol: "circle",
            symbolSize: 6,
            smooth: false,
            lineStyle: {
              color: driver.color,
              type: driver.lineType,
              width: 2.5,
            },
            itemStyle: {
              color: "#ffffff",
              borderColor: driver.color,
              borderWidth: 2,
            },
            emphasis: {
              focus: "series",
              lineStyle: { width: 4 },
              itemStyle: { borderWidth: 3 },
            },
          };
        }),
      });
    });

    const resize = () => chart?.resize();
    window.addEventListener("resize", resize);
    return () => {
      disposed = true;
      window.removeEventListener("resize", resize);
      chart?.dispose();
    };
  }, [drivers, filter, visibleByDriver]);

  return (
    <div
      className="race-pace-chart"
      ref={chartRef}
      role="img"
      aria-label="Lap-by-lap chart comparing selected drivers' lap times"
    />
  );
}
