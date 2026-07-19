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

function parseTimingStream(text: string, sessionStart: string) {
  const startTime = new Date(sessionStart).getTime();
  const laps = new Map<string, HistoricalLap>();
  const driverStates = new Map<number, {
    inPit: boolean;
    lastFinishTime?: number;
    numberOfLaps: number;
    pitOutLap?: number;
    pitOutTime?: number;
  }>();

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
    state: {
      lastFinishTime?: number;
      pitOutLap?: number;
      pitOutTime?: number;
    };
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

    laps.set(`${driverNumber}:${lapNumber}`, {
      date_start: new Date(start).toISOString(),
      driver_number: driverNumber,
      is_pit_in_lap: isPitInLap,
      is_pit_out_lap: isPitOutLap,
      lap_duration: (finishTime - start) / 1_000,
      lap_number: lapNumber,
      tyre_compound: null,
    });
    state.lastFinishTime = finishTime;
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
      const state = driverStates.get(driverNumber) ?? { inPit: true, numberOfLaps: 0 };
      driverStates.set(driverNumber, state);
      if (timing.InPit !== undefined) state.inPit = timing.InPit;
      const numberOfLaps = Number(timing.NumberOfLaps);
      const finishTime = startTime + elapsedMilliseconds(line.slice(0, 12));
      const duration = lapSeconds(timing.LastLapTime?.Value);

      if (timing.PitOut && Number.isFinite(numberOfLaps)) {
        state.pitOutLap = numberOfLaps;
        state.pitOutTime = finishTime;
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

  return [...laps.values()].sort((a, b) =>
    a.driver_number - b.driver_number || a.lap_number - b.lap_number,
  );
}

function parseTyreCompounds(text: string, sessionStart: string) {
  const startTime = new Date(sessionStart).getTime();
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

    const time = startTime + elapsedMilliseconds(line.slice(0, 12));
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

export async function fetchHistoricalSessionData(year: number, sessionKey: number) {
  const { meeting, session } = await resolveSession(year, sessionKey);
  const path = session.Path as string;
  const [driverList, timingStream, tyreStream] = await Promise.all([
    fetchArchiveJson<Record<string, DriverRecord>>(`${path}DriverList.json`),
    fetchArchiveText(`${path}TimingData.jsonStream`),
    fetchArchiveText(`${path}TimingAppData.jsonStream`).catch(() => ""),
  ]);
  const drivers = Object.values(driverList).map((driver) => ({
    driver_number: Number(driver.RacingNumber),
    full_name: driver.FullName,
    name_acronym: driver.Tla,
    team_colour: driver.TeamColour ?? null,
    team_name: driver.TeamName,
  } satisfies HistoricalDriver));
  const sessionStart = normalizeSession(year, meeting, session).date_start;
  const tyreEvents = parseTyreCompounds(tyreStream, sessionStart);
  const laps = parseTimingStream(timingStream, sessionStart).map((lap) => {
    const finishTime = new Date(lap.date_start).getTime() + lap.lap_duration * 1_000;
    const compound = tyreEvents.get(lap.driver_number)
      ?.filter((event) => event.time <= finishTime)
      .at(-1)?.compound ?? null;
    return { ...lap, tyre_compound: compound };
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
  const timingStream = await fetchArchiveText(`${path}TimingData.jsonStream`);
  const sessionStart = withOffset(session.StartDate, session.GmtOffset);
  const lap = parseTimingStream(timingStream, sessionStart).find((candidate) =>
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
