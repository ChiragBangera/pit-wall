"""Race analytics that do not need a session: pace ranking and its fuel reference."""

import pandas as pd

from f1engine.derive import race

F = race.FUEL_EFFECT_S_PER_LAP


def stint(driver: str, team: str, laps: range, base: float) -> pd.DataFrame:
    """Clean green laps that get F seconds quicker every lap purely from fuel burn."""
    laps = list(laps)
    return pd.DataFrame(
        {
            "driver": driver,
            "team": team,
            "lap": laps,
            "lap_time": [base - F * (lap - laps[0]) for lap in laps],
            "track_status": "1",
            "pit_in": False,
            "pit_out": False,
            "deleted": False,
            "accurate": True,
        }
    )


def test_identical_cars_get_identical_fuel_corrected_pace_whatever_their_first_clean_lap():
    # AAA has a clean lap from lap 2; BBB only from lap 7 (traffic, a spin, a slow start). Both
    # are the same car and driver, so the fuel-corrected pace must come out the same.
    a_laps, b_laps = range(2, 40), range(7, 40)
    a = stint("AAA", "Alpha", a_laps, 90.0)
    # BBB's lap time on each lap equals AAA's lap time on the same lap.
    b = stint("BBB", "Bravo", b_laps, 90.0 - F * (7 - 2))
    frame = pd.concat([a, b], ignore_index=True)
    pace = {r["driver"]: r for r in race._pace(frame, rainy=False)}
    assert abs(pace["AAA"]["median_fuel_corrected"] - pace["BBB"]["median_fuel_corrected"]) < 1e-9


def test_fuel_correction_reports_the_half_distance_lap_time_of_a_steady_driver():
    laps = range(2, 40)
    frame = stint("AAA", "Alpha", laps, 90.0)
    (row,) = race._pace(frame, rainy=False)
    # Lap 2 is 90.0 s; by half distance (lap 19.5) fuel has made the car 17.5 laps quicker. The
    # correction puts every lap back to that fuel load, so all laps read the same.
    assert abs(row["median_fuel_corrected"] - (90.0 - F * 17.5)) < 1e-9


def test_a_wet_race_has_no_pace_ranking():
    frame = stint("AAA", "Alpha", range(2, 40), 90.0)
    assert race._pace(frame, rainy=True) == []
