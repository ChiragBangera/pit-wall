"""Round-level derivations: corner windows shared by every session of a weekend, and the
per-lap window metrics and time-spent summaries computed on them."""

from __future__ import annotations

import json

import numpy as np
import pandas as pd

from f1engine import PIPELINE_VERSION

from . import artifacts
from .corner_metrics import lap_summary, lap_window_table
from .profiles import LapProfile, lap_anchors, make_profile
from .windows import MIN_LAPS, build_windows, stack

# Laps slower than this multiple of the session best are not representative of driving the car
# (out-laps, traffic, rain, damage) and would blur the median traces the windows are built from.
REPRESENTATIVE_LAP_FACTOR = 1.07
MAX_POOLED_LAPS = 900


def circuit_path(year: int, round_number: int):
    return artifacts.session_dir(year, round_number, "X").parent / "circuit.json"


def read_circuit(year: int, round_number: int) -> dict | None:
    path = circuit_path(year, round_number)
    return json.loads(path.read_text()) if path.exists() else None


def _profiles(
    laps: pd.DataFrame, samples: pd.DataFrame, length: float, sector_lines, *, only_representative: bool
):
    indexed = samples.set_index(["driver", "lap"]).sort_index()
    eligible = laps[laps["comparable"] & laps["lap_time"].notna()]
    if only_representative and len(eligible):
        eligible = eligible[eligible["lap_time"] < eligible["lap_time"].min() * REPRESENTATIVE_LAP_FACTOR]
    for row in eligible.to_dict("records"):
        key = (row["driver"], int(row["lap"]))
        if key not in indexed.index:
            continue
        profile = make_profile(
            indexed.loc[key], row["lap_time"], length, anchors=lap_anchors(pd.Series(row), sector_lines)
        )
        if profile is not None:
            yield key, profile


def _backfill_timing_laps(year: int, round_number: int, loaded: dict) -> None:
    """Older artifacts do not say how many laps the timing feed had; the race file knows."""
    for code, (meta, _laps, _samples) in loaded.items():
        quality = meta.get("quality", {})
        if quality.get("timing_laps"):
            continue
        race = artifacts.read_race(year, round_number, code)
        if race:
            quality["timing_laps"] = len(race["laps"]["lap"])
            meta["quality"] = quality
            path = artifacts.session_dir(year, round_number, code) / "meta.json"
            path.write_text(json.dumps(meta))


def build_round(year: int, round_number: int) -> dict | None:
    """(Re)compute windows for the weekend and metrics for every prepared session in it."""
    available = artifacts.available_sessions(year).get(round_number, [])
    loaded = {}
    for code in available:
        meta = artifacts.read_meta(year, round_number, code)
        laps = artifacts.read_laps(year, round_number, code)
        samples = artifacts.read_samples(year, round_number, code)
        if meta is None or laps is None or samples is None:
            continue
        loaded[code] = (meta, laps, samples.reset_index())
    if not loaded:
        return None
    _backfill_timing_laps(year, round_number, loaded)

    # One set of sector lines per weekend: the session with the most verified laps fits them best.
    best_code = max(loaded, key=lambda c: int(loaded[c][1]["comparable"].sum()))
    best_meta = loaded[best_code][0]
    length = best_meta["circuit"]["length"]
    sector_lines = best_meta["circuit"]["sector_lines"]
    corners = [(c["number"], c["s"]) for c in best_meta["circuit"]["corners"]]

    pooled: list[LapProfile] = []
    for _meta, laps, samples in loaded.values():
        pooled.extend(p for _, p in _profiles(laps, samples, length, sector_lines, only_representative=True))
    if len(pooled) > MAX_POOLED_LAPS:
        pooled = [pooled[i] for i in np.linspace(0, len(pooled) - 1, MAX_POOLED_LAPS).astype(int)]
    if len(pooled) < MIN_LAPS:
        return None
    windows = build_windows(pooled, corners, length)

    data = stack(pooled)
    take = slice(None, None, 2)  # every 10 m, matching the track outline
    profile = {
        "step": 10.0,
        "speed": np.round(np.nanmedian(data["speed"], axis=0)[take], 1).tolist(),
        "throttle": np.round(np.nanmedian(data["throttle"], axis=0)[take], 0).tolist(),
        "brake": np.round(np.nanmean(data["brake"], axis=0)[take], 2).tolist(),
    }
    gears = np.vstack([p.gear for p in pooled])
    profile["gear"] = np.round(np.nanmedian(gears, axis=0)[take], 0).tolist()
    circuit = {
        "pipeline_version": PIPELINE_VERSION,
        "year": year,
        "round": round_number,
        "length": length,
        "sector_lines": sector_lines,
        "corners": best_meta["circuit"]["corners"],
        "windows": [w.to_json() for w in windows],
        "profile": profile,
        "built_from_laps": len(pooled),
    }
    circuit_path(year, round_number).write_text(json.dumps(circuit))

    for code, (_, laps, samples) in loaded.items():
        window_tables, summaries = [], []
        for (driver, lap), profile in _profiles(
            laps, samples, length, sector_lines, only_representative=False
        ):
            window_tables.append(lap_window_table(profile, windows, driver, lap))
            summaries.append({"driver": driver, "lap": lap, **lap_summary(profile)})
        directory = artifacts.session_dir(year, round_number, code)
        if window_tables:
            pd.concat(window_tables, ignore_index=True).to_parquet(directory / "corners.parquet", index=False)
            pd.DataFrame(summaries).to_parquet(directory / "lapstats.parquet", index=False)
    return circuit
