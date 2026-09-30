"""Results and standings from the Jolpica (Ergast-compatible) API, cached on disk.

Jolpica allows about 4 requests a second and 500 an hour, so every response is cached and
requests are spaced out. A response is only cached once it has data, so a session that has not
been published yet is asked for again next time.

Results and standings are revised after a race (time penalties, disqualifications), so a cached
copy is reused for `TTL_S` and then fetched again. A copy fetched after a round has settled
(`final_since`) is final. If the refresh fails the older copy is kept, so being offline never loses
what was fetched.
"""

from __future__ import annotations

import json
import time
from typing import Any

import requests

from f1engine import config, fileio

BASE_URL = "https://api.jolpi.ca/ergast/f1"
USER_AGENT = "Mozilla/5.0 (pit-wall local analysis)"
MIN_INTERVAL_S = 0.35
TTL_S = 24 * 3600
_last_request = 0.0


def _cache_path(path: str):
    safe = path.strip("/").replace("/", "__")
    return config.RAW_DIR / "jolpica" / f"{safe}.json"


def _has_data(payload: dict) -> bool:
    table = payload.get("MRData", {})
    return int(table.get("total", "0") or 0) > 0


def _read_cache(cache) -> dict[str, Any] | None:
    try:
        return json.loads(cache.read_text())
    except (OSError, ValueError):  # missing, or truncated by an older interrupted write
        return None


def _download(path: str) -> dict[str, Any] | None:
    global _last_request
    url = f"{BASE_URL}/{path.strip('/')}.json?limit=100"
    for attempt in range(4):
        wait = MIN_INTERVAL_S - (time.monotonic() - _last_request)
        if wait > 0:
            time.sleep(wait)
        _last_request = time.monotonic()
        try:
            response = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=30)
            if response.status_code == 429:
                time.sleep(2.0 * (attempt + 1))
                continue
            if response.status_code >= 400:
                return None
            payload = response.json()
        except (requests.RequestException, ValueError):  # offline, timeout, or not JSON
            return None
        if _has_data(payload):
            fileio.write_json(_cache_path(path), payload)
            return payload
        return None
    return None


def get(path: str, *, ttl_s: float = TTL_S, final_since: float | None = None) -> dict[str, Any] | None:
    """JSON for an Ergast-style path such as `2026/15/results`. None if unavailable.

    `final_since` is a Unix time: a copy fetched at or after it is used however old it is.
    """
    cache = _cache_path(path)
    cached = _read_cache(cache)
    if cached is not None:
        fetched = cache.stat().st_mtime
        if time.time() - fetched <= ttl_s or (final_since is not None and fetched >= final_since):
            return cached
    fresh = _download(path)
    return fresh if fresh is not None else cached


def race_results(year: int, round_number: int, **policy) -> list[dict]:
    payload = get(f"{year}/{round_number}/results", **policy)
    races = (payload or {}).get("MRData", {}).get("RaceTable", {}).get("Races", [])
    return races[0]["Results"] if races else []


def sprint_results(year: int, round_number: int, **policy) -> list[dict]:
    payload = get(f"{year}/{round_number}/sprint", **policy)
    races = (payload or {}).get("MRData", {}).get("RaceTable", {}).get("Races", [])
    return races[0]["SprintResults"] if races else []


def qualifying_results(year: int, round_number: int, **policy) -> list[dict]:
    payload = get(f"{year}/{round_number}/qualifying", **policy)
    races = (payload or {}).get("MRData", {}).get("RaceTable", {}).get("Races", [])
    return races[0]["QualifyingResults"] if races else []


def driver_standings(year: int, round_number: int, **policy) -> list[dict]:
    payload = get(f"{year}/{round_number}/driverstandings", **policy)
    lists = (payload or {}).get("MRData", {}).get("StandingsTable", {}).get("StandingsLists", [])
    return lists[0]["DriverStandings"] if lists else []


def constructor_standings(year: int, round_number: int, **policy) -> list[dict]:
    payload = get(f"{year}/{round_number}/constructorstandings", **policy)
    lists = (payload or {}).get("MRData", {}).get("StandingsTable", {}).get("StandingsLists", [])
    return lists[0]["ConstructorStandings"] if lists else []
