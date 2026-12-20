"""Round-level derivations: corner windows shared by every session of a weekend, and the
per-lap window metrics and time-spent summaries computed on them."""

from __future__ import annotations

import json
import logging

import numpy as np
import pandas as pd

from f1engine import PIPELINE_VERSION, fileio

from . import artifacts
from .corner_metrics import lap_summary, lap_window_table
from .profiles import LapProfile, lap_anchors, make_profile
from .windows import MIN_LAPS, build_windows, stack

log = logging.getLogger(__name__)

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
    laps: pd.DataFrame,
    samples: pd.DataFrame,
    length: float,
    sector_lines,
    *,
    only_representative: bool,
    built: dict | None = None,
):
    """(key, profile) for each eligible lap; a profile already in `built` is reused, not rebuilt."""
    indexed = samples.set_index(["driver", "lap"]).sort_index()
    eligible = laps[laps["comparable"] & laps["lap_time"].notna()]
    if only_representative and len(eligible):
        eligible = eligible[eligible["lap_time"] < eligible["lap_time"].min() * REPRESENTATIVE_LAP_FACTOR]
    for row in eligible.to_dict("records"):
        key = (row["driver"], int(row["lap"]))
        if key not in indexed.index:
            continue
        profile = built.get(key) if built else None
        if profile is None:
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
            fileio.write_json(artifacts.session_dir(year, round_number, code) / "meta.json", meta)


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
    # Windows are distances along the reference line, so every session must have been aligned to that
    # same line. One prepared against a rebuilt line would be cut in the wrong places.
    for code in [c for c in loaded if not artifacts.same_reference_frame(loaded[c][0], best_meta)]:
        log.warning(
            "R%02d %s was aligned to a different reference line than %s; left out, sync it again",
            round_number,
            code,
            best_code,
        )
        del loaded[code]
    length = best_meta["circuit"]["length"]
    sector_lines = best_meta["circuit"]["sector_lines"]
    corners = [(c["number"], c["s"]) for c in best_meta["circuit"]["corners"]]

    keyed: list[tuple[str, tuple[str, int], LapProfile]] = []
    for code, (_meta, laps, samples) in loaded.items():
        keyed.extend(
            (code, key, p)
            for key, p in _profiles(laps, samples, length, sector_lines, only_representative=True)
        )
    if len(keyed) > MAX_POOLED_LAPS:
        keyed = [keyed[i] for i in np.linspace(0, len(keyed) - 1, MAX_POOLED_LAPS).astype(int)]
    pooled = [p for _, _, p in keyed]
    # The pooled laps are profiled again below for their own tables; build each only once.
    built: dict[str, dict] = {}
    for code, key, p in keyed:
        built.setdefault(code, {})[key] = p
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

    for code, (_, laps, samples) in loaded.items():
        window_tables, summaries = [], []
        for (driver, lap), profile in _profiles(
            laps, samples, length, sector_lines, only_representative=False, built=built.get(code)
        ):
            window_tables.append(lap_window_table(profile, windows, driver, lap))
            summaries.append({"driver": driver, "lap": lap, **lap_summary(profile)})
        directory = artifacts.session_dir(year, round_number, code)
        if window_tables:
            fileio.write_parquet(directory / "corners.parquet", pd.concat(window_tables, ignore_index=True))
            fileio.write_parquet(directory / "lapstats.parquet", pd.DataFrame(summaries))
    fileio.write_json(circuit_path(year, round_number), circuit)
    return circuit
