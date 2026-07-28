import { inflateSync, strFromU8 } from "fflate";
import { fetchCircuit, UpstreamError } from "./f1-gateway";
import {
  buildAccelerationAnalysis,
  type AccelerationCornerInput,
  type AccelerationLapInput,
  type AccelerationSample,
} from "./acceleration-analysis";
import {
  buildRaceAccelerationAnalysis,
  type RaceAccelerationLapInput,
} from "./race-acceleration-analysis";

const ARCHIVE_BASE_URL =
  process.env.F1_ARCHIVE_BASE_URL ?? "https://livetiming.formula1.com/static";
const TIMEOUT_MS = 20_000;

type ArchiveSession = {
  Key: number;
  Name: string;
  StartDate: string;
  EndDate: string;
  GmtOffset: string;
  Path?: string;
};

type ArchiveMeeting = {
  Key: number;
  Location: string;
  Country: { Name: string };
  Circuit: { Key: number; ShortName: string };
  Sessions: ArchiveSession[];
};

type SeasonIndex = { Year: number; Meetings: ArchiveMeeting[] };

type DriverRecord = {
  RacingNumber: string;
  FullName: string;
  Tla: string;
  TeamColour?: string;
  TeamName: string;
};

type TimingLine = {
  InPit?: boolean;
  NumberOfLaps?: number;
  PitOut?: boolean;
  LastLapTime?: { Value?: string };
  Sectors?: Array<{ Value?: string }> | Record<string, { Value?: string }>;
};

