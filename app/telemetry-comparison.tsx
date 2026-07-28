"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, AlertCircle, Gauge, ImageDown, Plus, Radio, RotateCcw, Timer, X, Zap } from "lucide-react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  RacePaceChart,
  type RacePaceDriver,
  type RacePaceFilter,
} from "./race-pace-chart";
import { AccelerationAnalysisView, type AnalysisMode } from "./acceleration-analysis-view";

type Envelope<T> = { source: string; fetchedAt: string; data: T };
type Session = {
  circuit_key: number; circuit_short_name: string; country_name: string;
  date_end: string; date_start: string; location: string; meeting_key: number;
  session_key: number; session_name: string; year: number;
};
type Driver = {
  driver_number: number; full_name: string; name_acronym: string;
  team_colour: string | null; team_name: string;
};
type Lap = {
  date_start: string; driver_number: number; is_pit_in_lap: boolean;
  is_neutralised: boolean; is_pit_out_lap: boolean; lap_duration: number; lap_number: number;
  qualifying_part: number | null; sector_1_duration: number | null;
  sector_2_duration: number | null; sector_3_duration: number | null;
  tyre_compound: string | null;
};
type CarData = {
  brake: number; date: string; driver_number: number; lap_elapsed: number; n_gear: number;
  rpm: number; speed: number; throttle: number; x: number | null; y: number | null;
};
type HistoricalSessionData = { drivers: Driver[]; laps: Lap[] };
type CircuitCorner = { angle?: number; length: number; number: number };
type CircuitData = {
  circuitLengthKm?: number; circuitName: string; corners: CircuitCorner[]; trackPositionTime: number[];
  rotation?: number; x: number[]; y: number[]; year: number;
};
type TelemetrySample = CarData & { distance: number; progress: number };
type CornerMarker = { number: number; progress: number };
type Selection = {
  driverNumber: string;
  lapMode: "fastest" | "specific";
  lapNumber: string;
};
type Comparison = {
  color: string;
  driver: Driver;
  index: number;
  key: string;
  label: string;
  lap: Lap;
  lineType: "solid" | "dashed";
};
type CornerMetric = {
  apexSpeed: number | null;
  brakeOffset: number | null;
  brakeWindow: { earliest: number; latest: number } | null;
  cornerSpeed: number | null;
  minThrottle: number | null;
};
type CornerSummary = { number: number; metrics: CornerMetric[] };
type CornerBattle = {
  brakeCorners: number;
  brakeUnscored: number;
  brakeTies: number;
  brakeWins: number[];
  speedCorners: number;
  speedUnscored: number;
  speedTies: number;
  speedWins: number[];
  totalCorners: number;
};
type InputTotals = { brake: number; throttle: number };
type ChartMetric = "inputs" | "speed";
type ViewMode = "telemetry" | "pace" | "acceleration";
type SectorSummary = { boundary: number | null; number: number; times: Array<number | null> };
type CircuitPoint = [number, number];
type DominanceOwner = number | "tie" | "unavailable";
type DominanceRun = { owner: DominanceOwner; points: CircuitPoint[] };
type CircuitDominance = {
  driverShares: number[];
  points: CircuitPoint[];
  runs: DominanceRun[];
  tieShare: number;
  unavailableShare: number;
};

const COMPARISON_COLORS = ["#d7263d", "#0067c5", "#7a3cff", "#00876a"];
const DEFAULT_CURRENT_YEAR = 2026;
const MINIMUM_ARCHIVE_YEAR = 2023;
const AVAILABLE_SEASONS = Array.from(
  { length: DEFAULT_CURRENT_YEAR - MINIMUM_ARCHIVE_YEAR + 1 },
  (_, index) => String(DEFAULT_CURRENT_YEAR - index),
);
const MAX_DRIVERS = 4;
const BRAKE_TIE_METRES = 0.5;
const SPEED_TIE_KPH = 1;
// Official 2026 F1 naming for the current Spa layout. Other circuits fall back
// to their numbered turns until an authoritative name set is available.
const CIRCUIT_CORNER_NAMES: Record<string, Record<number, string>> = {
  spafrancorchamps: {
    1: "La Source",
    2: "Le Raidillon de l’Eau Rouge",
    3: "Le Raidillon de l’Eau Rouge",
    4: "Le Raidillon de l’Eau Rouge",
    5: "Les Combes",
    6: "Les Combes",
    7: "Malmedy",
    8: "Bruxelles",
    9: "Jacky Ickx Curve",
    10: "Pouhon",
    11: "Pouhon",
    12: "Fagnes",
    13: "Fagnes",
    14: "Campus",
    15: "Curve Paul Frère",
    16: "Blanchimont",
    17: "Blanchimont",
    18: "Bus Stop",
    19: "Bus Stop",
  },
};

function normalizedCircuitName(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
}

function circuitCornerName(circuit: CircuitData, number: number) {
  return CIRCUIT_CORNER_NAMES[normalizedCircuitName(circuit.circuitName)]?.[number] ?? null;
}

function rotateCircuitPoint(point: CircuitPoint, rotationDegrees: number): CircuitPoint {
  const radians = rotationDegrees * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return [
    point[0] * cosine - point[1] * sine,
    point[0] * sine + point[1] * cosine,
  ];
}

function driverTeamColor(driver: Driver | undefined, index: number) {
  const raw = driver?.team_colour?.trim().replace(/^#/, "") ?? "";
  return /^[0-9a-f]{6}$/i.test(raw) ? `#${raw}` : COMPARISON_COLORS[index % COMPARISON_COLORS.length];
}

function driverColorInk(color: string) {
  const value = color.replace(/^#/, "");
  if (!/^[0-9a-f]{6}$/i.test(value)) return "#ffffff";
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);
  return (red * 299 + green * 587 + blue * 114) / 1_000 > 170 ? "#172033" : "#ffffff";
}

function reconciledPercentages(values: number[]) {
  if (!values.length) return [];
  const scaled = values.map((value) => Math.max(0, value) * 10);
  const tenths = scaled.map(Math.floor);
  const remainder = 1_000 - tenths.reduce((sum, value) => sum + value, 0);
  const order = scaled
    .map((value, index) => ({ fraction: value - Math.floor(value), index }))
    .sort((a, b) => b.fraction - a.fraction);
  for (let index = 0; index < remainder; index += 1) tenths[order[index % order.length].index] += 1;
  return tenths.map((value) => value / 10);
}

function fastestSelectionsForDrivers(availableDrivers: Driver[], preferred: Selection[] = []) {
  const availableNumbers = new Set(availableDrivers.map((driver) => String(driver.driver_number)));
  const driverNumbers: string[] = [];

  for (const selection of preferred) {
    if (!availableNumbers.has(selection.driverNumber) || driverNumbers.includes(selection.driverNumber)) continue;
    driverNumbers.push(selection.driverNumber);
  }
  const targetCount = Math.min(MAX_DRIVERS, Math.max(2, driverNumbers.length));
  for (const driver of availableDrivers) {
    const driverNumber = String(driver.driver_number);
    if (!driverNumbers.includes(driverNumber)) driverNumbers.push(driverNumber);
    if (driverNumbers.length >= targetCount) break;
  }

  return driverNumbers.slice(0, targetCount).map((driverNumber) => ({
    driverNumber,
    lapMode: "fastest" as const,
    lapNumber: "",
  }));
}

async function getData<T>(path: string): Promise<Envelope<T>> {
  const response = await fetch(path, { cache: "no-store", headers: { "Cache-Control": "no-cache" } });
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

function formatSector(seconds: number | null) {
  return seconds === null ? "—" : `${seconds.toFixed(3)}s`;
}

function lapSectors(lap: Lap) {
  return [lap.sector_1_duration, lap.sector_2_duration, lap.sector_3_duration];
}

function formatSession(session: Session) {
  const date = new Intl.DateTimeFormat("en", { day: "2-digit", month: "short" }).format(new Date(session.date_start));
  return `${date} · ${session.location} · ${session.session_name}`;
}

function formatLapOption(lap: Lap) {
  const phase = lap.qualifying_part ? `Q${lap.qualifying_part} · ` : "";
  const tyre = lap.tyre_compound ? ` · ${lap.tyre_compound}` : "";
  if (lap.is_pit_out_lap) return `${phase}Lap ${lap.lap_number} · OUT LAP${tyre}`;
  if (lap.is_pit_in_lap) return `${phase}Lap ${lap.lap_number} · IN LAP · ${formatLap(lap.lap_duration)}${tyre}`;
  return `${phase}Lap ${lap.lap_number} · ${formatLap(lap.lap_duration)}${tyre}`;
}

function tyreTone(compound: string | null) {
  return (compound ?? "unknown").toLowerCase().replace(/[^a-z]/g, "");
}

function TyreBadge({ compound }: { compound: string | null }) {
  return <span className={`tyre-badge tyre-${tyreTone(compound)}`}><i />{compound ?? "TYRE N/A"}</span>;
}

function driverLaps(laps: Lap[], number: string) {
  return laps.filter((lap) => String(lap.driver_number) === number).sort((a, b) => a.lap_number - b.lap_number);
}

function fastestDriverLap(laps: Lap[], number: string) {
  const flying = driverLaps(laps, number).filter((lap) => !lap.is_pit_in_lap && !lap.is_pit_out_lap);
  return flying.reduce<Lap | undefined>(
    (fastest, lap) => (!fastest || lap.lap_duration < fastest.lap_duration ? lap : fastest),
    undefined,
  );
}

function circuitGeometry(circuit: CircuitData | null) {
  if (!circuit || circuit.x.length < 2 || circuit.x.length !== circuit.y.length) return null;
  const cumulative = [0];
  for (let index = 1; index < circuit.x.length; index += 1) {
    cumulative.push(cumulative[index - 1] + Math.hypot(
      circuit.x[index] - circuit.x[index - 1],
      circuit.y[index] - circuit.y[index - 1],
    ));
  }
  let length = cumulative.at(-1) ?? 0;
  if (circuit.x.length > 2) {
    length += Math.hypot(
      circuit.x[0] - circuit.x[circuit.x.length - 1],
      circuit.y[0] - circuit.y[circuit.y.length - 1],
    );
  }
  if (!Number.isFinite(length) || length <= 0) return null;
  return { cumulative, length };
}

function calculateTrackLength(circuit: CircuitData | null) {
  return circuitGeometry(circuit)?.length ?? 0;
}

function projectCircuitPosition(
  circuit: CircuitData,
  geometry: NonNullable<ReturnType<typeof circuitGeometry>>,
  x: number,
  y: number,
) {
  let nearestProgress = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < circuit.x.length; index += 1) {
    const nextIndex = (index + 1) % circuit.x.length;
    const dx = circuit.x[nextIndex] - circuit.x[index];
    const dy = circuit.y[nextIndex] - circuit.y[index];
    const segmentLengthSquared = dx ** 2 + dy ** 2;
    const ratio = segmentLengthSquared > 0
      ? Math.min(1, Math.max(0, (
        (x - circuit.x[index]) * dx + (y - circuit.y[index]) * dy
      ) / segmentLengthSquared))
      : 0;
    const projectedX = circuit.x[index] + dx * ratio;
    const projectedY = circuit.y[index] + dy * ratio;
    const distance = (projectedX - x) ** 2 + (projectedY - y) ** 2;
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestProgress = (
        geometry.cumulative[index] + Math.sqrt(segmentLengthSquared) * ratio
      ) / geometry.length * 100;
    }
  }
  return nearestProgress;
}

