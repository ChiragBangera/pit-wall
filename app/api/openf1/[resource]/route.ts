import {
  fetchOpenF1,
  gatewayError,
  gatewayResponse,
} from "../../../lib/f1-gateway";

export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  context: { params: Promise<{ resource: string }> },
) {
  try {
    const { resource } = await context.params;
    const data = await fetchOpenF1(resource, new URL(request.url).searchParams);
    return gatewayResponse(data, "openf1");
  } catch (error) {
    return gatewayError(error);
  }
}
