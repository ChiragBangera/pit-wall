"""End-to-end checks on real laps (2026 Azerbaijan qualifying), runnable offline.

The fixture holds the two fastest verified laps of the twelve quickest drivers: aligned samples
as written by the pipeline. Everything downstream (profiles, windows, corner metrics, noise floor)
is run on it, so a change that breaks real signals fails here even when the synthetic tests pass.
"""

import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from f1engine.derive import corner_metrics, duel, noise
from f1engine.derive.profiles import lap_anchors, make_profile
from f1engine.derive.windows import build_windows

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture(scope="module")
def data():
    info = json.loads((FIXTURES / "baku_q_info.json").read_text())
    samples = pd.read_parquet(FIXTURES / "baku_q_samples.parquet")
    laps = pd.read_parquet(FIXTURES / "baku_q_laps.parquet")
    return info, samples, laps


@pytest.fixture(scope="module")
def profiles(data):
    info, samples, laps = data
    indexed = samples.set_index(["driver", "lap"]).sort_index()
    out = {}
    for row in laps.to_dict("records"):
        anchors = lap_anchors(pd.Series(row), info["sector_lines"])
        profile = make_profile(
            indexed.loc[(row["driver"], row["lap"])], row["lap_time"], info["length"], anchors=anchors
        )
        assert profile is not None
        out[(row["driver"], row["lap"])] = profile
    return out


def test_every_profile_starts_at_zero_and_ends_at_the_official_lap_time(profiles, data):
    _, _, laps = data
    official = {(r["driver"], r["lap"]): r["lap_time"] for r in laps.to_dict("records")}
    for key, p in profiles.items():
        assert p.t[0] == 0.0
        assert abs(p.t[-1] - official[key]) < 1e-9
        assert np.all(np.diff(p.t) >= 0), f"time must never run backwards ({key})"
        assert np.isfinite(p.speed).all()


def test_time_is_pinned_to_official_sector_times_at_the_sector_lines(profiles, data):
    info, _, laps = data
    row = laps.iloc[0].to_dict()
    p = profiles[(row["driver"], row["lap"])]
    s1_line, s2_line = info["sector_lines"]
    assert abs(np.interp(s1_line, p.s, p.t) - row["sector1"]) < 0.01
    assert abs(np.interp(s2_line, p.s, p.t) - (row["sector1"] + row["sector2"])) < 0.01


def test_the_gap_at_the_finish_equals_the_official_lap_time_difference(profiles):
    keys = sorted(profiles, key=lambda k: profiles[k].lap_time)
    fast, slow = profiles[keys[0]], profiles[keys[-1]]
    gap = duel.delta_time(fast, slow)
    assert abs(gap[-1] - (slow.lap_time - fast.lap_time)) < 1e-9


def test_windows_tile_the_lap_and_locate_real_corners(profiles, data):
    info, _, _ = data
    windows = build_windows(list(profiles.values()), [tuple(c) for c in info["corners"]], info["length"])
    assert windows[0].start == 0.0 and abs(windows[-1].end - info["length"]) < 1e-6
    for a, b in zip(windows, windows[1:], strict=False):
        assert abs(a.end - b.start) < 1e-6, "windows must be contiguous"
    corners = [w for w in windows if w.kind == "corner"]
    assert 7 <= len(corners) <= 14
    for w in corners:
        assert w.start < w.apex < w.end
        assert 50 < w.median_apex_speed < 200
    assert [w.apex for w in corners] == sorted(w.apex for w in corners)