export type HistoricalSession = {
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

export type HistoricalDriver = {
  driver_number: number;
  full_name: string;
  name_acronym: string;
  team_colour: string | null;
  team_name: string;
};

export type HistoricalLap = {
  date_start: string;
  driver_number: number;
  is_neutralised: boolean;
  is_pit_in_lap: boolean;
  is_pit_out_lap: boolean;
  lap_duration: number;
  lap_number: number;
  qualifying_part: number | null;
  sector_1_duration: number | null;
  sector_2_duration: number | null;
  sector_3_duration: number | null;
  tyre_compound: string | null;
};

export type HistoricalCarData = {
  brake: number;
  date: string;
  driver_number: number;
  lap_elapsed: number;
  n_gear: number;
  rpm: number;
  speed: number;
  throttle: number;
  x: number | null;
  y: number | null;
};

export type HistoricalAccelerationSelection = {
  driverNumber: number;
  lapNumber: number;
};

function archiveUrl(path: string) {
  return new URL(`${ARCHIVE_BASE_URL.replace(/\/$/, "")}/${path.replace(/^\//, "")}`);
}

async function fetchArchiveText(path: string) {
  const cacheTtl = path.endsWith("Index.json") ? 60 : 900;
  const response = await fetch(archiveUrl(path), {
    headers: { accept: "application/json, text/plain, */*" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cf: { cacheEverything: true, cacheTtl },
  } as RequestInit & { cf: { cacheEverything: boolean; cacheTtl: number } });
  if (!response.ok) {
    throw new UpstreamError(
      `Formula 1 timing archive returned ${response.status}`,
      response.status,
      "f1-archive",
    );
  }
  return (await response.text()).replace(/^\uFEFF/, "");
}

async function fetchArchiveJson<T>(path: string) {
  return JSON.parse(await fetchArchiveText(path)) as T;
}

function withOffset(date: string, rawOffset: string) {
  const negative = rawOffset.startsWith("-");
  const [hours, minutes] = rawOffset.replace(/^[+-]/, "").split(":");
  return new Date(`${date}${negative ? "-" : "+"}${hours}:${minutes}`).toISOString();
}

function elapsedMilliseconds(value: string) {
  const [hours, minutes, seconds] = value.split(":");
  return (Number(hours) * 3_600 + Number(minutes) * 60 + Number(seconds)) * 1_000;
}

function lapSeconds(value: string | undefined) {
  if (!value) return 0;
  const parts = value.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return 0;
  return parts.length === 2 ? parts[0] * 60 + parts[1] : parts[0];
}

function normalizeSession(year: number, meeting: ArchiveMeeting, session: ArchiveSession) {
  return {
    circuit_key: meeting.Circuit.Key,
    circuit_short_name: meeting.Circuit.ShortName,
    country_name: meeting.Country.Name,
    date_end: withOffset(session.EndDate, session.GmtOffset),
    date_start: withOffset(session.StartDate, session.GmtOffset),
    location: meeting.Location,
    meeting_key: meeting.Key,
    session_key: session.Key,
    session_name: session.Name,
    year,
  } satisfies HistoricalSession;
}

async function getSeasonIndex(year: number) {
  if (!Number.isInteger(year) || year < 2023 || year > 2100) {
    throw new UpstreamError("Invalid Formula 1 archive season", 400, "f1-archive");
  }
  return fetchArchiveJson<SeasonIndex>(`${year}/Index.json`);
}

async function resolveSession(year: number, sessionKey: number) {
  const index = await getSeasonIndex(year);
  for (const meeting of index.Meetings) {
    const session = meeting.Sessions.find((candidate) => candidate.Key === sessionKey);
    if (session?.Path) return { meeting, session };
  }
  throw new UpstreamError("Completed session not found in the Formula 1 archive", 404, "f1-archive");
}

export async function fetchHistoricalSessions(year: number) {
  const index = await getSeasonIndex(year);
  return index.Meetings.flatMap((meeting) =>
    meeting.Sessions.filter((session) => Boolean(session.Path)).map((session) =>
      normalizeSession(index.Year, meeting, session),
    ),
  ).sort((a, b) => new Date(b.date_start).getTime() - new Date(a.date_start).getTime());
}

function parseStreamStart(heartbeat: string, fallback: string) {
  for (const rawLine of heartbeat.split("\n")) {
    const line = rawLine.trim();
    if (line.length <= 12) continue;
    try {
      const update = JSON.parse(line.slice(12)) as { Utc?: string };
      const utc = update.Utc ? new Date(update.Utc).getTime() : Number.NaN;
      if (Number.isFinite(utc)) return utc - elapsedMilliseconds(line.slice(0, 12));
    } catch { /* Try the next heartbeat. */ }
  }
  return new Date(fallback).getTime();
}

function parseTimingStream(
  text: string,
  streamStart: number,
  raceLike = false,
  firstLapStart?: number,
) {
  type DriverTimingState = {
    inPit: boolean;
    lastFinishTime?: number;
    numberOfLaps: number;
    pitInLap?: number;
    pitInTime?: number;
    pitOutLap?: number;
    pitOutTime?: number;
    sectors: [number | null, number | null, number | null];
  };

  const laps = new Map<string, HistoricalLap>();
  const driverStates = new Map<number, DriverTimingState>();

  const addLap = ({
    driverNumber,
    duration,
    finishTime,
    lapNumber,
    state,
    isPitInLap,
  }: {
    driverNumber: number;
    duration: number;
    finishTime: number;
    lapNumber: number;
    state: DriverTimingState;
    isPitInLap: boolean;
  }) => {
    if (lapNumber < 1 || laps.has(`${driverNumber}:${lapNumber}`)) return;
    const isPitOutLap = state.pitOutLap === lapNumber;
    const start = isPitOutLap && state.pitOutTime
      ? state.pitOutTime
      : duration > 0
        ? finishTime - duration * 1_000
        : state.lastFinishTime;
    if (!start || finishTime <= start) return;

    const lapDuration = (finishTime - start) / 1_000;
    const hasCompleteSectors = state.sectors.every((sector): sector is number => sector !== null);
    const sectorSum = hasCompleteSectors
      ? state.sectors.reduce<number>((sum, sector) => sum + (sector ?? 0), 0)
      : null;
    const sectorsMatchLap = sectorSum !== null && Math.abs(sectorSum - lapDuration) < 0.05;

    laps.set(`${driverNumber}:${lapNumber}`, {
      date_start: new Date(start).toISOString(),
      driver_number: driverNumber,
      is_neutralised: false,
      is_pit_in_lap: isPitInLap,
      is_pit_out_lap: isPitOutLap,
      lap_duration: lapDuration,
      lap_number: lapNumber,
      qualifying_part: null,
      sector_1_duration: sectorsMatchLap ? state.sectors[0] : null,
      sector_2_duration: sectorsMatchLap ? state.sectors[1] : null,
      sector_3_duration: sectorsMatchLap ? state.sectors[2] : null,
      tyre_compound: null,
    });
    state.lastFinishTime = finishTime;
    state.sectors = [null, null, null];
  };

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.length <= 12) continue;
    let update: { Lines?: Record<string, TimingLine> };
    try {
      update = JSON.parse(line.slice(12));
    } catch {
      continue;
    }

    for (const [number, timing] of Object.entries(update.Lines ?? {})) {
      const driverNumber = Number(number);
      const state = driverStates.get(driverNumber) ?? {
        inPit: true,
        numberOfLaps: 0,
        sectors: [null, null, null] as [number | null, number | null, number | null],
      };
      driverStates.set(driverNumber, state);
      const numberOfLaps = Number(timing.NumberOfLaps);
      const finishTime = streamStart + elapsedMilliseconds(line.slice(0, 12));
      const duration = lapSeconds(timing.LastLapTime?.Value);

      for (const [sectorIndex, sector] of Object.entries(timing.Sectors ?? {})) {
        const index = Number(sectorIndex);
        if (index < 0 || index > 2 || sector.Value === undefined) continue;
        state.sectors[index] = sector.Value ? lapSeconds(sector.Value) : null;
      }

      if (timing.InPit !== undefined) {
        if (timing.InPit && !state.inPit && state.numberOfLaps > 0) {
          state.pitInLap = state.numberOfLaps + (raceLike ? 1 : 0);
          state.pitInTime = finishTime;
        }
        state.inPit = timing.InPit;
      }

      if (timing.PitOut && Number.isFinite(numberOfLaps)) {
        if (state.pitInLap && state.pitInTime && !laps.has(`${driverNumber}:${state.pitInLap}`)) {
          addLap({
            driverNumber,
            duration: state.lastFinishTime ? (state.pitInTime - state.lastFinishTime) / 1_000 : 0,
            finishTime: state.pitInTime,
            lapNumber: state.pitInLap,
            state,
            isPitInLap: true,
          });
        }
        state.pitInLap = undefined;
        state.pitInTime = undefined;
        state.pitOutLap = numberOfLaps + (raceLike ? 1 : 0);
        state.pitOutTime = finishTime;
        state.sectors = [null, null, null];
      }

      if (Number.isFinite(numberOfLaps)) {
        state.numberOfLaps = numberOfLaps;
        const completedLapNumber = raceLike ? numberOfLaps : numberOfLaps - 1;
        const sectorDuration = state.sectors.every((sector) => sector !== null)
          ? state.sectors.reduce<number>((sum, sector) => sum + (sector ?? 0), 0)
          : 0;
        const firstLapDuration = raceLike && completedLapNumber === 1 && firstLapStart
          ? (finishTime - firstLapStart) / 1_000
          : 0;
        const completedDuration = duration > 0
          ? duration
          : firstLapDuration > 0
            ? firstLapDuration
            : raceLike
              ? sectorDuration
              : duration;
        if (completedLapNumber >= 1 && (!timing.PitOut || duration > 0)) {
          addLap({
            driverNumber,
            duration: completedDuration,
            finishTime,
            lapNumber: completedLapNumber,
            state,
            isPitInLap: false,
          });
        }
      } else if (duration > 0 && state.numberOfLaps > 0) {
        addLap({
          driverNumber,
          duration,
          finishTime,
          lapNumber: state.numberOfLaps,
          state,
          isPitInLap: state.inPit,
        });
      }
    }
  }

  for (const [driverNumber, state] of driverStates) {
    if (!state.pitInLap || !state.pitInTime || laps.has(`${driverNumber}:${state.pitInLap}`)) continue;
    addLap({
      driverNumber,
      duration: state.lastFinishTime ? (state.pitInTime - state.lastFinishTime) / 1_000 : 0,
      finishTime: state.pitInTime,
      lapNumber: state.pitInLap,
      state,
      isPitInLap: true,
    });
  }

  return [...laps.values()].sort((a, b) =>
    a.driver_number - b.driver_number || a.lap_number - b.lap_number,
  );
}

