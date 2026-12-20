# Measurement definitions and limits

The estimates below describe the public timing samples used for validation. Resolution varies with speed and feed quality.

- Car telemetry arrives about every 0.27 s (3.7 Hz). At 300 km/h that is roughly 22 m between samples.
- Speed is a whole number of km/h. Throttle is 0 to 100 %. **Brake is on or off**, with no pressure.
- Timestamps in the telemetry and position streams jitter by about 0.05 s per sample, and are
  correlated over a few samples, so the telemetry clock on its own is only good to about ±0.1 s per lap.
- Official lap times and sector times are exact to the millisecond. They are the ground truth.
- **2026 has no DRS, ERS or active-aero channel** in the public feed (the DRS column is all zeros).

## Alignment (what makes the rest possible)

| Step | What is done | Check |
|---|---|---|
| Reference line | One racing line per circuit from the median of the ten quickest laps, as a smoothed loop at 0.5 m spacing. `s = 0` is the start/finish line. Laps at the same circuit share it. | The loop must not fold on itself (chord/arc ≥ 0.2 over 40 m). A padded start once folded it and inflated the lap by 37 m; a test guards this. |
| Projection | Each position sample is placed on the line with a forward-windowed search, so it stays on the right road where the track passes close to itself. | Synthetic figure-of-eight and stadium tests. |
| Clock offset | Car and position clocks are aligned per driver by correlating speed from each. Typically −0.05 s. | Recovered in unit tests to within 0.06 s. |
| Lap cut | Laps are cut where the driver physically crosses the line, not where a timing message was delivered. | Compared with official lap time. |
| Anchoring | Time along the lap is smoothed (35 m Gaussian) and then shifted, spread evenly in distance, so elapsed time at the start, both sector lines and the finish equals the official cumulative sector times. | Gap at the flag equals the official lap-time difference (tested, exact). |

**Lap quality.** The largest amount, in seconds, that a sector had to be corrected to match the official time.
`good` ≤ 0.15 s, `ok` ≤ 0.30 s, `poor` above that (kept, but excluded from comparisons), `unverified` when official times are missing.
A lap is *comparable* when it is a verified flying lap (accurate, not an in/out lap, not deleted, quality good or ok, no position hole over 2 s).
A *clean* lap is green throughout. Car pace and turn medians require both clean and comparable laps.

The timing screen is separate from a second check of the car channels. The engine excludes a trace when the integrated speed disagrees with position distance by more than 8%, speed and RPM stop updating together for more than 2 s, or throttle is missing for more than 2 s. These conservative screening thresholds are engineering choices. A good clock alone cannot verify the signals. If fewer than two traces survive, the interface lists the best eligible times without a trace comparison.

## Time and position

| Metric | Definition | Resolution | Trust |
|---|---|---|---|
| Lap, sector, stint time | Official | exact | High |
| Gap at the flag between two laps | Difference of official lap times | exact | High |
| Time gap along the lap | Anchored elapsed-time difference at each 5 m | about ±0.03 s away from the anchors | Good; shown smoothed |
| Stretch time | Time between two fixed distances | about ±0.02 s (1 σ) per stretch | Good |
| Tie band | 90th percentile of the change in a 100 m stretch time when the same lap is rebuilt from two interleaved halves of its samples, about 0.025 s. Measured per session and stored. | | Used to decide "tie" |
| Category threshold | The tie band times the square root of the number of windows in a stretch type (noise adds up across separate windows) | | Used in headlines and bars |
| Repeat-lap variation | Spread of a stretch time between consecutive laps of one driver on one tyre. Includes real driving differences, so it is an upper bound on noise. About 0.08 s at the 90th percentile in the race. | | Context only |

## Numbered turns and the field ranking

**Telemetry** and **Drivers by turn** measure the same distance interval for everyone, including flat bends. Each zone starts up to 180 m before the published marker and ends up to 150 m after it. Adjacent zones stop at the midpoint between markers. Start and finish also bound the intervals. These local zones can leave gaps on straights. If markers are missing, the engine labels the detected bends separately.

- **Turn time** is the difference of anchored elapsed times at the boundaries. Entry ends at the marker, exit starts there. This marker need not be the driver's slowest point. The first lap leads when the second lap’s elapsed time minus the first lap’s elapsed time is positive.
- **Brake before turn** measures the first brake-off to brake-on transition inside the approach, in metres before the marker. A smaller distance is later. Already braking at the boundary does not establish an onset.
- **Mean throttle** integrates throttle percentage over time and divides by time in the zone. **Full after** measures distance to the first sample with at least 98% throttle and brake off after the marker. Zero means the driver already met that threshold at the marker.
- **Exit acceleration** uses `(v_end² − v_start²) / (2 × 100 m)` with speed in m/s, over the first 100 m after the marker. Shorter exits remain blank. The trace centres this 100 m interval at the cursor and includes deceleration. Throttle percentage measures pedal demand. It cannot be converted directly into a percentage of available acceleration.
- **Ranking** uses each driver’s quickest comparable lap, or the median for each metric over clean comparable laps within 3% of that driver’s best clean comparable lap. Medians need at least five valid values. Links open the actual lap closest to median turn time. Single-lap pedal differences under 15 m and minimum speed differences under 3 km/h are treated cautiously. The displayed time tie band has a 0.030 s minimum.

## Development

Each session’s benchmark is the fastest comparable lap matching the selected compound and flag filters. Driver gap in percent is `100 × (driver best / field best − 1)`. Team gap is the arithmetic mean of both driver gaps. The teammate split is the slower best time minus the quicker one in seconds. A changing mean is reported in percentage points. The team statistic requires two drivers.

## Whole-lap corner windows

