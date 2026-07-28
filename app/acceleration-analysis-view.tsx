"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Flag, Gauge, RotateCcw, ShieldCheck, Timer, Users, Zap } from "lucide-react";
import type {
  AccelerationAnalysisResult,
  AccelerationBandKey,
  AccelerationDriverResult,
} from "./lib/acceleration-analysis";
import { RaceAccelerationView } from "./race-acceleration-view";

type Driver = {
  driver_number: number;
  full_name: string;
  name_acronym: string;
  team_colour: string | null;
  team_name: string;
};

type SelectedLap = {
  color: string;
  driver: Driver;
  lap: {
    lap_number: number;
  };
};

type AccelerationResponse = AccelerationAnalysisResult & {
  circuit_length_km: number;
  selected_driver_count: number;
};

type Scope = "all" | "selected";
type FastestViewMode = "table" | "bars";
export type AnalysisMode = "fastest" | "race";

const BAND_LABELS: Record<AccelerationBandKey, string> = {
  "0-100": "0–100",
  "100-200": "100–200",
  "200-300": "200–300",
};

function teamColor(driver: Driver | undefined) {
  const raw = driver?.team_colour?.replace(/^#/, "") ?? "";
  return /^[0-9a-f]{6}$/i.test(raw) ? `#${raw}` : "#667085";
}

function lapLabel(result: AccelerationDriverResult) {
  return `${result.qualifying_part ? `Q${result.qualifying_part} · ` : ""}L${result.lap_number}`;
}

function getDriver(drivers: Driver[], number: number) {
  return drivers.find((driver) => driver.driver_number === number);
}

function bandResult(result: AccelerationDriverResult, band: AccelerationBandKey) {
  return result.bands.find((item) => item.key === band);
}

function AccelerationBarChart({
  band,
  data,
  drivers,
}: {
  band: AccelerationBandKey;
  data: AccelerationDriverResult[];
  drivers: Driver[];
}) {
  const chartRef = useRef<HTMLDivElement>(null);
  const ranked = useMemo(() => [...data].sort((a, b) => {
    const aTime = bandResult(a, band)?.time_s ?? Number.POSITIVE_INFINITY;
    const bTime = bandResult(b, band)?.time_s ?? Number.POSITIVE_INFINITY;
    return aTime - bTime || a.lap_duration - b.lap_duration;
  }), [band, data]);

  useEffect(() => {
    if (!chartRef.current || !ranked.length) return;
    const element = chartRef.current;
    let disposed = false;
    let chart: import("echarts/core").ECharts | undefined;
    let observer: ResizeObserver | undefined;

    void import("./echarts-client").then(({ echarts }) => {
      if (disposed) return;
      chart = echarts.init(element, undefined, { renderer: "canvas" });
      const leader = ranked.flatMap((result) => {
        const time = bandResult(result, band)?.time_s;
        return time === null || time === undefined ? [] : [time];
      })[0] ?? null;
      chart.setOption({
        animationDuration: 350,
        grid: { bottom: 42, containLabel: true, left: 20, right: 48, top: 14 },
        tooltip: {
          trigger: "axis",
          axisPointer: { type: "shadow" },
          backgroundColor: "#ffffff",
          borderColor: "#cbd3df",
          borderWidth: 1,
          textStyle: { color: "#172033", fontFamily: "monospace" },
          formatter: (params: unknown) => {
            const item = (params as Array<{ dataIndex: number }>)[0];
            const result = ranked[item?.dataIndex ?? 0];
            const driver = getDriver(drivers, result.driver_number);
            const metric = bandResult(result, band);
            if (!metric?.time_s) {
              return `<strong>${driver?.name_acronym ?? result.driver_number} · ${lapLabel(result)}</strong><br/>${BAND_LABELS[band]} kph was not completed on this lap`;
            }
            const delta = leader === null ? 0 : metric.time_s - leader;
            return [
              `<strong>${driver?.full_name ?? result.driver_number} · ${lapLabel(result)}</strong>`,
              `${BAND_LABELS[band]} kph: <strong>${metric.time_s.toFixed(3)}s</strong>`,
              delta < 0.0005 ? "Fastest verified run" : `+${delta.toFixed(3)}s to the leader`,
              `${metric.event_count} complete event${metric.event_count === 1 ? "" : "s"} · quality ${result.quality.score}/100`,
            ].join("<br/>");
          },
        },
        xAxis: {
          type: "value",
          name: "SECONDS · LOWER IS BETTER",
          nameGap: 26,
          nameLocation: "middle",
          axisLabel: { color: "#667085", fontFamily: "monospace", formatter: "{value}s" },
          axisLine: { lineStyle: { color: "#bfc8d6" } },
          splitLine: { lineStyle: { color: "#e5e9ef" } },
        },
        yAxis: {
          type: "category",
          inverse: true,
          data: ranked.map((result) => {
            const driver = getDriver(drivers, result.driver_number);
            return `${driver?.name_acronym ?? result.driver_number}  ${lapLabel(result)}`;
          }),
          axisLabel: { color: "#3f4a5d", fontFamily: "monospace", fontSize: 11 },
          axisLine: { show: false },
          axisTick: { show: false },
        },
        series: [{
          type: "bar",
          barMaxWidth: 18,
          data: ranked.map((result) => {
            const driver = getDriver(drivers, result.driver_number);
            const value = bandResult(result, band)?.time_s;
            return value === null || value === undefined ? null : {
              value: Number(value.toFixed(4)),
              itemStyle: { color: teamColor(driver), borderRadius: [0, 5, 5, 0] },
            };
          }),
          label: {
            show: true,
            position: "right",
            color: "#172033",
            fontFamily: "monospace",
            fontSize: 10,
            formatter: (params: unknown) => `${Number((params as { value: number }).value).toFixed(3)}s`,
          },
        }],
      });
      observer = new ResizeObserver(() => chart?.resize());
      observer.observe(element);
    });
    return () => {
      disposed = true;
      observer?.disconnect();
      chart?.dispose();
    };
  }, [band, drivers, ranked]);

  return <div className="acceleration-chart" style={{ height: `${Math.max(420, ranked.length * 31 + 100)}px` }} ref={chartRef} />;
}

function AccelerationComparisonTable({
  band,
  data,
  drivers,
}: {
  band: AccelerationBandKey;
  data: AccelerationDriverResult[];
  drivers: Driver[];
}) {
  const ranked = [...data].sort((a, b) => {
    const aTime = bandResult(a, band)?.time_s ?? Number.POSITIVE_INFINITY;
    const bTime = bandResult(b, band)?.time_s ?? Number.POSITIVE_INFINITY;
    return aTime - bTime || a.lap_duration - b.lap_duration;
  });
  const leader = ranked.flatMap((result) => {
    const time = bandResult(result, band)?.time_s;
    return time === null || time === undefined ? [] : [time];
  })[0] ?? null;

  return <div className="acceleration-comparison-table-wrap">
    <table className="acceleration-comparison-table">
      <thead><tr>
        <th>Rank</th>
        <th>Driver</th>
        <th>Lap</th>
        <th>{BAND_LABELS[band]} time</th>
        <th>Gap to best</th>
        <th>Complete runs</th>
        <th>Telemetry quality</th>
      </tr></thead>
      <tbody>
        {ranked.map((result) => {
          const driver = getDriver(drivers, result.driver_number);
          const metric = bandResult(result, band);
          const time = metric?.time_s ?? null;
          const measuredRank = time === null
            ? null
            : ranked.filter((candidate) => {
              const candidateTime = bandResult(candidate, band)?.time_s;
              return candidateTime !== null && candidateTime !== undefined;
            }).findIndex((candidate) => candidate.driver_number === result.driver_number) + 1;
          return <tr key={result.driver_number}>
            <td>{measuredRank ?? "—"}</td>
            <td>
              <span className="acceleration-table-driver" style={{ "--driver-color": teamColor(driver) } as React.CSSProperties}>
                <i />
                <strong>{driver?.name_acronym ?? result.driver_number}</strong>
                <small>{driver?.team_name ?? "Team unavailable"}</small>
              </span>
            </td>
            <td>{lapLabel(result)}</td>
            <td className="acceleration-table-value">{time === null ? "Unavailable" : `${time.toFixed(3)}s`}</td>
            <td>{time === null || leader === null
              ? "—"
              : time - leader < 0.0005
                ? "BEST"
                : `+${(time - leader).toFixed(3)}s`}</td>
            <td>{metric?.event_count ?? 0}</td>
            <td><span className={result.quality.score >= 90 ? "quality-good" : "quality-limited"}>{result.quality.score}/100</span></td>
          </tr>;
        })}
      </tbody>
    </table>
  </div>;
}

function BandLeaderboard({
  band,
  data,
  drivers,
}: {
  band: AccelerationBandKey;
  data: AccelerationDriverResult[];
  drivers: Driver[];
}) {
  const ranked = data
    .flatMap((result) => {
      const metric = bandResult(result, band);
      return metric?.time_s === null || metric?.time_s === undefined ? [] : [{ metric, result }];
    })
    .sort((a, b) => a.metric.time_s! - b.metric.time_s!);
  const leader = ranked[0]?.metric.time_s ?? null;

  return <article className="acceleration-band-card">
    <header>
      <div><span>{BAND_LABELS[band]} kph</span><small>Fastest verified event</small></div>
      <strong>{ranked.length}<small>/{data.length}</small></strong>
    </header>
    {ranked.length ? <ol>
      {ranked.slice(0, 5).map(({ metric, result }, index) => {
        const driver = getDriver(drivers, result.driver_number);
        return <li key={result.driver_number} style={{ "--driver-color": teamColor(driver) } as React.CSSProperties}>
          <span><i />{index + 1}</span>
          <b>{driver?.name_acronym ?? result.driver_number}</b>
          <small>{lapLabel(result)}</small>
          <strong>{metric.time_s!.toFixed(3)}s</strong>
          <em>{index === 0 || leader === null ? "BEST" : `+${(metric.time_s! - leader).toFixed(3)}`}</em>
        </li>;
      })}
    </ol> : <div className="acceleration-unavailable">
      <AlertCircle size={18} />
      <p>{band === "0-100"
        ? "Flying laps do not start from standstill. Select a race-start lap to measure this band."
        : `No selected lap completed ${BAND_LABELS[band]} kph in one clean acceleration run.`}</p>
    </div>}
  </article>;
}

export function AccelerationAnalysisView({
  active,
  analysisMode,
  drivers,
  onAnalysisModeChange,
  season,
  selectedLaps,
  sessionKey,
  sessionName,
  selectLatestQualifyingSession,
  selectLatestRaceSession,
}: {
  active: boolean;
  analysisMode: AnalysisMode;
  drivers: Driver[];
  onAnalysisModeChange: (mode: AnalysisMode) => void;
  season: string;
  selectedLaps: SelectedLap[];
  sessionKey: string;
  sessionName: string;
  selectLatestQualifyingSession: () => void;
  selectLatestRaceSession: () => void;
}) {
  const [scope, setScope] = useState<Scope>("all");
  const [selectedBand, setSelectedBand] = useState<AccelerationBandKey>("100-200");
  const [fastestViewMode, setFastestViewMode] = useState<FastestViewMode>("table");
  const [data, setData] = useState<AccelerationResponse | null>(null);
  const [selectedCorner, setSelectedCorner] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!active || analysisMode !== "fastest" || !season || !sessionKey || (scope === "selected" && selectedLaps.length < 2)) return;
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setError("");
      setData(null);
      try {
        const params = new URLSearchParams({ year: season, session_key: sessionKey });
        if (scope === "selected") {
          params.set("drivers", selectedLaps.map((item) => `${item.driver.driver_number}:${item.lap.lap_number}`).join(","));
        }
        const response = await fetch(`/api/f1-archive/acceleration?${params}`, {
          cache: "no-store",
          headers: { "Cache-Control": "no-cache" },
          signal: controller.signal,
        });
        const payload = await response.json() as {
          data?: AccelerationResponse;
          error?: string;
        };
        if (!response.ok || !payload.data) throw new Error(payload.error ?? `Request failed (${response.status})`);
        setData(payload.data);
        const bestCorner = [...payload.data.corners].sort((a, b) => b.coverage - a.coverage)[0];
        setSelectedCorner(bestCorner ? `${bestCorner.number}${bestCorner.letter}` : "");
      } catch (cause) {
        if ((cause as Error).name !== "AbortError") {
          setData(null);
          setError(cause instanceof Error ? cause.message : "Could not build acceleration analysis");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [active, analysisMode, scope, season, selectedLaps, sessionKey]);

  const selectedCornerResult = data?.corners.find((corner) =>
    `${corner.number}${corner.letter}` === selectedCorner
  );
  const bestCoverage = data?.corners.reduce((best, corner) => Math.max(best, corner.coverage), 0) ?? 0;
  const qualityPassed = data?.drivers.filter((driver) => driver.quality.score >= 90).length ?? 0;
  const isolatedSpans = data?.drivers.filter((driver) => driver.quality.degraded_segments > 0).length ?? 0;
  const lapBandCoverage = data
    ? Math.max(...(["100-200", "200-300"] as AccelerationBandKey[]).map((band) =>
      data.drivers.filter((driver) => bandResult(driver, band)?.time_s !== null).length
    ))
    : 0;
  const limitedCoverage = data
    ? lapBandCoverage < Math.max(2, Math.ceil(data.selected_driver_count / 2))
    : false;
  const rankedCornerEntries = selectedCornerResult?.entries ?? [];
  const cornerLeader = rankedCornerEntries[0];

  return <div className="acceleration-view">
    <section className="acceleration-analysis-mode">
      <div>
        <p className="eyebrow">Acceleration workspace</p>
        <h2>{analysisMode === "fastest" ? "Fastest-lap comparison" : "Race-lap evolution"}</h2>
        <p>{analysisMode === "fastest"
          ? "Compare verified speed bands and corner exits on exact laps or every driver’s session best."
          : "Follow each driver’s minimum-speed-to-100 kph response at the same corner across the whole race."}</p>
      </div>
      <div className="acceleration-scope-switch" role="group" aria-label="Acceleration workspace mode">
        <button
          className={analysisMode === "fastest" ? "active" : ""}
          aria-pressed={analysisMode === "fastest"}
          onClick={() => {
            onAnalysisModeChange("fastest");
            if (/^(race|sprint)$/i.test(sessionName.trim())) selectLatestQualifyingSession();
          }}
        ><Zap size={15} />Fastest laps</button>
        <button
          className={analysisMode === "race" ? "active" : ""}
          aria-pressed={analysisMode === "race"}
          onClick={() => {
            onAnalysisModeChange("race");
            if (!/^(race|sprint)$/i.test(sessionName.trim())) selectLatestRaceSession();
          }}
        ><Flag size={15} />Race evolution</button>
      </div>
    </section>

    <section className="message-card acceleration-data-note">
      <ShieldCheck />
      <div>
        <strong>Source and confidence</strong>
        <p>The raw speed channel comes from Formula 1 live timing. FastF1 and OpenF1 expose the same public feed, so this view keeps original samples, validates each event, and shows gaps instead of inventing a smoother result.</p>
      </div>
    </section>

    {analysisMode === "race" ? <RaceAccelerationView
      active={active && analysisMode === "race"}
      drivers={drivers}
      season={season}
      selectedDriverNumbers={selectedLaps.map((item) => item.driver.driver_number)}
      sessionKey={sessionKey}
      sessionName={sessionName}
    /> : <>
    <section className="acceleration-scope-card">
      <div>
        <p className="eyebrow">Analysis population</p>
        <h2>{scope === "all" ? "Every driver’s fastest session lap" : "Selected drivers and laps"}</h2>
        <p>{scope === "all"
          ? "Automatically compares the fastest non-pit lap available for every driver in this session."
          : "Uses the exact laps chosen in the comparison cards above."}</p>
      </div>
      <div className="acceleration-scope-switch" role="group" aria-label="Acceleration analysis population">
        <button className={scope === "all" ? "active" : ""} aria-pressed={scope === "all"} onClick={() => setScope("all")}><Users size={15} />All fastest laps</button>
        <button className={scope === "selected" ? "active" : ""} aria-pressed={scope === "selected"} onClick={() => setScope("selected")}><Zap size={15} />Selected laps</button>
      </div>
    </section>

    {error ? <section className="message-card error-card"><AlertCircle /><div><strong>Acceleration analysis unavailable</strong><p>{error}</p></div></section> : null}
    {loading && !data ? <section className="chart-panel"><div className="chart-loading"><RotateCcw className="spin" /><span>Validating every acceleration event…</span></div></section> : null}

    {data ? <>
      {limitedCoverage ? <section className="message-card acceleration-source-warning">
        <AlertCircle />
        <div>
          <strong>Limited speed-channel coverage in this session</strong>
          <p>Only {lapBandCoverage} of {data.selected_driver_count} fastest laps contain a complete reliable 100–200 or 200–300 kph run. Missing drivers are not estimated or filled in. Qualifying normally provides the cleanest all-driver comparison, or you can select exact laps above.</p>
        </div>
      </section> : null}
      <section className="acceleration-summary-strip">
        <div><Users size={17} /><span>Drivers analysed</span><strong>{data.selected_driver_count}</strong><small>{scope === "all" ? "Fastest session laps" : "Exact selected laps"}</small></div>
          <div><ShieldCheck size={17} /><span>Quality threshold</span><strong>{qualityPassed}/{data.selected_driver_count}</strong><small>{isolatedSpans ? `${isolatedSpans} had isolated spans excluded` : "No degraded spans detected"}</small></div>
        <div><Gauge size={17} /><span>Best corner coverage</span><strong>{bestCoverage}/{data.selected_driver_count}</strong><small>Drivers with the same complete exit band</small></div>
        <div><Timer size={17} /><span>Crossing method</span><strong>Estimated</strong><small>Interpolated between verified speed samples</small></div>
      </section>

      <section className="acceleration-band-grid" aria-label="Acceleration band leaders">
        {(["0-100", "100-200", "200-300"] as AccelerationBandKey[]).map((band) =>
          <BandLeaderboard band={band} data={data.drivers} drivers={drivers} key={band} />
        )}
      </section>

      <section className="chart-panel acceleration-main-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">Lap-level comparison</p><h2>{BAND_LABELS[selectedBand]} kph speed band</h2></div>
          <div className="acceleration-panel-controls">
            <div className="acceleration-view-switch" role="group" aria-label="Acceleration comparison display">
              <button type="button" className={fastestViewMode === "table" ? "active" : ""} aria-pressed={fastestViewMode === "table"} onClick={() => setFastestViewMode("table")}>Table</button>
              <button type="button" className={fastestViewMode === "bars" ? "active" : ""} aria-pressed={fastestViewMode === "bars"} onClick={() => setFastestViewMode("bars")}>Bars</button>
            </div>
            <div className="acceleration-band-switch" role="group" aria-label="Acceleration speed band">
              {(["0-100", "100-200", "200-300"] as AccelerationBandKey[]).map((band) =>
                <button type="button" className={selectedBand === band ? "active" : ""} aria-pressed={selectedBand === band} onClick={() => setSelectedBand(band)} key={band}>{BAND_LABELS[band]}</button>
              )}
            </div>
          </div>
        </div>
        {fastestViewMode === "table"
          ? <AccelerationComparisonTable band={selectedBand} data={data.drivers} drivers={drivers} />
          : <AccelerationBarChart band={selectedBand} data={data.drivers} drivers={drivers} />}
        <div className="chart-footnote"><CheckCircle2 size={14} /><span>Time is measured across the fastest complete, uninterrupted {BAND_LABELS[selectedBand]} kph event on that exact lap. Lower is better. Missing runs stay visible as unavailable; braking, frozen channels and invalid speed changes are never filled in.</span></div>
      </section>

      <section className="corner-panel acceleration-corner-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">Corner-exit acceleration</p><h2>Same speed band, same turn</h2></div>
          <p className="corner-note">Each turn automatically uses the 0–100, 100–200 or 200–300 band completed by the most drivers after the apex.</p>
        </div>
        <div className="acceleration-corner-tabs" role="tablist" aria-label="Corner acceleration comparison">
          {data.corners.map((corner) => {
            const key = `${corner.number}${corner.letter}`;
            return <button
              type="button"
              role="tab"
              aria-selected={selectedCorner === key}
              className={selectedCorner === key ? "active" : ""}
              onClick={() => setSelectedCorner(key)}
              key={key}
            >
              <strong>T{corner.number}{corner.letter}</strong>
              <small>{corner.band ? `${BAND_LABELS[corner.band]} · ${corner.coverage}/${corner.total_drivers}` : "No common band"}</small>
            </button>;
          })}
        </div>
        {selectedCornerResult?.band && rankedCornerEntries.length ? <div className="corner-acceleration-content">
          <div className="corner-acceleration-callout">
            <span>Turn {selectedCornerResult.number}{selectedCornerResult.letter} leader</span>
            <strong>{getDriver(drivers, cornerLeader.driver_number)?.name_acronym ?? cornerLeader.driver_number}</strong>
            <b>{cornerLeader.time_s.toFixed(3)}s</b>
            <small>{BAND_LABELS[selectedCornerResult.band]} kph · {selectedCornerResult.coverage}/{selectedCornerResult.total_drivers} drivers verified</small>
          </div>
          <ol className="corner-acceleration-ranking">
            {rankedCornerEntries.map((entry, index) => {
              const driver = getDriver(drivers, entry.driver_number);
              return <li style={{ "--driver-color": teamColor(driver) } as React.CSSProperties} key={entry.driver_number}>
                <span>{index + 1}</span><i /><b>{driver?.name_acronym ?? entry.driver_number}</b>
                <small>{driver?.team_name ?? "Team unavailable"}</small>
                <strong>{entry.time_s.toFixed(3)}s</strong>
                <em>{entry.delta_s < 0.0005 ? "BEST" : `+${entry.delta_s.toFixed(3)}s`}</em>
              </li>;
            })}
          </ol>
        </div> : <div className="message-card"><AlertCircle /><div><strong>No common complete acceleration band</strong><p>The selected fastest laps do not give at least two drivers the same uninterrupted exit band at this turn.</p></div></div>}
        <p className="battle-definition">Corner timing begins only after the slowest point inside that turn’s physical window. A driver is ranked only if they cross both ends of the selected speed band before the next corner window, without braking or entering a degraded telemetry span. Coverage is always shown so a partial field is never presented as an all-driver result.</p>
      </section>
    </> : null}
    </>}
  </div>;
}
