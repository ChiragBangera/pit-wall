"""Season summary: each round's results are attributed to the team the driver drove for that weekend."""

import json

import pytest

from f1engine import config
from f1engine.derive import season
from f1engine.ingest import jolpica


def write_meta(root, round_number, drivers):
    folder = root / "2026" / f"R{round_number:02d}" / "R"
    folder.mkdir(parents=True)
    (folder / "meta.json").write_text(
        json.dumps(
            {
                "drivers": [
                    {"abbr": a, "number": str(i), "name": a, "team": team, "color": "#123456"}
                    for i, (a, team) in enumerate(drivers.items(), start=1)
                ]
            }
        )
    )


def result_row(code, constructor, position):
    return {
        "Driver": {"code": code, "givenName": code, "familyName": "X"},
        "Constructor": {"name": constructor},
        "number": "1",
        "position": str(position),
        "grid": str(position),
        "points": "0",
        "status": "Finished",
        "laps": "50",
    }


@pytest.fixture
def stubbed(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DERIVED_DIR", tmp_path)
    (tmp_path / "2026").mkdir()
    (tmp_path / "2026" / "schedule.json").write_text(
        json.dumps(
            [{"round": n, "name": f"GP {n}", "date": f"2026-0{n}-01", "country": "X"} for n in (1, 2, 3)]
        )
    )
    rows = {
        1: [result_row("AAA", "Alpha Racing", 1), result_row("BBB", "Bravo Motorsport", 2)],
        2: [result_row("AAA", "Bravo Motorsport", 1), result_row("BBB", "Bravo Motorsport", 2)],
        3: [result_row("AAA", "Bravo Motorsport", 1), result_row("BBB", "Bravo Motorsport", 2)],
    }
    monkeypatch.setattr(jolpica, "race_results", lambda year, number, **_: rows[number])
    for name in ("qualifying_results", "sprint_results", "driver_standings", "constructor_standings"):
        monkeypatch.setattr(jolpica, name, lambda year, number, **_: [])
    return tmp_path


def test_a_mid_season_team_change_does_not_move_earlier_rounds(stubbed):
    write_meta(stubbed, 1, {"AAA": "Alpha", "BBB": "Bravo"})
    write_meta(stubbed, 2, {"AAA": "Bravo", "BBB": "Bravo"})
    result = season.build_season(2026)
    first, second, third = result["rounds"]
    assert {r["code"]: r["team"] for r in first["race"]} == {"AAA": "Alpha", "BBB": "Bravo"}
    assert {r["code"]: r["team"] for r in second["race"]} == {"AAA": "Bravo", "BBB": "Bravo"}
    # Round 3 has not been synced here: the mapping learned in round 2 carries forward.
    assert {r["code"]: r["team"] for r in third["race"]} == {"AAA": "Bravo", "BBB": "Bravo"}
    # The driver list shows the team each driver ended up with.
    assert {d["code"]: d["team"] for d in result["drivers"]} == {"AAA": "Bravo", "BBB": "Bravo"}
