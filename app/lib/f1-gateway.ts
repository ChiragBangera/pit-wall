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
const OPENF1_TOKEN_URL = process.env.OPENF1_TOKEN_URL ?? "https://api.openf1.org/token";
const JOLPICA_BASE_URL = process.env.JOLPICA_BASE_URL ?? "https://api.jolpi.ca/ergast/f1";
const F1API_BASE_URL = process.env.F1API_BASE_URL ?? "https://f1api.dev/api";
const MULTIVIEWER_BASE_URL =
  process.env.MULTIVIEWER_BASE_URL ?? "https://api.multiviewer.app/api/v1";

type DataSource = "openf1" | "jolpica" | "multiviewer" | "f1-archive" | "f1api";

type OpenF1Token = {
  value: string;
  expiresAt: number;
};

let openF1Token: OpenF1Token | null = null;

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

async function fetchJson(source: DataSource, url: URL, headers?: HeadersInit) {
  const response = await fetch(url, {
    cache: "no-store",
    headers: { accept: "application/json", ...headers },
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  if (!response.ok) {
    if (source === "openf1" && response.status === 401 && !headers) {
      throw new UpstreamError(
        "OpenF1 temporarily locks historical data while a live F1 session is running. Access resumes after the session, or server-side OpenF1 credentials can unlock it now",
        503,
        source,
      );
    }

    throw new UpstreamError(
      `${source} returned ${response.status}`,
      response.status,
      source,
    );
  }

  return response.json();
}

async function getOpenF1AccessToken() {
  const username = process.env.OPENF1_USERNAME;
  const password = process.env.OPENF1_PASSWORD;

  if (!username && !password) return null;
  if (!username || !password) {
    throw new UpstreamError(
      "OpenF1 credentials are only partially configured",
      500,
      "openf1",
    );
  }

  if (openF1Token && openF1Token.expiresAt > Date.now() + 60_000) {
    return openF1Token.value;
  }

  const body = new URLSearchParams({ username, password });
  const response = await fetch(OPENF1_TOKEN_URL, {
    method: "POST",
    cache: "no-store",
    headers: {
      accept: "application/json",
      "content-type": "application/x-www-form-urlencoded",
    },
    body,
    signal: AbortSignal.timeout(DEFAULT_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new UpstreamError("OpenF1 authentication failed", 502, "openf1");
  }

  const payload = (await response.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!payload.access_token) {
    throw new UpstreamError("OpenF1 authentication returned no token", 502, "openf1");
  }

  openF1Token = {
    value: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in ?? 3_600) * 1_000,
  };
  return openF1Token.value;
}

export async function fetchOpenF1(resource: string, searchParams: URLSearchParams) {
  if (!OPENF1_RESOURCES.has(resource)) {
    throw new UpstreamError("Unsupported OpenF1 resource", 404, "openf1");
  }

  const token = await getOpenF1AccessToken();
  return fetchJson(
    "openf1",
    createUpstreamUrl(OPENF1_BASE_URL, resource, searchParams),
    token ? { Authorization: `Bearer ${token}` } : undefined,
  );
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

function comparableCircuitName(value: string) {
  return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");
}

export async function fetchCircuit(circuitKey: string, year: string) {
  if (!/^\d+$/.test(circuitKey) || !/^20\d{2}$/.test(year)) {
    throw new UpstreamError("Invalid circuit request", 400, "multiviewer");
  }

  const circuit = await fetchJson(
    "multiviewer",
    createUpstreamUrl(MULTIVIEWER_BASE_URL, `circuits/${circuitKey}/${year}`, new URLSearchParams()),
  ) as { circuitName?: string; location?: string; [key: string]: unknown };

  try {
    const catalogue = await fetchJson(
      "f1api",
      createUpstreamUrl(F1API_BASE_URL, "circuits", new URLSearchParams()),
    ) as { circuits?: Array<{ circuitLength?: number; circuitName?: string; city?: string }> };
    const circuitName = comparableCircuitName(circuit.circuitName ?? "");
    const location = comparableCircuitName(circuit.location ?? "");
    const match = catalogue.circuits?.find((candidate) => {
      const candidateName = comparableCircuitName(candidate.circuitName ?? "");
      const candidateCity = comparableCircuitName(candidate.city ?? "");
      return Boolean(
        (circuitName && candidateName && (candidateName.includes(circuitName) || circuitName.includes(candidateName)))
        || (location && candidateCity && location === candidateCity),
      );
    });
    if (match?.circuitLength && match.circuitLength > 0) {
      return { ...circuit, circuitLengthKm: match.circuitLength / 1_000 };
    }
  } catch { /* Fall back to the measured circuit geometry. */ }

  return circuit;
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
