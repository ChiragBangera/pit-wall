"""Load a session through FastF1, with the cache under the project data directory."""

from __future__ import annotations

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
    session = fastf1.get_session(year, round_number, code)
    session.load(laps=True, telemetry=telemetry, weather=True, messages=True)
    return session
