import type { Metadata } from "next";
import { TelemetryComparison } from "./telemetry-comparison";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Throttle & Braking Comparison",
  description: "Compare Formula 1 driver inputs turn by turn using live upstream telemetry.",
};

export default function Home() {
  return <TelemetryComparison />;
}