def test_window_times_sum_exactly_to_the_lap_time_and_metrics_are_physical(profiles, data):
    info, _, _ = data
    windows = build_windows(list(profiles.values()), [tuple(c) for c in info["corners"]], info["length"])
    for (driver, lap), p in list(profiles.items())[:8]:
        table = corner_metrics.lap_window_table(p, windows, driver, lap)
        assert abs(table["time"].sum() - p.lap_time) < 1e-6
        corners = table[table["brake_point_m"].notna()]
        assert len(corners) >= 6
        assert corners["brake_point_m"].between(15, 400).all()
        assert corners["v_min"].between(40, 250).all()
        assert corners["brake_time"].between(0.2, 6).all()
        decel = corners["decel_ms2"].dropna()
        assert decel.between(3, 45).all(), "average braking deceleration should be roughly 0.3 g to 4.5 g"
        both = table[table["entry_time"].notna()]
        assert np.allclose(both["entry_time"] + both["exit_time"], both["time"], atol=1e-6)


def test_lap_summaries_add_up(profiles):
    for p in list(profiles.values())[:6]:
        s = corner_metrics.lap_summary(p)
        assert abs(s["pct_full"] + s["pct_part"] + s["pct_lift"] + s["pct_brake"] - 1.0) < 1e-6
        assert 0.4 < s["pct_full"] < 0.8
        assert 0.1 < s["pct_brake"] < 0.35
        assert 300 < s["top_speed"] < 345
        gear_total = sum(s[f"gear{g}"] for g in range(1, 9))
        assert abs(gear_total - 1.0) < 0.02


def test_measured_timing_noise_is_small(data):
    info, samples, laps = data
    result = noise.measure_noise_floor(laps, samples, info["length"], info["sector_lines"])
    assert result["laps_measured"] >= 15
    assert 0.0 < result["measurement_p90_s"] < 0.06


def test_acceleration_falls_away_at_high_speed(profiles):
    bands = [corner_metrics.full_throttle_acceleration(p) for p in profiles.values()]
    mid = [b["a200"] for b in bands if b["a200"] is not None]
    high = [b["a300"] for b in bands if b["a300"] is not None]
    assert mid and np.median(mid) > 3.0
    assert high and np.median(high) < np.median(mid)


def test_numbered_turns_include_flat_bends_and_share_exact_entry_and_exit(profiles, data):
    from f1engine.derive import turns

    info, _, laps = data
    circuit = {**info, "corners": [{"number": n, "s": s} for n, s in info["corners"]]}
    pair = list(profiles.values())[:2]
    measured = turns.compare(circuit, pair)
    assert len(measured) == 20
    assert all(a["end"] <= b["start"] for a, b in zip(measured, measured[1:], strict=False))
    for t in measured:
        for p, row in zip(pair, t["values"], strict=True):
            assert abs(row["time"] - row["entry"] - row["exit"]) < 1e-9
            assert abs(row["time"] - np.diff(np.interp([t["start"], t["end"]], p.s, p.t))[0]) < 1e-9
            assert -1e-8 <= row["throttle"] <= 100 + 1e-8
            if t["end"] - t["s"] < 100:
                assert row["accel"] is None
    indexed = data[1].set_index(["driver", "lap"]).sort_index()
    ranked = turns.leaderboard(circuit, laps, indexed, "best")
    assert all(len(t["drivers"]) == 12 for t in ranked)
    assert all(t["drivers"][0]["time"] <= t["drivers"][-1]["time"] for t in ranked)
    assert not any(t["drivers"] for t in turns.leaderboard(circuit, laps, indexed, "pace"))


def test_acceleration_distance_average_and_shared_brake_reference(profiles):
    from dataclasses import replace

    from f1engine.derive import turns

    p = next(iter(profiles.values()))
    speed = np.sqrt(30**2 + 2 * 3 * p.s) * 3.6
    p = replace(p, speed=speed, brake=(p.s >= 120) & (p.s < 190), throttle=np.where(p.s < 220, 0, 100))
    a = turns.acceleration(p)
    assert np.isnan(a[0]) and np.isnan(a[-1])
    assert np.allclose(a[np.isfinite(a)], 3)
    m = turns.measure(p, {"start": 100, "s": 200, "end": 340})
    assert m["brake"] == 80 and m["full"] == 20 and np.isclose(m["accel"], 3)
    assert turns.measure(p, {"start": 150, "s": 200, "end": 340})["brake"] is None
