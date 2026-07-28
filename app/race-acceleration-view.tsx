"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, Gauge, RotateCcw, ShieldCheck, Timer, TrendingDown, Users } from "lucide-react";
import type {
  CornerExitMeasurement,
  RaceAccelerationResult,
} from "./lib/race-acceleration-analysis";

type Driver = {
  driver_number: number;
  full_name: string;
  name_acronym: string;
  team_colour: string | null;
  team_name: string;
};

type RaceAccelerationResponse = RaceAccelerationResult & {
  circuit_length_km: number;
  selected_driver_count: number;
  timed_lap_count: number;
};

type Scope = "all" | "selected";
type DisplayMode = "acceleration" | "time" | "tyre_delta";

type DerivedLap = {
  compound: string | null;
  delta: number | null;
  exitAcceleration: number | null;
  flagged: boolean;
  lapNumber: number;
  measurement: CornerExitMeasurement | undefined;
  raw: number | null;
  runAge: number;
};

type DerivedDriver = {
  color: string;
  driver: Driver | undefined;
  driverNumber: number;
  laps: DerivedLap[];
  measurementCount: number;
  median: number | null;
  slopePerTen: number | null;
  trendSampleCount: number;
};

function teamColor(driver: Driver | undefined) {
  const raw = driver?.team_colour?.replace(/^#/, "") ?? "";
  return /^[0-9a-f]{6}$/i.test(raw) ? `#${raw}` : "#667085";
}

function median(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function statusLabel(measurement: CornerExitMeasurement | undefined) {
  if (!measurement) return "NO CORNER SAMPLE";
  if (measurement.status === "apex_above_100") return "APEX ABOVE 100 KPH";
  if (measurement.status === "target_not_reached") return "100 KPH NOT REACHED IN WINDOW";
  if (measurement.status === "telemetry_unavailable") return "TELEMETRY GAP";
  return "";
}

function deriveDrivers(
  data: RaceAccelerationResponse | null,
  cornerKey: string,
  drivers: Driver[],
) {
  if (!data || !cornerKey) return [];
  return data.drivers.map<DerivedDriver>((result) => {
    const runs: Array<Array<{
      flagged: boolean;
      lap: (typeof result.laps)[number];
      measurement: CornerExitMeasurement | undefined;
      runAge: number;
    }>> = [];
    let currentRun: (typeof runs)[number] = [];
    let previousCompound: string | null | undefined;
    let runStart = result.laps[0]?.lap_number ?? 1;

    for (const lap of result.laps) {
      const startsNewRun = currentRun.length > 0 && (
        lap.is_pit_out_lap
        || lap.tyre_compound !== previousCompound
        || lap.lap_number > currentRun.at(-1)!.lap.lap_number + 1
      );
      if (startsNewRun) {
        runs.push(currentRun);
        currentRun = [];
        runStart = lap.lap_number;
      }
      const measurement = lap.corners.find((corner) => corner.corner_key === cornerKey);
      currentRun.push({
        flagged: lap.is_neutralised || lap.is_pit_in_lap || lap.is_pit_out_lap,
        lap,
        measurement,
        runAge: lap.lap_number - runStart + 1,
      });
      previousCompound = lap.tyre_compound;
    }
    if (currentRun.length) runs.push(currentRun);

    const derivedLaps: DerivedLap[] = [];
    for (const run of runs) {
      const baselineValues = run
        .filter((item) => !item.flagged && item.measurement?.status === "measured")
        .slice(0, 2)
        .flatMap((item) => {
          const time = item.measurement?.time_to_100_s;
          const apex = item.measurement?.apex_speed_kph;
          return time && apex !== null && apex !== undefined && apex < 100
            ? [(100 - apex) / time]
            : [];
        });
      const baseline = median(baselineValues);
      for (const item of run) {
        const raw = item.measurement?.status === "measured"
          ? item.measurement.time_to_100_s
          : null;
        const apex = item.measurement?.apex_speed_kph;
        const exitAcceleration = raw && apex !== null && apex !== undefined && apex < 100
          ? (100 - apex) / raw
          : null;
        derivedLaps.push({
          compound: item.lap.tyre_compound,
          delta: exitAcceleration !== null && baseline !== null && baseline > 0
            ? ((exitAcceleration - baseline) / baseline) * 100
            : null,
          exitAcceleration,
          flagged: item.flagged,
          lapNumber: item.lap.lap_number,
          measurement: item.measurement,
          raw,
          runAge: item.runAge,
        });
      }
    }

    const trendPoints = derivedLaps.filter((lap) =>
      !lap.flagged && lap.delta !== null && lap.runAge >= 1
    );
    let slopePerTen: number | null = null;
    if (trendPoints.length >= 4) {
      const xMean = trendPoints.reduce((sum, lap) => sum + lap.runAge, 0) / trendPoints.length;
      const yMean = trendPoints.reduce((sum, lap) => sum + lap.delta!, 0) / trendPoints.length;
      const numerator = trendPoints.reduce(
        (sum, lap) => sum + (lap.runAge - xMean) * (lap.delta! - yMean),
        0,
      );
      const denominator = trendPoints.reduce((sum, lap) => sum + (lap.runAge - xMean) ** 2, 0);
      if (denominator > 0) slopePerTen = (numerator / denominator) * 10;
    }

    const cleanValues = derivedLaps
      .filter((lap) => !lap.flagged)
      .flatMap((lap) => lap.exitAcceleration ?? []);
    return {
      color: teamColor(drivers.find((driver) => driver.driver_number === result.driver_number)),
      driver: drivers.find((driver) => driver.driver_number === result.driver_number),
      driverNumber: result.driver_number,
      laps: derivedLaps,
      measurementCount: cleanValues.length,
      median: median(cleanValues),
      slopePerTen,
      trendSampleCount: trendPoints.length,
    };
  });
}

function RaceAccelerationChart({
  cornerKey,
  displayMode,
  series,
}: {
  cornerKey: string;
  displayMode: DisplayMode;
  series: DerivedDriver[];
}) {
  const chartRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = chartRef.current;
    if (!element || !series.length) return;
    let disposed = false;
    let chart: { dispose: () => void; resize: () => void; setOption: (option: unknown) => void } | null = null;

    void import("./echarts-client").then(({ echarts }) => {
      if (disposed) return;
      chart = echarts.init(element, undefined, { renderer: "canvas" });
      const measuredValues = series.flatMap((driver) =>
        driver.laps.flatMap((lap) => {
          const value = displayMode === "acceleration"
            ? lap.exitAcceleration
            : displayMode === "time"
              ? lap.raw
              : lap.delta;
          return value === null ? [] : [value];
        })
      );
      const minLap = Math.min(...series.flatMap((driver) => driver.laps.map((lap) => lap.lapNumber)));
      const maxLap = Math.max(...series.flatMap((driver) => driver.laps.map((lap) => lap.lapNumber)));
      const minValue = measuredValues.length ? Math.min(...measuredValues) : 0;
      const maxValue = measuredValues.length ? Math.max(...measuredValues) : 1;
      const padding = Math.max(0.03, (maxValue - minValue) * 0.1);

      chart.setOption({
        animationDuration: 350,
        grid: { bottom: 62, containLabel: false, left: 82, right: 34, top: 34 },
        tooltip: {
          trigger: "axis",
          confine: true,
          axisPointer: { type: "line", snap: true, lineStyle: { color: "#748197", type: "dashed" } },
          backgroundColor: "#ffffff",
          borderColor: "#cbd3df",
          borderWidth: 1,
          padding: 12,
          textStyle: { color: "#172033", fontFamily: "monospace", fontSize: 12 },
          formatter: (raw: unknown) => {
            const params = Array.isArray(raw) ? raw as Array<{ axisValue?: number }> : [];
            const lapNumber = Number(params[0]?.axisValue);
            if (!Number.isFinite(lapNumber)) return "";
            const rows = series.map((item) => {
              const lap = item.laps.find((candidate) => candidate.lapNumber === lapNumber);
              const acronym = item.driver?.name_acronym ?? item.driverNumber;
              if (!lap) return `<span style="color:${item.color}">●</span> <strong>${acronym}</strong> <span style="float:right;margin-left:28px;color:#7a8495">NO LAP</span>`;
              const value = displayMode === "acceleration"
                ? lap.exitAcceleration
                : displayMode === "time"
                  ? lap.raw
                  : lap.delta;
              const status = [
                lap.flagged ? "PIT / NEUTRALISED" : null,
                statusLabel(lap.measurement) || null,
              ].filter(Boolean).join(" · ");
              const valueLabel = value === null
                ? "—"
                : displayMode === "acceleration"
                  ? `${value.toFixed(2)} kph/s`
                  : displayMode === "time"
                  ? `${value.toFixed(3)}s`
                  : `${value >= 0 ? "+" : ""}${value.toFixed(1)}%`;
              return [
                `<span style="color:${item.color}">●</span> <strong>${acronym}</strong>`,
                `<strong style="float:right;margin-left:28px">${valueLabel}</strong>`,
                `<br/><span style="margin-left:17px;color:#6b7586">${lap.compound ?? "TYRE N/A"} · apex ${lap.measurement?.apex_speed_kph?.toFixed(1) ?? "—"} kph · ${lap.raw?.toFixed(3) ?? "—"}s to 100</span>`,
                status ? `<br/><span style="display:inline-block;margin:4px 0 0 17px;border-radius:4px;padding:3px 5px;background:#fff0d9;color:#8a4b08;font-weight:700">${status}</span>` : "",
              ].join("");
            });
            return [`<strong>Lap ${lapNumber} · Turn ${cornerKey}</strong>`, ...rows].join("<br/>");
          },
        },
        xAxis: {
          type: "value",
          name: "RACE LAP",
          nameLocation: "middle",
          nameGap: 38,
          min: Math.max(1, minLap),
          max: Math.max(minLap, maxLap),
          minInterval: 1,
          nameTextStyle: { color: "#667085", fontFamily: "monospace", fontSize: 10, fontWeight: 700 },
          axisLabel: {
            color: "#5e697b",
            fontFamily: "monospace",
            formatter: (value: number) => Number.isInteger(value) ? String(value) : "",
          },
          axisLine: { lineStyle: { color: "#aeb8c6" } },
          axisTick: { show: false },
          splitLine: { lineStyle: { color: "#e5e9ef" } },
        },
        yAxis: {
          type: "value",
          name: displayMode === "acceleration"
            ? "EXIT ACCELERATION · KPH/S"
            : displayMode === "time"
              ? "APEX → 100 KPH"
              : "CHANGE VS TYRE-RUN START",
          nameLocation: "middle",
          nameGap: 58,
          min: displayMode === "tyre_delta"
            ? measuredValues.length ? minValue - padding : undefined
            : 0,
          max: measuredValues.length ? maxValue + padding : undefined,
          nameTextStyle: { color: "#667085", fontFamily: "monospace", fontSize: 10, fontWeight: 700 },
          axisLabel: {
            color: "#5e697b",
            fontFamily: "monospace",
            formatter: (value: number) => displayMode === "acceleration"
              ? `${value.toFixed(1)}`
              : displayMode === "time"
                ? `${value.toFixed(2)}s`
                : `${value > 0 ? "+" : ""}${value.toFixed(1)}%`,
          },
          splitLine: { lineStyle: { color: "#dde3eb" } },
        },
        series: series.map((driver) => ({
          name: driver.driver?.name_acronym ?? String(driver.driverNumber),
          type: "scatter",
          data: driver.laps.map((lap) => {
            const value = displayMode === "acceleration"
              ? lap.exitAcceleration
              : displayMode === "time"
                ? lap.raw
                : lap.delta;
            return {
              value: [lap.lapNumber, value],
              symbol: lap.flagged ? "diamond" : "circle",
              symbolSize: lap.flagged ? 9 : 6,
              itemStyle: lap.flagged ? {
                color: "#fff0d9",
                borderColor: driver.color,
                borderWidth: 2,
              } : undefined,
            };
          }),
          itemStyle: { color: "#fff", borderColor: driver.color, borderWidth: 2 },
          emphasis: { focus: "series", scale: 1.6 },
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
  }, [cornerKey, displayMode, series]);

  return <div className="race-acceleration-chart" ref={chartRef} />;
}

export function RaceAccelerationView({
  active,
  drivers,
  season,
  selectedDriverNumbers,
  sessionKey,
  sessionName,
}: {
  active: boolean;
  drivers: Driver[];
  season: string;
  selectedDriverNumbers: number[];
  sessionKey: string;
  sessionName: string;
}) {
  const [scope, setScope] = useState<Scope>("selected");
  const [displayMode, setDisplayMode] = useState<DisplayMode>("acceleration");
  const [data, setData] = useState<RaceAccelerationResponse | null>(null);
  const [selectedCorner, setSelectedCorner] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const isRaceSession = /^(race|sprint)$/i.test(sessionName.trim());

  useEffect(() => {
    if (!active || !isRaceSession || !season || !sessionKey || (scope === "selected" && !selectedDriverNumbers.length)) return;
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setError("");
      setData(null);
      try {
        const params = new URLSearchParams({ year: season, session_key: sessionKey });
        if (scope === "selected") params.set("driver_numbers", selectedDriverNumbers.join(","));
        const response = await fetch(`/api/f1-archive/race-acceleration?${params}`, {
          cache: "no-store",
          headers: { "Cache-Control": "no-cache" },
          signal: controller.signal,
        });
        const payload = await response.json() as { data?: RaceAccelerationResponse; error?: string };
        if (!response.ok || !payload.data) throw new Error(payload.error ?? `Request failed (${response.status})`);
        setData(payload.data);
        const coverage = new Map<string, number>();
        for (const driver of payload.data.drivers) {
          for (const lap of driver.laps) {
            for (const corner of lap.corners) {
              if (corner.status === "measured") coverage.set(corner.corner_key, (coverage.get(corner.corner_key) ?? 0) + 1);
            }
          }
        }
        const bestCorner = [...payload.data.corners].sort(
          (a, b) => (coverage.get(b.key) ?? 0) - (coverage.get(a.key) ?? 0),
        )[0];
        setSelectedCorner(bestCorner?.key ?? "");
      } catch (cause) {
        if ((cause as Error).name !== "AbortError") {
          setError(cause instanceof Error ? cause.message : "Could not build the race acceleration timeline");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [active, isRaceSession, scope, season, selectedDriverNumbers, sessionKey]);

  const derived = useMemo(
    () => deriveDrivers(data, selectedCorner, drivers),
    [data, drivers, selectedCorner],
  );
  const ranked = useMemo(
    () => derived.filter((item) => item.median !== null).sort((a, b) => b.median! - a.median!),
    [derived],
  );
  const trendRanked = useMemo(
    () => derived.filter((item) => item.slopePerTen !== null).sort((a, b) => b.slopePerTen! - a.slopePerTen!),
    [derived],
  );
  const measuredLaps = derived.reduce(
    (sum, driver) => sum + driver.laps.filter((lap) => lap.raw !== null).length,
    0,
  );
  const flaggedLaps = derived.reduce(
    (sum, driver) => sum + driver.laps.filter((lap) => lap.flagged).length,
    0,
  );
  const integrityGapLaps = data?.drivers.reduce(
    (sum, driver) => sum + driver.laps.filter(
      (lap) => lap.corners.every((corner) => corner.status === "telemetry_unavailable"),
    ).length,
    0,
  ) ?? 0;
  const leaderMedian = ranked[0]?.median ?? null;

  return <div className="race-acceleration-view">
    <section className="acceleration-scope-card">
      <div>
        <p className="eyebrow">Race population</p>
        <h2>{scope === "all" ? "All race drivers" : "Selected drivers across every race lap"}</h2>
        <p>Every official timed lap remains in the timeline. Pit and neutralised laps are flagged and kept visible, but excluded from the observed trend calculation.</p>
      </div>
      <div className="acceleration-scope-switch" role="group" aria-label="Race acceleration population">
        <button className={scope === "selected" ? "active" : ""} aria-pressed={scope === "selected"} onClick={() => setScope("selected")}><Users size={15} />Selected drivers</button>
        <button className={scope === "all" ? "active" : ""} aria-pressed={scope === "all"} onClick={() => setScope("all")}><Gauge size={15} />All drivers</button>
      </div>
    </section>

    {!isRaceSession ? <section className="message-card acceleration-source-warning">
      <AlertCircle />
      <div><strong>Select a completed Race or Sprint</strong><p>Race evolution needs consecutive race laps. Use the completed-session selector above; qualifying remains available in the fastest-lap view.</p></div>
    </section> : null}
    {error ? <section className="message-card error-card"><AlertCircle /><div><strong>Race acceleration unavailable</strong><p>{error}</p></div></section> : null}
    {loading ? <section className="chart-panel"><div className="chart-loading"><RotateCcw className="spin" /><span>Aligning every race lap to every corner…</span></div></section> : null}

    {data && !loading ? <>
      <section className="acceleration-summary-strip">
        <div><Users size={17} /><span>Drivers</span><strong>{data.selected_driver_count}</strong><small>{scope === "all" ? "Complete available field" : "Current comparison set"}</small></div>
        <div><Timer size={17} /><span>Timed laps retained</span><strong>{data.timed_lap_count}</strong><small>Nothing silently filtered</small></div>
        <div><ShieldCheck size={17} /><span>Measured at T{selectedCorner}</span><strong>{measuredLaps}</strong><small>Verified apex-to-100 crossings</small></div>
        <div><TrendingDown size={17} /><span>Context laps</span><strong>{flaggedLaps}</strong><small>Pit or neutralised · kept, not trended</small></div>
      </section>

      {integrityGapLaps > 0 ? <section className="message-card acceleration-source-warning">
        <AlertCircle />
        <div>
          <strong>{integrityGapLaps} lap{integrityGapLaps === 1 ? "" : "s"} retained with unusable car-channel alignment</strong>
          <p>The official lap records exist, but their speed trace does not align with the session’s validated circuit profile. Those laps remain on the timeline as gaps; the app does not estimate or relocate their telemetry.</p>
        </div>
      </section> : null}

      <section className="chart-panel race-acceleration-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">Corner exit · Race evolution</p><h2>Exit acceleration to 100 kph</h2></div>
          <div className="metric-switch race-acceleration-mode" role="group" aria-label="Race acceleration chart metric">
            <button className={displayMode === "acceleration" ? "active" : ""} aria-pressed={displayMode === "acceleration"} onClick={() => setDisplayMode("acceleration")}>Exit acceleration</button>
            <button className={displayMode === "time" ? "active" : ""} aria-pressed={displayMode === "time"} onClick={() => setDisplayMode("time")}>Time to 100</button>
            <button className={displayMode === "tyre_delta" ? "active" : ""} aria-pressed={displayMode === "tyre_delta"} onClick={() => setDisplayMode("tyre_delta")}>Tyre-run change</button>
          </div>
        </div>
        <div className="acceleration-corner-tabs" role="tablist" aria-label="Race acceleration corner">
          {data.corners.map((corner) => {
            const measured = data.drivers.reduce(
              (sum, driver) => sum + driver.laps.filter(
                (lap) => lap.corners.find((item) => item.corner_key === corner.key)?.status === "measured",
              ).length,
              0,
            );
            return <button
              type="button"
              role="tab"
              aria-selected={selectedCorner === corner.key}
              className={selectedCorner === corner.key ? "active" : ""}
              onClick={() => setSelectedCorner(corner.key)}
              key={corner.key}
            >
              <strong>T{corner.key}</strong><small>{measured} measured laps</small>
            </button>;
          })}
        </div>
        {measuredLaps ? <RaceAccelerationChart cornerKey={selectedCorner} displayMode={displayMode} series={derived} /> : <div className="chart-loading chart-empty">
          <AlertCircle /><span>This corner does not produce a verified minimum-speed-to-100 kph event in the available race telemetry.</span>
        </div>}
        <div className="chart-footnote"><ShieldCheck size={14} /><span>Timing starts at that lap’s measured minimum speed inside the selected turn window and ends at the interpolated 100 kph crossing. A gap means the apex was already above 100 kph, the car did not reach 100 before leaving the window, or the speed channel failed validation. Hover any lap to compare every visible driver with tyre and lap-status context.</span></div>
      </section>

      <section className="race-acceleration-insights">
        <article>
          <header><div><p className="eyebrow">Clean-lap comparison</p><h2>Typical exit acceleration</h2></div><small>Median · higher is stronger</small></header>
          <ol>
            {ranked.map((item, index) => <li style={{ "--driver-color": item.color } as React.CSSProperties} key={item.driverNumber}>
              <span>{index + 1}</span><i /><b>{item.driver?.name_acronym ?? item.driverNumber}</b>
              <small>{item.driver?.team_name ?? "Team unavailable"} · {item.measurementCount} clean</small>
              <strong>{item.median!.toFixed(2)} kph/s</strong>
              <em>{index === 0 || leaderMedian === null ? "BEST" : `${((item.median! / leaderMedian - 1) * 100).toFixed(1)}%`}</em>
            </li>)}
          </ol>
        </article>
        <article>
          <header><div><p className="eyebrow">Within tyre runs</p><h2>Observed change</h2></div><small>Sorted · percentage points per 10 tyre laps</small></header>
          <ol>
            {trendRanked.map((item, index) => <li style={{ "--driver-color": item.color } as React.CSSProperties} key={item.driverNumber}>
              <span>{index + 1}</span><i /><b>{item.driver?.name_acronym ?? item.driverNumber}</b>
              <small>{item.trendSampleCount} clean · {item.slopePerTen! < -0.1 ? "acceleration falling" : item.slopePerTen! > 0.1 ? "acceleration improving" : "broadly stable"}</small>
              <strong>{item.slopePerTen! >= 0 ? "+" : ""}{item.slopePerTen!.toFixed(1)}%</strong>
              <em>{item.slopePerTen! < 0 ? "FADE" : "GAIN"}</em>
            </li>)}
          </ol>
        </article>
      </section>

      <p className="battle-definition race-acceleration-definition">Exit acceleration divides the measured speed gain by the time from that lap’s corner minimum to 100 kph, so laps with different apex speeds are not compared as if they started equally. “Tyre-run change” resets each continuous compound run against its first two clean measured laps; negative values mean acceleration weakened. Points are never joined across missing telemetry. This remains an observed performance trend, not a tyre-only claim: fuel burn, traffic, ERS deployment, driver inputs, weather, and track evolution can all change it.</p>
    </> : null}
  </div>;
}
