"""Fixed per-circuit windows: where each corner starts (braking), peaks (apex) and ends (full throttle).

Every lap is cut at the *same* distances, so window times are comparable between drivers and sum
to the lap time. The boundaries come from the median behaviour of many verified laps, which is
stable even though a single lap's brake point is only good to about +/-10-20 m at 3.7 Hz sampling.
"""

from __future__ import annotations

from dataclasses import asdict, dataclass

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.signal import find_peaks

from .profiles import LapProfile

MIN_APEX_PROMINENCE_KPH = 12.0
BRAKE_PROBABILITY = 0.5
FULL_THROTTLE = 98.0
MAX_EXIT_M = 320.0
MAX_ENTRY_M = 420.0
MIN_LAPS = 8


@dataclass
class Window:
    index: int
    kind: str  # "corner" or "straight"
    start: float
    end: float
    apex: float | None  # distance of minimum speed (corners only)
    corners: list[int]  # circuit corner numbers that fall inside
    name: str
    speed_class: str | None  # slow / medium / fast (terciles of median apex speed)
    median_apex_speed: float | None

    def to_json(self) -> dict:
        return asdict(self)


def stack(profiles: list[LapProfile]) -> dict[str, np.ndarray]:
    """Stack laps on the shared grid."""
    return {
        "s": profiles[0].s,
        "speed": np.vstack([p.speed for p in profiles]),
        "throttle": np.vstack([p.throttle for p in profiles]),
        "brake": np.vstack([p.brake for p in profiles]),
    }


def _name(numbers: list[int]) -> str:
    if not numbers:
        return "corner"
    return f"T{numbers[0]}" if len(numbers) == 1 else f"T{numbers[0]}–T{numbers[-1]}"


def build_windows(
    profiles: list[LapProfile], corner_positions: list[tuple[int, float]], length: float
) -> list[Window]:
    """Windows from the median of `profiles` (each a verified lap on the shared grid)."""
    if len(profiles) < MIN_LAPS:
        raise ValueError(
            f"Need at least {MIN_LAPS} verified laps to place corner windows, got {len(profiles)}"
        )
    data = stack(profiles)
    s = data["s"]
    step = float(s[1] - s[0])
    speed = gaussian_filter1d(np.nanmedian(data["speed"], axis=0), 1.0)
    throttle = np.nanmedian(data["throttle"], axis=0)
    brake_p = np.nanmean(data["brake"], axis=0)

    # Apexes: prominent minima of the median speed. The lap is a loop, so search a wrapped copy.
    n = len(s)
    pad = n // 4  # the prefix below is exactly `pad` samples, so subtract the same `pad` afterwards
    wrapped = np.concatenate([speed[n - pad :], speed, speed[:pad]])
    peaks, _ = find_peaks(-wrapped, prominence=MIN_APEX_PROMINENCE_KPH)
    apex_idx = np.unique((peaks - pad) % n)
    apex_idx = apex_idx[(apex_idx > 0) & (apex_idx < n - 1)]
    apex_idx.sort()
    if len(apex_idx) == 0:
        return [Window(0, "straight", 0.0, length, None, [], "lap", None, None)]

    def first_true_back(mask: np.ndarray, from_i: int, limit: int) -> int | None:
        """Walk backwards from from_i; return the start of the contiguous True run that reaches it."""
        i = from_i
        steps = 0
        while i > 0 and steps < limit and mask[i]:
            i -= 1
            steps += 1
        return i + 1 if steps > 0 else None

    starts, ends = [], []
    for a in apex_idx:
        limit_back = int(MAX_ENTRY_M / step)
        braking = brake_p >= BRAKE_PROBABILITY
        # Start of the braking run that ends at (or just before) the apex, else the start of the lift.
        probe = a
        while probe > 0 and not braking[probe] and a - probe < int(120 / step):
            probe -= 1
        start = first_true_back(braking, probe, limit_back) if braking[probe] else None
        if start is None:
            i = a
            while i > 0 and a - i < limit_back and throttle[i] < FULL_THROTTLE:
                i -= 1
            start = i
        start = max(start - 1, 0)
        # Exit: first point after the apex where the median throttle is full again.
        j = a
        while j < n - 1 and j - a < int(MAX_EXIT_M / step) and throttle[j] < FULL_THROTTLE:
            j += 1
        starts.append(start)
        ends.append(j)

    # Resolve overlaps: a window may not extend into the next corner's braking.
    for k in range(len(apex_idx) - 1):
        if ends[k] > starts[k + 1]:
            ends[k] = starts[k + 1]
    # The loop closes: the last exit may not run past the first entry.
    if ends[-1] > n - 1:
        ends[-1] = n - 1
    if starts[0] < 0:
        starts[0] = 0

    speeds_at_apex = np.array([speed[a] for a in apex_idx])
    low, high = np.percentile(speeds_at_apex, [33.3, 66.7])

    def classify(v: float) -> str:
        return "slow" if v <= low else "fast" if v >= high else "medium"

    windows: list[Window] = []
    cursor = 0.0
    number = 0
    for k, a in enumerate(apex_idx):
        start_m, end_m = float(s[starts[k]]), float(s[ends[k]])
        if start_m > cursor + step:
            windows.append(Window(number, "straight", cursor, start_m, None, [], "straight", None, None))
            number += 1
        inside = sorted(c for c, pos in corner_positions if start_m - 25 <= pos <= end_m + 25)
        windows.append(
            Window(
                number,
                "corner",
                start_m,
                end_m,
                float(s[a]),
                inside,
                _name(inside),
                classify(float(speed[a])),
                float(speed[a]),
            )
        )
        number += 1
        cursor = end_m
    if cursor < length - step:
        windows.append(Window(number, "straight", cursor, length, None, [], "straight", None, None))
    # Name straights by the corners either side ("T2–T3 straight"); the start/finish straight is
    # split by the line into two windows, each named for the stretch it covers.
    corners_only = [w for w in windows if w.kind == "corner"]
    for i, w in enumerate(windows):
        if w.kind != "straight":
            continue
        before = next((x for x in reversed(windows[:i]) if x.kind == "corner"), None)
        after = next((x for x in windows[i + 1 :] if x.kind == "corner"), None)
        last_corner = corners_only[-1].name.split("–")[-1] if corners_only else "line"
        first_corner = corners_only[0].name.split("–")[0] if corners_only else "line"
        if before is None:
            w.name = f"main straight, line to {first_corner}"
        elif after is None:
            w.name = f"main straight, {last_corner} to the line"
        else:
            w.name = f"{before.name.split('–')[-1]}–{after.name.split('–')[0]} straight"
    return windows
