# Pole Position F1

A stateless Formula 1 telemetry and timing dashboard. The first view compares
two drivers' throttle and braking inputs turn by turn.

## Data sources

- OpenF1 for live and historical telemetry, timing, sessions, weather, race
  control, and radio when available.
- Jolpica F1 for schedules, results, standings, and long-term historical data.
- MultiViewer circuit metadata for dynamic turn markers.

All upstream requests run server-side with caching disabled. The project does
not use a database, filesystem persistence, cookies, `localStorage`, or
`sessionStorage`.

## Run

```bash
npm install
npm run dev
```

Open <http://localhost:3000>.

## Gateway endpoints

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
OPENF1_BASE_URL=https://api.openf1.org/v1
JOLPICA_BASE_URL=https://api.jolpi.ca/ergast/f1
MULTIVIEWER_BASE_URL=https://api.multiviewer.app/api/v1
```
