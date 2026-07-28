import {
  fetchHistoricalSessionData,
  fetchHistoricalSessions,
  fetchHistoricalTelemetry,
} from "../../../lib/f1-archive";
import { gatewayError, gatewayResponse, UpstreamError } from "../../../lib/f1-gateway";

export const dynamic = "force-dynamic";

function integer(params: URLSearchParams, name: string) {
  const value = Number(params.get(name));
  if (!Number.isInteger(value)) {
    throw new UpstreamError(`Invalid ${name}`, 400, "f1-archive");
  }
  return value;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ resource: string }> },
) {
  try {
    const { resource } = await context.params;
    const search = new URL(request.url).searchParams;
    const year = integer(search, "year");

    if (resource === "sessions") {
      return gatewayResponse(await fetchHistoricalSessions(year), "f1-archive");
    }
    if (resource === "session") {
      return gatewayResponse(
        await fetchHistoricalSessionData(year, integer(search, "session_key")),
        "f1-archive",
      );
    }
    if (resource === "telemetry") {
      return gatewayResponse(
        await fetchHistoricalTelemetry(
          year,
          integer(search, "session_key"),
          integer(search, "driver_number"),
          integer(search, "lap_number"),
        ),
        "f1-archive",
      );
    }
    throw new UpstreamError("Unsupported Formula 1 archive resource", 404, "f1-archive");
  } catch (error) {
    return gatewayError(error);
  }
}
