import { inflateSync, strFromU8 } from "fflate";
import { UpstreamError } from "./f1-gateway";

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
  n_gear: number;
  rpm: number;
  speed: number;
  throttle: number;
};

function archiveUrl(path: string) {
  return new URL(`${ARCHIVE_BASE_URL.replace(/\/$/, "")}/${path.replace(/^\//, "")}`);
}

async function fetchArchiveText(path: string) {
  const response = await fetch(archiveUrl(path), {
    cache: "no-store",
    headers: { accept: "application/json, text/plain, */*" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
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

function parseTimingStream(text: string, streamStart: number) {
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
      ? state.sectors.reduce<number>((sum, sector) => sum + sector, 0)
      : null;
    const sectorsMatchLap = sectorSum !== null && Math.abs(sectorSum - lapDuration) < 0.05;

    laps.set(`${driverNumber}:${lapNumber}`, {
      date_start: new Date(start).toISOString(),
      driver_number: driverNumber,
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
          state.pitInLap = state.numberOfLaps;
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
        state.pitOutLap = numberOfLaps;
        state.pitOutTime = finishTime;
        state.sectors = [null, null, null];
      }

      if (Number.isFinite(numberOfLaps)) {
        state.numberOfLaps = numberOfLaps;
        if (numberOfLaps >= 2 && (!timing.PitOut || duration > 0)) {
          addLap({
            driverNumber,
            duration,
            finishTime,
            lapNumber: numberOfLaps - 1,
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

export async function fetchHistoricalSessionData(year: number, sessionKey: number) {
  const { meeting, session } = await resolveSession(year, sessionKey);
  const path = session.Path as string;
  const [driverList, timingStream, tyreStream, heartbeat, sessionData] = await Promise.all([
    fetchArchiveJson<Record<string, DriverRecord>>(`${path}DriverList.json`),
    fetchArchiveText(`${path}TimingData.jsonStream`),
    fetchArchiveText(`${path}TimingAppData.jsonStream`).catch(() => ""),
    fetchArchiveText(`${path}Heartbeat.jsonStream`).catch(() => ""),
    fetchArchiveText(`${path}SessionData.jsonStream`).catch(() => ""),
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
  const laps = parseTimingStream(timingStream, streamStart).map((lap) => {
    const finishTime = new Date(lap.date_start).getTime() + lap.lap_duration * 1_000;
    const compound = tyreEvents.get(lap.driver_number)
      ?.filter((event) => event.time <= finishTime)
      .at(-1)?.compound ?? null;
    const qualifyingPart = qualifyingParts.filter((event) => event.time <= finishTime).at(-1)?.part ?? null;
    return { ...lap, qualifying_part: qualifyingPart, tyre_compound: compound };
  });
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

export async function fetchHistoricalTelemetry(
  year: number,
  sessionKey: number,
  driverNumber: number,
  lapNumber: number,
) {
  const { session } = await resolveSession(year, sessionKey);
  const path = session.Path as string;
  const [timingStream, heartbeat] = await Promise.all([
    fetchArchiveText(`${path}TimingData.jsonStream`),
    fetchArchiveText(`${path}Heartbeat.jsonStream`).catch(() => ""),
  ]);
  const sessionStart = withOffset(session.StartDate, session.GmtOffset);
  const streamStart = parseStreamStart(heartbeat, sessionStart);
  const lap = parseTimingStream(timingStream, streamStart).find((candidate) =>
    candidate.driver_number === driverNumber && candidate.lap_number === lapNumber,
  );
  if (!lap) {
    throw new UpstreamError("Selected lap was not found in the Formula 1 archive", 404, "f1-archive");
  }

  const lapStart = new Date(lap.date_start).getTime();
  const lapEnd = lapStart + lap.lap_duration * 1_000;
  const stream = await fetchArchiveText(`${path}CarData.z.jsonStream`);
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
      samples.push({
        brake: Number(channels["5"] ?? 0),
        date: entry.Utc,
        driver_number: driverNumber,
        n_gear: Number(channels["3"] ?? 0),
        rpm: Number(channels["0"] ?? 0),
        speed: Number(channels["2"] ?? 0),
        throttle: Number(channels["4"] ?? 0),
      });
    }
  }

  if (!samples.length) {
    throw new UpstreamError("No telemetry samples were found for the selected lap", 404, "f1-archive");
  }
  return samples;
}