function normalizeTelemetry(data: CarData[], lap: Lap, circuit: CircuitData | null): TelemetrySample[] {
  const samples = [...data].sort((a, b) => a.lap_elapsed - b.lap_elapsed);
  if (!samples.length) return [];

  const geometry = circuitGeometry(circuit);
  const projected = geometry && circuit ? samples.map((sample) => {
    if (sample.x === null || sample.y === null) return null;
    return projectCircuitPosition(circuit, geometry, sample.x, sample.y);
  }) : [];
  const positionedCount = projected.filter((progress) => progress !== null).length;

  if (geometry && positionedCount >= samples.length * 0.9) {
    // Position samples and corner markers share this circuit coordinate system,
    // so no speed-integration drift or elapsed-time stretching is introduced.
    let previousRaw = projected.find((progress): progress is number => progress !== null) ?? 0;
    let previousProgress = Math.min(100, previousRaw);
    let wrapped = false;
    return samples.map((sample, index) => {
      const raw = projected[index] ?? previousRaw;
      if (previousRaw > 90 && raw < 10) wrapped = true;
      const progress = Math.min(100, Math.max(previousProgress, wrapped ? 100 : raw));
      previousRaw = raw;
      previousProgress = progress;
      return {
        ...sample,
        distance: (progress / 100) * geometry.length / 10,
        progress,
      };
    });
  }

  const distances = [0];
  for (let index = 1; index < samples.length; index += 1) {
    const elapsed = Math.min(2, Math.max(0, (
      new Date(samples[index].date).getTime() - new Date(samples[index - 1].date).getTime()
    ) / 1_000));
    const averageSpeed = (samples[index - 1].speed + samples[index].speed) / 2 / 3.6;
    distances.push(distances[index - 1] + averageSpeed * elapsed);
  }
  const totalDistance = distances.at(-1) ?? 0;
  return samples.map((sample, index) => ({
    ...sample,
    distance: distances[index],
    progress: totalDistance > 0
      ? (distances[index] / totalDistance) * 100
      : (sample.lap_elapsed / lap.lap_duration) * 100,
  }));
}

function calculateInputTotals(samples: TelemetrySample[]): InputTotals | null {
  if (samples.length < 2) return null;
  let brakeDistance = 0;
  let throttleIntegral = 0;
  let totalDistance = 0;

  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1];
    const current = samples[index];
    const distance = Math.max(0, current.progress - previous.progress);
    if (!distance) continue;
    totalDistance += distance;
    throttleIntegral += ((previous.throttle + current.throttle) / 2) * distance;
    const brakeShare = ((previous.brake > 0 ? 1 : 0) + (current.brake > 0 ? 1 : 0)) / 2;
    brakeDistance += brakeShare * distance;
  }

  if (!totalDistance) return null;
  return {
    brake: (brakeDistance / totalDistance) * 100,
    throttle: throttleIntegral / totalDistance,
  };
}

function alignTelemetryChannel(
  samples: TelemetrySample[],
  channel: "brake" | "speed" | "throttle",
  lapDistanceKm: number,
) {
  if (samples.length < 2) return [];
  const aligned: Array<[number, number]> = [];
  let sampleIndex = 0;

  for (let gridIndex = 0; gridIndex <= 1_000; gridIndex += 1) {
    const progress = gridIndex / 10;
    const distanceKm = (progress / 100) * lapDistanceKm;
    while (
      sampleIndex + 1 < samples.length - 1
      && samples[sampleIndex + 1].progress < progress
    ) sampleIndex += 1;

    const before = samples[sampleIndex];
    const after = samples[Math.min(sampleIndex + 1, samples.length - 1)];
    if (channel === "brake") {
      aligned.push([distanceKm, before.brake > 0 ? 100 : 0]);
      continue;
    }

    const span = after.progress - before.progress;
    const ratio = span > 0 ? Math.min(1, Math.max(0, (progress - before.progress) / span)) : 0;
    const value = before[channel] + (after[channel] - before[channel]) * ratio;
    aligned.push([distanceKm, Number(value.toFixed(1))]);
  }
  return aligned;
}

function progressAtElapsed(samples: TelemetrySample[], lap: Lap, elapsedSeconds: number) {
  if (samples.length < 2 || elapsedSeconds <= 0 || elapsedSeconds >= lap.lap_duration) return null;
  const afterIndex = samples.findIndex((sample) => sample.lap_elapsed >= elapsedSeconds);
  if (afterIndex <= 0) return afterIndex === 0 ? samples[0].progress : null;
  const before = samples[afterIndex - 1];
  const after = samples[afterIndex];
  const ratio = after.lap_elapsed > before.lap_elapsed
    ? (elapsedSeconds - before.lap_elapsed) / (after.lap_elapsed - before.lap_elapsed)
    : 0;
  return before.progress + (after.progress - before.progress) * ratio;
}

function speedAtProgress(telemetry: TelemetrySample[], progress: number) {
  if (!telemetry.length || progress < telemetry[0].progress || progress > telemetry[telemetry.length - 1].progress) return null;
  let low = 0;
  let high = telemetry.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (telemetry[middle].progress < progress) low = middle + 1;
    else high = middle;
  }
  const afterIndex = low;
  const after = telemetry[afterIndex];
  if (after.progress === progress) return after.speed;
  if (afterIndex === 0) return null;
  const before = telemetry[afterIndex - 1];
  const span = after.progress - before.progress;
  if (span <= 0) return before.speed;
  const ratio = (progress - before.progress) / span;
  return before.speed + (after.speed - before.speed) * ratio;
}

function circuitPointAtDistance(
  circuit: CircuitData,
  geometry: NonNullable<ReturnType<typeof circuitGeometry>>,
  requestedDistance: number,
): CircuitPoint {
  const pointCount = circuit.x.length;
  const distance = Math.min(geometry.length, Math.max(0, requestedDistance));
  if (distance >= geometry.length || pointCount < 2) return [circuit.x[0], circuit.y[0]];

  const openLength = geometry.cumulative.at(-1) ?? 0;
  if (distance >= openLength) {
    const closingLength = geometry.length - openLength;
    const ratio = closingLength > 0 ? (distance - openLength) / closingLength : 0;
    return [
      circuit.x[pointCount - 1] + (circuit.x[0] - circuit.x[pointCount - 1]) * ratio,
      circuit.y[pointCount - 1] + (circuit.y[0] - circuit.y[pointCount - 1]) * ratio,
    ];
  }

  let low = 0;
  let high = pointCount - 2;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (geometry.cumulative[middle + 1] < distance) low = middle + 1;
    else high = middle;
  }
  let segmentIndex = low;
  while (
    segmentIndex < pointCount - 2
    && geometry.cumulative[segmentIndex + 1] <= geometry.cumulative[segmentIndex]
  ) segmentIndex += 1;
  const start = geometry.cumulative[segmentIndex];
  const end = geometry.cumulative[segmentIndex + 1];
  const ratio = end > start ? (distance - start) / (end - start) : 0;
  return [
    circuit.x[segmentIndex] + (circuit.x[segmentIndex + 1] - circuit.x[segmentIndex]) * ratio,
    circuit.y[segmentIndex] + (circuit.y[segmentIndex + 1] - circuit.y[segmentIndex]) * ratio,
  ];
}

function buildCircuitDominance(
  circuit: CircuitData | null,
  comparisons: Comparison[],
  telemetry: Record<string, TelemetrySample[]>,
): CircuitDominance | null {
  const geometry = circuitGeometry(circuit);
  if (!circuit || !geometry || comparisons.length < 2) return null;
  const metres = geometry.length / 10;
  const binCount = Math.min(900, Math.max(350, Math.ceil(metres / 8)));
  const points = Array.from({ length: binCount + 1 }, (_, index) => (
    circuitPointAtDistance(circuit, geometry, (index / binCount) * geometry.length)
  ));
  const owners: DominanceOwner[] = [];

  for (let index = 0; index < binCount; index += 1) {
    const progress = ((index + 0.5) / binCount) * 100;
    const values = comparisons.map((item, driverIndex) => ({
      driverIndex,
      speed: speedAtProgress(telemetry[item.key] ?? [], progress),
    }));
    if (values.some((entry) => entry.speed === null || !Number.isFinite(entry.speed))) {
      owners.push("unavailable");
      continue;
    }
    const ranked = values
      .map((entry) => ({ driverIndex: entry.driverIndex, speed: entry.speed as number }))
      .sort((a, b) => b.speed - a.speed);
    owners.push(ranked[0].speed - ranked[1].speed > SPEED_TIE_KPH ? ranked[0].driverIndex : "tie");
  }

  const runs: DominanceRun[] = [];
  let runStart = 0;
  for (let index = 1; index <= owners.length; index += 1) {
    if (index < owners.length && owners[index] === owners[runStart]) continue;
    runs.push({ owner: owners[runStart], points: points.slice(runStart, index + 1) });
    runStart = index;
  }
  const driverShares = comparisons.map((_, index) => owners.filter((owner) => owner === index).length / binCount * 100);
  return {
    driverShares,
    points,
    runs,
    tieShare: owners.filter((owner) => owner === "tie").length / binCount * 100,
    unavailableShare: owners.filter((owner) => owner === "unavailable").length / binCount * 100,
  };
}

function cornerMetrics(
  telemetry: TelemetrySample[], corner: CornerMarker, previous: CornerMarker | undefined,
  next: CornerMarker | undefined, trackLengthMetres: number,
): CornerMetric {
  const previousMidpoint = previous ? (previous.progress + corner.progress) / 2 : 0;
  const nextMidpoint = next ? (corner.progress + next.progress) / 2 : 100;
  const speedRadius = trackLengthMetres > 0 ? (100 / trackLengthMetres) * 100 : 0;
  const brakeRadius = trackLengthMetres > 0 ? (350 / trackLengthMetres) * 100 : 0;
  const speedStart = Math.max(previousMidpoint, corner.progress - speedRadius);
  const speedEnd = Math.min(nextMidpoint, corner.progress + speedRadius);
  const speedSamples = telemetry.filter((sample) => sample.progress >= speedStart && sample.progress <= speedEnd);
  const startSpeed = speedAtProgress(telemetry, speedStart);
  const endSpeed = speedAtProgress(telemetry, speedEnd);

  let cornerSpeed: number | null = null;
  let apexSpeed: number | null = null;
  let apexProgress = corner.progress;
  if (speedSamples.length >= 3 && startSpeed !== null && endSpeed !== null && speedEnd > speedStart) {
    const points = [
      { progress: speedStart, speed: startSpeed },
      ...speedSamples
        .filter((sample) => sample.progress > speedStart && sample.progress < speedEnd)
        .map((sample) => ({ progress: sample.progress, speed: sample.speed })),
      { progress: speedEnd, speed: endSpeed },
    ];
    const hasTelemetryGap = points.some((point, index) => index > 0
      && ((point.progress - points[index - 1].progress) / 100) * trackLengthMetres > 80);
    if (!hasTelemetryGap) {
      let speedIntegral = 0;
      for (let index = 1; index < points.length; index += 1) {
        const distance = Math.max(0, points[index].progress - points[index - 1].progress);
        speedIntegral += ((points[index - 1].speed + points[index].speed) / 2) * distance;
      }
      cornerSpeed = speedIntegral / (speedEnd - speedStart);
      const apex = points.reduce((slowest, point) => point.speed < slowest.speed ? point : slowest, points[0]);
      apexSpeed = apex.speed;
      apexProgress = apex.progress;
    }
  }

  const brakeSearchStart = Math.max(previousMidpoint, corner.progress - brakeRadius);
  let lastBrakeIndex = -1;
  for (let index = 0; index < telemetry.length; index += 1) {
    const sample = telemetry[index];
    if (sample.progress < brakeSearchStart) continue;
    if (sample.progress > apexProgress) break;
    if (sample.brake > 0) lastBrakeIndex = index;
  }

  let brakeOffset: number | null = null;
  let brakeWindow: CornerMetric["brakeWindow"] = null;
  if (lastBrakeIndex > 0) {
    let runStartIndex = lastBrakeIndex;
    let offGap = 0;
    for (let index = lastBrakeIndex - 1; index >= 0; index -= 1) {
      if (telemetry[index].progress < brakeSearchStart) break;
      if (telemetry[index].brake > 0) {
        runStartIndex = index;
        offGap = 0;
      } else {
        offGap += 1;
        if (offGap > 1) break;
      }
    }
    const before = telemetry[runStartIndex - 1];
    const firstOn = telemetry[runStartIndex];
    if (before && before.brake <= 0 && before.progress >= brakeSearchStart) {
      const earliest = ((before.progress - corner.progress) / 100) * trackLengthMetres;
      const latest = ((firstOn.progress - corner.progress) / 100) * trackLengthMetres;
      brakeWindow = { earliest, latest };
      brakeOffset = (earliest + latest) / 2;
    }
  }

  return {
    apexSpeed,
    brakeOffset,
    brakeWindow,
    cornerSpeed,
    minThrottle: speedSamples.length ? Math.min(...speedSamples.map((sample) => sample.throttle)) : null,
  };
}

