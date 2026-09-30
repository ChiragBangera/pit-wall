"""The wording of each difference must agree with the numbers, from the gainer's point of view."""

import pandas as pd

from f1engine.derive import explain


def _row(**kw):
    return pd.Series(kw)


def _windows(kind="corner"):
    return [
        {
            "index": 0,
            "name": "T1" if kind == "corner" else "T1–T2 straight",
            "kind": kind,
            "speed_class": "slow",
        }
    ]


def _table(**kw):
    return pd.DataFrame([{"window": 0, **kw}])


CTX = explain.Context(True, [])


def test_gainer_who_brakes_later_and_carries_more_speed():
    a = _table(time=4.30, brake_point_m=120.0, v_brake_on=290.0, v_min=100.0, full_m=60.0, lift_time=0.0)
    b = _table(time=4.20, brake_point_m=100.0, v_brake_on=290.0, v_min=106.0, full_m=40.0, lift_time=0.0)
    (rec,) = explain.compare_windows(_windows(), a, b, ("AAA", "BBB"), 0.03, CTX)
    assert rec["gainer"] == "BBB" and rec["delta_time"] < 0
    text = rec["sentence"]
    assert "brakes 20 m later" in text
    assert "6 km/h more minimum speed" in text
    assert "full throttle 20 m sooner" in text


def test_gainer_who_brakes_earlier_is_described_as_earlier():
    a = _table(time=4.20, brake_point_m=100.0, v_brake_on=290.0, v_min=100.0)
    b = _table(time=4.30, brake_point_m=120.0, v_brake_on=290.0, v_min=100.0)
    (rec,) = explain.compare_windows(_windows(), a, b, ("AAA", "BBB"), 0.03, CTX)
    assert rec["gainer"] == "AAA"
    assert "brakes 20 m later" in rec["sentence"]  # AAA brakes 100 m before the apex, BBB 120 m: AAA is later


def test_gainer_with_lower_minimum_speed_and_later_throttle_is_not_flattered():
    a = _table(time=4.20, v_min=110.0, full_m=30.0, lift_time=0.0)
    b = _table(time=4.30, v_min=100.0, full_m=70.0, lift_time=0.4)
    a2 = _table(time=4.20, v_min=100.0, full_m=70.0, lift_time=0.4)
    b2 = _table(time=4.30, v_min=110.0, full_m=30.0, lift_time=0.0)
    (good,) = explain.compare_windows(_windows(), a, b, ("AAA", "BBB"), 0.03, CTX)
    assert "10 km/h more minimum speed" in good["sentence"]
    assert "full throttle 40 m sooner" in good["sentence"]
    assert "0.40 s less off the throttle" in good["sentence"]
    (odd,) = explain.compare_windows(_windows(), a2, b2, ("AAA", "BBB"), 0.03, CTX)
    # AAA gained time while carrying 10 km/h LESS speed and getting on the throttle later.
    assert "10 km/h less minimum speed" in odd["sentence"]
    assert "full throttle 40 m later" in odd["sentence"]


def test_differences_below_resolution_are_not_reported():
    a = _table(time=4.30, brake_point_m=100.0, v_brake_on=290.0, v_min=100.0)
    b = _table(time=4.20, brake_point_m=92.0, v_brake_on=290.0, v_min=101.0)  # 8 m, 1 km/h: inside noise
    (rec,) = explain.compare_windows(_windows(), a, b, ("AAA", "BBB"), 0.03, CTX)
    assert rec["facts"] == []
    assert "no single measured difference" in rec["sentence"]


def test_time_difference_inside_noise_floor_is_not_significant():
    a = _table(time=4.300, v_min=100.0)
    b = _table(time=4.280, v_min=120.0)
    (rec,) = explain.compare_windows(_windows(), a, b, ("AAA", "BBB"), 0.03, CTX)
    assert rec["significant"] is False and rec["facts"] == []


def test_narrative_is_withheld_when_laps_are_not_like_for_like():
    a = {"compound": "SOFT", "tyre_life": 3, "track_status": "1", "session": "Q"}
    b = {"compound": "HARD", "tyre_life": 20, "track_status": "1", "session": "Q"}
    ctx = explain.lap_context(a, b)
    assert not ctx.like_for_like and "different tyres" in ctx.reasons[0]
    ta = _table(time=4.30, v_min=100.0)
    tb = _table(time=4.20, v_min=110.0)
    (rec,) = explain.compare_windows(_windows(), ta, tb, ("AAA", "BBB"), 0.03, ctx)
    assert rec["sentence"] is None
    assert rec["facts"], "measured differences are still listed"


def test_straight_speed_wording():
    a = _table(time=8.0, v_max=300.0, v_fall=2.0)
    b = _table(time=7.9, v_max=310.0, v_fall=1.0)
    (rec,) = explain.compare_windows(_windows("straight"), a, b, ("AAA", "BBB"), 0.03, CTX)
    assert rec["gainer"] == "BBB"
    assert "10 km/h faster at the end of the straight" in rec["sentence"]


def test_type_breakdown_sums_to_lap_time():
    windows = [
        {"index": 0, "kind": "straight"},
        {"index": 1, "kind": "corner", "speed_class": "slow"},
        {"index": 2, "kind": "corner", "speed_class": "fast"},
    ]
    t = pd.DataFrame({"window": [0, 1, 2], "time": [10.0, 5.0, 3.0]})
    out = explain.type_breakdown(windows, [t])
    assert abs(sum(out["times"][0]) - 18.0) < 1e-9
    assert out["times"][0][0] == 10.0 and out["times"][0][1] == 5.0 and out["times"][0][3] == 3.0


def test_headline_says_where_the_gap_came_from():
    labels = ["Straights", "Slow corners", "Medium corners", "Fast corners"]
    times = [[63.596, 10.803, 17.565, 10.562], [64.390, 10.840, 17.562, 10.571]]
    text = explain.headline(("RUS", "LEC"), times, labels, 0.03)
    assert text.startswith("RUS was 0.837 s quicker than LEC")
    assert "0.79 s on the straights" in text
    assert "0.04 s in slow corners" in text
    assert "medium corners and fast corners were level" in text


def test_headline_handles_the_other_driver_being_quicker_and_giving_time_back():
    labels = ["Straights", "Slow corners", "Medium corners", "Fast corners"]
    times = [[64.0, 10.9, 17.5, 10.5], [63.5, 11.1, 17.5, 10.5]]
    text = explain.headline(("AAA", "BBB"), times, labels, 0.03)
    assert text.startswith("BBB was 0.300 s quicker than AAA")
    assert "0.50 s on the straights" in text
    assert "gave back 0.20 s in slow corners" in text


def test_category_threshold_grows_with_the_number_of_windows():
    assert explain.category_threshold(0.03, 1) == 0.03
    assert abs(explain.category_threshold(0.03, 4) - 0.06) < 1e-12
    assert explain.category_threshold(0.03, 0) == 0.03


def test_headline_does_not_overclaim_small_differences_in_many_windows():
    labels = ["Straights", "Slow corners", "Medium corners", "Fast corners"]
    times = [[63.596, 10.803, 17.565, 10.562], [64.390, 10.840, 17.562, 10.571]]
    # 0.037 s across four slow-corner windows is inside the timing noise (limit 0.06 s).
    text = explain.headline(("RUS", "LEC"), times, labels, 0.03, [10, 4, 3, 3])
    assert "slow corners" in text.split("level")[0].split(";")[-1] and "0.04 s in slow corners" not in text
    assert "0.79 s on the straights" in text
