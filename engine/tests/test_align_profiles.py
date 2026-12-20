import numpy as np
import pandas as pd

from f1engine.derive import align, duel
from f1engine.derive.profiles import make_profile


def test_clock_lag_is_recovered():
    rng = np.random.default_rng(1)
    t_car = np.arange(0, 600, 0.27)
    speed = 150 + 120 * np.sin(t_car / 9) + 40 * np.sin(t_car / 2.3)
    fine = np.arange(0, 600, 0.01)
    travelled = np.cumsum(np.interp(fine, t_car, speed) / 3.6) * 0.01  # true position along the path
    for true_lag in (0.3, -0.2, 0.0):
        t_pos = np.arange(1, 590, 0.26) + true_lag  # position stamps run `true_lag` late
        x = np.interp(t_pos - true_lag, fine, travelled)
        xy = np.column_stack([x, rng.normal(0, 0.05, len(x))])
        lag = align.estimate_clock_lag(t_car, speed, t_pos, xy)
        assert abs(lag - true_lag) <= 0.06, (true_lag, lag)


def _lap_frame(lap_time, length, speed_fn):
    s = np.linspace(0.0, length, 400)
    v = speed_fn(s)
    t = np.concatenate([[0.0], np.cumsum(np.diff(s) / ((v[1:] + v[:-1]) / 2 / 3.6))])
    t *= lap_time / t[-1]
    n = len(s)
    return pd.DataFrame(
        {
            "t_lap": t,
            "s": s,
            "speed": v,
            "throttle": np.full(n, 100.0),
            "brake": np.zeros(n, dtype=bool),
            "gear": np.full(n, 7),
            "rpm": np.full(n, 11000.0),
            "x": s,
            "y": np.zeros(n),
        }
    )


def test_delta_reproduces_official_difference_and_sums_segments():
    length = 5000.0
    fast = make_profile(_lap_frame(90.000, length, lambda s: 200 + 0 * s), 90.000, length)
    slow = make_profile(_lap_frame(90.534, length, lambda s: 200 + 0 * s), 90.534, length)
    d = duel.delta_time(fast, slow)
    assert d[0] == 0.0
    assert abs(d[-1] - 0.534) < 1e-9
    gains = duel.segment_gains(fast, slow, length)
    assert abs(gains["loss"].sum() - 0.534) < 1e-6
    assert np.isclose(gains["edges"][-1], length)


def test_time_is_lost_where_the_slow_lap_is_slow():
    length = 4000.0
    base = lambda s: np.full_like(s, 250.0)  # noqa: E731
    slow_section = lambda s: np.where((s > 1000) & (s < 1500), 200.0, 250.0)  # noqa: E731

    def timed(fn):
        frame = _lap_frame(1.0, length, fn)  # raw, un-normalised elapsed time
        frame["t_lap"] = frame["t_lap"] / frame["t_lap"].iloc[-1]
        return frame

    f_ref, f_slow = _lap_frame(80.0, length, base), _lap_frame(80.0, length, slow_section)
    raw_ref = make_profile(f_ref, 80.0, length)
    # Use physical elapsed times: re-derive from speed instead of normalising to the same total.
    t_slow = np.concatenate(
        [
            [0.0],
            np.cumsum(
                np.diff(f_slow["s"])
                / ((f_slow["speed"][1:].to_numpy() + f_slow["speed"][:-1].to_numpy()) / 2 / 3.6)
            ),
        ]
    )
    f_slow["t_lap"] = t_slow
    slow = make_profile(f_slow, float(t_slow[-1]), length)
    gains = duel.segment_gains(raw_ref, slow, length)
    lost_in_slow_stretch = gains["loss"][(gains["edges"][:-1] >= 1000) & (gains["edges"][1:] <= 1500)].sum()
    assert lost_in_slow_stretch > 0.8 * gains["loss"].sum()


def test_throttle_sentinel_is_masked_not_clipped():
    frame = pd.DataFrame(
        {
            "Speed": [100.0] * 200,
            "Throttle": [104.0] * 100 + [60.0] * 100,
            "Brake": [False] * 200,
            "nGear": [3] * 200,
            "RPM": [9000.0] * 200,
            "SessionTime": pd.to_timedelta(np.arange(200) * 0.25, unit="s"),
        }
    )
    cleaned = align.clean_car(frame)
    assert cleaned["Throttle"].iloc[:100].isna().all()
    assert (cleaned["Throttle"].iloc[100:] == 60.0).all()


def test_lag_estimation_rejects_gaps_between_weekends(monkeypatch):
    t = np.arange(100) * 0.25
    t[50:] += 12 * 86400
    xy = np.column_stack([t * 60, t * 0])
    speed = np.full_like(t, 216)

    def unexpected_grid(*args):
        raise AssertionError("Refusing to interpolate over a 12-day gap")

    monkeypatch.setattr(align.np, "arange", unexpected_grid)
    assert align.estimate_clock_lag(t, speed, t, xy) == 0
