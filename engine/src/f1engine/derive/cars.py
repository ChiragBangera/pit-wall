"""Compare cars: where each team gains or loses time, by kind of stretch.

Basis: `best` uses each driver's fastest verified lap (qualifying, practice low-fuel runs);
`median` uses the driver's representative clean laps (race pace). Window times are cut at the same
distances for every lap, so a team's lap time splits exactly into straights / slow / medium / fast
corners, and the difference to the reference team adds up to the lap-time gap.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

LABELS = ["Straights", "Slow corners", "Medium corners", "Fast corners"]
PACE_FACTOR = 1.03  # race pace: laps within 3 % of the driver's own best clean lap
MIN_PACE_LAPS = 5
TRAP_COLUMNS = {"i1": "speed_i1", "i2": "speed_i2", "fl": "speed_fl", "st": "speed_st"}
SHARE_COLUMNS = {"full": "pct_full", "part": "pct_part", "lift": "pct_lift", "brake": "pct_brake"}
ACCEL_COLUMNS = {"60": "a60", "100": "a100", "150": "a150", "200": "a200", "250": "a250", "300": "a300"}


def _bucket(window: dict) -> int:
    if window["kind"] == "straight":
        return 0
    return {"slow": 1, "medium": 2, "fast": 3}.get(window.get("speed_class") or "medium", 2)


def _lap_vector(windows: list[dict], rows: pd.DataFrame) -> dict | None:
    """Per-type times and corner/straight metrics for one set of laps (median across laps)."""
    if rows.empty:
        return None
    by_window = rows.groupby("window").median(numeric_only=True)
    times = [0.0, 0.0, 0.0, 0.0]
    window_times: list[float] = []
    corner_speeds: dict[int, list[float]] = {1: [], 2: [], 3: []}
    falls: list[float] = []
    for w in windows:
        if w["index"] not in by_window.index:
            return None
        row = by_window.loc[w["index"]]
        times[_bucket(w)] += float(row["time"])
        window_times.append(float(row["time"]))
        if w["kind"] == "corner" and pd.notna(row.get("v_min")):
            corner_speeds[_bucket(w)].append(float(row["v_min"]))
        if w["kind"] == "straight" and pd.notna(row.get("v_fall")):
            falls.append(float(row["v_fall"]))
    all_corners = [v for values in corner_speeds.values() for v in values]
    return {
        "times": times,
        "window_times": window_times,
        "corner_speed": {
            "slow": float(np.mean(corner_speeds[1])) if corner_speeds[1] else None,
            "medium": float(np.mean(corner_speeds[2])) if corner_speeds[2] else None,
            "fast": float(np.mean(corner_speeds[3])) if corner_speeds[3] else None,
            "all": float(np.mean(all_corners)) if all_corners else None,
        },
        "v_fall": float(np.mean(falls)) if falls else None,
    }


def driver_rows(
    windows: list[dict],
    laps: pd.DataFrame,
    corners: pd.DataFrame,
    lapstats: pd.DataFrame,
    basis: str,
) -> list[dict]:
    """One record per driver on the chosen basis."""
    comparable = laps[laps["comparable"] & laps["lap_time"].notna()]
    # Only laps that have window metrics can be compared. A lap the derive step could not profile must
    # not sink its driver: the fastest lap that does have metrics is used instead.
    measured = set(corners.index)
    comparable = comparable[
        np.array(
            [(d, int(n)) in measured for d, n in zip(comparable["driver"], comparable["lap"], strict=True)],
            dtype=bool,
        )
    ]
    out = []
    for driver, group in comparable.groupby("driver"):
        if basis == "best":
            chosen = group.nsmallest(1, "lap_time")
        else:
            clean = group[group["clean"]]
            if clean.empty:
                continue
            best = clean["lap_time"].min()
            chosen = clean[clean["lap_time"] <= best * PACE_FACTOR]
            if len(chosen) < MIN_PACE_LAPS:
                continue
        keys = [(driver, int(lap)) for lap in chosen["lap"]]
        vector = _lap_vector(windows, pd.concat([corners.loc[k].reset_index(drop=True) for k in keys]))
        if vector is None:
            continue
        stats = lapstats[(lapstats["driver"] == driver) & (lapstats["lap"].isin(chosen["lap"]))]
        record = {
            "driver": driver,
            "team": chosen["team"].iloc[0],
            "laps": [int(v) for v in chosen["lap"]],
            # For race pace the stated time is the sum of the per-window medians, so the split below
            # reconciles exactly; the median of whole laps is kept for reference.
            "lap_time": float(chosen["lap_time"].median())
            if basis == "best"
            else float(sum(vector["times"])),
            "median_lap_time": float(chosen["lap_time"].median()),
            "times": vector["times"],
            "window_times": vector["window_times"],
            "corner_speed": vector["corner_speed"],
            "v_fall": vector["v_fall"],
            "top_speed": float(stats["top_speed"].median()) if len(stats) else None,
            "shifts": float(stats["shifts"].median()) if len(stats) else None,
            "traps": {k: _median(chosen[col]) for k, col in TRAP_COLUMNS.items()},
            "shares": {
                k: float(stats[col].median()) if len(stats) else None for k, col in SHARE_COLUMNS.items()
            },
            "accel": {
                k: _median(stats[col]) if len(stats) and col in stats else None
                for k, col in ACCEL_COLUMNS.items()
            },
        }
        out.append(record)
    return out


def _median(series: pd.Series) -> float | None:
    clean = series.dropna()
    return float(clean.median()) if len(clean) else None


def _mean(values: list) -> float | None:
    clean = [v for v in values if v is not None]
    return float(np.mean(clean)) if clean else None


def team_rows(drivers: list[dict], colors: dict[str, str | None], basis: str = "best") -> list[dict]:
    """One row per team, fastest first, expressed against the fastest team.

    On the `best` basis a team is its quicker driver's lap: one driver's mistake is not the car.
    On the `median` basis (race pace) the team's drivers are averaged.
    """
    by_team: dict[str, list[dict]] = {}
    for d in drivers:
        by_team.setdefault(d["team"], []).append(d)
    teams = []
    for team, members in by_team.items():
        used = [min(members, key=lambda m: m["lap_time"])] if basis == "best" else members
        teams.append(
            {
                "team": team,
                "color": colors.get(team),
                "drivers": [m["driver"] for m in members],
                "counted": [m["driver"] for m in used],
                "lap_time": _mean([m["lap_time"] for m in used]),
                "times": [_mean([m["times"][i] for m in used]) for i in range(4)],
                "top_speed": _mean([m["top_speed"] for m in used]),
                "traps": {k: _mean([m["traps"][k] for m in used]) for k in TRAP_COLUMNS},
                "corner_speed": {
                    k: _mean([m["corner_speed"][k] for m in used]) for k in ("slow", "medium", "fast", "all")
                },
                "shares": {k: _mean([m["shares"][k] for m in used]) for k in SHARE_COLUMNS},
                "accel": {k: _mean([m["accel"][k] for m in used]) for k in ACCEL_COLUMNS},
                "v_fall": _mean([m["v_fall"] for m in used]),
                "shifts": _mean([m["shifts"] for m in used]),
                "members": members,
            }
        )
    teams.sort(key=lambda t: t["lap_time"])
    if not teams:
        return []
    reference = teams[0]
    for t in teams:
        t["gap"] = t["lap_time"] - reference["lap_time"]
        t["vs_reference"] = [t["times"][i] - reference["times"][i] for i in range(4)]
    return teams