function parseTyreCompounds(text: string, streamStart: number) {
  const events = new Map<number, Array<{ compound: string; time: number }>>();

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.length <= 12) continue;
    let update: {
      Lines?: Record<string, { Stints?: Record<string, { Compound?: string }> }>;
    };
    try {
      update = JSON.parse(line.slice(12));
    } catch {
      continue;
    }

    const time = streamStart + elapsedMilliseconds(line.slice(0, 12));
    for (const [number, driver] of Object.entries(update.Lines ?? {})) {
      for (const stint of Object.values(driver.Stints ?? {})) {
        const compound = stint?.Compound?.toUpperCase();
        if (!compound || compound === "UNKNOWN") continue;
        const driverEvents = events.get(Number(number)) ?? [];
        driverEvents.push({ compound, time });
        events.set(Number(number), driverEvents);
      }
    }
  }

  return events;
}

function parseQualifyingParts(text: string) {
  const events: Array<{ part: number; time: number }> = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.length <= 12) continue;
    let update: {
      Series?: Record<string, { QualifyingPart?: number; Utc?: string }> | Array<unknown>;
    };
    try {
      update = JSON.parse(line.slice(12));
    } catch {
      continue;
    }
    for (const phase of Object.values(update.Series ?? {})) {
      if (!phase || typeof phase !== "object") continue;
      const { QualifyingPart: part, Utc: utc } = phase as { QualifyingPart?: number; Utc?: string };
      const time = utc ? new Date(utc).getTime() : Number.NaN;
      if (part && Number.isFinite(time)) events.push({ part, time });
    }
  }
  return events.sort((a, b) => a.time - b.time);
}

function parseTrackStatus(text: string, streamStart: number) {
  const events: Array<{ status: string; time: number }> = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.length <= 12) continue;
    let update: { Status?: string };
    try {
      update = JSON.parse(line.slice(12));
    } catch {
      continue;
    }
    if (!update.Status) continue;
    events.push({
      status: update.Status,
      time: streamStart + elapsedMilliseconds(line.slice(0, 12)),
    });
  }
  return events.sort((a, b) => a.time - b.time);
}

function parseRaceStart(text: string, streamStart: number) {
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.length <= 12) continue;
    try {
      const update = JSON.parse(line.slice(12)) as { Status?: string };
      if (update.Status === "Started") {
        return streamStart + elapsedMilliseconds(line.slice(0, 12));
      }
    } catch {
      continue;
    }
  }
  return undefined;
}

function lapWasNeutralised(lap: HistoricalLap, events: ReturnType<typeof parseTrackStatus>) {
  const start = new Date(lap.date_start).getTime();
  const finish = start + lap.lap_duration * 1_000;
  const statusAtStart = events.filter((event) => event.time <= start).at(-1)?.status ?? "1";
  if (statusAtStart !== "1") return true;
  return events.some((event) => event.time > start && event.time < finish && event.status !== "1");
}

function markTyreChangeLaps(laps: HistoricalLap[]) {
  const byDriver = new Map<number, HistoricalLap[]>();
  for (const lap of laps) {
    const driverLaps = byDriver.get(lap.driver_number) ?? [];
    driverLaps.push(lap);
    byDriver.set(lap.driver_number, driverLaps);
  }

  for (const driverLaps of byDriver.values()) {
    driverLaps.sort((a, b) => a.lap_number - b.lap_number);
    for (let index = 1; index < driverLaps.length; index += 1) {
      const previous = driverLaps[index - 1];
      const current = driverLaps[index];
      if (!previous.tyre_compound || !current.tyre_compound) continue;
      if (previous.tyre_compound === current.tyre_compound) continue;
      previous.is_pit_in_lap = true;
      current.is_pit_out_lap = true;
    }
  }
  return laps;
}

export async function fetchHistoricalSessionData(year: number, sessionKey: number) {
  const { meeting, session } = await resolveSession(year, sessionKey);
  const path = session.Path as string;
  const [driverList, timingStream, tyreStream, heartbeat, sessionData, trackStatusStream, sessionStatusStream] = await Promise.all([
    fetchArchiveJson<Record<string, DriverRecord>>(`${path}DriverList.json`),
    fetchArchiveText(`${path}TimingData.jsonStream`),
    fetchArchiveText(`${path}TimingAppData.jsonStream`).catch(() => ""),
    fetchArchiveText(`${path}Heartbeat.jsonStream`).catch(() => ""),
    fetchArchiveText(`${path}SessionData.jsonStream`).catch(() => ""),
    fetchArchiveText(`${path}TrackStatus.jsonStream`).catch(() => ""),
    fetchArchiveText(`${path}SessionStatus.jsonStream`).catch(() => ""),
  ]);
  const drivers = Object.values(driverList).map((driver) => ({
    driver_number: Number(driver.RacingNumber),
    full_name: driver.FullName,
    name_acronym: driver.Tla,
    team_colour: driver.TeamColour ?? null,
    team_name: driver.TeamName,
  } satisfies HistoricalDriver));
  const sessionStart = normalizeSession(year, meeting, session).date_start;
  const streamStart = parseStreamStart(heartbeat, sessionStart);
  const tyreEvents = parseTyreCompounds(tyreStream, streamStart);
  const qualifyingParts = parseQualifyingParts(sessionData);
  const trackStatusEvents = parseTrackStatus(trackStatusStream, streamStart);
  const raceLike = /^(race|sprint)$/i.test(session.Name.trim());
  const raceStart = raceLike ? parseRaceStart(sessionStatusStream, streamStart) : undefined;
  const laps = markTyreChangeLaps(parseTimingStream(timingStream, streamStart, raceLike, raceStart).map((lap) => {
    const finishTime = new Date(lap.date_start).getTime() + lap.lap_duration * 1_000;
    const compound = tyreEvents.get(lap.driver_number)
      ?.filter((event) => event.time <= finishTime)
      .at(-1)?.compound ?? null;
    const qualifyingPart = qualifyingParts.filter((event) => event.time <= finishTime).at(-1)?.part ?? null;
    return {
      ...lap,
      is_neutralised: lapWasNeutralised(lap, trackStatusEvents),
      qualifying_part: qualifyingPart,
      tyre_compound: compound,
    };
  }));
  return { drivers, laps };
}

function decodeBase64(value: string) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

type PositionSample = {
  progress: number;
  time: number;
  x: number;
  y: number;
};

