"""Align car telemetry to physical track distance and to official lap times.

Pipeline per driver:
  1. Clean raw position samples (drop the 0,0 placeholder rows), convert 1/10 m to m.
  2. Estimate and remove the clock offset between the CarData and Position streams.
  3. Project positions onto the circuit reference line -> monotone distance s(t).
  4. Cut laps at the physical start/finish crossings and compare with official lap times.

Nothing is invented: laps whose alignment cannot be verified are kept but flagged.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd
from scipy.interpolate import PchipInterpolator

from . import geometry as geo

OFFICIAL_TOLERANCE_S = 0.10
OFFICIAL_TOLERANCE_LOOSE_S = 0.25
STRETCH_LIMIT_S = 0.15
MAX_POSITION_GAP_S = 0.6  # gaps up to this are bridged silently
MAX_LAP_GAP_S = 2.0  # a lap with a longer telemetry gap is not comparable
CROSSING_SLACK_M = 150.0
THROTTLE_SENTINEL = 100.0


def seconds(series: pd.Series) -> np.ndarray:
    return series.dt.total_seconds().to_numpy(dtype=float)


@dataclass
class DriverTrack:
    """Everything known about one driver's session on the shared distance axis."""

    driver: str
    number: str
    t_car: np.ndarray
    s_unw: np.ndarray  # distance along reference line at car sample times (NaN if unknown)
    lateral: np.ndarray
    car: pd.DataFrame  # Speed, Throttle, Brake, nGear, RPM at car sample times
    xy: np.ndarray  # interpolated (x, y) in metres at car sample times
    clock_lag_s: float
    t_pos: np.ndarray = field(default_factory=lambda: np.empty(0))
    s_pos: np.ndarray = field(default_factory=lambda: np.empty(0))
    pos_xy: np.ndarray = field(default_factory=lambda: np.empty((0, 2)))


