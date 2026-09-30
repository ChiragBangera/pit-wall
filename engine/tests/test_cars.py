import pandas as pd

from f1engine.derive import cars

WINDOWS = [
    {"index": 0, "kind": "straight", "speed_class": None},
    {"index": 1, "kind": "corner", "speed_class": "slow"},
    {"index": 2, "kind": "corner", "speed_class": "fast"},
]


def _driver(name, team, lap_time, times):
    return {
        "driver": name,
        "team": team,
        "laps": [1],
        "lap_time": lap_time,
        "median_lap_time": lap_time,
        "times": times,
        "corner_speed": {"slow": 80.0, "medium": None, "fast": 200.0, "all": 140.0},
        "v_fall": 3.0,
        "top_speed": 320.0,
        "shifts": 50.0,
        "traps": {"i1": 300.0, "i2": 310.0, "fl": 305.0, "st": 318.0},
        "shares": {"full": 0.6, "part": 0.2, "lift": 0.02, "brake": 0.18},
        "accel": {"60": 9.0, "100": 8.0, "150": 6.0, "200": 4.0, "250": 2.0, "300": 0.8},
    }


def test_team_gap_splits_exactly_by_stretch_type():
    drivers = [
        _driver("AAA", "Alpha", 100.0, [60.0, 25.0, 0.0, 15.0]),
        _driver("BBB", "Bravo", 100.8, [60.7, 25.1, 0.0, 15.0]),
    ]
    teams = cars.team_rows(drivers, {"Alpha": "#fff", "Bravo": "#000"}, "best")
    bravo = teams[1]
    assert teams[0]["team"] == "Alpha"
    assert abs(bravo["gap"] - 0.8) < 1e-9
    assert abs(sum(bravo["vs_reference"]) - bravo["gap"]) < 1e-9
    assert bravo["vs_reference"][0] > 0.6


def test_qualifying_team_uses_the_quicker_driver_not_the_average():
    drivers = [
        _driver("AAA", "Alpha", 100.0, [60.0, 25.0, 0.0, 15.0]),
        _driver("AAB", "Alpha", 106.0, [66.0, 25.0, 0.0, 15.0]),  # a mistake, not the car
    ]
    (team,) = cars.team_rows(drivers, {"Alpha": None}, "best")
    assert team["lap_time"] == 100.0 and team["counted"] == ["AAA"]
    (avg,) = cars.team_rows(drivers, {"Alpha": None}, "median")
    assert avg["lap_time"] == 103.0 and avg["counted"] == ["AAA", "AAB"]


def test_lap_vector_reconciles_window_times_and_buckets_corner_speed():
    rows = pd.DataFrame(
        {
            "window": [0, 1, 2, 0, 1, 2],
            "time": [60.0, 25.0, 15.0, 60.2, 25.2, 14.8],
            "v_min": [None, 80.0, 200.0, None, 82.0, 198.0],
            "v_fall": [3.0, None, None, 5.0, None, None],
        }
    )
    vector = cars._lap_vector(WINDOWS, rows)
    assert vector is not None
    assert abs(sum(vector["times"]) - 100.0) < 0.3
    assert vector["times"][0] > 59 and vector["corner_speed"]["slow"] == 81.0
    assert vector["corner_speed"]["fast"] == 199.0 and vector["v_fall"] == 4.0


def test_full_throttle_acceleration_recovers_a_known_constant_acceleration():
    import numpy as np

    from f1engine.derive.corner_metrics import full_throttle_acceleration
    from f1engine.derive.profiles import LapProfile

    s = np.arange(0.0, 3000.0 + 1e-9, 5.0)
    accel = 6.0  # m/s^2, constant
    v = np.sqrt(2 * accel * s + 25.0)  # v^2 = v0^2 + 2 a s, starting at 5 m/s
    t = np.concatenate([[0.0], np.cumsum(np.diff(s) / ((v[1:] + v[:-1]) / 2))])
    n = len(s)
    profile = LapProfile(
        s=s,
        t=t,
        speed=v * 3.6,
        throttle=np.full(n, 100.0),
        brake=np.zeros(n),
        gear=np.full(n, 5.0),
        rpm=np.full(n, 10000.0),
        x=s,
        y=np.zeros(n),
        lap_time=float(t[-1]),
    )
    bands = full_throttle_acceleration(profile)
    for key in ("a100", "a150", "a200", "a250", "a300"):
        if bands[key] is not None:
            assert abs(bands[key] - accel) < 0.05, (key, bands[key])
    assert bands["a100"] is not None and bands["a200"] is not None


def test_acceleration_ignores_laps_with_braking_or_lifting():
    import numpy as np

    from f1engine.derive.corner_metrics import full_throttle_acceleration
    from f1engine.derive.profiles import LapProfile

    s = np.arange(0.0, 2000.0 + 1e-9, 5.0)
    v = np.linspace(100, 250, len(s)) / 3.6
    t = np.concatenate([[0.0], np.cumsum(np.diff(s) / ((v[1:] + v[:-1]) / 2))])
    n = len(s)
    profile = LapProfile(
        s=s,
        t=t,
        speed=v * 3.6,
        throttle=np.full(n, 60.0),
        brake=np.zeros(n),
        gear=np.full(n, 5.0),
        rpm=np.full(n, 10000.0),
        x=s,
        y=np.zeros(n),
        lap_time=float(t[-1]),
    )
    assert all(value is None for value in full_throttle_acceleration(profile).values())


def _corner_rows(driver, lap):
    return pd.DataFrame(
        {
            "driver": driver,
            "lap": lap,
            "window": [0, 1, 2],
            "time": [60.0, 25.0, 15.0],
            "v_min": [None, 80.0, 200.0],
            "v_fall": [3.0, None, None],
        }
    )


def test_a_lap_without_window_metrics_falls_back_to_the_next_fastest_and_never_crashes():
    laps = pd.DataFrame(
        {
            "driver": ["AAA", "AAA", "BBB"],
            "lap": [1, 2, 1],
            "lap_time": [90.0, 89.0, 91.0],  # AAA's fastest lap (2) has no metrics; BBB has none at all
            "comparable": True,
            "clean": True,
            "team": ["Alpha", "Alpha", "Bravo"],
            **{column: 300.0 for column in cars.TRAP_COLUMNS.values()},
        }
    )
    lapstats = pd.DataFrame(
        {
            "driver": ["AAA", "AAA", "BBB"],
            "lap": [1, 2, 1],
            "top_speed": 320.0,
            "shifts": 50.0,
            **{column: 0.25 for column in cars.SHARE_COLUMNS.values()},
        }
    )
    corners = _corner_rows("AAA", 1).set_index(["driver", "lap"]).sort_index()
    rows = cars.driver_rows(WINDOWS, laps, corners, lapstats, "best")
    assert [(r["driver"], r["laps"]) for r in rows] == [("AAA", [1])]
