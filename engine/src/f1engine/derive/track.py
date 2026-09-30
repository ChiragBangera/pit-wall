"""Understanding a circuit: what each corner demands and which stretches separate the cars."""

from __future__ import annotations

import numpy as np
import pandas as pd

from . import cars

CORNER_METRICS = [
    "v_min",
    "brake_point_m",
    "brake_time",
    "decel_ms2",
    "full_m",
    "gear_apex",
    "time",
    "lift_time",
]


def _median(series: pd.Series) -> float | None:
    clean = series.dropna()
    return float(clean.median()) if len(clean) else None


def corner_table(
    windows: list[dict], frame: pd.DataFrame, team_window_times: dict[str, list[float]]
) -> list[dict]:
    """One record per window: typical values over the session and how far teams differ in it."""
    by_window = {w: g for w, g in frame.groupby("window")}
    rows = []
    for position, w in enumerate(windows):
        group = by_window.get(w["index"])
        record: dict = {
            "window": w["index"],
            "name": w["name"],
            "kind": w["kind"],
            "class": w["speed_class"],
            "start": w["start"],
            "end": w["end"],
            "length": w["end"] - w["start"],
        }
        if group is not None:
            for metric in CORNER_METRICS:
                if metric in group:
                    record[metric] = _median(group[metric])
            if "v_max" in group:
                record["v_max"] = _median(group["v_max"])
        times = {team: t[position] for team, t in team_window_times.items() if position < len(t)}
        if len(times) >= 3:
            values = np.array(list(times.values()))
            best_team = min(times, key=times.get)
            record["spread"] = float(np.percentile(values, 90) - np.percentile(values, 10))
            record["best_team"] = best_team
            record["best_time"] = float(times[best_team])
            record["worst_team"] = max(times, key=times.get)
        rows.append(record)
    return rows


def facts(windows: list[dict], length: float, lapstats: pd.DataFrame, laps: pd.DataFrame) -> dict:
    """Headline numbers describing the circuit, from the session's verified laps."""
    corners = [w for w in windows if w["kind"] == "corner"]
    straights = [w for w in windows if w["kind"] == "straight"]
    comparable = laps[laps["comparable"] & laps["lap_time"].notna()]
    best = comparable["lap_time"].min() if len(comparable) else None
    typical = comparable[comparable["lap_time"] < best * 1.04] if best is not None else comparable
    stats = lapstats.merge(typical[["driver", "lap"]], on=["driver", "lap"])
    slowest = min(corners, key=lambda w: w["median_apex_speed"] or 1e9) if corners else None
    fastest = max(corners, key=lambda w: w["median_apex_speed"] or 0) if corners else None
    longest = max(straights, key=lambda w: w["end"] - w["start"]) if straights else None
    return {
        "length_m": length,
        "corners": len(corners),
        "full_throttle_share": _median(stats["pct_full"]) if len(stats) else None,
        "braking_share": _median(stats["pct_brake"]) if len(stats) else None,
        "top_speed": _median(stats["top_speed"]) if len(stats) else None,
        "average_speed": _median(stats["avg_speed"]) if len(stats) else None,
        "gear_changes": _median(stats["shifts"]) if len(stats) else None,
        "slowest_corner": None
        if slowest is None
        else {"name": slowest["name"], "speed": slowest["median_apex_speed"]},
        "fastest_corner": None
        if fastest is None
        else {"name": fastest["name"], "speed": fastest["median_apex_speed"]},
        "longest_straight": None
        if longest is None
        else {"name": longest["name"], "length": longest["end"] - longest["start"]},
        "best_lap": None if best is None else float(best),
    }


def team_window_times(drivers: list[dict]) -> dict[str, list[float]]:
    """Each team's best driver's per-window times (fastest verified lap)."""
    best: dict[str, dict] = {}
    for d in drivers:
        if d["team"] not in best or d["lap_time"] < best[d["team"]]["lap_time"]:
            best[d["team"]] = d
    return {team: d["window_times"] for team, d in best.items()}


__all__ = ["corner_table", "facts", "team_window_times", "cars"]
