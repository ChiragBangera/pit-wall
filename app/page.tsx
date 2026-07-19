import type { Metadata } from "next";
import { TelemetryComparison } from "./telemetry-comparison";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Throttle & Braking Comparison",
  description: "Compare up to four Formula 1 drivers turn by turn with lap and tyre context.",
};

export default function Home() {
  return <TelemetryComparison />;
}
