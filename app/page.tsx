import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Pole Position F1 — Data Foundation",
  description: "Live, stateless Formula 1 data foundation powered by OpenF1 and Jolpica.",
};

const endpoints = [
  {
    source: "OpenF1",
    path: "/api/openf1/sessions?session_key=latest",
    purpose: "Current session metadata",
  },
  {
    source: "OpenF1",
    path: "/api/openf1/drivers?session_key=latest",
    purpose: "Drivers and teams",
  },
  {
    source: "OpenF1",
    path: "/api/openf1/position?session_key=latest",
    purpose: "Live running order",
  },
  {
    source: "OpenF1",
    path: "/api/openf1/car_data?session_key=latest&driver_number=4",
    purpose: "Car telemetry",
  },
  {
    source: "Jolpica",
    path: "/api/jolpica/current/driverstandings.json",
    purpose: "Championship standings",
  },
];

export default function Home() {
  return (
    <main>
      <section className="hero" aria-labelledby="page-title">
        <p className="eyebrow">Pole Position F1</p>
        <h1 id="page-title">Data foundation ready.</h1>
        <p className="lede">
          A stateless, server-side gateway for live telemetry, timing, sessions,
          schedules, results, and standings. Dashboard views will be added only
          after you define them.
        </p>
        <div className="principles" aria-label="Architecture principles">
          <span>Live upstream data</span>
          <span>No local storage</span>
          <span>No database</span>
          <span>No response cache</span>
        </div>
      </section>

      <section className="endpoint-section" aria-labelledby="endpoints-title">
        <div className="section-heading">
          <p className="eyebrow">Available now</p>
          <h2 id="endpoints-title">Data endpoints</h2>
        </div>
        <div className="endpoint-list">
          {endpoints.map((endpoint) => (
            <a className="endpoint" href={endpoint.path} key={endpoint.path}>
              <span className="source">{endpoint.source}</span>
              <code>{endpoint.path}</code>
              <span className="purpose">{endpoint.purpose}</span>
            </a>
          ))}
        </div>
      </section>
    </main>
  );
}
