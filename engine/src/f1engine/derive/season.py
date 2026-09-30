"""Season-long picture: results, standings, qualifying gaps and race pace for every round.

Results, grids and standings come from Jolpica (official, published after each session). Pace comes
from our own verified laps, so a round only has pace once its race has been synced.
"""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime

from f1engine import config
from f1engine.ingest import jolpica

from . import artifacts


def _seconds(text: str | None) -> float | None:
    """'1:42.526' -> 102.526."""
    if not text:
        return None
    match = re.fullmatch(r"(?:(\d+):)?(\d+(?:\.\d+)?)", text.strip())
    if not match:
        return None
    return int(match.group(1) or 0) * 60 + float(match.group(2))


def _number(value: str | None) -> float | None:
    try:
        return None if value is None else float(value)
    except ValueError:
        return None


def _team_names(year: int, rounds: list[int]) -> tuple[dict[str, dict], dict[str, str]]:
    """Driver and team display info from our own sessions, and Jolpica constructor -> our team name."""
    drivers: dict[str, dict] = {}
    for number in rounds:
        for code in artifacts.available_sessions(year).get(number, []):
            meta = artifacts.read_meta(year, number, code)
            for d in (meta or {}).get("drivers", []):
                drivers[d["abbr"]] = {
                    "code": d["abbr"],
                    "number": d["number"],
                    "name": d["name"],
                    "team": d["team"],
                    "color": d["color"],
                }
    return drivers, {}


def build_season(year: int) -> dict:
    schedule_path = config.DERIVED_DIR / str(year) / "schedule.json"
    events = json.loads(schedule_path.read_text()) if schedule_path.exists() else []
    available = artifacts.available_sessions(year)
    drivers, _ = _team_names(year, sorted(available))
    alias: dict[str, str] = {}  # Jolpica constructor name -> the team name used everywhere else

    rounds = []
    for event in events:
        number = event["round"]
        race = jolpica.race_results(year, number)
        if not race:
            rounds.append(
                {
                    "round": number,
                    "name": event["name"],
                    "date": event["date"],
                    "country": event["country"],
                    "done": False,
                }
            )
            continue
        for row in race:
            code = row["Driver"]["code"]
            if code in drivers:
                alias[row["Constructor"]["name"]] = drivers[code]["team"]
        team_of = lambda row: alias.get(row["Constructor"]["name"], row["Constructor"]["name"])  # noqa: E731
        results = [
            {
                "code": r["Driver"]["code"],
                "number": r["number"],
                "name": f"{r['Driver']['givenName']} {r['Driver']['familyName']}",
                "team": team_of(r),
                "position": int(r["position"]),
                "grid": int(r["grid"]),
                "points": float(r["points"]),
                "status": r["status"],
                "laps": int(r["laps"]),
            }
            for r in race
        ]
        for r in results:
            drivers.setdefault(
                r["code"],
                {
                    "code": r["code"],
                    "number": r["number"],
                    "name": r["name"],
                    "team": r["team"],
                    "color": None,
                },
            )
        quali = []
        for q in jolpica.qualifying_results(year, number):
            best = min(
                (t for t in (_seconds(q.get("Q1")), _seconds(q.get("Q2")), _seconds(q.get("Q3"))) if t),
                default=None,
            )
            quali.append(
                {
                    "code": q["Driver"]["code"],
                    "team": alias.get(q["Constructor"]["name"], q["Constructor"]["name"]),
                    "position": int(q["position"]),
                    "q3": _seconds(q.get("Q3")),
                    "q2": _seconds(q.get("Q2")),
                    "q1": _seconds(q.get("Q1")),
                    "best": best,
                }
            )
        # Gap to pole: each driver's best time against the fastest time set in the session.
        pole = min((q["best"] for q in quali if q["best"]), default=None)
        for q in quali:
            q["gap_pct"] = None if not (pole and q["best"]) else (q["best"] - pole) / pole * 100

        pace = []
        race_artifact = artifacts.read_race(year, number, "R")
        if race_artifact and race_artifact.get("pace"):
            fastest = race_artifact["pace"][0]["median_fuel_corrected"]
            pace = [
                {
                    "code": p["driver"],
                    "team": p["team"],
                    "median": p["median_fuel_corrected"],
                    "gap_pct": (p["median_fuel_corrected"] - fastest) / fastest * 100,
                    "laps": p["laps"],
                }
                for p in race_artifact["pace"]
            ]
        standings = jolpica.driver_standings(year, number)
        constructors = jolpica.constructor_standings(year, number)
        sprint = [
            {
                "code": s["Driver"]["code"],
                "position": int(s["position"]),
                "grid": int(s["grid"]),
                "points": float(s["points"]),
            }
            for s in jolpica.sprint_results(year, number)
        ]
        rounds.append(
            {
                "round": number,
                "name": event["name"],
                "date": event["date"],
                "country": event["country"],
                "done": True,
                "race": results,
                "sprint": sprint,
                "quali": quali,
                "pace": pace,
                "driver_points": {s["Driver"]["code"]: float(s["points"]) for s in standings},
                "driver_wins": {s["Driver"]["code"]: int(s["wins"]) for s in standings},
                "team_points": {
                    alias.get(c["Constructor"]["name"], c["Constructor"]["name"]): float(c["points"])
                    for c in constructors
                },
            }
        )

    colours: dict[str, str | None] = {}
    for d in drivers.values():
        colours.setdefault(d["team"], d["color"])
        if d["color"] and not colours[d["team"]]:
            colours[d["team"]] = d["color"]
    season = {
        "year": year,
        "updated": datetime.now(UTC).isoformat(timespec="seconds"),
        "drivers": sorted(drivers.values(), key=lambda d: d["team"]),
        "team_colors": colours,
        "rounds": rounds,
    }
    path = config.DERIVED_DIR / str(year) / "season.json"
    path.write_text(json.dumps(season))
    return season
