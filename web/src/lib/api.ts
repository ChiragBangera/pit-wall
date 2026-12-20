import { engineRequest } from "./desktop";
import { queryOptions } from "@tanstack/react-query";
import type {
  Archive,
  TurnMetrics,
  CarsResponse,
  DuelResponse,
  LapRow,
  LapsResponse,
  RaceResponse,
  ScheduleEvent,
  SessionCode,
  SeasonResponse,
  SessionMeta,
  TrackResponse,
} from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await engineRequest(path, { signal });
  if (!response.ok) {
    let detail = response.statusText;
    try {
      const body = (await response.json()) as { detail?: string };
      if (body.detail) detail = body.detail;
    } catch {
      /* body was not JSON */
    }
    throw new ApiError(detail, response.status);
  }
  return (await response.json()) as T;
}

export const archiveQuery = queryOptions({
  queryKey: ["archive"],
  queryFn: ({ signal }) => getJson<Archive>("/api/archive", signal),
  refetchInterval: 5000,
});

export const scheduleQuery = (year: number) =>
  queryOptions({
    queryKey: ["schedule", year],
    queryFn: ({ signal }) => getJson<{ year: number; events: ScheduleEvent[] }>(`/api/schedule/${year}`, signal),
    staleTime: 5000,
    refetchInterval: 15000,
  });

export const sessionMetaQuery = (year: number, round: number, code: SessionCode) =>
  queryOptions({
    queryKey: ["session", year, round, code],
    queryFn: ({ signal }) => getJson<SessionMeta>(`/api/sessions/${year}/${round}/${code}`, signal),
    staleTime: Infinity,
  });

export const sessionLapsQuery = (year: number, round: number, code: SessionCode) =>
  queryOptions({
    queryKey: ["laps", year, round, code],
    queryFn: async ({ signal }) =>
      rowsFromColumns(await getJson<LapsResponse>(`/api/sessions/${year}/${round}/${code}/laps`, signal)),
    staleTime: Infinity,
  });

export const duelQuery = (year: number, round: number, laps: string[]) =>
  queryOptions({
    queryKey: ["duel", year, round, laps],
    queryFn: ({ signal }) =>
      getJson<DuelResponse>(`/api/duel/${year}/${round}?laps=${encodeURIComponent(laps.join(","))}`, signal),
    staleTime: Infinity,
    enabled: laps.length >= 2,
  });

/** Laps arrive column-wise (compact); the UI works with rows. */
export function rowsFromColumns(response: LapsResponse): LapRow[] {
  const { columns, count } = response;
  const rows: LapRow[] = [];
  for (let i = 0; i < count; i++) {
    const pick = (name: string) => columns[name]?.[i] ?? null;
    rows.push({
      driver: pick("driver") as string,
      lap: pick("lap") as number,
      team: pick("team") as string,
      compound: pick("compound") as string | null,
      tyre_life: pick("tyre_life") as number | null,
      lap_time: pick("lap_time") as number | null,
      quality: pick("quality") as string,
      timing_valid: Boolean(pick("timing_valid") ?? pick("comparable")),
      comparable: Boolean(pick("comparable")),
      clean: Boolean(pick("clean")),
      pit_in: Boolean(pick("pit_in")),
      pit_out: Boolean(pick("pit_out")),
      track_status: (pick("track_status") as string) ?? "",
    });
  }
  return rows;
}

export const carsQuery = (year: number, round: number, code: SessionCode, basis: "best" | "median" | null) =>
  queryOptions({
    queryKey: ["cars", year, round, code, basis],
    queryFn: ({ signal }) =>
      getJson<CarsResponse>(`/api/cars/${year}/${round}/${code}${basis ? `?basis=${basis}` : ""}`, signal),
    staleTime: Infinity,
  });

export const raceQuery = (year: number, round: number, code: SessionCode) =>
  queryOptions({
    queryKey: ["race", year, round, code],
    queryFn: ({ signal }) => getJson<RaceResponse>(`/api/race/${year}/${round}/${code}`, signal),
    staleTime: Infinity,
  });

export const trackQuery = (year: number, round: number, session: SessionCode | null) =>
  queryOptions({
    queryKey: ["track", year, round, session],
    queryFn: ({ signal }) =>
      getJson<TrackResponse>(`/api/track/${year}/${round}${session ? `?session=${session}` : ""}`, signal),
    staleTime: Infinity,
  });

export const seasonQuery = (year: number) =>
  queryOptions({
    queryKey: ["season", year],
    queryFn: ({ signal }) => getJson<SeasonResponse>(`/api/season/${year}`, signal),
    staleTime: 5000,
    refetchInterval: 15000,
  });

type RankedTurn = {
  name: string;
  s: number;
  start: number;
  end: number;
  drivers: (TurnMetrics & { driver: string; team: string; lap: number; count: number })[];
};
export const fieldQuery = (year: number, round: number, code: SessionCode, basis: "best" | "pace") =>
  queryOptions({
    queryKey: ["field", year, round, code, basis],
    queryFn: ({ signal }) =>
      getJson<{ turns: RankedTurn[]; noise: number }>(
        `/api/turns/${year}/${round}/${code}?basis=${basis}`,
        signal,
      ),
    staleTime: Infinity,
  });