function offsetLabel(value: number | null) {
  if (value === null) return "No isolated onset";
  const metres = Math.abs(Math.round(value));
  if (metres < 2) return "At marker (est.)";
  return value < 0 ? `~${metres} m before` : `~${metres} m after`;
}

function highestValueIndices(entries: Array<{ index: number; value: number }>, tolerance: number) {
  if (entries.length < 2) return [];
  const winningValue = Math.max(...entries.map((entry) => entry.value));
  return entries
    .filter((entry) => Math.abs(entry.value - winningValue) <= tolerance)
    .map((entry) => entry.index);
}

function brakeContest(metrics: CornerMetric[]) {
  const entries = metrics
    .map((metric, index) => ({ index, value: metric.brakeOffset }))
    .filter((entry): entry is { index: number; value: number } => entry.value !== null);
  if (metrics.length < 2 || entries.length !== metrics.length) {
    return { comparable: false, contenders: [] as number[], margin: null as number | null, winner: null as number | null };
  }
  const ranked = [...entries].sort((a, b) => b.value - a.value);
  const contenders = ranked
    .filter((entry) => ranked[0].value - entry.value <= BRAKE_TIE_METRES)
    .map((entry) => entry.index);
  return {
    comparable: true,
    contenders,
    margin: contenders.length === 1 ? ranked[0].value - ranked[1].value : null,
    winner: contenders.length === 1 ? contenders[0] : null,
  };
}

function cornerBattleScores(summaries: CornerSummary[], comparisonCount: number): CornerBattle {
  const result: CornerBattle = {
    brakeCorners: 0,
    brakeUnscored: 0,
    brakeTies: 0,
    brakeWins: Array.from({ length: comparisonCount }, () => 0),
    speedCorners: 0,
    speedUnscored: 0,
    speedTies: 0,
    speedWins: Array.from({ length: comparisonCount }, () => 0),
    totalCorners: summaries.length,
  };

  for (const summary of summaries) {
    const braking = brakeContest(summary.metrics);
    if (braking.comparable) {
      result.brakeCorners += 1;
      if (braking.winner !== null) result.brakeWins[braking.winner] += 1;
      else result.brakeTies += 1;
    } else result.brakeUnscored += 1;

    const speeds = summary.metrics
      .map((metric, index) => ({ index, value: metric.cornerSpeed }))
      .filter((entry): entry is { index: number; value: number } => entry.value !== null);
    const speedWinners = speeds.length === comparisonCount
      ? highestValueIndices(speeds, SPEED_TIE_KPH)
      : [];
    if (speedWinners.length) {
      result.speedCorners += 1;
      if (speedWinners.length === 1) result.speedWins[speedWinners[0]] += 1;
      else result.speedTies += 1;
    } else result.speedUnscored += 1;
  }

  return result;
}

function CornerBattleCard({
  comparisons, description, noVerdictLabel, title, ties, total, unscored, wins,
}: {
  comparisons: Comparison[];
  description: string;
  noVerdictLabel: string;
  title: string;
  ties: number;
  total: number;
  unscored: number;
  wins: number[];
}) {
  const best = Math.max(0, ...wins);
  const outright = wins.reduce((sum, value) => sum + value, 0);
  const leaders = best > 0
    ? comparisons.filter((_, index) => wins[index] === best).map((item) => item.driver.name_acronym)
    : [];
  return (
    <article className="battle-card">
      <header className="battle-card-heading">
        <div><span>{title}</span><small>{description}</small></div>
        <div><strong>{total}/{total}</strong><small>turns accounted</small></div>
      </header>
      <ol className="battle-ranking">
        {comparisons.map((item, index) => (
          <li className={best > 0 && wins[index] === best ? "leader" : ""} style={{ "--driver-color": item.color } as React.CSSProperties} key={item.key}>
            <span><i /><b>{item.driver.name_acronym}</b>{best > 0 && wins[index] === best ? <em>Leader</em> : null}</span>
            <strong>{wins[index] ?? 0}<small>wins</small></strong>
            <span className="battle-progress" aria-hidden="true"><i style={{ width: total ? `${(wins[index] / total) * 100}%` : "0%" }} /></span>
          </li>
        ))}
      </ol>
      <div className="battle-distribution" aria-label={`${title}: ${outright} outright wins, ${ties} too close, ${unscored} ${noVerdictLabel}`}>
        {comparisons.map((item, index) => wins[index] ? <i key={item.key} style={{ width: `${(wins[index] / total) * 100}%`, background: item.color }} /> : null)}
        {ties ? <i className="tie" style={{ width: `${(ties / total) * 100}%` }} /> : null}
        {unscored ? <i className="unscored" style={{ width: `${(unscored / total) * 100}%` }} /> : null}
      </div>
      <div className="battle-neutral-key"><span><i className="tie" />{ties} too close</span><span><i className="unscored" />{unscored} {noVerdictLabel}</span></div>
      <div className="battle-card-footer"><strong>{outright}</strong> outright <span>+</span> <strong>{ties}</strong> too close <span>+</span> <strong>{unscored}</strong> {noVerdictLabel} <span>=</span> <strong>{total}</strong> turns{leaders.length ? ` · ${leaders.join(" / ")} leads` : ""}</div>
    </article>
  );
}

