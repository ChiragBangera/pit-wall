"""Measure how large a time difference must be before it is more than timing noise.

Two estimates, deliberately separate:

* measurement noise: how much a stretch time changes when the *same lap* is rebuilt from two
  interleaved halves of its samples. Timestamp jitter is independent per sample, so the half
  difference (divided by two, the averaging gain of the full-rate profile) measures it. This
  sets the "tie" band on maps, because a difference inside it cannot be told from jitter.
* repeat-lap variation: the spread of stretch times between consecutive laps of one driver on
  one tyre. It includes real differences in how the laps were driven, so it is an upper bound
  on the noise and is reported for context only.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from . import duel
from .profiles import lap_anchors, make_profile

MAX_LAP_TIME_SPREAD_S = 0.15
MIN_PAIRS = 12
MIN_LAPS = 15


def _stretch_times(d: np.ndarray, grid: np.ndarray, length: float, segment_m: float) -> np.ndarray:
    count = max(int(round(length / segment_m)), 1)
    edges = np.linspace(0.0, length, count + 1)
    return np.diff(np.interp(edges, grid, d))


def measure_noise_floor(
    laps: pd.DataFrame,
    samples: pd.DataFrame,
    length: float,
    sector_lines: list[float] | None,
    segment_m: float = duel.SEGMENT_LENGTH_M,
) -> dict:
    eligible = laps[laps["comparable"] & laps["lap_time"].notna()]
    indexed = samples.set_index(["driver", "lap"]).sort_index()

    half_noise: list[np.ndarray] = []
    for row in eligible.to_dict("records"):
        key = (row["driver"], row["lap"])
        if key not in indexed.index:
            continue
        frame = indexed.loc[key].reset_index(drop=True)
        anchors = lap_anchors(pd.Series(row), sector_lines)
        even = make_profile(frame.iloc[::2], row["lap_time"], length, anchors=anchors)
        odd = make_profile(frame.iloc[1::2], row["lap_time"], length, anchors=anchors)
        if even is None or odd is None:
            continue
        half_noise.append(np.abs(_stretch_times(even.t - odd.t, even.s, length, segment_m)) / 2.0)

    def full_profile(driver: str, row: dict, built: dict):
        lap = row["lap"]
        if lap not in built:
            built[lap] = (
                make_profile(
                    indexed.loc[(driver, lap)],
                    row["lap_time"],
                    length,
                    anchors=lap_anchors(pd.Series(row), sector_lines),
                )
                if (driver, lap) in indexed.index
                else None
            )
        return built[lap]

    repeat: list[np.ndarray] = []
    pairs = 0
    for driver, group in eligible.groupby("driver"):
        rows = group.sort_values("lap").to_dict("records")
        built: dict = {}  # consecutive pairs share a lap, so each lap's profile is built once
        for a, b in zip(rows, rows[1:], strict=False):
            if (
                a.get("compound") != b.get("compound")
                or abs(a["lap_time"] - b["lap_time"]) > MAX_LAP_TIME_SPREAD_S
            ):
                continue
            pa, pb = full_profile(driver, a, built), full_profile(driver, b, built)
            if pa is None or pb is None:
                continue
            repeat.append(np.abs(_stretch_times(duel.delta_time(pa, pb), pa.s, length, segment_m)))
            pairs += 1

    out: dict = {"laps_measured": len(half_noise), "repeat_pairs": pairs, "stretch_m": segment_m}
    if len(half_noise) >= MIN_LAPS:
        flat = np.concatenate(half_noise)
        out["measurement_p50_s"] = float(np.median(flat))
        out["measurement_p90_s"] = float(np.percentile(flat, 90))
    if pairs >= MIN_PAIRS:
        flat = np.concatenate(repeat)
        out["repeat_lap_p50_s"] = float(np.median(flat))
        out["repeat_lap_p90_s"] = float(np.percentile(flat, 90))
    return out
