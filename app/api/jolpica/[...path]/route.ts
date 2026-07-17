import {
  fetchJolpica,
  gatewayError,
  gatewayResponse,
} from "../../../lib/f1-gateway";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ path: string[] }> },
) {
  try {
    const { path } = await context.params;
    const data = await fetchJolpica(path, new URL(request.url).searchParams);
    return gatewayResponse(data, "jolpica");
  } catch (error) {
    return gatewayError(error);
  }
}
