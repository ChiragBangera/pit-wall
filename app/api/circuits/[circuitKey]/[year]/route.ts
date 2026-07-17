import {
  fetchCircuit,
  gatewayError,
  gatewayResponse,
} from "../../../../lib/f1-gateway";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ circuitKey: string; year: string }> },
) {
  try {
    const { circuitKey, year } = await context.params;
    const data = await fetchCircuit(circuitKey, year);
    return gatewayResponse(data, "multiviewer");
  } catch (error) {
    return gatewayError(error);
  }
}
