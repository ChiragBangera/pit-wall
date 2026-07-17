"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, AlertCircle, Gauge, Radio, RotateCcw } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type Envelope<T> = { source: string; fetchedAt: string; data: T };

type Session = {
  circuit_key: number;
  circuit_short_name: string;
  country_name: string;
  date_end: string;
  date_start: string;
  location: string;
  meeting_key: number;
  session_key: number;
  session_name: string;
  year: number;
};

type Driver = {
  driver_number: number;
  full_name: string;
  name_acronym: string;
  team_colour: string | null;
  team_name: string;
};

type Lap = {
  date_start: string;
  driver_number: number;
  is_pit_in_lap: boolean;
  is_pit_out_lap: boolean;
  lap_duration: number;
  lap_number: number;
};

type CarData = {
  brake: number;
  date: string;
  driver_number: number;
  n_gear: number;
  rpm: number;
  speed: number;
  throttle: number;
};

type HistoricalSessionData = {
  drivers: Driver[];
  laps: Lap[];
};

type CircuitCorner = {
  length: number;
  number: number;
};

type CircuitData = {
  circuitName: string;
  corners: CircuitCorner[];
  trackPositionTime: number[];
  x: number[];
  y: number[];
  year: number;
};

type TelemetrySample = CarData & { progress: number };
type CornerMarker = { number: number; progress: number };

type CornerSummary = {
  number: number;
  a: { brakeOffset: number | null; minThrottle: number; apexSpeed: number | null };
  b: { brakeOffset: number | null; minThrottle: number; apexSpeed: number | null };
};

const DEFAULT_A = "#5eead4";
const DEFAULT_B = "#fbbf24";
const CURRENT_YEAR = new Date().getUTCFullYear();
const AVAILABLE_SEASONS = Array.from(
  { length: CURRENT_YEAR - 2023 + 1 },
  (_, index) => String(CURRENT_YEAR - index),
);

async function getData<T>(path: string): Promise<Envelope<T>> {
  const response = await fetch(path, {
    cache: "no-store",
    headers: { "Cache-Control": "no-cache" },
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: string } | null;
    throw new Error(payload?.error ?? `Request failed (${response.status})`);
  }
  return response.json();
}

function formatLap(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds % 60).toFixed(3).padStart(6, "0")}`;
}

function formatLapOption(lap: Lap) {
  if (lap.is_pit_out_lap) return `Lap ${lap.lap_number} · OUT LAP`;
  if (lap.is_pit_in_lap) return `Lap ${lap.lap_number} · IN LAP · ${formatLap(lap.lap_duration)}`;
  return `Lap ${lap.lap_number} · ${formatLap(lap.lap_duration)}`;
}

function formatSession(session: Session) {
  const date = new Intl.DateTimeFormat("en", { day: "2-digit", month: "short" }).format(
    new Date(session.date_start),
  );
  return `${date} · ${session.location} · ${session.session_name}`;
}

function teamColor(driver: Driver | undefined, fallback: string) {
  const value = driver?.team_colour?.replace("#", "");
  return value && /^[0-9a-f]{6}$/i.test(value) ? `#${value}` : fallback;
}

function calculateTrackLength(circuit: CircuitData | null) {
  if (!circuit || circuit.x.length !== circuit.y.length) return 0;
  let length = 0;
  for (let index = 1; index < circuit.x.length; index += 1) {
    length += Math.hypot(circuit.x[index] - circuit.x[index - 1], circuit.y[index] - circuit.y[index - 1]);
  }
  return length;
}

function normalizeTelemetry(data: CarData[], lap: Lap | undefined): TelemetrySample[] {
  if (!lap) return [];
  const start = new Date(lap.date_start).getTime();
  const duration = lap.lap_duration * 1000;
  return data
    .map((sample) => ({ ...sample, progress: ((new Date(sample.date).getTime() - start) / duration) * 100 }))
    .filter((sample) => sample.progress >= 0 && sample.progress <= 100)
    .sort((a, b) => a.progress - b.progress);
}

