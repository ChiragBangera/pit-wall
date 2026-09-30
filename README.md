# Pit Wall

A personal Formula 1 workbench that runs on your own machine. It downloads the public timing and
telemetry for every session, checks it against the official lap and sector times, and lets you
see which car is quick where, how two drivers differ corner by corner, how a race unfolded and
what a circuit demands.

It is built for one person who wants to understand the cars, teams, drivers and tracks, not to
publish anything. Every number on screen has a written definition, and anything the data cannot
support is labelled rather than filled in (see [docs/metrics.md](docs/metrics.md)).

## The views

| View | The question it answers |
|---|---|
| **Debrief** (home) | What stood out last weekend? A handful of computed facts, each linking to the chart behind it, plus the classification. |
| **Race story** | How did the race play out? Pace ranking, tyre strategy, lap chart, gap to the leader, lap times by tyre, tyre wear with its uncertainty, pit stops, overtakes. |
| **Cars** | Why is a car quick or slow? Each team's gap to the fastest car split into straights, slow, medium and fast corners; straight-line speed; corner speed; full-throttle acceleration by speed; grip against drag; time spent on throttle, off it and braking. |
| **Compare laps** | Where does one lap beat another, and how? Speed, time gap, throttle, brake and gear on one distance axis, a track map coloured by who was quicker, and a corner table with brake point, minimum speed and throttle pick-up. Laps can come from different sessions. |
| **Track** | What does this circuit ask of a car? An anatomy map coloured by speed, gear, braking or throttle, typical numbers for every corner, and the stretches that separate the teams. |
| **Season** | Who is getting quicker? Standings, points through the season, qualifying gap and race-pace trend by team, teammate head to head. |

Press **Command K** anywhere to jump to a view, race or session.

## Quick start

Requirements: [Node.js](https://nodejs.org/) 22 or newer and [uv](https://docs.astral.sh/uv/)
(it installs the pinned Python 3.12 for you).

```bash
npm run setup                 # install web and engine dependencies, once
npm run sync -- 15            # download and analyse round 15 (every session held that weekend)
npm run season                # build the season summary (standings, qualifying gaps, pace)
npm run dev                   # open http://localhost:5273
```

`sync` needs the network the first time a session is prepared: about 75 MB and 15 to 40 seconds
per session. After that everything is read from disk. To prepare the whole season, run `sync` for
each round (`for r in $(seq 1 15); do npm run sync -- $r; done`); a full 2026 season is about
5 GB of cache and 250 MB of derived data.

For everyday use without the dev servers: `npm run build` once, then `npm start` and open
http://localhost:8742.

## Commands

```text
npm run setup            Install dependencies (Node and Python)
npm run dev              Engine API on :8742 and web app on :5273, both reloading on change
npm run build            Type-check and build the web app
npm start                Serve the built app and the API on http://127.0.0.1:8742
npm run sync -- ROUND    Download and analyse a round   (--sessions Q,R to pick sessions, --year to change season)
npm run derive           Rebuild corner windows and metrics from sessions already prepared (no download)
npm run season           Rebuild the season summary from Jolpica and prepared sessions
npm run verify -- ROUND SESSION   Print the data-quality report for one session
npm test                 Engine tests (pytest) and web tests (vitest)
npm run lint             ruff and eslint
npm run typecheck        TypeScript
```

Environment variables (all optional): `F1_DATA_DIR` (default `./data`), `F1_PORT` (default 8742),
`F1_ARCHIVE_BASE_URL`.

`sync` and `derive` exit with an error when a session or round fails, so they can be scripted.
Jolpica answers are kept for a day and then asked for again (results are revised after a race); a copy
fetched three weeks after a race is final. If Jolpica cannot be reached, what was fetched before is used.

## How it works

```text
F1 live-timing archive ──┐
FastF1 (laps, weather)   ├─► ingest ─► align to the track ─► derive ─► data/derived ─► API ─► web
Jolpica (results)        ┘   (cached)   (verified)           (per session, per round)
```

1. **Ingest.** FastF1 loads each session; feeds it does not expose (official pit stops, overtakes)
   are read straight from the timing archive and kept on disk unchanged.
2. **Align.** Car telemetry and GPS position arrive on slightly different clocks with timestamp
   jitter of about a tenth of a second. Positions are projected onto one reference line per circuit,
   laps are cut at the physical start/finish line, and each lap is pinned to its official sector and
   lap times. Every lap gets a quality verdict; laps that cannot be verified stay out of comparisons.
3. **Derive.** The circuit is cut into the same stretches (straights and corner windows) for every lap, so
   stretch times add up exactly to lap time. Metrics, comparisons and team aggregates are computed once and stored.
4. **Serve.** A small read-only API slices the stored artifacts. The web app never touches the upstream feeds.

Why local: real telemetry analysis needs tens of megabytes per session and a few seconds of
compute, which fits a disk cache on your machine and not a request-per-click web service.

## Reading the numbers honestly

- Car telemetry is sampled about 3.7 times a second (roughly 22 m between samples at 300 km/h), speed is
  whole km/h and the brake is on or off. So brake points are good to about 15 m on a single lap, braking
  deceleration is an average over the zone, and time differences under about 0.03 s per 100 m are shown as ties.
- In 2026 the public feed carries no DRS, ERS or active-aero channel. "Off throttle" is mostly energy
  harvesting, and gaps on straights can be energy management rather than power or drag.
- Some sessions have incomplete position data. Those laps are flagged and left out of comparisons, never filled in.
- Race tyre wear needs an assumed fuel effect (0.045 s per lap, shown and varied by half in both directions).

## Project layout

```text
engine/   Python: ingest, alignment, derivations, API (FastF1, pandas, FastAPI). Tests in engine/tests.
web/      Vite, React, TypeScript, ECharts. Tests beside the code (*.test.ts).
data/     Everything downloaded or derived (git-ignored): raw-feeds/, fastf1-cache/, derived/
docs/     architecture.md (decisions), metrics.md (definitions and validation), design.md
```

The cache under `data/fastf1-cache` can be deleted once sessions are derived; the derived data does
not depend on it, but re-deriving a session from scratch would download it again.

## Troubleshooting

- *"This session has not been prepared yet"* – run `npm run sync -- ROUND`.
- *A session shows few laps or "unverified"* – the archive had gaps (for example Monaco 2026 has partial position data). The quality badge on each lap says how well it matched official times.
- *Port in use* – set `F1_PORT` (engine) and `PORT` (web dev server).
- *Sync failed midway* – it is safe to run again. Files are written whole and renamed into place, so an interrupted run never leaves a half-written one; finished sessions are overwritten, not duplicated.
- *"Sessions Q and R were aligned to different reference lines"* – the circuit line was rebuilt between two syncs of the same weekend. Run `npm run sync -- ROUND` for the session it names.

## Disclaimer

Pit Wall is an independent hobby project. It is not affiliated with Formula 1, the FIA, any team or any
data provider. Formula 1, team, driver and circuit names belong to their owners. Data comes from the
public live-timing archive, FastF1 and Jolpica and is used for personal analysis.