function CircuitDominanceMap({
  circuit, comparisons, telemetry,
}: {
  circuit: CircuitData | null;
  comparisons: Comparison[];
  telemetry: Record<string, TelemetrySample[]>;
}) {
  const chartRef = useRef<HTMLDivElement>(null);
  const dominance = useMemo(
    () => buildCircuitDominance(circuit, comparisons, telemetry),
    [circuit, comparisons, telemetry],
  );
  const displayShares = useMemo(() => dominance ? reconciledPercentages([
    ...dominance.driverShares, dominance.tieShare, dominance.unavailableShare,
  ]) : [], [dominance]);
  const cornerNameGroups = useMemo(() => {
    if (!circuit) return [];
    const groups: Array<{ end: number; name: string; start: number }> = [];
    for (const corner of [...circuit.corners].sort((a, b) => a.number - b.number)) {
      const name = circuitCornerName(circuit, corner.number);
      if (!name) continue;
      const previous = groups.at(-1);
      if (previous && previous.name === name && previous.end + 1 === corner.number) previous.end = corner.number;
      else groups.push({ end: corner.number, name, start: corner.number });
    }
    return groups;
  }, [circuit]);

  useEffect(() => {
    const geometry = circuitGeometry(circuit);
    if (!chartRef.current || !circuit || !geometry || !dominance) return;
    const chartElement = chartRef.current;
    let disposed = false;
    let chart: import("echarts/core").ECharts | undefined;
    let observer: ResizeObserver | undefined;

    void import("./echarts-client").then(({ echarts }) => {
      if (disposed) return;
      chart = echarts.init(chartElement, undefined, { renderer: "canvas" });
      const displayPoints = dominance.points.map((point) => rotateCircuitPoint(point, circuit.rotation ?? 0));
      const xValues = displayPoints.map((point) => point[0]);
      const yValues = displayPoints.map((point) => point[1]);
      const rawBounds = {
        maxX: Math.max(...xValues), maxY: Math.max(...yValues),
        minX: Math.min(...xValues), minY: Math.min(...yValues),
      };
      const centroidX = xValues.reduce((sum, value) => sum + value, 0) / xValues.length;
      const axisBounds = () => {
        const rawWidth = Math.max(1, rawBounds.maxX - rawBounds.minX);
        const rawHeight = Math.max(1, rawBounds.maxY - rawBounds.minY);
        let minX = rawBounds.minX - rawWidth * 0.1;
        let maxX = rawBounds.maxX + rawWidth * 0.1;
        let minY = rawBounds.minY - rawHeight * 0.1;
        let maxY = rawBounds.maxY + rawHeight * 0.1;
        const plotAspect = Math.max(1, chartElement.clientWidth - 40) / Math.max(1, chartElement.clientHeight - 40);
        const xRange = maxX - minX;
        const yRange = maxY - minY;
        if (xRange / yRange > plotAspect) {
          const extra = (xRange / plotAspect - yRange) / 2;
          minY -= extra; maxY += extra;
        } else {
          const extra = (yRange * plotAspect - xRange) / 2;
          minX -= extra; maxX += extra;
        }
        return { minX, maxX, minY, maxY };
      };
      const bounds = axisBounds();
      const cornerData = circuit.corners.map((corner) => {
        const point = rotateCircuitPoint(
          circuitPointAtDistance(circuit, geometry, corner.length),
          circuit.rotation ?? 0,
        );
        const progress = Math.min(100, Math.max(0, corner.length / geometry.length * 100));
        const speeds = comparisons.map((item) => ({
          acronym: item.driver.name_acronym,
          color: item.color,
          value: speedAtProgress(telemetry[item.key] ?? [], progress),
        }));
        const ranked = speeds
          .filter((entry): entry is { acronym: string; color: string; value: number } => entry.value !== null)
          .sort((a, b) => b.value - a.value);
        const leader = ranked.length === comparisons.length
          ? ranked[0].value - ranked[1].value > SPEED_TIE_KPH ? `${ranked[0].acronym} leads` : "Too close to separate"
          : "Incomplete telemetry";
        return {
          name: `T${corner.number}`,
          value: point,
          cornerName: circuitCornerName(circuit, corner.number),
          cornerNumber: corner.number,
          distanceKm: (progress / 100) * (circuit.circuitLengthKm ?? geometry.length / 10_000),
          leader,
          speeds,
          label: { position: point[0] < centroidX ? "left" : "right" },
        };
      });
      const dominanceSeries = dominance.runs.map((run) => {
        const comparison = typeof run.owner === "number" ? comparisons[run.owner] : null;
        const name = comparison
          ? `${comparison.driver.name_acronym} faster`
          : run.owner === "tie" ? `Within ${SPEED_TIE_KPH} kph` : "Telemetry unavailable";
        return {
          name,
          type: "line",
          data: run.points.map((point) => rotateCircuitPoint(point, circuit.rotation ?? 0)),
          symbol: "none",
          silent: false,
          z: 2,
          lineStyle: {
            color: comparison?.color ?? (run.owner === "tie" ? "#9aa6b5" : "#d5dbe4"),
            type: comparison?.lineType ?? (run.owner === "unavailable" ? "dashed" : "solid"),
            width: 10,
          },
          emphasis: { disabled: true },
        };
      });
      chart.setOption({
        animation: false,
        backgroundColor: "transparent",
        grid: { left: 20, right: 20, top: 20, bottom: 20 },
        tooltip: {
          trigger: "item",
          backgroundColor: "#ffffff",
          borderColor: "#ccd3df",
          borderWidth: 1,
          textStyle: { color: "#172033", fontFamily: "monospace" },
          formatter: (params: unknown) => {
            const item = params as {
              data?: {
                cornerName?: string | null;
                cornerNumber?: number;
                distanceKm?: number;
                leader?: string;
                speeds?: Array<{ acronym: string; value: number | null }>;
              };
              seriesName?: string;
            };
            if (!item.data?.cornerNumber) return item.seriesName ?? "";
            const title = `T${item.data.cornerNumber}${item.data.cornerName ? ` · ${item.data.cornerName}` : ""}`;
            const speedLines = item.data.speeds?.map((entry) => (
              `${entry.acronym}: ${entry.value === null ? "—" : `${Math.round(entry.value)} kph`}`
            )) ?? [];
            return [
              `<strong>${title}</strong>`,
              `${item.data.distanceKm?.toFixed(2) ?? "—"} km from start / finish`,
              `<strong>${item.data.leader ?? ""}</strong> at the turn marker`,
              ...speedLines,
            ].join("<br/>");
          },
        },
        xAxis: { type: "value", show: false, min: bounds.minX, max: bounds.maxX },
        yAxis: { type: "value", show: false, min: bounds.minY, max: bounds.maxY },
        series: [
          {
            name: "Circuit",
            type: "line",
            data: displayPoints,
            symbol: "none",
            silent: true,
            z: 1,
            lineStyle: { color: "#cbd3de", shadowBlur: 13, shadowColor: "rgba(38,50,70,.2)", shadowOffsetY: 7, width: 24 },
          },
          ...dominanceSeries,
          {
            name: "Turns",
            type: "scatter",
            data: cornerData,
            symbolSize: 10,
            z: 4,
            itemStyle: { color: "#ffffff", borderColor: "#172033", borderWidth: 2 },
            label: {
              show: true,
              formatter: "{b}",
              distance: 5,
              color: "#3f4a5d",
              fontFamily: "monospace",
              fontSize: 8,
              backgroundColor: "rgba(255,255,255,.86)",
              borderRadius: 3,
              padding: [2, 3],
            },
          },
          {
            name: "Start / finish",
            type: "scatter",
            data: [{ name: "S/F", value: displayPoints[0] }],
            symbol: "rect",
            symbolSize: 10,
            z: 5,
            itemStyle: { color: "#172033", borderColor: "#ffffff", borderWidth: 2 },
            label: { show: true, formatter: "S/F", position: "top", distance: 6, color: "#172033", fontFamily: "monospace", fontSize: 9, fontWeight: 700 },
          },
        ],
      });

      const resize = () => {
        chart?.resize();
        const next = axisBounds();
        chart?.setOption({
          xAxis: { min: next.minX, max: next.maxX },
          yAxis: { min: next.minY, max: next.maxY },
        });
      };
      observer = new ResizeObserver(resize);
      observer.observe(chartElement);
    });

    return () => {
      disposed = true;
      observer?.disconnect();
      chart?.dispose();
    };
  }, [circuit, comparisons, dominance, telemetry]);

  if (!dominance) return null;
  return (
    <div className="dominance-card">
      <div className="dominance-heading">
        <div><span>Circuit speed dominance</span><small>Faster driver at the same physical point on the selected laps</small></div>
        <strong>Distance-matched</strong>
      </div>
      <div className="dominance-layout">
        <div className="circuit-dominance-map" ref={chartRef} role="img" aria-label="Circuit map colored by which selected driver is faster at each distance-matched segment" />
        {cornerNameGroups.length ? <div className="corner-name-legend" aria-label="Named circuit corners">
          <span>Named corners</span>
          <div>{cornerNameGroups.map((group) => (
            <span key={`${group.start}-${group.end}`}><b>{group.start === group.end ? `T${group.start}` : `T${group.start}–T${group.end}`}</b>{group.name}</span>
          ))}</div>
        </div> : null}
        <div className="dominance-legend" aria-label="Share of circuit distance led on speed">
          <span className="dominance-legend-title">Distance led</span>
          {comparisons.map((item, index) => (
            <div key={item.key} style={{ "--driver-color": item.color } as React.CSSProperties}>
              <i className={item.lineType === "dashed" ? "dashed" : ""} />
              <span><b>{item.driver.name_acronym}</b><small>{item.driver.team_name}</small></span>
              <strong>{displayShares[index].toFixed(1)}%</strong>
            </div>
          ))}
          <div className="neutral"><i /><span><b>Too close</b><small>Within {SPEED_TIE_KPH} kph</small></span><strong>{displayShares[comparisons.length].toFixed(1)}%</strong></div>
          {dominance.unavailableShare > 0 ? <div className="unavailable"><i /><span><b>Unavailable</b><small>Incomplete selected-lap coverage</small></span><strong>{displayShares[comparisons.length + 1].toFixed(1)}%</strong></div> : null}
        </div>
      </div>
      <p className="dominance-definition">The provider&apos;s official display rotation is applied to the raw circuit coordinates; telemetry projection remains untouched. The closed circuit is resampled in equal physical-distance segments, and every segment compares all selected laps at the same track position. Grey is neutral when the lead is 1 kph or less. Hover a turn marker for its name, lap distance, and every selected driver&apos;s speed at that point.</p>
    </div>
  );
}

function TelemetryChart({
  comparisons, telemetry, corners, metric, sectorBoundaries, lapDistanceKm,
}: {
  comparisons: Comparison[];
  telemetry: Record<string, TelemetrySample[]>;
  corners: CornerMarker[];
  metric: ChartMetric;
  sectorBoundaries: number[];
  lapDistanceKm: number;
}) {
  const chartRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!chartRef.current || !comparisons.some((item) => telemetry[item.key]?.length)) return;
    const chartElement = chartRef.current;
    let disposed = false;
    let chart: import("echarts/core").ECharts | undefined;

    void import("./echarts-client").then(({ echarts }) => {
      if (disposed) return;
      chart = echarts.init(chartElement, undefined, { renderer: "canvas" });
      const speeds = comparisons.flatMap((item) => (telemetry[item.key] ?? []).map((sample) => sample.speed));
      const speedMin = speeds.length ? Math.max(0, Math.floor((Math.min(...speeds) - 10) / 25) * 25) : 0;
      const speedMax = speeds.length ? Math.ceil((Math.max(...speeds) + 10) / 25) * 25 : 350;
      const chartMarkers = {
        silent: true,
        symbol: "none",
        lineStyle: { color: "#cbd2dd", width: 1, type: "dashed" },
        label: { color: "#657084", fontFamily: "monospace", fontSize: 9, formatter: "T{b}" },
        data: [
          ...corners.map((corner) => ({
            name: String(corner.number),
            xAxis: (corner.progress / 100) * lapDistanceKm,
          })),
          ...sectorBoundaries.map((boundary, index) => ({
            name: `S${index + 1} / S${index + 2}`,
            xAxis: (boundary / 100) * lapDistanceKm,
            lineStyle: { color: "#172033", width: 1.5, type: "solid" },
            label: {
              color: "#172033", fontWeight: 700, formatter: "{b}",
              offset: [0, -17], backgroundColor: "#fff", padding: [2, 3], borderRadius: 3,
            },
          })),
        ],
      };
      chart.setOption({
        animation: false,
        backgroundColor: "transparent",
        grid: metric === "speed" ? [
          { left: 72, right: 28, top: 60, bottom: 64 },
        ] : [
          { left: 62, right: 26, top: 60, height: "43%" },
          { left: 62, right: 26, top: "70%", height: "15%" },
        ],
        legend: {
          top: 5,
          left: 56,
          itemWidth: 20,
          itemHeight: 4,
          textStyle: { color: "#3d4758", fontFamily: "monospace", fontSize: 11 },
          data: comparisons.map((item) => item.label),
        },
        tooltip: {
          trigger: "axis",
          backgroundColor: "#ffffff",
          borderColor: "#ccd3df",
          borderWidth: 1,
          textStyle: { color: "#172033", fontFamily: "monospace" },
          axisPointer: { type: "line", snap: true, lineStyle: { color: "#788397", type: "dashed" } },
        },
        xAxis: metric === "speed" ? [
          {
            type: "value", min: 0, max: lapDistanceKm, gridIndex: 0,
            name: "LAP DISTANCE", nameLocation: "middle", nameGap: 34,
            nameTextStyle: { color: "#657084", fontFamily: "monospace", fontSize: 10 },
            axisLabel: { color: "#657084", formatter: (value: number) => `${value.toFixed(1)} km`, fontFamily: "monospace" },
            axisLine: { lineStyle: { color: "#c7ceda" } },
            splitLine: { lineStyle: { color: "#e9edf3" } },
          },
        ] : [
          {
            type: "value", min: 0, max: lapDistanceKm, gridIndex: 0,
            axisLabel: { show: false }, axisLine: { show: false },
            splitLine: { lineStyle: { color: "#e9edf3" } },
          },
          {
            type: "value", min: 0, max: lapDistanceKm, gridIndex: 1,
            name: "LAP DISTANCE", nameLocation: "middle", nameGap: 32,
            nameTextStyle: { color: "#657084", fontFamily: "monospace", fontSize: 10 },
            axisLabel: { color: "#657084", formatter: (value: number) => `${value.toFixed(1)} km`, fontFamily: "monospace" },
            axisLine: { lineStyle: { color: "#c7ceda" } }, splitLine: { show: false },
          },
        ],
        yAxis: metric === "speed" ? [
          {
            type: "value", min: speedMin, max: speedMax, gridIndex: 0,
            name: "SPEED", nameGap: 42,
            nameTextStyle: { color: "#657084", fontFamily: "monospace", fontSize: 10 },
            axisLabel: { color: "#657084", formatter: "{value} km/h", fontFamily: "monospace" },
            axisLine: { show: false }, splitLine: { lineStyle: { color: "#e9edf3" } },
          },
        ] : [
          {
            type: "value", min: 0, max: 100, gridIndex: 0, name: "THROTTLE", nameGap: 30,
            nameTextStyle: { color: "#657084", fontFamily: "monospace", fontSize: 10 },
            axisLabel: { color: "#657084", formatter: "{value}%", fontFamily: "monospace" },
            axisLine: { show: false }, splitLine: { lineStyle: { color: "#e9edf3" } },
          },
          {
            type: "value", min: 0, max: 100, interval: 100, gridIndex: 1, name: "BRAKE", nameGap: 22,
            nameTextStyle: { color: "#657084", fontFamily: "monospace", fontSize: 10 },
            axisLabel: { color: "#657084", formatter: (value: number) => value ? "ON" : "OFF", fontFamily: "monospace" },
            axisLine: { show: false }, splitLine: { lineStyle: { color: "#e9edf3" } },
          },
        ],
        dataZoom: [{ type: "inside", xAxisIndex: metric === "speed" ? [0] : [0, 1], filterMode: "none" }],
        series: metric === "speed" ? comparisons.map((item, index) => {
          const data = telemetry[item.key] ?? [];
          return {
            name: item.label, type: "line", xAxisIndex: 0, yAxisIndex: 0,
            data: alignTelemetryChannel(data, "speed", lapDistanceKm), symbol: "none",
            lineStyle: { color: item.color, type: item.lineType, width: 2.5 }, itemStyle: { color: item.color },
            tooltip: { valueFormatter: (value: number) => `${Math.round(value)} kph` },
            markLine: index === 0 ? chartMarkers : undefined,
          };
        }) : comparisons.flatMap((item, index) => {
          const data = telemetry[item.key] ?? [];
          return [
            {
              name: item.label, type: "line", xAxisIndex: 0, yAxisIndex: 0,
              data: alignTelemetryChannel(data, "throttle", lapDistanceKm), symbol: "none",
              lineStyle: { color: item.color, type: item.lineType, width: 2.5 }, itemStyle: { color: item.color },
              tooltip: { valueFormatter: (value: number) => `${value.toFixed(1)}%` },
              markLine: index === 0 ? chartMarkers : undefined,
            },
            {
              name: `${item.label} brake`, type: "line", xAxisIndex: 1, yAxisIndex: 1,
              data: alignTelemetryChannel(data, "brake", lapDistanceKm), symbol: "none", step: "end",
              lineStyle: { color: item.color, type: item.lineType, width: 2 }, areaStyle: { color: item.color, opacity: 0.06 },
              tooltip: { valueFormatter: (value: number) => value ? "ON" : "OFF" },
            },
          ];
        }),
      });
      const resize = () => chart?.resize();
      window.addEventListener("resize", resize);
      (chartElement as HTMLDivElement & { cleanup?: () => void }).cleanup = () => window.removeEventListener("resize", resize);
    });

    return () => {
      disposed = true;
      (chartElement as HTMLDivElement & { cleanup?: () => void }).cleanup?.();
      chart?.dispose();
    };
  }, [comparisons, telemetry, corners, metric, sectorBoundaries, lapDistanceKm]);

  return <div className="telemetry-chart" ref={chartRef} role="img" aria-label={metric === "speed" ? "Speed comparison chart" : "Throttle and braking comparison chart"} />;
}

