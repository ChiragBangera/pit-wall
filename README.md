# Pole Position F1

A stateless, open-source Formula 1 telemetry and timing dashboard for comparing
drivers, laps, acceleration, race pace, braking, and corner performance.

## Quick start

Requirements: [Node.js 22](https://nodejs.org/) or newer and npm.

```bash
git clone <your-public-repository-url>
cd pole-position-f1
npm run setup
```

`npm run setup` installs the locked dependencies and starts the dashboard.
Open <http://localhost:3000>. No database, API account, or environment file is
required for historical analysis.

For normal development after the first run:

```bash
npm run dev
```

## What it does

The first view overlays
two to four drivers' throttle and braking inputs turn by turn. Each driver can
use a specific lap or their fastest valid lap of the session, with the actual
tyre compound shown alongside the selection.

The acceleration view compares every driver's fastest session lap or the exact
laps selected by the user. It ranks complete 0–100, 100–200, and 200–300 km/h
speed-band crossings and compares corner-exit acceleration using the band
completed by the most drivers. Results are sorted with leader gaps and team
colours. Flying laps correctly show no 0–100 result; select a race-start lap to
measure a standing start.

The race-pace view plots every timed lap for the selected drivers with lap
number on the x-axis and official lap duration on the y-axis. Shared hover
tooltips report every available driver in `m:ss.SSS` format with tyre, phase,
and lap-status context. All-laps mode is the default and shows the complete
official timeline, with neutralised and pit-cycle laps highlighted. The
optional pace-laps mode removes official yellow, safety-car, VSC, pit, and
tyre-change boundary laps while retaining gaps in each trace.

Every complete comparison can be exported as a branded 1600×900 PNG for social
media. The generated card includes the active chart, session context, selected
drivers and laps, team colours, timing source, and dashboard URL without
uploading or storing the image.

Historical comparison is available for every finalized Formula 1 timing
session from 2023 onward. Season, session, drivers, lap modes, and laps are
encoded in the URL so a comparison can be refreshed or shared without saving
it locally. Shared URLs preserve their explicit lap choices on first load;
changing the season or session keeps available selected drivers and resets each
one to their fastest valid lap in the new session. The selected analysis view
and race-pace filter are encoded in the URL as well.

Telemetry is aligned by projecting the official car-position coordinates onto
the same circuit polyline that supplies the turn markers. Physical
start/finish-line crossings set the lap boundaries, avoiding the variable
delivery delay in timing messages. Qualifying laps retain their Q1, Q2, or Q3
phase.

Each selected lap also reports distance-weighted average throttle input and the
percentage of lap distance for which the broadcast brake channel is active.
The full-lap chart can switch in place between the throttle/brake input overlay
and broadcast speed in km/h; the selected metric is encoded in the URL.
All visible drivers are resampled onto a shared 0.1% distance grid so a hover
tooltip reports every comparison series at the same point on the lap.
Official S1, S2, and S3 timing splits are shown for each selected lap with
best-sector deltas, and the S1/S2 and S2/S3 boundaries are marked on the chart.
The corner contest ranks latest braking by the smallest estimated distance
before the shared turn marker, using the midpoint between the brake channel's
last OFF and first ON sample. Every numbered turn reconciles to an outright
win, a near-equal tie, or a neutral no-common-onset outcome. The detailed
four-driver table remains visible in a keyboard-accessible scroll region. A
reusable circuit map applies the circuit provider's display rotation and colors
equal-distance segments by the driver carrying more speed at that physical
position. Named corners are included when an authoritative circuit-specific
name set is available. Driver accents use official team colors, with dashed
traces distinguishing selected teammates.
The chart presents published circuit distance in kilometres, with measured
circuit geometry as a fallback when published length metadata is unavailable.

## Data sources

- Formula 1's finalized live-timing archive for historical session discovery,
  drivers, laps, tyre compounds, and car telemetry. Completed weekend sessions
  remain selectable while another session is live.
- OpenF1 for additional live and historical timing, weather, race control, and
  radio when available.
- Jolpica F1 for schedules, results, standings, and long-term historical data.
- Formula 1's position channel for physical lap boundaries and track position.
- MultiViewer circuit metadata for the circuit polyline and dynamic turn markers.
- F1 API circuit metadata for published lap lengths.

All upstream requests run server-side. Finalized archive files may use a short
edge cache to avoid repeatedly downloading the same immutable timing stream;
the browser never stores telemetry. The project does
not use a database, filesystem persistence, cookies, `localStorage`, or
`sessionStorage`.

## Accuracy and source limitations

- Speed-band times are interpolated estimates between adjacent Formula 1
  broadcast speed samples, not ECU-grade measurements.
- Only complete uninterrupted crossings are ranked. Explicit braking,
  impossible speed changes, long timing gaps, and frozen speed channels reject
  the affected event.
- Formula 1 occasionally marks pedal channels as unavailable with a sentinel
  value. Acceleration analysis continues to use an otherwise valid monotonic
  speed trace, but never invents pedal values.
- Some race sessions have incomplete broadcast speed coverage. The dashboard
  shows the number of comparable drivers and recommends qualifying when a
  full-field comparison is not supportable.
- Corner comparisons additionally require valid official car-position
  coordinates and circuit geometry.

## Commands

```text
npm run setup   Install dependencies and start the local app
npm run dev     Start the development server
npm run build   Create the Cloudflare-compatible production build
npm test        Build and run the project checks
npm run lint    Run ESLint
```

## Gateway endpoints

The historical comparison uses:

```text
/api/f1-archive/sessions?year=2026
/api/f1-archive/session?year=2026&session_key=11327
/api/f1-archive/telemetry?year=2026&session_key=11327&driver_number=3&lap_number=9
/api/f1-archive/acceleration?year=2026&session_key=11330
```

OpenF1 resources are available at:

```text
/api/openf1/{resource}?{OpenF1 query parameters}
```

Example:

```text
/api/openf1/car_data?session_key=latest&driver_number=4
```

Jolpica routes are available at:

```text
/api/jolpica/{Jolpica path}
```

Example:

```text
/api/jolpica/current/driverstandings.json
```

Responses use a consistent envelope:

```json
{
  "source": "openf1",
  "fetchedAt": "2026-07-17T00:00:00.000Z",
  "data": []
}
```

Optional environment variables:

```text
F1_ARCHIVE_BASE_URL=https://livetiming.formula1.com/static
OPENF1_BASE_URL=https://api.openf1.org/v1
OPENF1_TOKEN_URL=https://api.openf1.org/token
OPENF1_USERNAME=
OPENF1_PASSWORD=
JOLPICA_BASE_URL=https://api.jolpi.ca/ergast/f1
MULTIVIEWER_BASE_URL=https://api.multiviewer.app/api/v1
```

OpenF1 normally provides historical data from 2023 onward without
authentication. During a live F1 session it temporarily restricts all API
access, including past sessions. `OPENF1_USERNAME` and `OPENF1_PASSWORD` are
optional server-only secrets for uninterrupted access; the gateway exchanges
them for a short-lived token held only in process memory. No token or telemetry
is persisted.

## Disclaimer

Pole Position F1 is an independent, unofficial hobby project and is not
affiliated with Formula 1, the FIA, any team, or any data provider. Formula 1,
F1, team names, driver names, circuit names, and related marks belong to their
respective owners.
