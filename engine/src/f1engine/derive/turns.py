"""Measure both cars against the same numbered turn, including bends taken flat out."""

from __future__ import annotations

import numpy as np

from .profiles import LapProfile


def acceleration(p: LapProfile) -> np.ndarray:
    """Longitudinal acceleration averaged in distance over 100 m. No extrapolated ends."""
    v2 = (p.speed / 3.6) ** 2
    before = np.interp(p.s - 50, p.s, v2, left=np.nan)
    after = np.interp(p.s + 50, p.s, v2, right=np.nan)
    return (after - before) / 200


def zones(circuit: dict) -> list[dict]:
    markers = sorted([(c["s"], f"T{c['number']}{c.get('letter', '')}") for c in circuit["corners"]])
    if not markers:
        markers = [
            (w["apex"], f"Bend {i + 1}")
            for i, w in enumerate(w for w in circuit["windows"] if w["kind"] == "corner")
        ]
    result = []
    for i, (s, name) in enumerate(markers):
        start = max(s - 180, (markers[i - 1][0] + s) / 2 if i else 0)
        end = min(s + 150, (s + markers[i + 1][0]) / 2 if i + 1 < len(markers) else circuit["length"])
        if start < s < end:
            result.append(dict(name=name, s=s, start=start, end=end))
    return result


def measure(p: LapProfile, zone: dict) -> dict:
    """Use a shared coordinate, never a different minimum-speed point for each car."""
    start, marker, end = zone["start"], zone["s"], zone["end"]
    t0, tm, t1 = np.interp([start, marker, end], p.s, p.t)
    grid = np.r_[start, p.s[(p.s > start) & (p.s < end)], end]
    speed = np.interp(grid, p.s, p.speed)
    throttle = np.interp(grid, p.s, p.throttle)
    elapsed = np.interp(grid, p.s, p.t)
    br = p.brake >= 0.5
    onset = p.s[br & ~np.r_[True, br[:-1]] & (p.s >= start) & (p.s <= marker)]
    full = p.s[(p.s >= marker) & (p.s <= end) & (p.throttle >= 98) & ~br]
    # When already at full throttle at the marker the exit delay is zero.
    on_throttle = np.interp(marker, p.s, p.throttle) >= 98 and not br[np.argmin(abs(p.s - marker))]
    delay = 0 if on_throttle else (full[0] - marker if len(full) else None)
    exit_accel = None
    if marker + 100 <= end:
        a, b = np.interp([marker, marker + 100], p.s, p.speed) / 3.6
        exit_accel = (b * b - a * a) / 200
    return dict(
        time=t1 - t0,
        entry=tm - t0,
        exit=t1 - tm,
        minimum=speed.min(),
        exit_speed=speed[-1],
        brake=marker - onset[0] if len(onset) else None,
        full=delay,
        throttle=np.trapezoid(throttle, elapsed) / (t1 - t0) if t1 > t0 else None,
        accel=exit_accel,
    )


def compare(circuit: dict, profiles: list[LapProfile]) -> list[dict]:
    return [{**zone, "values": [measure(p, zone) for p in profiles]} for zone in zones(circuit)]


def leaderboard(circuit, laps, samples, basis: str):
    """Compare fastest verified laps or a sample of clean laps per driver at every marker."""
    from .cars import MIN_PACE_LAPS, PACE_FACTOR
    from .profiles import lap_anchors, make_profile

    areas = [{**z, "drivers": []} for z in zones(circuit)]
    eligible = laps[laps["comparable"] & laps["lap_time"].notna()]
    if basis == "pace":
        eligible = eligible[eligible["clean"]]
    minimum = 1 if basis == "best" else MIN_PACE_LAPS
    for driver, group in eligible.groupby("driver"):
        selected = group.sort_values("lap_time")
        if basis == "pace":
            selected = selected[selected.lap_time <= selected.lap_time.min() * PACE_FACTOR]
        if len(selected) < minimum:
            continue
        profiles = []
        for _, lap in selected.iterrows():
            key = driver, int(lap["lap"])
            if key not in samples.index:
                continue
            p = make_profile(
                samples.loc[key],
                float(lap.lap_time),
                circuit["length"],
                anchors=lap_anchors(lap, circuit["sector_lines"]),
            )
            if p:
                profiles.append((key[1], p))
                if basis == "best":
                    break
        if len(profiles) < minimum:
            continue
        for area in areas:
            measurements = [measure(p, area) for _, p in profiles]
            row = {}
            for field in measurements[0]:
                valid = [m[field] for m in measurements if m[field] is not None and np.isfinite(m[field])]
                row[field] = float(np.median(valid)) if len(valid) >= minimum else None
            if row["time"] is None:
                continue
            nearest = min(range(len(profiles)), key=lambda i: abs(measurements[i]["time"] - row["time"]))
            area["drivers"].append(
                dict(
                    driver=driver,
                    team=group.iloc[0]["team"],
                    lap=profiles[nearest][0],
                    count=len(profiles),
                    **row,
                )
            )
    for area in areas:
        area["drivers"].sort(key=lambda r: r["time"])
    return areas
