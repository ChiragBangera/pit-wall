"""Season-long picture: results, standings, qualifying gaps and race pace for every round.

Results, grids and standings come from Jolpica (official, published after each session). Pace comes
from our own verified laps, so a round only has pace once its race has been synced.
"""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime, timedelta

from f1engine import config, fileio
from f1engine.ingest import jolpica

from . import artifacts

# Results can still change while the stewards deal with protests and appeals. A copy fetched this long
# after the race is taken as final and not asked for again.
SETTLED_AFTER = timedelta(days=21)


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


def _driver_teams(year: int, rounds: list[int]) -> tuple[dict[str, dict], dict[int, dict[str, str]]]:
    """Driver display info as of the latest round we hold, and which team each driver drove for in each."""
    drivers: dict[str, dict] = {}
    per_round: dict[int, dict[str, str]] = {}
    sessions = artifacts.available_sessions(year)
    for number in rounds:
        teams: dict[str, str] = {}
        for code in sessions.get(number, []):
            meta = artifacts.read_meta(year, number, code)
            for d in (meta or {}).get("drivers", []):
                drivers[d["abbr"]] = {
                    "code": d["abbr"],
                    "number": d["number"],
                    "name": d["name"],
                    "team": d["team"],
                    "color": d["color"],
                }
                teams[d["abbr"]] = d["team"]
        per_round[number] = teams
    return drivers, per_round


def _fetch_policy(event: dict) -> dict:
    settled = datetime.fromisoformat(event["date"]).replace(tzinfo=UTC) + SETTLED_AFTER
    return {"final_since": settled.timestamp()}


def build_season(year: int) -> dict:
    schedule_path = config.DERIVED_DIR / str(year) / "schedule.json"
    events = json.loads(schedule_path.read_text()) if schedule_path.exists() else []
    available = artifacts.available_sessions(year)
    drivers, round_teams = _driver_teams(year, sorted(available))
    # Jolpica constructor name -> the team name used everywhere else. It is re-learned from each round's
    # own sessions, so a driver who changes team does not drag earlier rounds onto the new one, and a
    # round without sessions here keeps the last mapping seen.
    alias: dict[str, str] = {}

    rounds = []
    for event in events:
        number = event["round"]
        policy = _fetch_policy(event)
        race = (
            jolpica.race_results(year, number, **policy)
            if event["date"] <= datetime.now(UTC).date().isoformat()
            else []
        )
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
        teams = round_teams.get(number, {})
        for row in race:
            team = teams.get(row["Driver"]["code"])
            if team:
                alias[row["Constructor"]["name"]] = team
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
        for q in jolpica.qualifying_results(year, number, **policy):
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
        standings = jolpica.driver_standings(year, number, **policy)
        constructors = jolpica.constructor_standings(year, number, **policy)
        sprint = [
            {
                "code": s["Driver"]["code"],
                "position": int(s["position"]),
                "grid": int(s["grid"]),
                "points": float(s["points"]),
            }
            for s in (
                jolpica.sprint_results(year, number, **policy)
                if any(s["code"] == "S" for s in event.get("sessions", []))
                else []
            )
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
    target = config.DERIVED_DIR / str(year) / "season.json"
    if target.exists():
        previous = json.loads(target.read_text())
        old = {r["round"] for r in previous["rounds"] if r["done"]}
        if old - {r["round"] for r in rounds if r["done"]}:
            return previous
    fileio.write_json(target, season)
    return season
