"""Race story and strategy: laps, gaps, stints, pit stops, neutralisations, overtakes, degradation.

Built from FastF1's timing laps (every lap, including ones telemetry could not align) plus the
official pit-stop and overtake feeds. Degradation is reported three ways because fuel burn and tyre
age move together within a stint and cannot be separated from lap times alone: the raw slope, the
slope after a fuel-effect prior, and that prior varied by +/-50 %.
"""

from __future__ import annotations

import logging

import numpy as np
import pandas as pd
from scipy.stats import theilslopes

from f1engine.ingest import archive

log = logging.getLogger(__name__)

# Seconds a lap gets quicker for each lap of fuel burnt (about 1.4 kg/lap at ~0.03 s/kg). An
# assumption, stated in the UI and varied by +/-50 % in the output.
FUEL_EFFECT_S_PER_LAP = 0.045
MIN_STINT_LAPS = 8
MIN_STINT_SPAN = 6
CLEAN_LAP_FACTOR = 1.05
NEUTRAL_STATUSES = {"4": "SC", "5": "RED", "6": "VSC", "7": "VSC"}


def _seconds(value) -> float | None:
    return None if value is None or pd.isna(value) else float(value.total_seconds())


def _timing_laps(session) -> pd.DataFrame:
    laps = session.laps
    frame = pd.DataFrame(
        {
            "driver": laps["Driver"],
            "number": laps["DriverNumber"].astype(str),
            "team": laps["Team"],
            "lap": laps["LapNumber"].astype(int),
            "lap_time": [_seconds(v) for v in laps["LapTime"]],
            "time_end": [_seconds(v) for v in laps["Time"]],
            "position": laps["Position"],
            "compound": laps["Compound"],
            "tyre_life": laps["TyreLife"],
            "fresh": laps["FreshTyre"],
            "stint": laps["Stint"],
            "pit_in": laps["PitInTime"].notna(),
            "pit_in_t": [_seconds(v) for v in laps["PitInTime"]],
            "pit_out": laps["PitOutTime"].notna(),
            "pit_out_t": [_seconds(v) for v in laps["PitOutTime"]],
            "track_status": laps["TrackStatus"].fillna("").astype(str),
            "deleted": laps["Deleted"].fillna(False).astype(bool),
            "accurate": laps["IsAccurate"].fillna(False).astype(bool),
        }
    )
    return frame.sort_values(["driver", "lap"]).reset_index(drop=True)


def _leader_times(frame: pd.DataFrame) -> pd.Series:
    """Session time at which the first car completed each lap."""
    return frame.dropna(subset=["time_end"]).groupby("lap")["time_end"].min()


def _lap_at(leader: pd.Series, t: float) -> int:
    """Lap the race leader was on at session time t (1 = first lap)."""
    return int((leader.to_numpy() <= t).sum()) + 1


def _neutralisations(session, leader: pd.Series) -> list[dict]:
    status = session.track_status
    out: list[dict] = []
    current: tuple[str, float] | None = None
    end_of_race = float(leader.max()) if len(leader) else 0.0
    for _, row in status.iterrows():
        t = _seconds(row["Time"]) or 0.0
        kind = NEUTRAL_STATUSES.get(str(row["Status"]))
        if current and (kind != current[0]):
            out.append(_interval(current[0], current[1], t, leader))
            current = None
        if kind and current is None:
            current = (kind, t)
    if current:
        out.append(_interval(current[0], current[1], end_of_race, leader))
    return out


def _interval(kind: str, start: float, end: float, leader: pd.Series) -> dict:
    return {
        "kind": kind,
        "start_t": start,
        "end_t": end,
        "start_lap": _lap_at(leader, start),
        "end_lap": _lap_at(leader, end),
    }


def _stints(frame: pd.DataFrame) -> list[dict]:
    out = []
    for (driver, stint), group in frame.groupby(["driver", "stint"]):
        if pd.isna(stint):
            continue
        group = group.sort_values("lap")
        out.append(
            {
                "driver": driver,
                "stint": int(stint),
                "compound": group["compound"].mode().iat[0] if group["compound"].notna().any() else None,
                "fresh": bool(group["fresh"].iloc[0]) if pd.notna(group["fresh"].iloc[0]) else None,
                "start_lap": int(group["lap"].iloc[0]),
                "end_lap": int(group["lap"].iloc[-1]),
                "laps": int(len(group)),
                "tyre_age_start": None
                if pd.isna(group["tyre_life"].iloc[0])
                else float(group["tyre_life"].iloc[0]),
            }
        )
    return out