The circuit is cut at distances found from the median of many verified laps: each corner window runs from where most laps start braking
to where most reach full throttle; everything else is a straight. The same boundaries apply to every lap, so window times add up to the lap time exactly (tested).
Corner classes (slow, medium, fast) are terciles of the circuit's own median apex speeds, not fixed speeds.

| Metric | Definition | Resolution | Trust |
|---|---|---|---|
| Minimum speed | Lowest speed in the window | ±3 km/h | Good |
| Brake point | Distance before the slowest point where the brake first came on | about ±11 to 22 m on one lap; 15 m (above 200 km/h) or 8 m below is treated as a tie | Medians over 5+ laps; single lap is indicative |
| Braking time / length | Time and distance with the brake on | ±0.25 s | Good, but the brake signal misses light trail braking, so braking shares are biased low |
| Average braking deceleration | (speed at brake-on − speed at release) ÷ braking time, only if braking lasted ≥ 0.6 s | roughly ±1.5 m/s² | **Zone average only. Peak deceleration is never reported; the data cannot show it.** |
| Throttle on / full throttle | Distance from the slowest point to first 10 % / 98 % throttle (negative: already on it before the apex) | about ±20 m | Medians; a 15 m difference counts as a tie |
| Lift | Time with throttle closed and no brake. Energy harvesting cannot be identified from this signal alone. | ±0.25 s | Good |
| Straight speed loss before braking | Peak speed on the straight minus speed when braking starts | ±3 km/h | A signature of running out of electrical deployment or lifting |
| Time spent (full / part / off throttle / braking) | Share of lap time (and distance) in each state | ±1 to 2 % | Good |
| Gear at apex, gear changes | From the gear channel | exact | High |

## Comparisons and explanations

- **What differed** lists a measured difference only when it exceeds its resolution above.
  The written sentence ("X gains 0.11 s through T4: brakes 9 m later, ...") is shown only when the two laps are like for like:
  same tyre compound, tyre age within six laps, same flag conditions, same session. Otherwise the measured differences are listed and the narrative is withheld.
  All wording is written from the gainer's point of view and pinned by unit tests.
- **Gap by kind of stretch** sums window times by type (straights, slow, medium, fast corners). The two laps' totals equal their official times.
- **Car comparison basis.** *Fastest lap*: each team is its quicker driver's fastest verified lap (one driver's mistake is not the car).
  *Clean-lap pace*: a team's drivers' representative laps (clean laps within 3 % of the driver's best), with per-window medians, so the split reconciles exactly.

## Acceleration at full throttle

`a = Δ(v²/2) ÷ Δs` over ±50 m, counted only where throttle stayed at 98 % or more and the brake stayed off across the whole 100 m,
then the median within each speed band (60–100, 100–150, 150–200, 200–250, 250–300, 300+ km/h). Energy change over distance is used
because acceleration from consecutive whole-km/h samples would be useless; over 100 m it is good to about 0.1 m/s².
It is an **indicator**: slipstream, wind, the slope of the road and the car's electrical deployment at that moment all move it. Bands without
enough full-throttle running show no data. A test recovers a known constant acceleration.

## Race analysis

| Metric | Definition | Notes |
|---|---|---|
| Gap to leader | Session time a car completed lap n minus the time the first car did | Shared lap axis for every driver |
| Stints | Source stint number and tyre age at start | Tyre life can include laps from earlier sessions |
| Pit-lane time | OpenF1 lane duration when provided, or the difference between FastF1 pit-entry and pit-exit timestamps | Agrees with the official feed to 0.06 s on average (max 0.17 s) on the 18 stops the feed published |
| Stationary time | Official feed | Published for only some stops; otherwise blank |
| Neutralisations | Track-status changes (SC, VSC, red) mapped to laps by the leader's lap times | |
| Overtakes | Counts in the official overtake feed | Unavailable for OpenF1 sessions. The app does not infer passes from position changes. |
| Tyre wear (s per lap) | Theil–Sen slope of lap time against tyre age on clean green laps (≥ 8 laps spanning ≥ 6), with a 90 % interval, **plus an assumed fuel effect of 0.045 s per lap** | Fuel burn and tyre age rise together, so they cannot be separated from lap times alone. The raw slope is shown too; the assumption is varied by ±50 % in the data. Stints shorter than 12 clean laps, or with a wide interval, are flagged low confidence. Wet races are withheld. |
| Race pace | Median clean lap, every lap moved to the fuel load of half race distance using the same assumption | One reference lap for everybody, so it does not matter how many laps it took a driver to get a clean one (a per-driver reference shifted drivers by up to 0.2 s). Only the gaps between drivers mean anything, not the absolute time. |

## Original alignment validation against official data (2026 Azerbaijan Grand Prix)

| Check | Result |
|---|---|
| Pole lap | Pipeline 1:42.526, official Q3 1:42.526 |
| Gap between two laps at the flag | Equals the official lap-time difference exactly (tested) |
| Window times against lap time | Sum exactly (max error 0.0000 s over 900+ laps) |
| Alignment before anchoring, all sessions of the weekend | 95.8 % to 100 % of clean laps within 0.30 s of the official time; median correction 0.08 to 0.10 s |
| Pit-lane time against the official feed | 18 stops: mean absolute difference 0.06 s, worst 0.17 s |
| Telemetry top speed against the official speed trap | Not the same quantity: the trap is one point on the lap, so telemetry top speed is higher (median +21 km/h, correlation across laps 0.77). The Cars view lists both. |
| Timing noise | Measured 0.023 s (qualifying) and 0.026 s (race) at the 90th percentile per 100 m stretch |

The offline test `engine/tests/test_real_laps.py` re-runs the derivation chain on a committed slice of
real laps (two fastest laps of the twelve quickest qualifiers) so a regression on real signals fails the suite.