function cornerMetrics(
  telemetry: TelemetrySample[],
  corner: CornerMarker,
  previous: CornerMarker | undefined,
  next: CornerMarker | undefined,
  trackLengthMetres: number,
) {
  const start = Math.max(previous ? (previous.progress + corner.progress) / 2 : 0, corner.progress - 5);
  const end = Math.min(next ? (corner.progress + next.progress) / 2 : 100, corner.progress + 4);
  const samples = telemetry.filter((sample) => sample.progress >= start && sample.progress <= end);
  const braking = samples.find((sample) => sample.brake > 0);
  const apex = samples.reduce<TelemetrySample | undefined>(
    (slowest, sample) => (!slowest || sample.speed < slowest.speed ? sample : slowest),
    undefined,
  );
  return {
    brakeOffset: braking ? ((braking.progress - corner.progress) / 100) * trackLengthMetres : null,
    minThrottle: samples.length ? Math.min(...samples.map((sample) => sample.throttle)) : 0,
    apexSpeed: apex?.speed ?? null,
  };
}

function offsetLabel(value: number | null) {
  if (value === null) return "No brake";
  const metres = Math.abs(Math.round(value));
  if (metres < 2) return "At turn";
  return value < 0 ? `${metres} m before` : `${metres} m after`;
}

function TelemetryChart({
  a,
  b,
  corners,
  labelA,
  labelB,
  colorA,
  colorB,
}: {
  a: TelemetrySample[];
  b: TelemetrySample[];
  corners: CornerMarker[];
  labelA: string;
  labelB: string;
  colorA: string;
  colorB: string;
}) {
  const chartRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!chartRef.current || (!a.length && !b.length)) return;
    const chartElement = chartRef.current;
    let disposed = false;
    let chart: import("echarts/core").ECharts | undefined;

    void import("./echarts-client").then(({ echarts }) => {
      if (disposed) return;
      chart = echarts.init(chartElement, undefined, { renderer: "canvas" });
      chart.setOption({
        animation: false,
        backgroundColor: "transparent",
        grid: [
          { left: 54, right: 24, top: 42, height: "46%" },
          { left: 54, right: 24, top: "69%", height: "17%" },
        ],
        legend: {
          top: 0,
          right: 18,
          textStyle: { color: "#aeb4bf", fontFamily: "monospace", fontSize: 11 },
          data: [labelA, labelB],
        },
        tooltip: {
          trigger: "axis",
          backgroundColor: "#11141a",
          borderColor: "#343a46",
          textStyle: { color: "#f7f8fa", fontFamily: "monospace" },
          axisPointer: { type: "line", lineStyle: { color: "#8d95a3", type: "dashed" } },
          valueFormatter: (value: number) => `${Math.round(value)}%`,
        },
        xAxis: [
          {
            type: "value",
            min: 0,
            max: 100,
            gridIndex: 0,
            axisLabel: { show: false },
            axisLine: { show: false },
            splitLine: { lineStyle: { color: "#232832" } },
          },
          {
            type: "value",
            min: 0,
            max: 100,
            gridIndex: 1,
            name: "LAP PROGRESS",
            nameLocation: "middle",
            nameGap: 32,
            nameTextStyle: { color: "#707887", fontFamily: "monospace", fontSize: 10 },
            axisLabel: { color: "#707887", formatter: "{value}%", fontFamily: "monospace" },
            axisLine: { lineStyle: { color: "#343a46" } },
            splitLine: { show: false },
          },
        ],
        yAxis: [
          {
            type: "value",
            min: 0,
            max: 100,
            gridIndex: 0,
            name: "THROTTLE",
            nameGap: 28,
            nameTextStyle: { color: "#707887", fontFamily: "monospace", fontSize: 10 },
            axisLabel: { color: "#707887", formatter: "{value}%", fontFamily: "monospace" },
            axisLine: { show: false },
            splitLine: { lineStyle: { color: "#232832" } },
          },
          {
            type: "value",
            min: 0,
            max: 100,
            interval: 100,
            gridIndex: 1,
            name: "BRAKE",
            nameGap: 20,
            nameTextStyle: { color: "#707887", fontFamily: "monospace", fontSize: 10 },
            axisLabel: { color: "#707887", formatter: (value: number) => (value ? "ON" : "OFF"), fontFamily: "monospace" },
            axisLine: { show: false },
            splitLine: { lineStyle: { color: "#232832" } },
          },
        ],
        dataZoom: [{ type: "inside", xAxisIndex: [0, 1], filterMode: "none" }],
        series: [
          {
            name: labelA,
            type: "line",
            xAxisIndex: 0,
            yAxisIndex: 0,
            data: a.map((sample) => [sample.progress, sample.throttle]),
            symbol: "none",
            lineStyle: { color: colorA, width: 2 },
            itemStyle: { color: colorA },
            markLine: {
              silent: true,
              symbol: "none",
              lineStyle: { color: "#3b414d", width: 1, type: "dashed" },
              label: { color: "#8b93a0", fontFamily: "monospace", fontSize: 9, formatter: "T{b}" },
              data: corners.map((corner) => ({ name: String(corner.number), xAxis: corner.progress })),
            },
          },
          {
            name: labelB,
            type: "line",
            xAxisIndex: 0,
            yAxisIndex: 0,
            data: b.map((sample) => [sample.progress, sample.throttle]),
            symbol: "none",
            lineStyle: { color: colorB, width: 2 },
            itemStyle: { color: colorB },
          },
          {
            name: `${labelA} brake`,
            type: "line",
            xAxisIndex: 1,
            yAxisIndex: 1,
            data: a.map((sample) => [sample.progress, sample.brake]),
            symbol: "none",
            step: "end",
            lineStyle: { color: colorA, width: 2 },
            areaStyle: { color: colorA, opacity: 0.12 },
          },
          {
            name: `${labelB} brake`,
            type: "line",
            xAxisIndex: 1,
            yAxisIndex: 1,
            data: b.map((sample) => [sample.progress, sample.brake]),
            symbol: "none",
            step: "end",
            lineStyle: { color: colorB, width: 2 },
            areaStyle: { color: colorB, opacity: 0.1 },
          },
        ],
      });

      const resize = () => chart?.resize();
      window.addEventListener("resize", resize);
      chart.on("finished", () => undefined);
      (chartElement as HTMLDivElement & { cleanup?: () => void }).cleanup = () => {
        window.removeEventListener("resize", resize);
      };
    });

    return () => {
      disposed = true;
      (chartElement as HTMLDivElement & { cleanup?: () => void }).cleanup?.();
      chart?.dispose();
    };
  }, [a, b, corners, labelA, labelB, colorA, colorB]);

  return <div className="telemetry-chart" ref={chartRef} role="img" aria-label={`Throttle and braking comparison for ${labelA} and ${labelB}`} />;
}

