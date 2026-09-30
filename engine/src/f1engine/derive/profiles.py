"""Resample aligned lap samples onto a fixed distance grid."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import pandas as pd
from scipy.ndimage import gaussian_filter1d

GRID_STEP_M = 5.0
# Stream timestamps jitter by ~0.05 s, which shows up as +/-0.05 s ripple in a time-vs-distance
# curve. A 35 m Gaussian removes most of the ripple (measured p90 0.026 s per 100 m) and keeps real features.
SMOOTHING_SIGMA_M = 35.0


@dataclass
class LapProfile:
    s: np.ndarray
    t: np.ndarray
    speed: np.ndarray
    throttle: np.ndarray
    brake: np.ndarray
    gear: np.ndarray
    rpm: np.ndarray
    x: np.ndarray
    y: np.ndarray
    lap_time: float


def _interp_valid(grid: np.ndarray, s: np.ndarray, values: np.ndarray) -> np.ndarray:
    ok = np.isfinite(values)
    if ok.sum() < 2:
        return np.full(len(grid), np.nan)
    return np.interp(grid, s[ok], values[ok])


def _hold(grid: np.ndarray, s: np.ndarray, values: np.ndarray) -> np.ndarray:
    """Causal step interpolation: the last observed value at or before each grid point."""
    idx = np.clip(np.searchsorted(s, grid, side="right") - 1, 0, len(s) - 1)
    return values[idx]


def _extend_to_ends(grid: np.ndarray, s: np.ndarray, t: np.ndarray, speed_kph: np.ndarray) -> np.ndarray:
    """Elapsed time on the grid, extrapolating to the lap ends at the local speed.

    Samples rarely land exactly on the start and finish lines. Holding the first/last value
    would put a flat step at each end, so the missing stretch is covered at the speed the car
    was actually doing there.
    """
    out = np.interp(grid, s, t)
    v_first = speed_kph[np.isfinite(speed_kph)][:3].mean() / 3.6 if np.isfinite(speed_kph).any() else 50.0
    v_last = speed_kph[np.isfinite(speed_kph)][-3:].mean() / 3.6 if np.isfinite(speed_kph).any() else 50.0
    before = grid < s[0]
    after = grid > s[-1]
    out[before] = t[0] - (s[0] - grid[before]) / max(v_first, 10.0)
    out[after] = t[-1] + (grid[after] - s[-1]) / max(v_last, 10.0)
    return out


def smooth_time(t: np.ndarray, step: float, sigma_m: float = SMOOTHING_SIGMA_M) -> np.ndarray:
    """Remove timestamp ripple from elapsed-time-vs-distance.

    The ripple is taken out of the residual against the straight line between the two ends, using
    point-symmetric reflection at the ends so smoothing cannot bias them.
    """
    n = len(t)
    baseline = t[0] + (t[-1] - t[0]) * np.linspace(0.0, 1.0, n)
    residual = t - baseline
    sigma = sigma_m / step
    pad = int(4 * sigma) + 1
    extended = np.pad(residual, pad, mode="reflect", reflect_type="odd")
    return baseline + gaussian_filter1d(extended, sigma)[pad:-pad]


def anchor_to_official(
    grid: np.ndarray, t: np.ndarray, lap_time: float, anchors: list[tuple[float, float]] | None
) -> np.ndarray:
    """Make elapsed time equal the official time at the start, sector lines and finish.

    The discrepancy at each of those points is spread linearly in distance across the stretch
    between them, so the telemetry's shape is kept and nothing is pinned abruptly.
    """
    length = float(grid[-1])
    points = [(0.0, 0.0), *sorted(anchors or []), (length, lap_time)]
    anchor_s = np.array([p[0] for p in points])
    anchor_t = np.array([p[1] for p in points])
    shift = anchor_t - np.interp(anchor_s, grid, t)
    return np.maximum.accumulate(t + np.interp(grid, anchor_s, shift))


def make_profile(
    samples: pd.DataFrame,
    lap_time: float,
    length: float,
    step: float = GRID_STEP_M,
    anchors: list[tuple[float, float]] | None = None,
    smooth: bool = True,
) -> LapProfile | None:
    """Resample one lap onto the distance grid.

    `samples.t_lap` is raw elapsed time since the start-line crossing on the telemetry clock.
    `anchors` are (distance, official elapsed time) for the sector lines; the start and finish
    are always anchored to 0 and `lap_time`.
    """
    if len(samples) < 20 or not np.isfinite(lap_time):
        return None
    frame = samples.sort_values("t_lap", kind="stable")
    s = np.maximum.accumulate(frame["s"].to_numpy(dtype=float))
    keep = np.concatenate([[True], np.diff(s) > 0])
    frame, s = frame[keep], s[keep]
    inside = (s >= -1.0) & (s <= length + 1.0)
    frame, s = frame[inside], s[inside]
    if len(frame) < 20:
        return None
    grid = np.append(np.arange(0.0, length, step), length)  # last point is exactly the finish line

    speed = frame["speed"].to_numpy(dtype=float)
    t = _extend_to_ends(grid, s, frame["t_lap"].to_numpy(dtype=float), speed)
    if smooth:
        t = smooth_time(t, step)
    t = anchor_to_official(grid, t, lap_time, anchors)

    return LapProfile(
        s=grid,
        t=t,
        speed=_interp_valid(grid, s, speed),
        throttle=_interp_valid(grid, s, frame["throttle"].to_numpy(dtype=float)),
        brake=_hold(grid, s, frame["brake"].to_numpy(dtype=float)),
        gear=_hold(grid, s, frame["gear"].to_numpy(dtype=float)),
        rpm=_interp_valid(grid, s, frame["rpm"].to_numpy(dtype=float)),
        x=_interp_valid(grid, s, frame["x"].to_numpy(dtype=float)),
        y=_interp_valid(grid, s, frame["y"].to_numpy(dtype=float)),
        lap_time=lap_time,
    )


def lap_anchors(
    row: pd.Series, sector_lines: list[float] | tuple[float, float] | None
) -> list[tuple[float, float]]:
    """Official elapsed time at the two sector lines, if the sector times are complete and consistent."""
    if sector_lines is None:
        return []
    s1, s2, s3 = row.get("sector1"), row.get("sector2"), row.get("sector3")
    lap_time = row.get("lap_time")
    if any(v is None or not np.isfinite(v) for v in (s1, s2, s3, lap_time)):
        return []
    if abs(s1 + s2 + s3 - lap_time) > 0.02:
        return []
    return [(float(sector_lines[0]), float(s1)), (float(sector_lines[1]), float(s1 + s2))]
