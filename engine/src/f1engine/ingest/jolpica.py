"""Results and standings from the Jolpica (Ergast-compatible) API, cached on disk.

Jolpica allows about 4 requests a second and 500 an hour, so every response is cached and
requests are spaced out. A response is only cached once it has data, so a session that has not
been published yet is asked for again next time.
"""

from __future__ import annotations

import json
import time
from typing import Any

import requests

from f1engine import config

BASE_URL = "https://api.jolpi.ca/ergast/f1"
USER_AGENT = "Mozilla/5.0 (pit-wall local analysis)"
MIN_INTERVAL_S = 0.35
_last_request = 0.0


def _cache_path(path: str):
    safe = path.strip("/").replace("/", "__")
    return config.RAW_DIR / "jolpica" / f"{safe}.json"


def _has_data(payload: dict) -> bool:
    table = payload.get("MRData", {})
    return int(table.get("total", "0") or 0) > 0


def get(path: str, *, refresh: bool = False) -> dict[str, Any] | None:
    """JSON for an Ergast-style path such as `2026/15/results`. None if unavailable."""
    global _last_request
    cache = _cache_path(path)
    if cache.exists() and not refresh:
        return json.loads(cache.read_text())
    url = f"{BASE_URL}/{path.strip('/')}.json?limit=100"
    for attempt in range(4):
        wait = MIN_INTERVAL_S - (time.monotonic() - _last_request)
        if wait > 0:
            time.sleep(wait)
        _last_request = time.monotonic()
        response = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=30)
        if response.status_code == 429:
            time.sleep(2.0 * (attempt + 1))
            continue
        if response.status_code >= 400:
            return None
        payload = response.json()
        if _has_data(payload):
            cache.parent.mkdir(parents=True, exist_ok=True)
            cache.write_text(json.dumps(payload))
            return payload
        return None
    return None


def race_results(year: int, round_number: int) -> list[dict]:
    payload = get(f"{year}/{round_number}/results")
    races = (payload or {}).get("MRData", {}).get("RaceTable", {}).get("Races", [])
    return races[0]["Results"] if races else []


def sprint_results(year: int, round_number: int) -> list[dict]:
    payload = get(f"{year}/{round_number}/sprint")
    races = (payload or {}).get("MRData", {}).get("RaceTable", {}).get("Races", [])
    return races[0]["SprintResults"] if races else []


def qualifying_results(year: int, round_number: int) -> list[dict]:
    payload = get(f"{year}/{round_number}/qualifying")
    races = (payload or {}).get("MRData", {}).get("RaceTable", {}).get("Races", [])
    return races[0]["QualifyingResults"] if races else []


def driver_standings(year: int, round_number: int) -> list[dict]:
    payload = get(f"{year}/{round_number}/driverstandings")
    lists = (payload or {}).get("MRData", {}).get("StandingsTable", {}).get("StandingsLists", [])
    return lists[0]["DriverStandings"] if lists else []


def constructor_standings(year: int, round_number: int) -> list[dict]:
    payload = get(f"{year}/{round_number}/constructorstandings")
    lists = (payload or {}).get("MRData", {}).get("StandingsTable", {}).get("StandingsLists", [])
    return lists[0]["ConstructorStandings"] if lists else []
