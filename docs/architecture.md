# Architecture decisions

Status: accepted, rebuild of the original "Pole Position F1" project.

## Context

The first version was a Next-on-Vite app deployed as a Cloudflare Worker. An audit found structural problems rather than cosmetic ones:

- Every request re-downloaded and re-parsed 7 to 23 MB of timing streams; nothing was cached, so comparing two laps pulled about 46 MB.
- Lap windows were reconstructed from when timing messages were *delivered* and patched with cross-correlation heuristics; nothing was checked against official times.
- Several data paths returned nothing without any sign (OpenF1 calls with a `limit` parameter returned 404 and were swallowed; Jolpica's season endpoint has no results) and some analytics were wrong (mixed units in weights, misaligned chart series).
- Eighteen of the thirty-three archive feeds were ignored. No chart answered "how did this driver gain time".

The user is one person who wants depth of analysis on their own machine, not a public service.

## Decisions

**1. Local only, single user.** No deployment target. This allows a disk cache and heavy precompute, which is what makes real analysis possible.

**2. A Python engine on FastF1, TypeScript only for the interface.** FastF1 already handles session loading, schedule, laps, weather, race control and track status for 2026 (release 3.8.3), and has years of handling for the problems the first version tripped over. We read `car_data` and `pos_data` directly and do our own merge, because FastF1's own lap telemetry helpers integrate and resample in ways its documentation warns against. Feeds FastF1 does not expose (official pit stops, overtakes) are read from the same timing archive and stored unchanged. Results and standings come from Jolpica.

**3. Precompute, then serve.** `sync` ingests and derives a session once; the API only slices stored files (Parquet tables plus JSON). No database: the data is write-once and read in whole pieces.

**4. The API server never imports FastF1.** Ingest is a command-line job, one session at a time, because FastF1's cache is a single-writer store and parsing blocks the interpreter. The server reads files and caches them by modification time, so a fresh `sync` is picked up without a restart.

**5. Verified alignment.** One reference line per circuit, projection of positions onto it, laps cut at the physical line, then each lap pinned to official sector and lap times. Every lap carries a quality verdict, and unverified laps stay out of comparisons. See [metrics.md](metrics.md).

**6. The same cuts for every lap.** The circuit is divided into corner windows and straights found from the median of many verified laps. Identical boundaries make times comparable between drivers and let them add up exactly.

**7. Say what the data cannot show.** Sampling is coarse, brake is on/off, and 2026 has no DRS/ERS channel. Tie bands are measured, narratives are withheld when laps are not like for like, inferred quantities are labelled, and the assumed fuel effect is stated and varied.

**8. Web app: a Vite single-page app.** React 19, TypeScript in strict mode, React Router (the URL is the state, so back and forward work), TanStack Query (cache, de-duplication, cancellation), ECharts for charts, hand-written SVG for circuit maps, Tailwind 4 with design tokens. Each view is loaded on demand so the charting library only loads on chart pages. The original Next-on-Vite layer (`vinext`) is dropped.

## Data flow

```text
sources                  ingest                 derive                       serve            web
-------                  ------                 ------                       -----            ---
timing archive feeds ─►  data/raw-feeds    ─┐
FastF1 session load  ─►  data/fastf1-cache ─┼─► align ─► data/derived/YEAR/Rnn/SESSION/
Jolpica results      ─►  data/raw-feeds    ─┘    │        meta.json  laps.parquet  samples.parquet
                                                 │        corners.parquet  lapstats.parquet  race.json
                                                 └─► data/derived/YEAR/Rnn/circuit.json   (windows, profile)
                                                     data/derived/YEAR/season.json
                                                                            FastAPI /api/*  ─►  React views
```

## Artifacts

| File | Contents |
|---|---|
| `YEAR/schedule.json` | Calendar and sessions |
| `YEAR/season.json` | Results, standings, qualifying gaps, race pace per round |
| `YEAR/Rnn/circuit.json` | Corner windows, sector lines, median speed/gear/brake/throttle around the lap (shared by all sessions of the weekend) |
| `…/SESSION/meta.json` | Drivers, teams, colours, circuit outline and corners, weather, track status, race control, quality report, measured noise floor |
| `…/SESSION/laps.parquet` | Every lap with quality verdict and eligibility flags |
| `…/SESSION/samples.parquet` | Aligned telemetry samples (distance, raw elapsed time, speed, throttle, brake, gear, rpm, x, y) |
| `…/SESSION/corners.parquet` | Per lap, per window metrics |
| `…/SESSION/lapstats.parquet` | Per lap time-spent shares, gear use, acceleration by speed |
| `…/SESSION/race.json` | Laps, stints, pit stops, neutralisations, overtakes, tyre wear, race pace |

The pipeline version is recorded; bumping it means `sync` or `derive` again. Raw feeds are immutable so re-deriving never re-downloads them.

## API

```text
GET /api/schedule/{year}                          calendar and which sessions are prepared
GET /api/sessions/{year}/{round}/{session}        drivers, circuit, weather, quality
GET /api/sessions/{year}/{round}/{session}/laps   lap table (columnar)
GET /api/duel/{year}/{round}?laps=Q:RUS:25,R:VER:10   aligned comparison, gap, analysis (2 to 4 laps, any sessions)
GET /api/cars/{year}/{round}/{session}?basis=best|median
GET /api/race/{year}/{round}/{session}
GET /api/track/{year}/{round}?session=Q
GET /api/circuit/{year}/{round}                   corner windows
GET /api/season/{year}
GET /api/health
```

The server binds to 127.0.0.1 only, and answers only requests whose Host header is `localhost` or `127.0.0.1`
(a web page that re-points its own hostname at this machine gets a 400). Lap references are validated with a
strict pattern; files are only ever served from the build folder. Comparing laps from sessions that were aligned
to different reference lines is refused with a 409 that names the session to sync again.

## Consequences

- Accurate, fast, explainable comparisons, at the price of a one-off `sync` per session (tens of seconds and about 75 MB of cache each).
- A Python and a Node toolchain. `npm run setup`, `dev`, `test` hide this.
- Everything is tied to what the public feed carries. When it changes (as it did for 2026), the derivation needs to follow; raw feeds are kept so nothing has to be downloaded again.
- Single user and no authentication by design. Do not expose the port to a network.