function Picker({
  label, value, options, onChange, disabled,
}: {
  label: string; value: string; options: { value: string; label: string }[];
  onChange: (value: string) => void; disabled?: boolean;
}) {
  const selected = options.find((option) => option.value === value);
  return (
    <label className="picker">
      <span>{label}</span>
      <Select value={value} onValueChange={(next) => next && onChange(String(next))} disabled={disabled}>
        <SelectTrigger className="picker-trigger" aria-label={label}>
          <SelectValue>{selected?.label ?? "Select"}</SelectValue>
        </SelectTrigger>
        <SelectContent className="picker-content" align="start">
          {options.map((option) => <SelectItem value={option.value} key={option.value}>{option.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </label>
  );
}

function SocialShareCard({
  captureRef,
  chartMetric,
  comparisons,
  corners,
  lapDistanceKm,
  paceFilter,
  racePaceDrivers,
  sectorBoundaries,
  selectedSession,
  telemetry,
  viewMode,
}: {
  captureRef: React.RefObject<HTMLDivElement | null>;
  chartMetric: ChartMetric;
  comparisons: Comparison[];
  corners: CornerMarker[];
  lapDistanceKm: number;
  paceFilter: RacePaceFilter;
  racePaceDrivers: RacePaceDriver[];
  sectorBoundaries: number[];
  selectedSession: Session | undefined;
  telemetry: Record<string, TelemetrySample[]>;
  viewMode: ViewMode;
}) {
  const title = viewMode === "pace"
    ? "Lap-by-lap race pace"
    : chartMetric === "speed"
      ? "Full-lap speed comparison"
      : "Throttle & braking comparison";
  const subtitle = selectedSession
    ? `${selectedSession.year} · ${selectedSession.country_name} · ${selectedSession.session_name}`
    : "Formula 1 timing comparison";

  return (
    <div className="social-card-stage" aria-hidden="true">
      <section className="social-card" ref={captureRef}>
        <header className="social-card-header">
          <div className="social-card-brand"><span>PP</span><div><strong>Pole Position</strong><small>Telemetry Lab</small></div></div>
          <span className="social-card-source"><Radio size={15} /> Official timing archive</span>
        </header>
        <div className="social-card-heading">
          <div>
            <p>{viewMode === "pace" ? "Race pace analysis" : "Driver inputs analysis"}</p>
            <h2>{title}</h2>
            <span>{subtitle}</span>
          </div>
          <strong>{selectedSession?.circuit_short_name ?? "Formula 1"}</strong>
        </div>
        <div className="social-card-drivers">
          {viewMode === "pace" ? racePaceDrivers.map((driver) => (
            <span key={driver.acronym} style={{ "--driver-color": driver.color } as React.CSSProperties}>
              <i /><b>{driver.acronym}</b><small>{driver.teamName}</small>
            </span>
          )) : comparisons.map((item) => (
            <span key={item.key} style={{ "--driver-color": item.color } as React.CSSProperties}>
              <i /><b>{item.driver.name_acronym}</b><small>{item.lap.qualifying_part ? `Q${item.lap.qualifying_part} · ` : ""}L{item.lap.lap_number} · {formatLap(item.lap.lap_duration)} · {item.lap.tyre_compound ?? "TYRE N/A"}</small>
            </span>
          ))}
        </div>
        <div className="social-card-chart">
          {viewMode === "pace"
            ? <RacePaceChart drivers={racePaceDrivers} filter={paceFilter} />
            : <TelemetryChart
                comparisons={comparisons}
                telemetry={telemetry}
                corners={corners}
                metric={chartMetric}
                sectorBoundaries={sectorBoundaries}
                lapDistanceKm={lapDistanceKm}
              />}
        </div>
        <footer className="social-card-footer">
          <span>pole-position-f1.chiragfootball-bange.chatgpt.site</span>
          <span>Team colours · selected laps · no stored data</span>
        </footer>
      </section>
    </div>
  );
}

export function TelemetryComparison() {
  const [season, setSeason] = useState(String(DEFAULT_CURRENT_YEAR));
  const [sessions, setSessions] = useState<Session[]>([]);
  const [sessionKey, setSessionKey] = useState("");
  const [drivers, setDrivers] = useState<Driver[]>([]);
  const [laps, setLaps] = useState<Lap[]>([]);
  const [selections, setSelections] = useState<Selection[]>([]);
  const [telemetry, setTelemetry] = useState<Record<string, TelemetrySample[]>>({});
  const [circuit, setCircuit] = useState<CircuitData | null>(null);
  const [circuitYear, setCircuitYear] = useState<number | null>(null);
  const [circuitResolved, setCircuitResolved] = useState(false);
  const [fetchedAt, setFetchedAt] = useState("");
  const [chartMetric, setChartMetric] = useState<ChartMetric>("inputs");
  const [viewMode, setViewMode] = useState<ViewMode>("telemetry");
  const [accelerationMode, setAccelerationMode] = useState<AnalysisMode>("fastest");
  const [paceFilter, setPaceFilter] = useState<RacePaceFilter>("all");
  const [shareStatus, setShareStatus] = useState<"idle" | "rendering" | "saved" | "error">("idle");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const initialQuery = useRef<URLSearchParams | null>(null);
  const selectionMemory = useRef<Selection[]>([]);
  const forceFastestOnNextSession = useRef(false);
  const socialCardRef = useRef<HTMLDivElement>(null);
  const viewModeRef = useRef<ViewMode>(viewMode);
  const accelerationModeRef = useRef<AnalysisMode>(accelerationMode);

  const selectedSession = sessions.find((session) => String(session.session_key) === sessionKey);
  const comparisons = useMemo<Comparison[]>(() => {
    const teamOccurrences = new Map<string, number>();
    return selections.flatMap((selection, index) => {
      const driver = drivers.find((item) => String(item.driver_number) === selection.driverNumber);
      const lap = selection.lapMode === "fastest"
        ? fastestDriverLap(laps, selection.driverNumber)
        : driverLaps(laps, selection.driverNumber).find((item) => String(item.lap_number) === selection.lapNumber);
      if (!driver || !lap) return [];
      const teamKey = driver.team_name.trim().toLowerCase() || String(driver.driver_number);
      const teamOccurrence = teamOccurrences.get(teamKey) ?? 0;
      teamOccurrences.set(teamKey, teamOccurrence + 1);
      return [{
        color: driverTeamColor(driver, index), driver, index,
        key: `${driver.driver_number}:${lap.lap_number}`,
        label: `${driver.name_acronym} · ${lap.qualifying_part ? `Q${lap.qualifying_part} ` : ""}L${lap.lap_number}`,
        lap,
        lineType: teamOccurrence > 0 ? "dashed" as const : "solid" as const,
      }];
    });
  }, [selections, drivers, laps]);

  useEffect(() => {
    initialQuery.current = new URLSearchParams(window.location.search);
    const requestedSeason = initialQuery.current.get("season");
    if (requestedSeason && AVAILABLE_SEASONS.includes(requestedSeason)) setSeason(requestedSeason);
    if (initialQuery.current.get("metric") === "speed") setChartMetric("speed");
    if (initialQuery.current.get("view") === "pace") setViewMode("pace");
    if (initialQuery.current.get("view") === "acceleration") setViewMode("acceleration");
    if (initialQuery.current.get("pace") === "clean") setPaceFilter("clean");
  }, []);

  useEffect(() => {
    viewModeRef.current = viewMode;
  }, [viewMode]);

  useEffect(() => {
    accelerationModeRef.current = accelerationMode;
  }, [accelerationMode]);

  useEffect(() => {
    if (selections.length) selectionMemory.current = selections;
  }, [selections]);

  useEffect(() => {
    let cancelled = false;
    const loadSessions = async () => {
      setLoading(true); setError(""); setSessions([]); setSessionKey("");
      setDrivers([]); setLaps([]); setSelections([]); setTelemetry({});
      setCircuit(null); setCircuitYear(null); setCircuitResolved(false);
      try {
        const response = await getData<Session[]>(`/api/f1-archive/sessions?year=${season}`);
        if (cancelled) return;
        setSessions(response.data);
        const requested = forceFastestOnNextSession.current ? null : initialQuery.current?.get("session");
        const requestedSession = response.data.find((session) => String(session.session_key) === requested);
        const accelerationDefault = viewModeRef.current === "acceleration"
          ? response.data.find((session) => accelerationModeRef.current === "race"
            ? /^(race|sprint)$/i.test(session.session_name.trim())
            : /qualifying/i.test(session.session_name))
          : undefined;
        const next = requestedSession ?? accelerationDefault ?? response.data[0];
        if (viewModeRef.current === "acceleration" && next) {
          setAccelerationMode(/^(race|sprint)$/i.test(next.session_name.trim()) ? "race" : "fastest");
        }
        setSessionKey(next ? String(next.session_key) : "");
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not load sessions");
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void loadSessions();
    return () => { cancelled = true; };
  }, [season]);

  useEffect(() => {
    if (!selectedSession) return;
    let cancelled = false;
    const loadSession = async () => {
      setLoading(true); setError(""); setTelemetry({});
      setDrivers([]); setLaps([]); setSelections([]);
      setCircuit(null); setCircuitYear(null); setCircuitResolved(false);
      try {
        const response = await getData<HistoricalSessionData>(
          `/api/f1-archive/session?year=${season}&session_key=${selectedSession.session_key}`,
        );
        const validLaps = response.data.laps.filter((lap) => lap.date_start && lap.lap_duration > 0);
        const availableDrivers = response.data.drivers.filter((driver) => fastestDriverLap(validLaps, String(driver.driver_number)));
        if (cancelled) return;
        setDrivers(availableDrivers); setLaps(validLaps);
        setFetchedAt(response.fetchedAt);

        const restored: Selection[] = [];
        const shouldRestoreQuery = !forceFastestOnNextSession.current
          && initialQuery.current?.get("session") === String(selectedSession.session_key);
        const encoded = initialQuery.current?.get("drivers");
        if (encoded && shouldRestoreQuery) {
          for (const token of encoded.split(",").slice(0, MAX_DRIVERS)) {
            const [number, choice] = token.split(":");
            if (!availableDrivers.some((driver) => String(driver.driver_number) === number)) continue;
            if (restored.some((item) => item.driverNumber === number)) continue;
            const specific = validLaps.find((lap) => String(lap.driver_number) === number && String(lap.lap_number) === choice);
            restored.push({
              driverNumber: number,
              lapMode: choice === "fastest" || !specific ? "fastest" : "specific",
              lapNumber: specific ? String(specific.lap_number) : "",
            });
          }
        }
        if (!restored.length && shouldRestoreQuery) {
          for (const side of ["A", "B"]) {
            const number = initialQuery.current?.get(`driver${side}`) ?? "";
            const lapNumber = initialQuery.current?.get(`lap${side}`) ?? "";
            if (availableDrivers.some((driver) => String(driver.driver_number) === number)) {
              restored.push({ driverNumber: number, lapMode: "specific", lapNumber });
            }
          }
        }
        const nextSelections = forceFastestOnNextSession.current
          ? fastestSelectionsForDrivers(availableDrivers, selectionMemory.current)
          : restored.length >= 2
            ? restored
            : fastestSelectionsForDrivers(availableDrivers);
        selectionMemory.current = nextSelections;
        forceFastestOnNextSession.current = false;
        setSelections(nextSelections);

        let circuitResponse: Envelope<CircuitData> | null = null;
        let resolvedCircuitYear: number | null = null;
        for (let year = selectedSession.year; year >= selectedSession.year - 2 && !circuitResponse; year -= 1) {
          try {
            circuitResponse = await getData<CircuitData>(`/api/circuits/${selectedSession.circuit_key}/${year}`);
            resolvedCircuitYear = year;
          } catch { /* Try the previous layout. */ }
        }
        if (!cancelled) {
          setCircuit(circuitResponse?.data ?? null);
          setCircuitYear(resolvedCircuitYear);
          setCircuitResolved(true);
        }
      } catch (cause) {
        if (!cancelled) {
          setCircuitResolved(true);
          setError(cause instanceof Error ? cause.message : "Could not load session data");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void loadSession();
    return () => { cancelled = true; };
  }, [selectedSession, season]);

  useEffect(() => {
    if (viewMode !== "telemetry" || comparisons.length < 2 || !circuitResolved) return;
    let cancelled = false;
    const loadTelemetry = async () => {
      setLoading(true); setError("");
      try {
        const results = await Promise.all(comparisons.map(async (item) => {
          const params = new URLSearchParams({
            year: season, session_key: sessionKey,
            driver_number: String(item.driver.driver_number), lap_number: String(item.lap.lap_number),
          });
          const response = await getData<CarData[]>(`/api/f1-archive/telemetry?${params}`);
          return [item.key, normalizeTelemetry(response.data, item.lap, circuit), response.fetchedAt] as const;
        }));
        if (cancelled) return;
        setTelemetry(Object.fromEntries(results.map(([key, samples]) => [key, samples])));
        setFetchedAt(results[0]?.[2] ?? "");
      } catch (cause) {
        if (!cancelled) {
          setTelemetry({});
          setError(cause instanceof Error ? cause.message : "Could not load telemetry");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void loadTelemetry();
    return () => { cancelled = true; };
  }, [viewMode, comparisons, season, sessionKey, circuit, circuitResolved]);

  useEffect(() => {
    if (!season || !sessionKey || selections.length < 2) return;
    const driversValue = selections.map((item) => `${item.driverNumber}:${item.lapMode === "fastest" ? "fastest" : item.lapNumber}`).join(",");
    window.history.replaceState(null, "", `?${new URLSearchParams({
      season,
      session: sessionKey,
      drivers: driversValue,
      view: viewMode,
      metric: chartMetric,
      pace: paceFilter,
    })}`);
  }, [season, sessionKey, selections, viewMode, chartMetric, paceFilter]);

  const trackLength = useMemo(() => calculateTrackLength(circuit), [circuit]);
  const trackLengthMetres = trackLength / 10;
  const corners = useMemo<CornerMarker[]>(() => {
    if (!circuit || !trackLength) return [];
    return circuit.corners.map((corner) => ({
      number: corner.number,
      progress: Math.min(100, Math.max(0, (corner.length / trackLength) * 100)),
    }));
  }, [circuit, trackLength]);
  const telemetryReady = comparisons.length >= 2 && comparisons.every((item) => telemetry[item.key]?.length);
  const lapDistanceKm = useMemo(() => {
    if (circuit?.circuitLengthKm && circuit.circuitLengthKm > 0) return circuit.circuitLengthKm;
    if (trackLengthMetres > 0) return trackLengthMetres / 1_000;
    const measured = comparisons.flatMap((item) => {
      const distance = telemetry[item.key]?.at(-1)?.distance;
      return distance && distance > 0 ? [distance] : [];
    });
    return measured.length ? measured.reduce((sum, distance) => sum + distance, 0) / measured.length / 1_000 : 1;
  }, [circuit, comparisons, telemetry, trackLengthMetres]);
  const summaries = useMemo<CornerSummary[]>(() => telemetryReady ? corners.map((corner, index) => ({
    number: corner.number,
    metrics: comparisons.map((item) => cornerMetrics(
      telemetry[item.key] ?? [], corner, corners[index - 1], corners[index + 1], lapDistanceKm * 1_000,
    )),
  })) : [], [telemetryReady, corners, comparisons, telemetry, lapDistanceKm]);
  const cornerBattle = useMemo(
    () => cornerBattleScores(summaries, comparisons.length),
    [summaries, comparisons.length],
  );
  const sectorSummaries = useMemo<SectorSummary[]>(() => [0, 1, 2].map((sectorIndex) => {
    const times = comparisons.map((item) => lapSectors(item.lap)[sectorIndex] ?? null);
    if (sectorIndex === 2 || !telemetryReady) return { boundary: null, number: sectorIndex + 1, times };
    const positions = comparisons.flatMap((item) => {
      const sectors = lapSectors(item.lap);
      const elapsed = sectors.slice(0, sectorIndex + 1).reduce<number | null>(
        (sum, sector) => sum === null || sector === null ? null : sum + sector,
        0,
      );
      if (elapsed === null) return [];
      const progress = progressAtElapsed(telemetry[item.key] ?? [], item.lap, elapsed);
      return progress === null ? [] : [progress];
    });
    return {
      boundary: positions.length ? positions.reduce((sum, position) => sum + position, 0) / positions.length : null,
      number: sectorIndex + 1,
      times,
    };
  }), [comparisons, telemetry, telemetryReady]);
  const sectorBoundaries = useMemo(
    () => sectorSummaries.flatMap((sector) => sector.boundary === null ? [] : [sector.boundary]),
    [sectorSummaries],
  );

  const reference = comparisons.reduce<Comparison | undefined>(
    (fastest, item) => (!fastest || item.lap.lap_duration < fastest.lap.lap_duration ? item : fastest),
    undefined,
  );
  const slowest = comparisons.reduce<Comparison | undefined>(
    (current, item) => (!current || item.lap.lap_duration > current.lap.lap_duration ? item : current),
    undefined,
  );
  const compounds = [...new Set(comparisons.map((item) => item.lap.tyre_compound).filter(Boolean))];
  const racePaceDrivers = useMemo<RacePaceDriver[]>(() => {
    const teamOccurrences = new Map<string, number>();
    return selections.flatMap((selection, index) => {
      const driver = drivers.find((item) => String(item.driver_number) === selection.driverNumber);
      if (!driver) return [];
      const teamKey = driver.team_name.trim().toLowerCase() || String(driver.driver_number);
      const teamOccurrence = teamOccurrences.get(teamKey) ?? 0;
      teamOccurrences.set(teamKey, teamOccurrence + 1);
      return [{
        acronym: driver.name_acronym,
        color: driverTeamColor(driver, index),
        fullName: driver.full_name,
        laps: driverLaps(laps, selection.driverNumber),
        lineType: teamOccurrence > 0 ? "dashed" as const : "solid" as const,
        teamName: driver.team_name,
      }];
    });
  }, [selections, drivers, laps]);
  const accelerationSelectedLaps = useMemo(
    () => comparisons.map((item) => ({ color: item.color, driver: item.driver, lap: item.lap })),
    [comparisons],
  );

  const updateSelection = (index: number, patch: Partial<Selection>) => {
    setSelections((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));
  };
  const addDriver = () => {
    const next = drivers.find((driver) => !selections.some((item) => item.driverNumber === String(driver.driver_number)));
    if (next) setSelections((current) => [...current, { driverNumber: String(next.driver_number), lapMode: "fastest", lapNumber: "" }]);
  };
  const resetToFastestForSessionChange = () => {
    const remembered = selections.length ? selections : selectionMemory.current;
    const fastest = remembered.map((selection) => ({ ...selection, lapMode: "fastest" as const, lapNumber: "" }));
    selectionMemory.current = fastest;
    forceFastestOnNextSession.current = true;
    setSelections(fastest);
  };
  const changeSeason = (nextSeason: string) => {
    if (nextSeason === season) return;
    resetToFastestForSessionChange();
    setSeason(nextSeason);
  };
  const changeSession = (nextSessionKey: string) => {
    if (nextSessionKey === sessionKey) return;
    resetToFastestForSessionChange();
    if (viewMode === "acceleration") {
      const nextSession = sessions.find((session) => String(session.session_key) === nextSessionKey);
      setAccelerationMode(nextSession && /^(race|sprint)$/i.test(nextSession.session_name.trim()) ? "race" : "fastest");
    }
    setSessionKey(nextSessionKey);
  };
  const shareReady = viewMode === "pace"
    ? racePaceDrivers.length >= 2
    : viewMode === "telemetry" && Boolean(telemetryReady);
  const loadingMessage = !sessions.length
    ? `Loading ${season} completed sessions from the official F1 archive. The first request can take up to 30 seconds.`
    : !drivers.length
      ? `Preparing ${selectedSession?.location ?? "the selected session"} timing, drivers and laps…`
      : "Preparing the selected comparison…";

  useEffect(() => {
    if (shareStatus !== "rendering") return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        const node = socialCardRef.current;
        if (!node || cancelled) return;
        try {
          for (let attempt = 0; attempt < 20; attempt += 1) {
            const canvas = node.querySelector("canvas");
            if (canvas?.width && canvas.height) break;
            await new Promise((resolve) => window.setTimeout(resolve, 100));
          }
          const renderedChart = node.querySelector("canvas");
          if (!renderedChart?.width || !renderedChart.height) throw new Error("Social chart did not finish rendering");
          const { toPng } = await import("html-to-image");
          const dataUrl = await toPng(node, {
            backgroundColor: "#eef2f7",
            cacheBust: true,
            canvasHeight: 900,
            canvasWidth: 1600,
            height: 900,
            pixelRatio: 1,
            width: 1600,
          });
          if (cancelled) return;
          const descriptor = [
            "pole-position",
            selectedSession?.year,
            selectedSession?.circuit_short_name,
            selectedSession?.session_name,
            viewMode === "pace" ? "race-pace" : chartMetric,
          ].filter(Boolean).join("-").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
          const link = document.createElement("a");
          link.download = `${descriptor || "pole-position-comparison"}.png`;
          link.href = dataUrl;
          document.body.append(link);
          link.click();
          link.remove();
          setShareStatus("saved");
        } catch {
          if (!cancelled) setShareStatus("error");
        }
      })();
    }, 800);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [shareStatus, selectedSession, viewMode, chartMetric]);

  useEffect(() => {
    if (shareStatus !== "saved" && shareStatus !== "error") return;
    const timer = window.setTimeout(() => setShareStatus("idle"), 2600);
    return () => window.clearTimeout(timer);
  }, [shareStatus]);

  return (
    <main className="dashboard-shell">
      <header className="dashboard-header">
        <div className="brand"><span>PP</span><strong>Pole Position</strong><small>Telemetry Lab</small></div>
        <div className="header-actions">
          <div className="live-status"><Radio size={13} /><span>Finalised timing archive</span></div>
          <button
            type="button"
            className="social-export-button"
            disabled={!shareReady || shareStatus === "rendering"}
            onClick={() => setShareStatus("rendering")}
            title={shareReady ? "Download a 1600 × 900 social image" : "Wait for a complete comparison"}
          >
            <ImageDown size={16} />
            <span>{shareStatus === "rendering" ? "Preparing image…" : shareStatus === "saved" ? "PNG saved" : shareStatus === "error" ? "Try again" : "Social image"}</span>
            <small>1600 × 900</small>
          </button>
        </div>
      </header>

      <section className="view-heading">
        <div>
          <p className="eyebrow">{viewMode === "pace"
            ? "Race pace · Lap-by-lap analysis"
            : viewMode === "acceleration"
              ? accelerationMode === "race" ? "Acceleration · Race evolution" : "Acceleration · Lap and corner analysis"
              : "Driver inputs · Multi-lap analysis"}</p>
          <h1>{viewMode === "pace"
            ? "Lap-by-lap race pace"
            : viewMode === "acceleration"
              ? accelerationMode === "race" ? "Race acceleration analysis" : "Acceleration analysis"
              : "Throttle & braking comparison"}</h1>
          <p>{viewMode === "pace"
            ? "Compare every timed lap for the selected drivers, with tyre and pit-cycle context."
            : viewMode === "acceleration"
              ? accelerationMode === "race"
                ? "Track verified corner-exit acceleration across the race without joining missing telemetry or confusing a different apex speed with stronger acceleration."
                : "Rank verified 0–100, 100–200 and 200–300 kph runs across exact laps, every driver's session best, and individual corner exits."
              : "Layer up to four drivers, choose a specific lap or each driver's session best, and compare inputs with tyre context."}</p>
        </div>
        <div className="freshness"><Activity size={16} /><span>{fetchedAt ? `Updated ${new Date(fetchedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "Waiting for telemetry"}</span></div>
      </section>

      <nav className="view-switch" aria-label="Analysis view">
        <button type="button" className={viewMode === "telemetry" ? "active" : ""} aria-current={viewMode === "telemetry" ? "page" : undefined} onClick={() => setViewMode("telemetry")}>
          <span>Lap telemetry</span><small>Inputs, speed and corners</small>
        </button>
        <button type="button" className={viewMode === "pace" ? "active" : ""} aria-current={viewMode === "pace" ? "page" : undefined} onClick={() => setViewMode("pace")}>
          <span>Race pace</span><small>Lap time by lap number</small>
        </button>
        <button
          type="button"
          className={viewMode === "acceleration" ? "active" : ""}
          aria-current={viewMode === "acceleration" ? "page" : undefined}
          onClick={() => {
            setViewMode("acceleration");
            setAccelerationMode(selectedSession && /^(race|sprint)$/i.test(selectedSession.session_name.trim()) ? "race" : "fastest");
          }}
        >
          <span>Acceleration</span><small>Speed bands and corner exits</small>
        </button>
      </nav>

      <section className="session-bar" aria-label="Session selection">
        <Picker label="Season" value={season} options={AVAILABLE_SEASONS.map((year) => ({ value: year, label: `${year} season` }))} onChange={changeSeason} />
        <Picker label="Completed session" value={sessionKey} options={sessions.map((session) => ({ value: String(session.session_key), label: formatSession(session) }))} onChange={changeSession} disabled={!sessions.length} />
        <div className="session-detail"><span>{selectedSession?.country_name ?? "Select a session"}</span><strong>{selectedSession?.circuit_short_name ?? "Circuit"}</strong><small>{selectedSession?.session_name ?? "—"}</small></div>
      </section>

      {loading ? <section className="archive-loading-banner" role="status" aria-live="polite">
        <RotateCcw className="spin" size={18} />
        <div><strong>Loading official timing data</strong><p>{loadingMessage}</p></div>
      </section> : null}

      <section className="comparison-builder">
        <div className="section-heading">
          <div><p className="eyebrow">Comparison set</p><h2>{viewMode === "pace" || (viewMode === "acceleration" && accelerationMode === "race") ? "Drivers" : "Drivers and laps"}</h2></div>
          <span className="selection-count">{selections.length} of {MAX_DRIVERS} drivers</span>
        </div>
        <div className="driver-grid">
          {selections.map((selection, index) => {
            const driver = drivers.find((item) => String(item.driver_number) === selection.driverNumber);
            const comparison = comparisons.find((item) => item.index === index);
            const color = comparison?.color ?? driverTeamColor(driver, index);
            const totals = comparison ? calculateInputTotals(telemetry[comparison.key] ?? []) : null;
            const options = drivers.filter((item) =>
              String(item.driver_number) === selection.driverNumber || !selections.some((selected) => selected.driverNumber === String(item.driver_number)),
            );
            return (
              <article className="driver-card" style={{ "--driver-color": color, "--driver-ink": driverColorInk(color) } as React.CSSProperties} key={`${index}-${selection.driverNumber}`}>
                <div className="driver-card-top"><span className="driver-index">{index + 1}</span><strong>{driver?.name_acronym ?? "Driver"}</strong>{selections.length > 2 ? <button className="icon-button" onClick={() => setSelections((current) => current.filter((_, itemIndex) => itemIndex !== index))} aria-label={`Remove ${driver?.full_name ?? "driver"}`}><X size={15} /></button> : null}</div>
                <Picker label="Driver" value={selection.driverNumber} options={options.map((item) => ({ value: String(item.driver_number), label: `${item.name_acronym} · ${item.team_name}` }))} onChange={(driverNumber) => updateSelection(index, { driverNumber, lapMode: "fastest", lapNumber: "" })} />
                {viewMode === "telemetry" || (viewMode === "acceleration" && accelerationMode === "fastest") ? <>
                  <div className="lap-mode" aria-label={`Lap choice for ${driver?.name_acronym ?? "driver"}`}>
                    <button className={selection.lapMode === "fastest" ? "active" : ""} onClick={() => updateSelection(index, { lapMode: "fastest" })}><Zap size={14} />Session fastest</button>
                    <button className={selection.lapMode === "specific" ? "active" : ""} onClick={() => updateSelection(index, { lapMode: "specific", lapNumber: selection.lapNumber || String(fastestDriverLap(laps, selection.driverNumber)?.lap_number ?? "") })}><Timer size={14} />Choose lap</button>
                  </div>
                  {selection.lapMode === "specific" ? <Picker label="Selected lap" value={selection.lapNumber} options={driverLaps(laps, selection.driverNumber).map((lap) => ({ value: String(lap.lap_number), label: formatLapOption(lap) }))} onChange={(lapNumber) => updateSelection(index, { lapNumber })} /> : null}
                  <div className="driver-result"><div><span>{comparison ? `${comparison.lap.qualifying_part ? `Q${comparison.lap.qualifying_part} · ` : ""}Lap ${comparison.lap.lap_number}` : "—"}</span><strong>{comparison ? formatLap(comparison.lap.lap_duration) : "No lap"}</strong></div><TyreBadge compound={comparison?.lap.tyre_compound ?? null} /></div>
                  {viewMode === "telemetry" ? <div className="driver-usage" aria-label={`${driver?.name_acronym ?? "Driver"} lap input totals`}>
                  <div>
                    <span>Avg throttle</span>
                    <strong>{totals ? `${totals.throttle.toFixed(1)}%` : "—"}</strong>
                    <i aria-hidden="true"><b style={{ width: totals ? `${totals.throttle}%` : "0%" }} /></i>
                  </div>
                  <div>
                    <span>Brake active</span>
                    <strong>{totals ? `${totals.brake.toFixed(1)}%` : "—"}</strong>
                    <i aria-hidden="true"><b style={{ width: totals ? `${totals.brake}%` : "0%" }} /></i>
                  </div>
                  </div> : <div className="pace-driver-summary acceleration-driver-summary">
                    <div><span>Analysis lap</span><strong>{comparison ? `L${comparison.lap.lap_number}` : "—"}</strong></div>
                    <div><span>Lap time</span><strong>{comparison ? formatLap(comparison.lap.lap_duration) : "—"}</strong></div>
                    <small>Used when “Selected laps” is active below</small>
                  </div>}
                </> : <div className="pace-driver-summary">
                  <div><span>Clean / timed</span><strong>{driverLaps(laps, selection.driverNumber).filter((lap) => !lap.is_neutralised && !lap.is_pit_in_lap && !lap.is_pit_out_lap).length} / {driverLaps(laps, selection.driverNumber).length}</strong></div>
                  <div><span>Fastest</span><strong>{comparison ? formatLap(comparison.lap.lap_duration) : "—"}</strong></div>
                  <small>{driver?.team_name ?? "Team unavailable"}</small>
                </div>}
              </article>
            );
          })}
          {selections.length < MAX_DRIVERS && selections.length < drivers.length ? <button className="add-driver" onClick={addDriver}><Plus size={20} /><strong>Add another driver</strong><span>Compare up to four</span></button> : null}
        </div>
        <p className="usage-definition">{viewMode === "pace"
          ? "The race-pace chart uses every official timed lap available for each selected driver."
          : viewMode === "acceleration"
            ? accelerationMode === "race"
              ? "Driver selection applies across the complete race timeline. Individual lap pickers are intentionally hidden in race-evolution mode."
              : "Choose exact laps here for a focused comparison, or use the all-driver control below to analyse every driver's fastest session lap automatically."
            : "Average throttle is distance-weighted pedal input. Brake active is the percentage of lap distance with the broadcast brake channel on."}</p>
      </section>

      {error ? <section className="message-card error-card"><AlertCircle /><div><strong>Data unavailable</strong><p>{error}</p></div></section> : null}

      {viewMode === "telemetry" ? <section className="insight-strip" aria-label="Comparison summary">
        <div><span>Reference lap</span><strong>{reference?.label ?? "—"}</strong><small>{reference ? formatLap(reference.lap.lap_duration) : "Select drivers"}</small></div>
        <div><span>Lap-time spread</span><strong>{reference && slowest ? `${(slowest.lap.lap_duration - reference.lap.lap_duration).toFixed(3)}s` : "—"}</strong><small>Fastest to slowest</small></div>
        <div><span>Tyres represented</span><strong>{compounds.length || "—"}</strong><small>{compounds.join(" · ") || "Compound unavailable"}</small></div>
        <div><span>Drivers overlaid</span><strong>{comparisons.length}</strong><small>Maximum four</small></div>
      </section> : null}

      {viewMode === "pace" ? <section className="chart-panel race-pace-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">Lap-by-lap chart</p><h2>{selectedSession?.circuit_short_name ?? "Race pace"}</h2></div>
          <div className="panel-tools">
            <div className="metric-switch pace-filter-switch" role="group" aria-label="Race pace lap filter">
              <button type="button" className={paceFilter === "all" ? "active" : ""} aria-pressed={paceFilter === "all"} onClick={() => setPaceFilter("all")}>All laps</button>
              <button type="button" className={paceFilter === "clean" ? "active" : ""} aria-pressed={paceFilter === "clean"} onClick={() => setPaceFilter("clean")}>Pace laps</button>
            </div>
            <div className="comparison-legend">{racePaceDrivers.map((item) => <span className={item.lineType === "dashed" ? "dashed" : ""} key={item.acronym} style={{ "--driver-color": item.color } as React.CSSProperties}><i />{item.acronym} · {item.teamName}</span>)}</div>
          </div>
        </div>
        {racePaceDrivers.length >= 2
          ? <RacePaceChart drivers={racePaceDrivers} filter={paceFilter} />
          : <div className="chart-loading chart-empty"><AlertCircle /><span>Select at least two drivers to compare race pace.</span></div>}
        <div className="chart-footnote"><Timer size={14} /><span>All laps is the default and keeps every official timed lap. Hover to see all selected drivers in Formula timing format (m:ss.SSS), with tyre compound and highlighted neutralised or pit status. Pace laps is an optional focused view that removes yellow, safety-car, VSC, pit-cycle, and tyre-change boundary laps.</span></div>
      </section> : viewMode === "acceleration" ? <AccelerationAnalysisView
        active={viewMode === "acceleration"}
        analysisMode={accelerationMode}
        drivers={drivers}
        onAnalysisModeChange={setAccelerationMode}
        season={season}
        selectedLaps={accelerationSelectedLaps}
        selectLatestQualifyingSession={() => {
          const qualifying = sessions.find((session) => /^qualifying$/i.test(session.session_name.trim()));
          if (qualifying) changeSession(String(qualifying.session_key));
        }}
        selectLatestRaceSession={() => {
          const race = sessions.find((session) => /^(race|sprint)$/i.test(session.session_name.trim()));
          if (race) changeSession(String(race.session_key));
        }}
        sessionKey={sessionKey}
        sessionName={selectedSession?.session_name ?? ""}
      /> : <>
      <section className="chart-panel">
        <div className="panel-heading">
          <div><p className="eyebrow">Full-lap overlay</p><h2>{selectedSession?.circuit_short_name ?? "Circuit telemetry"}</h2></div>
          <div className="panel-tools">
            <div className="metric-switch" role="group" aria-label="Full-lap chart metric">
              <button type="button" className={chartMetric === "inputs" ? "active" : ""} aria-pressed={chartMetric === "inputs"} onClick={() => setChartMetric("inputs")}>Inputs</button>
              <button type="button" className={chartMetric === "speed" ? "active" : ""} aria-pressed={chartMetric === "speed"} onClick={() => setChartMetric("speed")}>Speed</button>
            </div>
            <div className="comparison-legend">{comparisons.map((item) => <span className={item.lineType === "dashed" ? "dashed" : ""} key={item.key} style={{ "--driver-color": item.color } as React.CSSProperties}><i />{item.driver.name_acronym} · {item.lap.qualifying_part ? `Q${item.lap.qualifying_part} · ` : ""}L{item.lap.lap_number}<TyreBadge compound={item.lap.tyre_compound} /></span>)}</div>
          </div>
        </div>
        {loading && !telemetryReady ? <div className="chart-loading"><RotateCcw className="spin" /><span>Distance-aligning selected laps…</span></div> : telemetryReady ? <TelemetryChart comparisons={comparisons} telemetry={telemetry} corners={corners} metric={chartMetric} sectorBoundaries={sectorBoundaries} lapDistanceKm={lapDistanceKm} /> : <div className="chart-loading chart-empty"><AlertCircle /><span>Select two valid timed laps to build the overlay.</span></div>}
        <div className="sector-callouts" aria-label="Selected-lap sector timing">
          <div className="sector-callouts-heading"><span>Selected-lap sectors</span><small>Official timing splits</small></div>
          {sectorSummaries.map((sector) => {
            const validTimes = sector.times.filter((time): time is number => time !== null);
            const best = validTimes.length ? Math.min(...validTimes) : null;
            return <article className="sector-card" key={sector.number}>
              <div><strong>Sector {sector.number}</strong>{sector.boundary !== null ? <small>ends at {((sector.boundary / 100) * lapDistanceKm).toFixed(2)} km</small> : <small>finish · {lapDistanceKm.toFixed(3)} km</small>}</div>
              <div className="sector-times">{comparisons.map((item, index) => {
                const time = sector.times[index];
                const delta = time !== null && best !== null ? time - best : null;
                return <span key={item.key}><i style={{ background: item.color }} /><b>{item.driver.name_acronym}</b><strong>{formatSector(time)}</strong><em>{delta === null ? "N/A" : delta < 0.0005 ? "BEST" : `+${delta.toFixed(3)}`}</em></span>;
              })}</div>
            </article>;
          })}
        </div>
        <div className="chart-footnote"><Gauge size={14} /><span>{chartMetric === "speed" ? "Speed samples use the Formula 1 broadcast channel and official car-position coordinates." : "Throttle and brake samples are projected from official car-position coordinates; brake is an on/off broadcast channel."} Lap boundaries use each car&apos;s physical start/finish crossing, not delayed timing-message delivery. The kilometre axis uses the published circuit length; turn markers use {circuitYear ?? "the latest available"} circuit geometry. Sector times come from official timing, with boundaries derived from the selected laps&apos; telemetry positions.</span></div>
      </section>

      <section className="corner-scorecard" aria-label="Corner contest summary">
        <div className="panel-heading">
          <div><p className="eyebrow">Corner contest</p><h2>Who wins the lap&apos;s turns</h2></div>
          <p className="corner-note">Outright wins across the selected drivers and laps.</p>
        </div>
        {summaries.length ? <>
          <div className="battle-grid">
            <CornerBattleCard
              comparisons={comparisons}
              description="Smallest estimated distance before the marker"
              noVerdictLabel="no common onset"
              title="Latest braking"
              ties={cornerBattle.brakeTies}
              total={cornerBattle.totalCorners}
              unscored={cornerBattle.brakeUnscored}
              wins={cornerBattle.brakeWins}
            />
            <CornerBattleCard
              comparisons={comparisons}
              description="Highest distance-weighted corner speed"
              noVerdictLabel="unavailable"
              title="Corner speed"
              ties={cornerBattle.speedTies}
              total={cornerBattle.totalCorners}
              unscored={cornerBattle.speedUnscored}
              wins={cornerBattle.speedWins}
            />
          </div>
          <CircuitDominanceMap circuit={circuit} comparisons={comparisons} telemetry={telemetry} />
          <p className="battle-definition">Latest braking now ranks the displayed estimate directly: the driver with the smallest metres-before value wins when every selected driver has an isolated onset. The estimate is the midpoint between the broadcast channel&apos;s last OFF and first ON sample, so it is useful for relative comparison but not survey-grade absolute distance. Flat-out turns and shared braking events across a corner complex remain neutral. Corner speed is the distance-weighted average inside the same physical turn window for every driver.</p>
        </> : <div className="message-card"><AlertCircle /><div><strong>Corner contest unavailable</strong><p>Telemetry from at least two selected laps is required.</p></div></div>}
      </section>

      <section className="corner-panel">
        <div className="panel-heading"><div><p className="eyebrow">Turn-by-turn insight</p><h2>Where each driver commits</h2></div><p className="corner-note">Scroll the table to inspect each turn. Brake onset is an estimate relative to its shared geometry marker.</p></div>
        {summaries.length ? <div className="corner-table" role="region" aria-label="Scrollable turn-by-turn driver comparison" tabIndex={0} style={{ "--comparison-count": comparisons.length, "--corner-row-min": `${Math.max(720, 360 + comparisons.length * 155)}px` } as React.CSSProperties}>
          <div className="corner-row corner-table-head"><span>Turn</span>{comparisons.map((item) => <span className="corner-driver-heading" key={item.key} style={{ "--driver-color": item.color } as React.CSSProperties}><i />{item.driver.name_acronym}</span>)}<span>Turn winners</span></div>
          {summaries.map((summary) => {
            const braking = brakeContest(summary.metrics);
            const speeds = summary.metrics
              .map((metric, index) => ({ index, value: metric.cornerSpeed }))
              .filter((entry): entry is { index: number; value: number } => entry.value !== null);
            const speedWinners = speeds.length === comparisons.length
              ? highestValueIndices(speeds, SPEED_TIE_KPH)
              : [];
            const bestSpeed = speeds.length ? Math.max(...speeds.map((entry) => entry.value)) : null;
            const names = (indices: number[]) => indices.map((index) => comparisons[index]?.driver.name_acronym).filter(Boolean).join(" / ");
            const brakeResult = !braking.comparable
              ? "No common onset"
              : braking.winner !== null
                ? `${names([braking.winner])} · ${braking.margin?.toFixed(1)} m later`
                : `Same estimate · ${names(braking.contenders)}`;
            const speedResult = speedWinners.length === 1
              ? `${names(speedWinners)} · ${bestSpeed?.toFixed(1)} kph`
              : speedWinners.length > 1
                ? `Too close · ${names(speedWinners)}`
                : "Unavailable";
            return <div className="corner-row" key={summary.number}>
              <strong>T{summary.number}</strong>
              {summary.metrics.map((metric, index) => <div className="corner-metric" style={{ "--driver-color": comparisons[index]?.color } as React.CSSProperties} key={comparisons[index]?.key ?? index}>
                <b title={metric.brakeWindow ? `Brake-onset sampling window: ${Math.abs(metric.brakeWindow.latest - metric.brakeWindow.earliest).toFixed(1)} m` : undefined}>{offsetLabel(metric.brakeOffset)}</b>
                <small>{metric.cornerSpeed === null ? "—" : metric.cornerSpeed.toFixed(1)} avg · {metric.apexSpeed === null ? "—" : Math.round(metric.apexSpeed)} min kph</small>
                <small>{metric.minThrottle === null ? "—" : `${metric.minThrottle}%`} minimum throttle</small>
              </div>)}
              <div className="corner-insight"><span><small>Latest brake estimate</small><b>{brakeResult}</b></span><span><small>Corner speed</small><b>{speedResult}</b></span></div>
            </div>;
          })}
        </div> : <div className="message-card"><AlertCircle /><div><strong>Corner markers unavailable</strong><p>The full-lap telemetry overlay remains available.</p></div></div>}
      </section>
      </>}

      <footer><span>Formula 1 timing archive</span><span>Actual tyre-stint feed</span><span>No stored data</span></footer>
      {shareStatus === "rendering" ? <SocialShareCard
        captureRef={socialCardRef}
        chartMetric={chartMetric}
        comparisons={comparisons}
        corners={corners}
        lapDistanceKm={lapDistanceKm}
        paceFilter={paceFilter}
        racePaceDrivers={racePaceDrivers}
        sectorBoundaries={sectorBoundaries}
        selectedSession={selectedSession}
        telemetry={telemetry}
        viewMode={viewMode}
      /> : null}
    </main>
  );
}