function circuitProgressGeometry(circuit: unknown) {
  const value = circuit as { x?: unknown; y?: unknown };
  if (!Array.isArray(value.x) || !Array.isArray(value.y) || value.x.length < 2 || value.x.length !== value.y.length) {
    return null;
  }
  const yValues = value.y as unknown[];
  const points = value.x.map((x, index) => ({ x: Number(x), y: Number(yValues[index]) }));
  if (points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return null;
  const cumulative = [0];
  for (let index = 1; index < points.length; index += 1) {
    cumulative.push(cumulative[index - 1] + Math.hypot(
      points[index].x - points[index - 1].x,
      points[index].y - points[index - 1].y,
    ));
  }
  const length = cumulative.at(-1)! + Math.hypot(
    points[0].x - points.at(-1)!.x,
    points[0].y - points.at(-1)!.y,
  );
  if (!Number.isFinite(length) || length <= 0) return null;
  return { cumulative, length, points };
}

function projectCircuitProgress(
  x: number,
  y: number,
  geometry: NonNullable<ReturnType<typeof circuitProgressGeometry>>,
) {
  let nearestProgress = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < geometry.points.length; index += 1) {
    const nextIndex = (index + 1) % geometry.points.length;
    const start = geometry.points[index];
    const end = geometry.points[nextIndex];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const segmentLengthSquared = dx ** 2 + dy ** 2;
    const ratio = segmentLengthSquared > 0
      ? Math.min(1, Math.max(0, ((x - start.x) * dx + (y - start.y) * dy) / segmentLengthSquared))
      : 0;
    const projectedX = start.x + dx * ratio;
    const projectedY = start.y + dy * ratio;
    const distance = (projectedX - x) ** 2 + (projectedY - y) ** 2;
    if (distance < nearestDistance) {
      const segmentStart = geometry.cumulative[index];
      nearestDistance = distance;
      nearestProgress = (segmentStart + Math.sqrt(segmentLengthSquared) * ratio) / geometry.length;
    }
  }
  return nearestProgress;
}

function projectCircuitProgressNear(
  x: number,
  y: number,
  geometry: NonNullable<ReturnType<typeof circuitProgressGeometry>>,
  hint: number | undefined,
) {
  const segmentCount = geometry.points.length;
  const candidates = hint === undefined
    ? Array.from({ length: segmentCount }, (_, index) => index)
    : Array.from({ length: Math.min(segmentCount, 49) }, (_, offset) =>
      (hint + offset - 24 + segmentCount) % segmentCount
    );
  let nearestIndex = 0;
  let nearestProgress = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;

  for (const index of candidates) {
    const nextIndex = (index + 1) % segmentCount;
    const start = geometry.points[index];
    const end = geometry.points[nextIndex];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const segmentLengthSquared = dx ** 2 + dy ** 2;
    const ratio = segmentLengthSquared > 0
      ? Math.min(1, Math.max(0, ((x - start.x) * dx + (y - start.y) * dy) / segmentLengthSquared))
      : 0;
    const projectedX = start.x + dx * ratio;
    const projectedY = start.y + dy * ratio;
    const distance = (projectedX - x) ** 2 + (projectedY - y) ** 2;
    if (distance < nearestDistance) {
      nearestIndex = index;
      nearestDistance = distance;
      nearestProgress = (geometry.cumulative[index] + Math.sqrt(segmentLengthSquared) * ratio) / geometry.length;
    }
  }

  return { index: nearestIndex, progress: nearestProgress };
}

function parsePositionSamples(
  text: string,
  driverNumber: number,
  rangeStart: number,
  rangeEnd: number,
  circuit: unknown,
) {
  const geometry = circuitProgressGeometry(circuit);
  if (!geometry) return [];
  const samples: PositionSample[] = [];

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.length <= 12) continue;
    let payload: string;
    try {
      payload = JSON.parse(line.slice(12));
    } catch {
      continue;
    }
    let frame: {
      Position?: Array<{
        Timestamp?: string;
        Entries?: Record<string, { X?: number; Y?: number }>;
      }>;
    };
    try {
      frame = JSON.parse(strFromU8(inflateSync(decodeBase64(payload))));
    } catch {
      continue;
    }

    for (const update of frame.Position ?? []) {
      const time = update.Timestamp ? new Date(update.Timestamp).getTime() : Number.NaN;
      if (!Number.isFinite(time) || time < rangeStart || time > rangeEnd) continue;
      const entry = update.Entries?.[String(driverNumber)];
      const x = Number(entry?.X);
      const y = Number(entry?.Y);
      if (!entry || !Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) continue;

      samples.push({
        progress: projectCircuitProgress(x, y, geometry),
        time,
        x,
        y,
      });
    }
  }

  return samples.sort((a, b) => a.time - b.time);
}

function parsePositionSamplesForDrivers(
  text: string,
  ranges: Map<number, { end: number; start: number }>,
  circuit: unknown,
) {
  const geometry = circuitProgressGeometry(circuit);
  const byDriver = new Map<number, PositionSample[]>();
  const projectionHints = new Map<number, number>();
  const projectionCounts = new Map<number, number>();
  if (!geometry) return byDriver;
  for (const driverNumber of ranges.keys()) byDriver.set(driverNumber, []);

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.length <= 12) continue;
    let payload: string;
    try {
      payload = JSON.parse(line.slice(12));
    } catch {
      continue;
    }
    let frame: {
      Position?: Array<{
        Timestamp?: string;
        Entries?: Record<string, { X?: number; Y?: number }>;
      }>;
    };
    try {
      frame = JSON.parse(strFromU8(inflateSync(decodeBase64(payload))));
    } catch {
      continue;
    }

    for (const update of frame.Position ?? []) {
      const time = update.Timestamp ? new Date(update.Timestamp).getTime() : Number.NaN;
      if (!Number.isFinite(time)) continue;
      for (const [driverNumber, range] of ranges) {
        if (time < range.start || time > range.end) continue;
        const entry = update.Entries?.[String(driverNumber)];
        const x = Number(entry?.X);
        const y = Number(entry?.Y);
        if (!entry || !Number.isFinite(x) || !Number.isFinite(y) || (x === 0 && y === 0)) continue;
        const count = projectionCounts.get(driverNumber) ?? 0;
        const projected = projectCircuitProgressNear(
          x,
          y,
          geometry,
          count % 100 === 0 ? undefined : projectionHints.get(driverNumber),
        );
        projectionHints.set(driverNumber, projected.index);
        projectionCounts.set(driverNumber, count + 1);
        byDriver.get(driverNumber)?.push({
          progress: projected.progress,
          time,
          x,
          y,
        });
      }
    }
  }

  for (const samples of byDriver.values()) samples.sort((a, b) => a.time - b.time);
  return byDriver;
}