function Picker({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className="picker">
      <span>{label}</span>
      <Select value={value} onValueChange={(next) => next && onChange(String(next))} disabled={disabled}>
        <SelectTrigger className="picker-trigger" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="picker-content" align="start">
          {options.map((option) => (
            <SelectItem value={option.value} key={option.value}>{option.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}

export function TelemetryComparison() {
  const [season, setSeason] = useState(String(CURRENT_YEAR));
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionKey, setSessionKey] = useState("");
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [laps, setLaps] = useState<Lap[]>([]);
  const [driverA, setDriverA] = useState("");
  const [driverB, setDriverB] = useState("");
  const [lapA, setLapA] = useState("");
  const [lapB, setLapB] = useState("");
  const [telemetryA, setTelemetryA] = useState<TelemetrySample[]>([]);
  const [telemetryB, setTelemetryB] = useState<TelemetrySample[]>([]);
  const [circuit, setCircuit] = useState<CircuitData | null>(null);
  const [circuitYear, setCircuitYear] = useState<number | null>(null);
  const [fetchedAt, setFetchedAt] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const initialQuery = useRef<URLSearchParams | null>(null);

  const selectedSession = sessions.find((session) => String(session.session_key) === sessionKey);
  const selectedDriverA = drivers.find((driver) => String(driver.driver_number) === driverA);
  const selectedDriverB = drivers.find((driver) => String(driver.driver_number) === driverB);
  const selectedLapA = laps.find((lap) => String(lap.driver_number) === driverA && String(lap.lap_number) === lapA);
  const selectedLapB = laps.find((lap) => String(lap.driver_number) === driverB && String(lap.lap_number) === lapB);

  const driverLaps = (number: string) => laps
    .filter((lap) => String(lap.driver_number) === number)
    .sort((a, b) => a.lap_number - b.lap_number);

  const fastestDriverLap = (number: string) => driverLaps(number).reduce<Lap | undefined>(
    (fastest, lap) => (
      lap.is_pit_in_lap || lap.is_pit_out_lap
        ? fastest
        : !fastest || lap.lap_duration < fastest.lap_duration
          ? lap
          : fastest
    ),
    undefined,
  );

  useEffect(() => {
    initialQuery.current = new URLSearchParams(window.location.search);
    const requestedSeason = initialQuery.current.get("season");
    const restoreSeason = async () => {
      if (requestedSeason && AVAILABLE_SEASONS.includes(requestedSeason)) {
        setSeason(requestedSeason);
      }
    };
    void restoreSeason();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadSessions = async () => {
      setLoading(true);
      setError("");
      setSessions([]);
      setSessionKey("");
      setDrivers([]);
      setLaps([]);
      setTelemetryA([]);
      setTelemetryB([]);
      try {
        const response = await getData<Session[]>(`/api/f1-archive/sessions?year=${season}`);
        const sorted = response.data;
        if (cancelled) return;
        setSessions(sorted);
        const requested = initialQuery.current?.get("session");
        const next = sorted.find((session) => String(session.session_key) === requested) ?? sorted[0];
        setSessionKey(next ? String(next.session_key) : "");
      } catch (cause) {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : "Could not load sessions");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void loadSessions();
    return () => { cancelled = true; };
  }, [season]);

  useEffect(() => {
    if (!selectedSession) return;

    const loadSession = async () => {
      setLoading(true);
      setError("");
      setTelemetryA([]);
      setTelemetryB([]);
      try {
        const response = await getData<HistoricalSessionData>(
          `/api/f1-archive/session?year=${season}&session_key=${selectedSession.session_key}`,
        );
        const validLaps = response.data.laps.filter((lap) => lap.date_start && lap.lap_duration > 0);
        const fastestByDriver = validLaps
          .filter((lap) => !lap.is_pit_in_lap && !lap.is_pit_out_lap)
          .sort((a, b) => a.lap_duration - b.lap_duration)
          .filter((lap, index, all) => all.findIndex((item) => item.driver_number === lap.driver_number) === index);
        const availableDrivers = response.data.drivers.filter((driver) => fastestByDriver.some((lap) => lap.driver_number === driver.driver_number));
        setDrivers(availableDrivers);
        setLaps(validLaps);

        const restoreQuery = initialQuery.current?.get("session") === String(selectedSession.session_key);
        const requestedA = restoreQuery ? initialQuery.current?.get("driverA") : null;
        const requestedB = restoreQuery ? initialQuery.current?.get("driverB") : null;
        const nextA = fastestByDriver.find((lap) => String(lap.driver_number) === requestedA) ?? fastestByDriver[0];
        const nextB = fastestByDriver.find((lap) => String(lap.driver_number) === requestedB && lap.driver_number !== nextA?.driver_number) ??
          fastestByDriver.find((lap) => lap.driver_number !== nextA?.driver_number);
        const requestedLapA = restoreQuery ? initialQuery.current?.get("lapA") : null;
        const requestedLapB = restoreQuery ? initialQuery.current?.get("lapB") : null;
        const nextLapA = validLaps.find((lap) => lap.driver_number === nextA?.driver_number && String(lap.lap_number) === requestedLapA) ?? nextA;
        const nextLapB = validLaps.find((lap) => lap.driver_number === nextB?.driver_number && String(lap.lap_number) === requestedLapB) ?? nextB;
        setDriverA(nextA ? String(nextA.driver_number) : "");
        setLapA(nextLapA ? String(nextLapA.lap_number) : "");
        setDriverB(nextB ? String(nextB.driver_number) : "");
        setLapB(nextLapB ? String(nextLapB.lap_number) : "");

        let circuitResponse: Envelope<CircuitData> | null = null;
        for (let year = selectedSession.year; year >= selectedSession.year - 2 && !circuitResponse; year -= 1) {
          try {
            circuitResponse = await getData<CircuitData>(`/api/circuits/${selectedSession.circuit_key}/${year}`);
            setCircuitYear(year);
          } catch {
            // A recent layout may not be published yet; try the prior season dynamically.
          }
        }
        setCircuit(circuitResponse?.data ?? null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not load session data");
      } finally {
        setLoading(false);
      }
    };
    void loadSession();
  }, [selectedSession, season]);

  useEffect(() => {
    if (!selectedLapA || !selectedLapB) return;
    const telemetryUrl = (lap: Lap) => {
      const params = new URLSearchParams({
        year: season,
        session_key: sessionKey,
        driver_number: String(lap.driver_number),
        lap_number: String(lap.lap_number),
      });
      return `/api/f1-archive/telemetry?${params}`;
    };

    const loadTelemetry = async () => {
      setLoading(true);
      setError("");
      try {
        const [a, b] = await Promise.all([
          getData<CarData[]>(telemetryUrl(selectedLapA)),
          getData<CarData[]>(telemetryUrl(selectedLapB)),
        ]);
        setTelemetryA(normalizeTelemetry(a.data, selectedLapA));
        setTelemetryB(normalizeTelemetry(b.data, selectedLapB));
        setFetchedAt(a.fetchedAt);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not load telemetry");
      } finally {
        setLoading(false);
      }
    };
    void loadTelemetry();
  }, [selectedLapA, selectedLapB, sessionKey, season]);

  useEffect(() => {
    if (!season || !sessionKey || !driverA || !driverB || !lapA || !lapB) return;
    const params = new URLSearchParams({ season, session: sessionKey, driverA, lapA, driverB, lapB });
    window.history.replaceState(null, "", `?${params}`);
  }, [season, sessionKey, driverA, driverB, lapA, lapB]);

  const trackLength = useMemo(() => calculateTrackLength(circuit), [circuit]);
  const corners = useMemo<CornerMarker[]>(() => {
    if (!circuit || !trackLength) return [];
    return circuit.corners.map((corner) => ({
      number: corner.number,
      progress: Math.min(100, Math.max(0, (corner.length / trackLength) * 100)),
    }));
  }, [circuit, trackLength]);

  const summaries = useMemo<CornerSummary[]>(() => corners.map((corner, index) => ({
    number: corner.number,
    a: cornerMetrics(telemetryA, corner, corners[index - 1], corners[index + 1], trackLength / 10),
    b: cornerMetrics(telemetryB, corner, corners[index - 1], corners[index + 1], trackLength / 10),
  })), [corners, telemetryA, telemetryB, trackLength]);

  const setDriver = (side: "a" | "b", value: string) => {
    const fastest = fastestDriverLap(value);
    if (side === "a") {
      setDriverA(value);
      setLapA(fastest ? String(fastest.lap_number) : "");
    } else {
      setDriverB(value);
      setLapB(fastest ? String(fastest.lap_number) : "");
    }
  };

  const colorA = teamColor(selectedDriverA, DEFAULT_A);
  let colorB = teamColor(selectedDriverB, DEFAULT_B);
  if (colorB.toLowerCase() === colorA.toLowerCase()) colorB = DEFAULT_B;
  const labelA = selectedDriverA?.name_acronym ?? "Driver A";
  const labelB = selectedDriverB?.name_acronym ?? "Driver B";
  const lapDelta = selectedLapA && selectedLapB ? selectedLapB.lap_duration - selectedLapA.lap_duration : 0;

  return (
    <main className="dashboard-shell">
      <header className="dashboard-header">
        <div className="brand"><span>PP</span><strong>Pole Position</strong></div>
        <div className="live-status"><Radio size={13} /><span>Historical telemetry</span></div>
      </header>

      <section className="view-heading">
        <div>
          <p className="eyebrow">Driver inputs · View 01</p>
          <h1>Throttle & braking</h1>
          <p>Compare how two drivers commit, lift, and brake across every turn of a selected lap.</p>
        </div>
        <div className="freshness">
          <Activity size={16} />
          <span>{fetchedAt ? `Fetched ${new Date(fetchedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : "Waiting for telemetry"}</span>
        </div>
      </section>

      <section className="control-deck" aria-label="Comparison controls">
        <Picker
          label="Season"
          value={season}
          options={AVAILABLE_SEASONS.map((year) => ({ value: year, label: `${year} season` }))}
          onChange={setSeason}
        />
        <Picker
          label="Session"
          value={sessionKey}
          options={sessions.map((session) => ({ value: String(session.session_key), label: formatSession(session) }))}
          onChange={setSessionKey}
          disabled={!sessions.length}
        />
        <div className="driver-control driver-a" style={{ "--driver-color": colorA } as React.CSSProperties}>
          <Picker label="Driver A" value={driverA} options={drivers.filter((driver) => String(driver.driver_number) !== driverB).map((driver) => ({ value: String(driver.driver_number), label: `${driver.name_acronym} · ${driver.team_name}` }))} onChange={(value) => setDriver("a", value)} disabled={!drivers.length} />
          <Picker label="Lap" value={lapA} options={driverLaps(driverA).map((lap) => ({ value: String(lap.lap_number), label: formatLapOption(lap) }))} onChange={setLapA} disabled={!driverA} />
        </div>
        <div className="versus">VS</div>
        <div className="driver-control driver-b" style={{ "--driver-color": colorB } as React.CSSProperties}>
          <Picker label="Driver B" value={driverB} options={drivers.filter((driver) => String(driver.driver_number) !== driverA).map((driver) => ({ value: String(driver.driver_number), label: `${driver.name_acronym} · ${driver.team_name}` }))} onChange={(value) => setDriver("b", value)} disabled={!drivers.length} />
          <Picker label="Lap" value={lapB} options={driverLaps(driverB).map((lap) => ({ value: String(lap.lap_number), label: formatLapOption(lap) }))} onChange={setLapB} disabled={!driverB} />
        </div>
      </section>

      {error ? (
        <section className="message-card error-card"><AlertCircle /><div><strong>Telemetry unavailable</strong><p>{error}</p></div></section>
      ) : null}

      <section className="chart-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">Full lap overlay</p><h2>{selectedSession?.circuit_short_name ?? "Circuit telemetry"}</h2></div>
          <div className="lap-comparison">
            <span style={{ color: colorA }}>{labelA} {selectedLapA ? formatLap(selectedLapA.lap_duration) : "—"}</span>
            <span style={{ color: colorB }}>{labelB} {selectedLapB ? formatLap(selectedLapB.lap_duration) : "—"}</span>
            {selectedLapA && selectedLapB ? <strong>{labelB} {lapDelta >= 0 ? "+" : "−"}{Math.abs(lapDelta).toFixed(3)}s</strong> : null}
          </div>
        </div>
        {loading && !telemetryA.length ? (
          <div className="chart-loading"><RotateCcw className="spin" /><span>Aligning telemetry to lap progress…</span></div>
        ) : (
          <TelemetryChart a={telemetryA} b={telemetryB} corners={corners} labelA={labelA} labelB={labelB} colorA={colorA} colorB={colorB} />
        )}
        <div className="chart-footnote"><Gauge size={14} /><span>Pinch or scroll horizontally to inspect a turn. Braking is an on/off broadcast channel; markers use {circuitYear ?? "the latest available"} circuit geometry.</span></div>
      </section>

      <section className="corner-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">Turn by turn</p><h2>Input comparison</h2></div>
          <p className="corner-note">Brake onset is measured relative to the published turn marker.</p>
        </div>
        {summaries.length ? (
          <div className="corner-table" role="table" aria-label="Turn by turn driver input comparison">
            <div className="corner-row corner-table-head" role="row">
              <span>Turn</span><span>{labelA}</span><span>{labelB}</span><span>Difference</span>
            </div>
            {summaries.map((summary) => {
              const aOffset = summary.a.brakeOffset;
              const bOffset = summary.b.brakeOffset;
              const difference = aOffset !== null && bOffset !== null ? bOffset - aOffset : null;
              return (
                <div className="corner-row" role="row" key={summary.number}>
                  <strong>T{summary.number}</strong>
                  <div><b style={{ color: colorA }}>{offsetLabel(aOffset)}</b><small>{summary.a.minThrottle}% min throttle · {summary.a.apexSpeed ?? "—"} km/h</small></div>
                  <div><b style={{ color: colorB }}>{offsetLabel(bOffset)}</b><small>{summary.b.minThrottle}% min throttle · {summary.b.apexSpeed ?? "—"} km/h</small></div>
                  <span className={difference === null ? "neutral" : difference < 0 ? "earlier" : "later"}>{difference === null ? "—" : `${labelB} ${Math.abs(Math.round(difference))} m ${difference < 0 ? "earlier" : "later"}`}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="message-card"><AlertCircle /><div><strong>Corner markers unavailable</strong><p>The telemetry overlay still works; try another circuit for named turns.</p></div></div>
        )}
      </section>

      <footer><span>Formula 1 timing archive</span><span>MultiViewer circuit markers</span><span>No stored data</span></footer>
    </main>
  );
}