def _pit_stops(frame: pd.DataFrame, stationary: dict[tuple[str, int], dict]) -> list[dict]:
    out = []
    for driver, group in frame.groupby("driver"):
        group = group.sort_values("lap").reset_index(drop=True)
        for i, row in group.iterrows():
            if not row["pit_in"]:
                continue
            lane = None
            following = group.iloc[i + 1] if i + 1 < len(group) else None
            if (
                following is not None
                and following["pit_out"]
                and row["pit_in_t"] is not None
                and following["pit_out_t"] is not None
            ):
                lane = float(following["pit_out_t"] - row["pit_in_t"])
            official = stationary.get((str(row["number"]), int(row["lap"])))
            before = group[group["lap"] == row["lap"] - 1]["position"]
            after = group[group["lap"] == row["lap"] + 1]["position"]
            under = any(code in row["track_status"] for code in "456")
            out.append(
                {
                    "driver": driver,
                    "lap": int(row["lap"]),
                    "pit_lane_time": lane,
                    "stationary": official["stationary"] if official else None,
                    "official_pit_lane": official["pit_lane"] if official else None,
                    "compound_from": row["compound"],
                    "compound_to": following["compound"] if following is not None else None,
                    "position_before": None
                    if before.empty or pd.isna(before.iloc[0])
                    else int(before.iloc[0]),
                    "position_after": None if after.empty or pd.isna(after.iloc[0]) else int(after.iloc[0]),
                    "under_neutralisation": bool(under),
                }
            )
    return out


def _official_stops(session) -> dict[tuple[str, int], dict]:
    """Stationary and pit-lane times from the official feed (only some stops are published)."""
    text = archive.fetch_feed(session.api_path, "PitStopSeries.jsonStream")
    if not text:
        return {}
    state = archive.replay(text)
    out: dict[tuple[str, int], dict] = {}
    for number, entries in (state.get("PitTimes") or {}).items():
        for entry in archive.as_list(entries):
            stop = (entry or {}).get("PitStop") or {}
            try:
                out[(str(number), int(stop["Lap"]))] = {
                    "stationary": float(stop["PitStopTime"]),
                    "pit_lane": float(stop["PitLaneTime"]),
                }
            except (KeyError, TypeError, ValueError):
                continue
    return out


def _overtakes(session, leader: pd.Series) -> tuple[dict[str, int], list[dict]]:
    text = archive.fetch_feed(session.api_path, "OvertakeSeries.jsonStream")
    if not text:
        return {}, []
    state = archive.replay(text)
    number_to_abbr = {str(r["DriverNumber"]): r["Abbreviation"] for _, r in session.results.iterrows()}
    t0 = session.t0_date
    totals: dict[str, int] = {}
    events: list[dict] = []
    for number, entries in (state.get("Overtakes") or {}).items():
        abbr = number_to_abbr.get(str(number), str(number))
        for entry in archive.as_list(entries):
            if not entry:
                continue
            count = int(entry.get("count", 1))
            stamp = pd.Timestamp(entry["Timestamp"]).tz_localize(None)
            t = float((stamp - pd.Timestamp(t0)).total_seconds())
            totals[abbr] = totals.get(abbr, 0) + count
            events.append({"driver": abbr, "count": count, "t": t, "lap": _lap_at(leader, t)})
    return totals, sorted(events, key=lambda e: e["t"])


def _clean_stint_laps(group: pd.DataFrame, rainy: bool) -> pd.DataFrame:
    if rainy:
        return group.iloc[0:0]
    g = group[
        (group["track_status"] == "1")
        & ~group["pit_in"]
        & ~group["pit_out"]
        & ~group["deleted"]
        & group["accurate"]
        & group["lap_time"].notna()
        & (group["lap"] > 1)
    ]
    if g.empty:
        return g
    return g[g["lap_time"] <= g["lap_time"].median() * CLEAN_LAP_FACTOR]