function positionAlignedLapStart(roughStart: number, positions: PositionSample[]) {
  const crossings: number[] = [];
  for (let index = 1; index < positions.length; index += 1) {
    const before = positions[index - 1];
    const after = positions[index];
    if (before.progress <= 0.9 || after.progress >= 0.1) continue;
    const span = after.progress + 1 - before.progress;
    const ratio = span > 0 ? (1 - before.progress) / span : 1;
    crossings.push(before.time + (after.time - before.time) * ratio);
  }
  const closest = crossings.reduce<number | undefined>(
    (current, crossing) => current === undefined || Math.abs(crossing - roughStart) < Math.abs(current - roughStart)
      ? crossing
      : current,
    undefined,
  );
  return closest !== undefined && Math.abs(closest - roughStart) <= 8_000 ? closest : roughStart;
}

function startLineCrossings(
  positions: PositionSample[],
  startPoint: { x: number; y: number },
  raceStart: number,
) {
  const threshold = 2_000;
  const candidates: Array<{ distance: number; time: number }> = [];
  let cluster: Array<{ distance: number; time: number }> = [];

  const flush = () => {
    if (!cluster.length) return;
    const closest = cluster.reduce((best, sample) => sample.distance < best.distance ? sample : best);
    const previous = candidates.at(-1);
    if (!previous || closest.time - previous.time >= 30_000) {
      candidates.push(closest);
    } else if (closest.distance < previous.distance) {
      candidates[candidates.length - 1] = closest;
    }
    cluster = [];
  };

  for (const sample of positions) {
    if (sample.time < raceStart + 30_000) continue;
    const distance = Math.hypot(sample.x - startPoint.x, sample.y - startPoint.y);
    if (distance <= threshold) {
      cluster.push({ distance, time: sample.time });
    } else {
      flush();
    }
  }
  flush();
  return candidates.map((candidate) => candidate.time);
}

const RACE_PROFILE_BINS = 120;

function raceSpeedProfile(samples: AccelerationSample[]) {
  if (!samples.length) return [];
  const profile: number[] = [];
  let sampleIndex = 0;
  for (let bin = 0; bin < RACE_PROFILE_BINS; bin += 1) {
    const target = bin / RACE_PROFILE_BINS;
    while (
      sampleIndex < samples.length - 1
      && samples[sampleIndex + 1].progress <= target
    ) {
      sampleIndex += 1;
    }
    const before = samples[sampleIndex];
    const after = samples[Math.min(samples.length - 1, sampleIndex + 1)];
    const span = after.progress - before.progress;
    const ratio = span > 0 ? Math.min(1, Math.max(0, (target - before.progress) / span)) : 0;
    profile.push(before.speed + (after.speed - before.speed) * ratio);
  }
  return profile;
}

function raceProfileError(
  samples: AccelerationSample[],
  referenceProfile: number[],
) {
  if (samples.length < 3 || referenceProfile.length !== RACE_PROFILE_BINS) {
    return Number.POSITIVE_INFINITY;
  }
  const profile = raceSpeedProfile(samples);
  if (profile.length !== RACE_PROFILE_BINS) return Number.POSITIVE_INFINITY;
  return referenceProfile.reduce(
    (sum, speed, index) => sum + Math.abs(speed - profile[index]),
    0,
  ) / RACE_PROFILE_BINS;
}

function positionAtTime(positions: PositionSample[], time: number): Pick<PositionSample, "progress" | "x" | "y"> | null {
  let low = 0;
  let high = positions.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (positions[middle].time < time) low = middle + 1;
    else high = middle;
  }
  const before = positions[low - 1];
  const after = positions[low];
  if (before && after && time >= before.time && time <= after.time && after.time - before.time <= 1_000) {
    const ratio = after.time > before.time ? (time - before.time) / (after.time - before.time) : 0;
    const afterProgress = before.progress > 0.9 && after.progress < 0.1
      ? after.progress + 1
      : after.progress;
    return {
      progress: (before.progress + (afterProgress - before.progress) * ratio) % 1,
      x: before.x + (after.x - before.x) * ratio,
      y: before.y + (after.y - before.y) * ratio,
    };
  }
  const closest = [before, after].filter(Boolean).reduce<PositionSample | undefined>(
    (current, sample) => !current || Math.abs(sample.time - time) < Math.abs(current.time - time) ? sample : current,
    undefined,
  );
  return closest && Math.abs(closest.time - time) <= 750
    ? { progress: closest.progress, x: closest.x, y: closest.y }
    : null;
}