def clean_positions(pos: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    t = seconds(pos["SessionTime"])
    xy = pos[["X", "Y"]].to_numpy(dtype=float) / 10.0
    ok = ~((pos["X"].to_numpy() == 0) & (pos["Y"].to_numpy() == 0)) & np.isfinite(xy).all(axis=1)
    order = np.argsort(t[ok], kind="stable")
    return t[ok][order], xy[ok][order]


def clean_car(car: pd.DataFrame) -> pd.DataFrame:
    out = car[["SessionTime", "Speed", "Throttle", "Brake", "nGear", "RPM"]].copy()
    out["t"] = seconds(out["SessionTime"])
    out = out.drop(columns="SessionTime").sort_values("t", kind="stable").reset_index(drop=True)
    # Throttle values above 100 are a sentinel (e.g. 104 = unavailable), not a measurement.
    throttle = out["Throttle"].astype(float)
    out["Throttle"] = throttle.where(throttle <= THROTTLE_SENTINEL)
    out["Brake"] = out["Brake"].astype(bool)
    return out


def estimate_clock_lag(
    t_car: np.ndarray,
    speed_kph: np.ndarray,
    t_pos: np.ndarray,
    xy: np.ndarray,
    max_lag_s: float = 0.8,
    step_s: float = 0.02,
) -> float:
    """Lag (s) to subtract from position timestamps so they line up with CarData.

    Uses the correlation between speed from CarData and |d(x,y)/dt| from Position
    while the car is moving fast enough for both to be informative.
    """
    if len(t_car) < 50 or len(t_pos) < 50:
        return 0.0
    dt = np.diff(t_pos)
    ok = (dt > 0.05) & (dt < 0.6)
    mid = 0.5 * (t_pos[1:] + t_pos[:-1])[ok]
    speed_pos = (np.hypot(*np.diff(xy, axis=0).T)[ok] / dt[ok]) * 3.6
    if len(mid) < 50:
        return 0.0
    start = max(t_car[0], mid[0]) + 2.0
    end = min(t_car[-1], mid[-1]) - 2.0
    # Malformed timestamps must never allocate a grid spanning days between meetings.
    if not np.isfinite([start, end]).all() or end - start > 13 * 3600:
        return 0.0
    grid = np.arange(start, end, step_s)
    if len(grid) < 200:
        return 0.0
    car_on_grid = np.interp(grid, t_car, speed_kph)
    lags = np.arange(-max_lag_s, max_lag_s + 1e-9, step_s)
    best_lag, best_score = 0.0, -np.inf
    moving = car_on_grid > 60
    if moving.sum() < 100:
        return 0.0
    grid = grid[moving]
    car_on_grid = car_on_grid[moving]
    for lag in lags:
        pos_on_grid = np.interp(grid + lag, mid, speed_pos)
        score = -np.mean(np.abs(car_on_grid - pos_on_grid))
        if score > best_score:
            best_score, best_lag = score, float(lag)
    return best_lag


def build_driver_track(
    session,
    driver_number: str,
    abbreviation: str,
    ref: geo.ReferenceLine,
    seed_index: int | None = None,
) -> DriverTrack | None:
    if driver_number not in session.car_data or driver_number not in session.pos_data:
        return None
    car = clean_car(session.car_data[driver_number])
    t_pos, xy = clean_positions(session.pos_data[driver_number])
    if len(car) < 100 or len(t_pos) < 100:
        return None

    lag = estimate_clock_lag(car["t"].to_numpy(), car["Speed"].to_numpy(dtype=float), t_pos, xy)
    t_pos_corr = t_pos - lag

    s_pos, lat_pos = geo.project_monotone(ref, t_pos_corr, xy, seed_index=seed_index)
    finite = np.isfinite(s_pos)
    if finite.sum() < 100:
        return None

    tp, sp, latp, xyp = t_pos_corr[finite], s_pos[finite], lat_pos[finite], xy[finite]
    # Remove residual backward jitter so distance is monotone, then interpolate to car times.
    sp = np.maximum.accumulate(sp)
    uniq = np.concatenate([[True], np.diff(sp) > 0])
    t_car = car["t"].to_numpy()
    in_range = (t_car >= tp[0]) & (t_car <= tp[-1])
    s_car = np.full(len(t_car), np.nan)
    lat_car = np.full(len(t_car), np.nan)
    xy_car = np.full((len(t_car), 2), np.nan)
    if uniq.sum() > 3:
        interp_s = PchipInterpolator(tp[uniq], sp[uniq], extrapolate=False)
        s_car[in_range] = interp_s(t_car[in_range])
    lat_car[in_range] = np.interp(t_car[in_range], tp, latp)
    xy_car[in_range, 0] = np.interp(t_car[in_range], tp, xyp[:, 0])
    xy_car[in_range, 1] = np.interp(t_car[in_range], tp, xyp[:, 1])
    return DriverTrack(
        driver=abbreviation,
        number=driver_number,
        t_car=t_car,
        s_unw=s_car,
        lateral=lat_car,
        car=car,
        xy=xy_car,
        clock_lag_s=lag,
        t_pos=tp,
        s_pos=sp,
        pos_xy=xyp,
    )


def crossing_time(track: DriverTrack, target_s: float, near_t: float, window_s: float = 8.0) -> float:
    """Time at which the driver's distance reaches target_s, searched around near_t."""
    lo = np.searchsorted(track.t_pos, near_t - window_s)
    hi = np.searchsorted(track.t_pos, near_t + window_s)
    if hi - lo < 2:
        return float("nan")
    s = track.s_pos[lo:hi]
    t = track.t_pos[lo:hi]
    if s[0] > target_s or s[-1] < target_s:
        return float("nan")
    i = int(np.searchsorted(s, target_s, side="left"))
    if i == 0:
        return float(t[0])
    s0, s1 = s[i - 1], s[i]
    if s1 == s0:
        return float(t[i])
    return float(t[i - 1] + (target_s - s0) / (s1 - s0) * (t[i] - t[i - 1]))


def s_at(track: DriverTrack, t: float) -> float:
    if len(track.t_pos) < 2 or t < track.t_pos[0] or t > track.t_pos[-1]:
        return float("nan")
    return float(np.interp(t, track.t_pos, track.s_pos))


def max_gap_in(track: DriverTrack, t0: float, t1: float) -> float:
    lo = np.searchsorted(track.t_pos, t0)
    hi = np.searchsorted(track.t_pos, t1)
    if hi - lo < 2:
        return float("inf")
    times = np.concatenate([[t0], track.t_pos[lo:hi], [t1]])
    return float(np.max(np.diff(times)))


@dataclass
class LapWindow:
    lap: int
    t_start: float
    t_end: float
    k_start: int  # lap distance s_lap = s_unw - k_start * L
    duration: float
    official: float
    error_s: float
    standing_start: bool
    path_error: float  # |integral(v dt) - raw polyline length| / polyline length
    max_gap_s: float
    sector_s: tuple[float, float]  # lap distance at official sector 1 / 2 completion


def lap_windows(session, track: DriverTrack, ref: geo.ReferenceLine) -> list[LapWindow]:
    laps = session.laps[session.laps["Driver"] == track.driver]
    windows: list[LapWindow] = []
    length = ref.length
    race_like = session.name in ("Race", "Sprint")
    for _, lap in laps.iterrows():
        number = int(lap["LapNumber"])
        if pd.isna(lap["Time"]) or pd.isna(lap["LapStartTime"]):
            continue
        t0, t1 = lap["LapStartTime"].total_seconds(), lap["Time"].total_seconds()
        official = lap["LapTime"].total_seconds() if pd.notna(lap["LapTime"]) else float("nan")
        s1 = s_at(track, t1)
        if not np.isfinite(s1):
            continue
        k1 = int(round(s1 / length))
        if abs(s1 - k1 * length) > CROSSING_SLACK_M:
            continue
        k0 = k1 - 1
        standing = number == 1 and race_like
        t_end = crossing_time(track, k1 * length, t1)
        t_start = t0 if standing else crossing_time(track, k0 * length, t0)
        if not (np.isfinite(t_end) and np.isfinite(t_start)) or t_end <= t_start:
            continue
        duration = t_end - t_start
        error = duration - official if np.isfinite(official) else float("nan")

        lo, hi = np.searchsorted(track.t_pos, t_start), np.searchsorted(track.t_pos, t_end)
        raw_len = (
            float(np.hypot(*np.diff(track.pos_xy[lo:hi], axis=0).T).sum()) if hi - lo > 2 else float("nan")
        )
        c_lo, c_hi = np.searchsorted(track.t_car, t_start), np.searchsorted(track.t_car, t_end)
        speeds = track.car["Speed"].to_numpy(dtype=float)[c_lo:c_hi] / 3.6
        dts = np.diff(track.t_car[c_lo:c_hi], prepend=track.t_car[c_lo : c_lo + 1])
        integral = float((speeds * dts).sum()) if c_hi - c_lo > 2 else float("nan")
        path_error = abs(integral - raw_len) / raw_len if raw_len and np.isfinite(raw_len) else float("nan")

        sec = []
        for col in ("Sector1SessionTime", "Sector2SessionTime"):
            value = lap.get(col)
            if pd.notna(value):
                sec.append(s_at(track, value.total_seconds()) - k0 * length)
            else:
                sec.append(float("nan"))
        windows.append(
            LapWindow(
                lap=number,
                t_start=t_start,
                t_end=t_end,
                k_start=k0,
                duration=duration,
                official=official,
                error_s=error,
                standing_start=standing,
                path_error=path_error,
                max_gap_s=max(
                    max_gap_in(track, t_start, t_end),
                    float(np.diff(np.r_[t_start, track.t_car[c_lo:c_hi], t_end]).max()),
                ),
                sector_s=(sec[0], sec[1]),
            )
        )
    return windows
