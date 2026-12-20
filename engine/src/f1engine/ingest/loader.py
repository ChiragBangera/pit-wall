"""Load a session through FastF1, with the cache under the project data directory."""

from __future__ import annotations

import json
import logging
from functools import lru_cache

import fastf1
import pandas as pd

from f1engine import config

log = logging.getLogger(__name__)

_cache_enabled = False


def enable_cache() -> None:
    global _cache_enabled
    if _cache_enabled:
        return
    config.ensure_dirs()
    fastf1.Cache.enable_cache(str(config.FASTF1_CACHE_DIR))
    _cache_enabled = True


@lru_cache(maxsize=4)
def schedule(year: int) -> pd.DataFrame:
    enable_cache()
    return fastf1.get_event_schedule(year, include_testing=True)


def load_session(year: int, round_number: int, code: str, *, telemetry: bool = True):
    """Load one session by round number (never by fuzzy name) and session code."""
    enable_cache()
    from . import openf1

    path = config.DERIVED_DIR / str(year) / "schedule.json"
    events = json.loads(path.read_text()) if path.exists() else []
    event = next((e for e in events if e["round"] == round_number), None)
    item = next((s for s in (event or {}).get("sessions", []) if s["code"] == code), None)
    if item and item.get("key"):
        try:
            return openf1.load(year, event, item)
        except openf1.PendingArchive:
            raise
        except Exception as exc:
            log.warning("OpenF1 unavailable (%s), checking FastF1", exc)
    session = fastf1.get_session(year, round_number, code)
    session.load(laps=True, telemetry=telemetry, weather=True, messages=True)
    if telemetry and (not session.car_data or not session.pos_data):
        raise ValueError("Telemetry has not been published")
    return session
