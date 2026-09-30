"""Per-lap metrics inside the fixed circuit windows, and lap-level time-spent shares.

Trust levels (3.7 Hz sampling, about 22 m between samples at 300 km/h, integer km/h, on/off brake):
reported directly: window time, minimum speed, gear at apex, time-spent shares.
single-lap noisy (report medians over >= 5 laps): brake point, throttle pickup.
never reported: peak deceleration. `decel_ms2` is the average over the braking zone only.
"""

from __future__ import annotations

import numpy as np
import pandas as pd

from .profiles import LapProfile
from .windows import FULL_THROTTLE, Window

ACCEL_BANDS_KPH = [(60, 100), (100, 150), (150, 200), (200, 250), (250, 300), (300, 400)]
ACCEL_SPAN_STEPS = 10  # +/- 50 m on the 5 m grid
MIN_ACCEL_POINTS = 4
LIFT_THROTTLE = 5.0
MIN_BRAKE_TIME_S = 0.6
BRAKE_LOOKBACK_M = 60.0
GEARS = 8


def _interp_t(p: LapProfile, s: float) -> float:
    return float(np.interp(s, p.s, p.t))


def _window_row(p: LapProfile, w: Window) -> dict:
    step = float(p.s[1] - p.s[0])
    lo = int(np.searchsorted(p.s, w.start))
    hi = int(np.searchsorted(p.s, w.end, side="right")) - 1
    hi = max(hi, lo + 1)
    sl = slice(lo, hi + 1)
    s, v, th, br, gear = p.s[sl], p.speed[sl], p.throttle[sl], p.brake[sl] >= 0.5, p.gear[sl]
    dt = np.diff(p.t[sl], prepend=p.t[lo])
    t0, t1 = _interp_t(p, w.start), _interp_t(p, w.end)
    total = max(t1 - t0, 1e-6)

    full = (th >= FULL_THROTTLE) & ~br
    lift = (th < LIFT_THROTTLE) & ~br
    row: dict = {
        "window": w.index,
        "time": t1 - t0,
        "v_start": float(v[0]),
        "v_end": float(v[-1]),
        "share_full": float(dt[full].sum() / total),
        "share_brake": float(dt[br].sum() / total),
        "share_lift": float(dt[lift].sum() / total),
    }
    if w.kind == "straight":
        peak = int(np.nanargmax(v))
        braking_after = np.flatnonzero(br[peak:])
        end_i = peak + int(braking_after[0]) if len(braking_after) else len(v) - 1
        row.update({"v_max": float(v[peak]), "s_vmax": float(s[peak]), "v_fall": float(v[peak] - v[end_i])})
        return row

    a = int(np.nanargmin(v))
    apex_s = float(s[a])
    t_apex = _interp_t(p, apex_s)
    row.update(
        {
            "v_min": float(v[a]),
            "apex_s": apex_s,
            "entry_time": t_apex - t0,
            "exit_time": t1 - t_apex,
            "gear_apex": int(gear[a]),
        }
    )

    # Braking: look a little before the window start, since a single lap can brake earlier than the median.
    b_lo = int(np.searchsorted(p.s, w.start - BRAKE_LOOKBACK_M))
    b_sl = slice(b_lo, lo + a + 1)
    braking = p.brake[b_sl] >= 0.5
    if braking.any():
        first = int(np.argmax(braking))
        onset_s = float(p.s[b_sl][first])
        last_on = b_sl.start + int(np.flatnonzero(braking)[-1])
        release_s = float(p.s[last_on])
        b_dt = np.diff(p.t[b_sl], prepend=p.t[b_sl.start])
        brake_time = float(b_dt[braking].sum())
        v_onset = float(p.speed[b_sl][first])
        v_release = float(p.speed[last_on])
        row.update(
            {
                "brake_point_m": apex_s - onset_s,
                "brake_len_m": float(braking.sum() * step),
                "brake_time": brake_time,
                "v_brake_on": v_onset,
                "decel_ms2": (v_onset - v_release) / 3.6 / brake_time
                if brake_time >= MIN_BRAKE_TIME_S
                else np.nan,
                "release_to_apex_m": apex_s - release_s,
            }
        )
    # Throttle: when it first comes back in after braking (>=10 %, measured from the apex, so a
    # negative number means the driver was already on the throttle before the apex) and when it is
    # full (>=98 %).
    search_from = a
    if braking.any():
        search_from = max(int(np.searchsorted(s, release_s)), 0) if release_s >= s[0] else 0
    on = np.flatnonzero(th[search_from:] >= 10)
    if len(on):
        s_on = float(s[search_from + on[0]])
        row["throttle_on_m"] = s_on - apex_s
    up98 = np.flatnonzero(th[a:] >= FULL_THROTTLE)
    if len(up98):
        s_full = float(s[a + up98[0]])
        row["full_m"] = s_full - apex_s
        row["apex_to_full_time"] = _interp_t(p, s_full) - t_apex
        if len(on):
            row["ramp_time"] = _interp_t(p, s_full) - _interp_t(p, s_on)
    # Lift: throttle closed without braking (harvesting in 2026), measured in distance and time.
    row["lift_m"] = float(lift.sum() * step)
    row["lift_time"] = float(dt[lift].sum())
    return row