def _degradation(frame: pd.DataFrame, stints: list[dict], rainy: bool) -> list[dict]:
    out = []
    for stint in stints:
        group = frame[(frame["driver"] == stint["driver"]) & (frame["stint"] == stint["stint"])]
        clean = _clean_stint_laps(group, rainy)
        record = {
            "driver": stint["driver"],
            "stint": stint["stint"],
            "compound": stint["compound"],
            "n_clean": int(len(clean)),
        }
        x = clean["tyre_life"].to_numpy(dtype=float)
        if len(clean) < MIN_STINT_LAPS or np.ptp(x) < MIN_STINT_SPAN:
            record["slope"] = None
            out.append(record)
            continue
        slope, _, low, high = theilslopes(clean["lap_time"].to_numpy(dtype=float), x, alpha=0.9)
        record.update(
            {
                "slope": float(slope),
                "slope_low": float(low),
                "slope_high": float(high),
                # Fuel burn makes every lap quicker, which hides tyre wear: add the effect back.
                "slope_fuel_corrected": float(slope + FUEL_EFFECT_S_PER_LAP),
                "slope_fuel_low": float(slope + FUEL_EFFECT_S_PER_LAP * 0.5),
                "slope_fuel_high": float(slope + FUEL_EFFECT_S_PER_LAP * 1.5),
                "span": float(np.ptp(x)),
            }
        )
        out.append(record)
    return out


def _pace(frame: pd.DataFrame, rainy: bool) -> list[dict]:
    # One fuel reference for everybody (half distance). A per-driver reference, such as that driver's
    # first clean lap, would shift each driver by the fuel effect of however many laps it took them to
    # get a clean one and bias the ranking by up to a few tenths.
    reference_lap = frame["lap"].max() / 2
    out = []
    for driver, group in frame.groupby("driver"):
        clean = _clean_stint_laps(group, rainy)
        if len(clean) < 5:
            continue
        # Put every lap on the same fuel load before comparing, so late laps are not flattered.
        corrected = clean["lap_time"] + FUEL_EFFECT_S_PER_LAP * (clean["lap"] - reference_lap)
        out.append(
            {
                "driver": driver,
                "team": clean["team"].iloc[0],
                "laps": int(len(clean)),
                "median": float(clean["lap_time"].median()),
                "median_fuel_corrected": float(corrected.median()),
                "best": float(clean["lap_time"].min()),
            }
        )
    return sorted(out, key=lambda r: r["median_fuel_corrected"])


def build_race(session, meta: dict) -> dict:
    frame = _timing_laps(session)
    leader = _leader_times(frame)
    frame["gap_to_leader"] = [
        None if pd.isna(t) else float(t - leader.get(lap, np.nan))
        for t, lap in zip(frame["time_end"], frame["lap"], strict=True)
    ]
    rainy = any(w.get("rain") for w in meta.get("weather", []))
    stints = _stints(frame)
    if hasattr(session, "open_pits"):
        stationary = {
            (str(n), lap): {"stationary": p.get("stop_duration"), "pit_lane": p.get("lane_duration")}
            for (n, lap), p in session.open_pits.items()
        }
        totals, events = {}, []
    else:
        stationary = _official_stops(session)
        totals, events = _overtakes(session, leader)
    stops = _pit_stops(frame, stationary)
    if hasattr(session, "open_pits"):
        for stop in stops:
            stop["pit_lane_time"] = stop["official_pit_lane"]
    weather = meta.get("weather", [])

    def temp_at(t: float | None) -> float | None:
        if t is None or not weather:
            return None
        return min(weather, key=lambda w: abs((w["t"] or 0) - t))["track"]

    lap_columns = {
        "driver": frame["driver"].tolist(),
        "lap": frame["lap"].tolist(),
        "lap_time": frame["lap_time"].tolist(),
        "position": [None if pd.isna(v) else int(v) for v in frame["position"]],
        "gap": frame["gap_to_leader"].tolist(),
        "compound": [None if pd.isna(v) else v for v in frame["compound"]],
        "tyre_life": [None if pd.isna(v) else float(v) for v in frame["tyre_life"]],
        "stint": [None if pd.isna(v) else int(v) for v in frame["stint"]],
        "pit_in": frame["pit_in"].tolist(),
        "pit_out": frame["pit_out"].tolist(),
        "track_status": frame["track_status"].tolist(),
        "deleted": frame["deleted"].tolist(),
        "track_temp": [temp_at(v) for v in frame["time_end"]],
    }
    return {
        "total_laps": int(frame["lap"].max()) if len(frame) else 0,
        "rainy": rainy,
        "fuel_effect_s_per_lap": FUEL_EFFECT_S_PER_LAP,
        "laps": lap_columns,
        "stints": stints,
        "pit_stops": stops,
        "neutralisations": _neutralisations(session, leader),
        "overtakes": totals,
        "overtake_events": events,
        "degradation": _degradation(frame, stints, rainy),
        "pace": _pace(frame, rainy),
        "official_stops_published": sum(stop["stationary"] is not None for stop in stops),
    }
