import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

async function render(path = "/") {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker.fetch(
    new Request(`http://localhost${path}`, { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("server-renders the telemetry comparison view", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);
  const html = await response.text();
  assert.match(html, /Throttle &amp; braking/);
  assert.match(html, /Driver inputs/);
  assert.match(html, /Drivers and laps/);
  assert.match(html, /Race pace/);
  assert.match(html, /Lap time by lap number/);
  assert.match(html, /Acceleration/);
  assert.match(html, /Speed bands and corner exits/);
  assert.match(html, /Social image/);
  assert.match(html, /1600 × 900/);
  assert.match(html, /Finalised timing archive/);
  assert.match(html, /Loading official timing data/);
  assert.match(html, /first request can take up to 30 seconds/i);
  assert.match(html, /Season/);
  assert.match(html, /Formula 1 timing archive/);
  assert.match(html, /Actual tyre-stint feed/);
  assert.match(html, /projected from official car-position coordinates/);
  assert.match(html, /physical start\/finish crossing/);
  assert.match(html, /Average throttle is distance-weighted/);
  assert.match(html, /Full-lap chart metric/);
  assert.match(html, /Selected-lap sectors/);
  assert.match(html, /Official timing splits/);
  assert.match(html, /Who wins the lap/);
  assert.match(html, /Scroll the table to inspect each turn/);
  assert.match(html, /kilometre axis uses the published circuit length/);
  assert.match(html, /No stored data/);
  assert.doesNotMatch(html, /codex-preview|react-loading-skeleton/);
});

test("acceleration analysis exposes all-lap scopes and validated speed bands", async () => {
  const source = await readFile(
    new URL("../app/acceleration-analysis-view.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /All fastest laps/);
  assert.match(source, /Selected laps/);
  assert.match(source, /0–100/);
  assert.match(source, /100–200/);
  assert.match(source, /200–300/);
  assert.match(source, /complete, uninterrupted/);
  assert.match(source, /Flying laps do not start from standstill/);
  assert.match(source, /Limited speed-channel coverage/);
  assert.match(source, /Missing drivers are not estimated or filled in/);
  assert.match(source, /FastF1 and OpenF1 expose the same public feed/);
  assert.match(source, /AccelerationComparisonTable/);
  assert.match(source, />Table<\/button>/);
  assert.match(source, />Bars<\/button>/);
  assert.match(source, /AccelerationBarChart/);
});

test("race acceleration preserves all laps and separates observed change from tyre claims", async () => {
  const source = await readFile(
    new URL("../app/race-acceleration-view.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /Every official timed lap remains in the timeline/);
  assert.match(source, /Exit acceleration/);
  assert.match(source, /Time to 100/);
  assert.match(source, /Tyre-run change/);
  assert.match(source, /APEX ABOVE 100 KPH/);
  assert.match(source, /Pit and neutralised laps are flagged and kept visible/);
  assert.match(source, /Points are never joined across missing telemetry/);
  assert.match(source, /not a tyre-only claim/);
  assert.match(source, /RaceAccelerationMatrix/);
  assert.match(source, />Lap matrix<\/button>/);
  assert.match(source, />Trend chart<\/button>/);
  assert.match(source, /RaceAccelerationChart/);
  assert.match(source, /Every race-lap column is retained/);
  assert.match(source, /NO TIMED LAP/);
});

test("repository includes a one-command first run", async () => {
  const packageJson = JSON.parse(await readFile(
    new URL("../package.json", import.meta.url),
    "utf8",
  ));
  const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");
  assert.equal(packageJson.scripts.setup, "npm install && npm run dev");
  assert.match(readme, /npm run setup/);
  assert.match(readme, /No database, API account, or environment file is\s+required/);
});

test("race pace defaults to the complete lap timeline", async () => {
  const source = await readFile(
    new URL("../app/telemetry-comparison.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /useState<RacePaceFilter>\("all"\)/);
  assert.match(source, />All laps<\/button>/);
  assert.match(source, />Pace laps<\/button>/);
});