def lap_window_table(p: LapProfile, windows: list[Window], driver: str, lap: int) -> pd.DataFrame:
    rows = [_window_row(p, w) for w in windows]
    frame = pd.DataFrame(rows)
    frame.insert(0, "lap", lap)
    frame.insert(0, "driver", driver)
    return frame


def full_throttle_acceleration(p: LapProfile) -> dict[str, float | None]:
    """Median acceleration (m/s^2) at full throttle in each speed band.

    a = d(v^2/2)/ds over +/-50 m. Speeds are whole km/h at ~3.7 Hz, so acceleration from consecutive
    samples is useless, but energy change over 100 m is good to about 0.1 m/s^2. A point counts only
    if throttle stayed full and the brake stayed off over the whole span. The figure still includes
    slipstream, wind, gradient and the car's energy deployment at that moment, which is why it is
    shown as an indicator and not a power measurement.
    """
    v = p.speed / 3.6
    n = len(v)
    k = ACCEL_SPAN_STEPS
    out: dict[str, float | None] = {}
    if n <= 2 * k + 1:
        return {f"a{lo}": None for lo, _ in ACCEL_BANDS_KPH}
    idx = np.arange(k, n - k)
    accel = (v[idx + k] ** 2 - v[idx - k] ** 2) / (2.0 * (p.s[idx + k] - p.s[idx - k]))
    full = (p.throttle >= FULL_THROTTLE) & (p.brake < 0.5)
    window = np.lib.stride_tricks.sliding_window_view(full, 2 * k + 1).all(axis=1)
    centre_kph = p.speed[idx]
    for lo, hi in ACCEL_BANDS_KPH:
        pick = window & (centre_kph >= lo) & (centre_kph < hi) & np.isfinite(accel)
        out[f"a{lo}"] = float(np.median(accel[pick])) if pick.sum() >= MIN_ACCEL_POINTS else None
    return out


def lap_summary(p: LapProfile) -> dict:
    """Time-spent shares for the whole lap (by time and by distance) and gear usage by time."""
    dt = np.diff(p.t, prepend=p.t[0])
    total_t = max(p.t[-1] - p.t[0], 1e-6)
    br = p.brake >= 0.5
    th = p.throttle
    full = (th >= FULL_THROTTLE) & ~br
    lift = (th < LIFT_THROTTLE) & ~br
    part = ~full & ~br & ~lift
    out = {
        "top_speed": float(np.nanmax(p.speed)),
        "min_speed": float(np.nanmin(p.speed)),
        "pct_full": float(dt[full].sum() / total_t),
        "pct_brake": float(dt[br].sum() / total_t),
        "pct_lift": float(dt[lift].sum() / total_t),
        "pct_part": float(dt[part].sum() / total_t),
        "dist_full": float(full.mean()),
        "dist_brake": float(br.mean()),
        "dist_lift": float(lift.mean()),
        "dist_part": float(part.mean()),
        "shifts": int(np.count_nonzero(np.diff(p.gear) != 0)),
        "avg_speed": float(p.s[-1] - p.s[0]) / total_t * 3.6,
    }
    for g in range(1, GEARS + 1):
        out[f"gear{g}"] = float(dt[p.gear == g].sum() / total_t)
    out.update({k: (np.nan if v is None else v) for k, v in full_throttle_acceleration(p).items()})
    return out
