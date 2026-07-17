const DEFAULT_TIMEOUT_MS = 10_000;

export const OPENF1_RESOURCES = new Set([
  "car_data",
  "championship_drivers",
  "championship_teams",
  "drivers",
  "intervals",
  "laps",
  "location",
  "meetings",
  "overtakes",
  "pit",
  "position",
  "race_control",
  "sessions",
  "session_result",
  "starting_grid",
  "stints",
  "team_radio",
  "weather",
]);

const OPENF1_BASE_URL = process.env.OPENF1_BASE_URL ?? "https://api.openf1.org/v1";
const JOLPICA_BASE_URL = process.env.JOLPICA_BASE_URL ?? "https://api.jolpi.ca/ergast/f1";
const MULTIVIEWER_BASE_URL =
  process.env.MULTIVIEWER_BASE_URL ?? "https://api.multiviewer.app/api/v1";

type DataSource = "openf1" | "jolpica" | "multiviewer";

export class UpstreamError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly source: DataSource,
  ) {
    super(message);
  }
}

function createUpstreamUrl(base: string, path: string, searchParams: URLSearchParams) {
  const url = new URL(`${base.replace(/\/$/, "")}/${path}`);
  searchParams.forEach((value, key) => url.searchParams.append(key, value));
  return url;
}

async function fetchJson(source: DataSource, url: URL) {
  const response = await fetch(url, {
    cache: "no-store",
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new UpstreamError(
      `${source} returned ${response.status}`,
      response.status,
      source,
    );
  }

  return response.json();
}

export function fetchOpenF1(resource: string, searchParams: URLSearchParams) {
  if (!OPENF1_RESOURCES.has(resource)) {
    throw new UpstreamError("Unsupported OpenF1 resource", 404, "openf1");
  }

  return fetchJson("openf1", createUpstreamUrl(OPENF1_BASE_URL, resource, searchParams));
}

export function fetchJolpica(path: string[], searchParams: URLSearchParams) {
  const safeSegments = path.filter((segment) => /^[a-zA-Z0-9._-]+$/.test(segment));
  if (safeSegments.length !== path.length || safeSegments.length === 0) {
    throw new UpstreamError("Invalid Jolpica path", 400, "jolpica");
  }

  return fetchJson(
    "jolpica",
    createUpstreamUrl(JOLPICA_BASE_URL, safeSegments.join("/"), searchParams),
  );
}

export function fetchCircuit(circuitKey: string, year: string) {
  if (!/^\d+$/.test(circuitKey) || !/^20\d{2}$/.test(year)) {
    throw new UpstreamError("Invalid circuit request", 400, "multiviewer");
  }

  return fetchJson(
    "multiviewer",
    createUpstreamUrl(MULTIVIEWER_BASE_URL, `circuits/${circuitKey}/${year}`, new URLSearchParams()),
  );
}

export function gatewayResponse(data: unknown, source: DataSource) {
  return Response.json(
    {
      source,
      fetchedAt: new Date().toISOString(),
      data,
    },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        Pragma: "no-cache",
      },
    },
  );
}

export function gatewayError(error: unknown) {
  if (error instanceof UpstreamError) {
    return Response.json(
      { error: error.message, source: error.source },
      { status: error.status, headers: { "Cache-Control": "no-store" } },
    );
  }

  const timedOut = error instanceof DOMException && error.name === "TimeoutError";
  return Response.json(
    { error: timedOut ? "Upstream request timed out" : "Upstream request failed" },
    { status: 502, headers: { "Cache-Control": "no-store" } },
  );
}
