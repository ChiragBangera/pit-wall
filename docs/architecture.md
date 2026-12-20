# Architecture

Pit Wall runs on one machine. A FastAPI server reads the local archive and serves the React interface. A separate worker prepares historical sessions in the background. Neither opening a chart nor moving the cursor downloads a telemetry feed.

## Scheduling

The scheduler in `refresh.py` discovers years from the archive and the UTC clock. It checks this year and next year, and retains the prior season through the winter handover. The home page selects the most recent prepared session by scheduled start time. An upcoming event can be selected before it has telemetry.

Calendar refreshes normally run every six hours, standings every three hours and after each race ingestion. Jobs run one at a time in a subprocess with a 20 minute timeout. Failures have a 30 minute retry delay. The local Mac uses a file lock for manual and background jobs. Individual files are written beside their destination and atomically renamed. Readers cache tables by modification time. A complete telemetry session requires metadata, lap and sample tables, window summaries and a circuit. Races and sprints also require the race report. A timing-only archive is labelled separately.

The selected session stays fixed when new data arrives. The browser polls the queue and calendar, and refreshes weekend queries when the list of prepared sessions changes. The only write request from the interface asks the local worker to prioritise a session already eligible for ingestion.

## Data sources

1. OpenF1 meetings and sessions supply the historical IDs and calendar. Cancelled weekends and tests are excluded. The calendar guard keeps cached weekends from being assigned to a different circuit after an incomplete response.
2. OpenF1 car and position samples download in driver batches. An adapter converts lap, stint, flag, weather, pit and result rows to the inputs used by the engine. FastF1 supplies circuit metadata and an alternative archive path. The source is recorded per session.
3. Jolpica provides results and points. If the service is unavailable the engine keeps the cached results. Unpublished results remain pending.
4. The engine projects positions onto one reference line, cuts laps at physical crossings and checks elapsed times against timing records. Car signals are screened independently. The additional screening applies to earlier archives on read.
5. The engine builds shared circuit windows from representative laps. The API computes numbered-turn comparisons and rankings from the same aligned samples. The browser draws linked SVG traces and maps, with ECharts for the longer reports.

See [metrics.md](metrics.md) for the definitions and uncertainty limits.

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

The pipeline version is recorded in the metadata. Rebuilding corner windows with `derive` uses existing samples. A full resync can contact the source again.

## API

```text
GET /api/archive                                  years, latest, pending, active and failed jobs
POST /api/archive/{year}/{round}/{session}         prioritise a completed session
GET /api/turns/{year}/{round}/{session}?basis=best|pace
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
strict pattern. Static files come from the build folder. Comparing laps from sessions that were aligned
to different reference lines is refused with a 409 that names the session to sync again.
