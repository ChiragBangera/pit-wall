import {
  fetchHistoricalAccelerationAnalysis,
  fetchHistoricalRaceAcceleration,
  fetchHistoricalSessionData,
  fetchHistoricalSessions,
  fetchHistoricalTelemetry,
  type HistoricalAccelerationSelection,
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

function accelerationSelections(params: URLSearchParams) {
  const encoded = params.get("drivers");
  if (!encoded) return [];
  const selections: HistoricalAccelerationSelection[] = [];
  for (const token of encoded.split(",")) {
    const [driver, lap] = token.split(":").map(Number);
    if (!Number.isInteger(driver) || !Number.isInteger(lap)) {
      throw new UpstreamError("Invalid acceleration driver selection", 400, "f1-archive");
    }
    selections.push({ driverNumber: driver, lapNumber: lap });
  }
  return selections.slice(0, 22);
}

function driverNumbers(params: URLSearchParams) {
  const encoded = params.get("driver_numbers");
  if (!encoded) return [];
  const numbers = encoded.split(",").map(Number);
  if (numbers.some((number) => !Number.isInteger(number))) {
    throw new UpstreamError("Invalid race acceleration driver selection", 400, "f1-archive");
  }
  return [...new Set(numbers)].slice(0, 22);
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
    if (resource === "acceleration") {
      return gatewayResponse(
        await fetchHistoricalAccelerationAnalysis(
          year,
          integer(search, "session_key"),
          accelerationSelections(search),
        ),
        "f1-archive",
      );
    }
    if (resource === "race-acceleration") {
      return gatewayResponse(
        await fetchHistoricalRaceAcceleration(
          year,
          integer(search, "session_key"),
          driverNumbers(search),
        ),
        "f1-archive",
      );
    }
    throw new UpstreamError("Unsupported Formula 1 archive resource", 404, "f1-archive");
  } catch (error) {
    return gatewayError(error);
  }
}