export async function fetchHistoricalTelemetry(
  year: number,
  sessionKey: number,
  driverNumber: number,
  lapNumber: number,
) {
  const { meeting, session } = await resolveSession(year, sessionKey);
  const path = session.Path as string;
  const [timingStream, heartbeat, sessionStatusStream] = await Promise.all([
    fetchArchiveText(`${path}TimingData.jsonStream`),
    fetchArchiveText(`${path}Heartbeat.jsonStream`).catch(() => ""),
    fetchArchiveText(`${path}SessionStatus.jsonStream`).catch(() => ""),
  ]);
  const sessionStart = withOffset(session.StartDate, session.GmtOffset);
  const streamStart = parseStreamStart(heartbeat, sessionStart);
  const lap = parseTimingStream(
    timingStream,
    streamStart,
    /^(race|sprint)$/i.test(session.Name.trim()),
    parseRaceStart(sessionStatusStream, streamStart),
  ).find((candidate) =>
    candidate.driver_number === driverNumber && candidate.lap_number === lapNumber,
  );
  if (!lap) {
    throw new UpstreamError("Selected lap was not found in the Formula 1 archive", 404, "f1-archive");
  }

  const roughStart = new Date(lap.date_start).getTime();
  const roughEnd = roughStart + lap.lap_duration * 1_000;
  const [stream, positionStream, circuit] = await Promise.all([
    fetchArchiveText(`${path}CarData.z.jsonStream`),
    fetchArchiveText(`${path}Position.z.jsonStream`).catch(() => ""),
    fetchCircuit(String(meeting.Circuit.Key), String(year)).catch(() => null),
  ]);
  const positions = parsePositionSamples(
    positionStream,
    driverNumber,
    roughStart - 8_000,
    roughEnd + 8_000,
    circuit,
  );
  // TimingData timestamps represent message delivery, which can trail the car
  // by several seconds. Use them only to locate the nearest physical line crossing.
  const raceLike = /^(race|sprint)$/i.test(session.Name.trim());
  const lapStart = raceLike && lap.lap_number === 1
    ? roughStart
    : !lap.is_pit_in_lap && !lap.is_pit_out_lap
    ? positionAlignedLapStart(roughStart, positions)
    : roughStart;
  const lapEnd = lapStart + lap.lap_duration * 1_000;
  const samples: HistoricalCarData[] = [];

  for (const rawLine of stream.split("\n")) {
    const line = rawLine.trim();
    if (line.length <= 12) continue;
    let payload: string;
    try {
      payload = JSON.parse(line.slice(12));
    } catch {
      continue;
    }

    let frame: {
      Entries?: Array<{
        Utc: string;
        Cars?: Record<string, { Channels?: Record<string, number> }>;
      }>;
    };
    try {
      frame = JSON.parse(strFromU8(inflateSync(decodeBase64(payload))));
    } catch {
      continue;
    }

    for (const entry of frame.Entries ?? []) {
      const time = new Date(entry.Utc).getTime();
      if (time < lapStart || time > lapEnd) continue;
      const channels = entry.Cars?.[String(driverNumber)]?.Channels;
      if (!channels) continue;
      const position = positionAtTime(positions, time);
      samples.push({
        brake: Number(channels["5"] ?? 0),
        date: entry.Utc,
        driver_number: driverNumber,
        lap_elapsed: (time - lapStart) / 1_000,
        n_gear: Number(channels["3"] ?? 0),
        rpm: Number(channels["0"] ?? 0),
        speed: Number(channels["2"] ?? 0),
        throttle: Number(channels["4"] ?? 0),
        x: position?.x ?? null,
        y: position?.y ?? null,
      });
    }
  }

  if (!samples.length) {
    throw new UpstreamError("No telemetry samples were found for the selected lap", 404, "f1-archive");
  }
  return samples;
}

export async function fetchHistoricalAccelerationAnalysis(
  year: number,
  sessionKey: number,
  requestedSelections: HistoricalAccelerationSelection[] = [],
) {
  const [{ meeting, session }, sessionData] = await Promise.all([
    resolveSession(year, sessionKey),
    fetchHistoricalSessionData(year, sessionKey),
  ]);
  const path = session.Path as string;
  const selectedLaps: HistoricalLap[] = [];

  if (requestedSelections.length) {
    const seen = new Set<number>();
    for (const selection of requestedSelections) {
      if (seen.has(selection.driverNumber)) continue;
      const lap = sessionData.laps.find((candidate) =>
        candidate.driver_number === selection.driverNumber
        && candidate.lap_number === selection.lapNumber
      );
      if (lap) {
        selectedLaps.push(lap);
        seen.add(selection.driverNumber);
      }
    }
  } else {
    for (const driver of sessionData.drivers) {
      const candidates = sessionData.laps.filter((lap) =>
        lap.driver_number === driver.driver_number
        && !lap.is_pit_in_lap
        && !lap.is_pit_out_lap
        && lap.lap_duration > 0
      );
      const fastest = candidates.reduce<HistoricalLap | undefined>(
        (current, lap) => !current || lap.lap_duration < current.lap_duration ? lap : current,
        undefined,
      );
      if (fastest) selectedLaps.push(fastest);
    }
  }

  if (selectedLaps.length < 2) {
    throw new UpstreamError("At least two valid laps are required for acceleration analysis", 400, "f1-archive");
  }

  const [carStream, positionStream, circuit] = await Promise.all([
    fetchArchiveText(`${path}CarData.z.jsonStream`),
    fetchArchiveText(`${path}Position.z.jsonStream`),
    fetchCircuit(String(meeting.Circuit.Key), String(year)),
  ]);
  const geometry = circuitProgressGeometry(circuit);
  if (!geometry) {
    throw new UpstreamError("Circuit geometry is unavailable for acceleration analysis", 404, "f1-archive");
  }

  const roughRanges = new Map<number, { end: number; start: number }>();
  for (const lap of selectedLaps) {
    const start = new Date(lap.date_start).getTime();
    roughRanges.set(lap.driver_number, {
      end: start + lap.lap_duration * 1_000 + 8_000,
      start: start - 8_000,
    });
  }
  const positionByDriver = parsePositionSamplesForDrivers(positionStream, roughRanges, circuit);
  const windows = new Map<number, {
    end: number;
    lap: HistoricalLap;
    sampleStart: number;
    start: number;
  }>();
  for (const lap of selectedLaps) {
    const roughStart = new Date(lap.date_start).getTime();
    const positions = positionByDriver.get(lap.driver_number) ?? [];
    const raceLike = /^(race|sprint)$/i.test(session.Name.trim());
    const start = raceLike && lap.lap_number === 1
      ? roughStart
      : !lap.is_pit_in_lap && !lap.is_pit_out_lap
      ? positionAlignedLapStart(roughStart, positions)
      : roughStart;
    windows.set(lap.driver_number, {
      end: start + lap.lap_duration * 1_000,
      lap,
      sampleStart: raceLike && lap.lap_number === 1 ? start - 5_000 : start,
      start,
    });
  }

  const samplesByDriver = new Map<number, Array<AccelerationSample & { rawProgress: number }>>();
  for (const driverNumber of windows.keys()) samplesByDriver.set(driverNumber, []);
  for (const rawLine of carStream.split("\n")) {
    const line = rawLine.trim();
    if (line.length <= 12) continue;
    let payload: string;
    try {
      payload = JSON.parse(line.slice(12));
    } catch {
      continue;
    }
    let frame: {
      Entries?: Array<{
        Utc: string;
        Cars?: Record<string, { Channels?: Record<string, number> }>;
      }>;
    };
    try {
      frame = JSON.parse(strFromU8(inflateSync(decodeBase64(payload))));
    } catch {
      continue;
    }

    for (const entry of frame.Entries ?? []) {
      const time = new Date(entry.Utc).getTime();
      for (const [driverNumber, window] of windows) {
        if (time < window.sampleStart || time > window.end) continue;
        const channels = entry.Cars?.[String(driverNumber)]?.Channels;
        if (!channels) continue;
        const position = positionAtTime(positionByDriver.get(driverNumber) ?? [], time);
        const rawProgress = position?.progress ?? Number.NaN;
        samplesByDriver.get(driverNumber)?.push({
          brake: Number(channels["5"] ?? 0),
          elapsed: (time - window.start) / 1_000,
          gear: Number(channels["3"] ?? 0),
          progress: rawProgress,
          rawProgress,
          rpm: Number(channels["0"] ?? 0),
          speed: Number(channels["2"] ?? 0),
          throttle: Number(channels["4"] ?? 0),
        });
      }
    }
  }

  const lapInputs: AccelerationLapInput[] = selectedLaps.flatMap((lap) => {
    const rawSamples = samplesByDriver.get(lap.driver_number) ?? [];
    if (rawSamples.length < 3) return [];
    let previousRaw = rawSamples.find((sample) => Number.isFinite(sample.rawProgress))?.rawProgress ?? 0;
    const startingWrap = previousRaw > 0.9 ? 1 : 0;
    let wraps = 0;
    let previousProgress = 0;
    const samples = rawSamples.map(({ rawProgress, ...sample }) => {
      if (!Number.isFinite(rawProgress)) return { ...sample, progress: Number.NaN };
      if (previousRaw > 0.9 && rawProgress < 0.1) wraps += 1;
      const unwrapped = rawProgress + wraps - startingWrap;
      const progress = Math.min(1, Math.max(previousProgress, unwrapped));
      previousRaw = rawProgress;
      previousProgress = progress;
      return { ...sample, progress };
    });
    return [{
      driver_number: lap.driver_number,
      lap_duration: lap.lap_duration,
      lap_number: lap.lap_number,
      qualifying_part: lap.qualifying_part,
      samples,
      tyre_compound: lap.tyre_compound,
    }];
  });

  const circuitValue = circuit as {
    corners?: Array<{ length?: number; letter?: string; number?: number }>;
  };
  const corners: AccelerationCornerInput[] = (circuitValue.corners ?? []).flatMap((corner) => {
    const length = Number(corner.length);
    const number = Number(corner.number);
    if (!Number.isFinite(length) || !Number.isFinite(number)) return [];
    return [{
      letter: corner.letter,
      number,
      progress: Math.min(1, Math.max(0, length / geometry.length)),
    }];
  });
  const analysis = buildAccelerationAnalysis(lapInputs, corners);
  return {
    ...analysis,
    circuit_length_km: Number((circuit as { circuitLengthKm?: number }).circuitLengthKm) || geometry.length / 10_000,
    selected_driver_count: lapInputs.length,
  };
}

