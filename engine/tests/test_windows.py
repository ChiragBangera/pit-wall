"""Corner windows: apexes must land on the grid point where the median speed is lowest."""

import numpy as np
import pytest

from f1engine.derive.profiles import LapProfile
from f1engine.derive.windows import MIN_LAPS, build_windows

STEP = 5.0


def synthetic_lap(n: int, apexes: list[int]) -> LapProfile:
    """A lap on an n-point grid: 300 km/h with a braking dip to 90 km/h at each apex index."""
    idx = np.arange(n)
    speed = np.full(n, 300.0)
    for a in apexes:
        # distance to the apex around the loop, so a dip near the line wraps
        d = np.minimum(np.abs(idx - a), n - np.abs(idx - a))
        speed -= 210.0 * np.exp(-0.5 * (d / 9.0) ** 2)
    near = np.zeros(n, dtype=bool)
    for a in apexes:
        d = (a - idx) % n
        near |= d < 25  # braking in the 25 grid points before each apex
    throttle = np.where(speed < 240.0, 0.0, 100.0)
    return LapProfile(
        s=idx * STEP,
        t=np.cumsum(STEP / (speed / 3.6)),
        speed=speed,
        throttle=throttle,
        brake=near.astype(float),
        gear=np.full(n, 6.0),
        rpm=np.full(n, 10000.0),
        x=idx * STEP,
        y=np.zeros(n),
        lap_time=90.0,
    )


@pytest.mark.parametrize("n", [1188, 1189, 1190, 1191])
def test_apex_sits_on_the_speed_minimum_whatever_the_grid_size(n):
    """The wrapped search window used to be padded and un-padded by different amounts when n % 4 != 0,
    which put every apex one grid step (5 m) late."""
    apexes = [300, n // 2, n - 40]
    laps = [synthetic_lap(n, apexes) for _ in range(MIN_LAPS)]
    windows = build_windows(laps, [], n * STEP)
    found = sorted(w.apex for w in windows if w.kind == "corner")
    assert found == [a * STEP for a in sorted(apexes)]


def test_apex_near_the_start_line_is_found_across_the_wrap():
    n = 1189
    laps = [synthetic_lap(n, [4, 600]) for _ in range(MIN_LAPS)]
    windows = build_windows(laps, [], n * STEP)
    found = sorted(w.apex for w in windows if w.kind == "corner")
    assert found == [4 * STEP, 600 * STEP]


def test_sessions_aligned_to_different_reference_lines_are_not_mixed():
    from f1engine.derive.artifacts import same_reference_frame

    def session(length, start):
        return {"circuit": {"length": length, "outline": [list(start), [start[0] + 10.0, start[1]]]}}

    base = session(5000.0, (0.0, 0.0))
    assert same_reference_frame(base, session(5000.4, (0.5, 0.2)))
    assert not same_reference_frame(base, session(5000.0, (300.0, 40.0)))  # the lap starts elsewhere
    assert not same_reference_frame(base, session(5037.0, (0.0, 0.0)))  # a longer (folded) line
