"""Paths and global settings. Everything lives under one data directory."""

from __future__ import annotations

import os
from datetime import UTC, datetime
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = Path(os.environ.get("F1_DATA_DIR", REPO_ROOT / "data")).resolve()

RAW_DIR = DATA_DIR / "raw-feeds"
FASTF1_CACHE_DIR = DATA_DIR / "fastf1-cache"
DERIVED_DIR = DATA_DIR / "derived"

DEFAULT_YEAR = datetime.now(UTC).year
ENGINE_PORT = int(os.environ.get("F1_PORT", "8742"))
ARCHIVE_BASE_URL = os.environ.get("F1_ARCHIVE_BASE_URL", "https://livetiming.formula1.com/static")

SESSION_CODES = ("FP1", "FP2", "FP3", "SQ", "S", "Q", "R")


def ensure_dirs() -> None:
    for path in (RAW_DIR, FASTF1_CACHE_DIR, DERIVED_DIR):
        path.mkdir(parents=True, exist_ok=True)
