import type { Metadata } from "next";
import { TelemetryComparison } from "./telemetry-comparison";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "F1 Acceleration, Telemetry & Race Pace",
  description: "Compare Formula 1 acceleration bands, telemetry, corner performance, and lap-by-lap race pace.",
};

export default function Home() {
  return <TelemetryComparison />;
}