export async function fetchHistoricalRaceAcceleration(
  year: number,
  sessionKey: number,
  requestedDriverNumbers: number[] = [],
) {
  const [{ meeting, session }, sessionData] = await Promise.all([
    resolveSession(year, sessionKey),
    fetchHistoricalSessionData(year, sessionKey),
  ]);
  if (!/^(race|sprint)$/i.test(session.Name.trim())) {
    throw new UpstreamError(
      "Race evolution is available for completed Race and Sprint sessions",
      400,
      "f1-archive",
    );
  }

  const requested = new Set(requestedDriverNumbers);
  const driverNumbers = sessionData.drivers
    .map((driver) => driver.driver_number)
    .filter((driverNumber) => requested.size === 0 || requested.has(driverNumber));
  if (!driverNumbers.length) {
    throw new UpstreamError("No valid race drivers were selected", 400, "f1-archive");
  }
  const driverSet = new Set(driverNumbers);
  const raceLaps = sessionData.laps.filter((lap) =>
    driverSet.has(lap.driver_number)
    && lap.lap_number >= 1
    && lap.lap_duration > 0
  );
  if (!raceLaps.length) {
    throw new UpstreamError("No timed race laps were found", 404, "f1-archive");
  }

  const path = session.Path as string;
  const [carStream, positionStream, circuit, heartbeat, sessionStatusStream] = await Promise.all([
    fetchArchiveText(`${path}CarData.z.jsonStream`),
    fetchArchiveText(`${path}Position.z.jsonStream`),
    fetchCircuit(String(meeting.Circuit.Key), String(year)),
    fetchArchiveText(`${path}Heartbeat.jsonStream`).catch(() => ""),
    fetchArchiveText(`${path}SessionStatus.jsonStream`).catch(() => ""),
  ]);
  const geometry = circuitProgressGeometry(circuit);
  if (!geometry) {
    throw new UpstreamError("Circuit geometry is unavailable for race acceleration analysis", 404, "f1-archive");
  }
  const sessionStart = normalizeSession(year, meeting, session).date_start;
  const raceStart = parseRaceStart(sessionStatusStream, parseStreamStart(heartbeat, sessionStart));

  const lapsByDriver = new Map<number, HistoricalLap[]>();
  for (const lap of raceLaps) {
    const driverLaps = lapsByDriver.get(lap.driver_number) ?? [];
    driverLaps.push(lap);
    lapsByDriver.set(lap.driver_number, driverLaps);
  }
  const roughRanges = new Map<number, { end: number; start: number }>();
  for (const [driverNumber, driverLaps] of lapsByDriver) {
    driverLaps.sort((a, b) => a.lap_number - b.lap_number);
    const first = driverLaps[0];
    const last = driverLaps.at(-1)!;
    roughRanges.set(driverNumber, {
      end: new Date(last.date_start).getTime() + last.lap_duration * 1_000 + 15_000,
      start: (raceStart ?? new Date(first.date_start).getTime()) - 5_000,
    });
  }
  const positionByDriver = parsePositionSamplesForDrivers(positionStream, roughRanges, circuit);

  type RaceLapWindow = {
    end: number;
    lap: HistoricalLap;
    samples: AccelerationSample[];
    start: number;
  };
  const windowsByDriver = new Map<number, RaceLapWindow[]>();
  for (const [driverNumber, driverLaps] of lapsByDriver) {
    driverLaps.sort((a, b) => a.lap_number - b.lap_number);
    const positions = positionByDriver.get(driverNumber) ?? [];
    const crossings = raceStart
      ? startLineCrossings(positions, geometry.points[0], raceStart)
      : [];
    const calibrationOffsets = crossings.slice(0, 5).flatMap((crossing, index) => {
      const lap = driverLaps[index + 1];
      if (!lap) return [];
      const offset = crossing - new Date(lap.date_start).getTime();
      return Math.abs(offset) <= 10_000 ? [offset] : [];
    }).sort((a, b) => a - b);
    const timingOffset = calibrationOffsets.length >= 2
      ? calibrationOffsets[Math.floor(calibrationOffsets.length / 2)]
      : 0;
    const windows = driverLaps.map((lap) => {
      const start = lap.lap_number === 1 && raceStart
        ? raceStart
        : new Date(lap.date_start).getTime() + timingOffset;
      return {
        end: start + lap.lap_duration * 1_000,
        lap,
        samples: [],
        start,
      };
    });
    for (let index = 0; index < windows.length - 1; index += 1) {
      const nextStart = windows[index + 1].start;
      if (nextStart > windows[index].start) windows[index].end = nextStart;
    }
    windowsByDriver.set(driverNumber, windows);
  }

  const windowIndices = new Map<number, number>();
  for (const rawLine of carStream.split("\n")) {
    const line = rawLine.trim();
    if (line.length <= 12) continue;
    let payload: string;
    try {
      payload = JSON.parse(line.slice(12));
    } catch {
      continue;
    }
    let frame: {
      Entries?: Array<{
        Utc: string;
        Cars?: Record<string, { Channels?: Record<string, number> }>;
      }>;
    };
    try {
      frame = JSON.parse(strFromU8(inflateSync(decodeBase64(payload))));
    } catch {
      continue;
    }

    for (const entry of frame.Entries ?? []) {
      const time = new Date(entry.Utc).getTime();
      for (const [driverKey, car] of Object.entries(entry.Cars ?? {})) {
        const driverNumber = Number(driverKey);
        if (!driverSet.has(driverNumber)) continue;
        const windows = windowsByDriver.get(driverNumber) ?? [];
        let index = windowIndices.get(driverNumber) ?? 0;
        while (index < windows.length - 1 && time >= windows[index].end) index += 1;
        windowIndices.set(driverNumber, index);
        const window = windows[index];
        const channels = car.Channels;
        if (!window || !channels || time < window.start || time >= window.end) continue;
        window.samples.push({
          brake: Number(channels["5"] ?? 0),
          elapsed: (time - window.start) / 1_000,
          gear: Number(channels["3"] ?? 0),
          progress: Number.NaN,
          rpm: Number(channels["0"] ?? 0),
          speed: Number(channels["2"] ?? 0),
          throttle: Number(channels["4"] ?? 0),
        });
      }
    }
  }

  const lapInputs: RaceAccelerationLapInput[] = [];
  for (const windows of windowsByDriver.values()) {
    const prepared = windows.map((window) => {
      const ordered = [...window.samples].sort((a, b) => a.elapsed - b.elapsed);
      const cumulativeDistance = ordered.map(() => 0);
      for (let index = 1; index < ordered.length; index += 1) {
        const elapsed = ordered[index].elapsed - ordered[index - 1].elapsed;
        const averageSpeed = (ordered[index - 1].speed + ordered[index].speed) / 2;
        const distance = elapsed > 0 && Number.isFinite(averageSpeed)
          ? averageSpeed * elapsed / 3.6
          : 0;
        cumulativeDistance[index] = cumulativeDistance[index - 1] + Math.max(0, distance);
      }
      const lapDistance = cumulativeDistance.at(-1) ?? 0;
      const samples = ordered.map((sample, index) => ({
        ...sample,
        progress: lapDistance > 0 ? cumulativeDistance[index] / lapDistance : Number.NaN,
      }));
      return { samples, window };
    });
    const reference = prepared.find(({ samples, window }) =>
      window.lap.lap_number > 1
      && !window.lap.is_neutralised
      && !window.lap.is_pit_in_lap
      && !window.lap.is_pit_out_lap
      && samples.length >= 200
    );
    const referenceProfile = reference ? raceSpeedProfile(reference.samples) : [];

    for (const { samples, window } of prepared) {
      const profileIsMisaligned = Boolean(
        reference
        && window !== reference.window
        && !window.lap.is_neutralised
        && !window.lap.is_pit_in_lap
        && !window.lap.is_pit_out_lap
        && raceProfileError(samples, referenceProfile) > 35
      );
      const validatedSamples = profileIsMisaligned
        ? samples.map((sample) => {
            const profileIndex = Math.min(
              RACE_PROFILE_BINS - 1,
              Math.max(0, Math.round(sample.progress * (RACE_PROFILE_BINS - 1))),
            );
            return {
              ...sample,
              integrity_valid: Math.abs(sample.speed - referenceProfile[profileIndex]) <= 45,
            };
          })
        : samples;
      lapInputs.push({
        driver_number: window.lap.driver_number,
        is_neutralised: window.lap.is_neutralised,
        is_pit_in_lap: window.lap.is_pit_in_lap,
        is_pit_out_lap: window.lap.is_pit_out_lap,
        lap_number: window.lap.lap_number,
        samples: validatedSamples,
        tyre_compound: window.lap.tyre_compound,
      });
    }
  }

  const circuitValue = circuit as {
    corners?: Array<{ length?: number; letter?: string; number?: number }>;
  };
  const corners: AccelerationCornerInput[] = (circuitValue.corners ?? []).flatMap((corner) => {
    const length = Number(corner.length);
    const number = Number(corner.number);
    if (!Number.isFinite(length) || !Number.isFinite(number)) return [];
    return [{
      letter: corner.letter,
      number,
      progress: Math.min(1, Math.max(0, length / geometry.length)),
    }];
  });
  const analysis = buildRaceAccelerationAnalysis(lapInputs, corners);
  return {
    ...analysis,
    circuit_length_km: Number((circuit as { circuitLengthKm?: number }).circuitLengthKm) || geometry.length / 10_000,
    selected_driver_count: analysis.drivers.length,
    timed_lap_count: lapInputs.length,
  };
}
