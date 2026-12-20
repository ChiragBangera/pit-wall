"""Raw feeds from the Formula 1 live-timing static archive, cached immutably on disk.

FastF1 covers laps, telemetry, weather and race control. A handful of feeds it does not expose
(pit stop durations, overtakes, team radio, timing statistics, ...) are read here. Feeds are
``.jsonStream`` files: one ``HH:MM:SS.mmm{json}`` line per update, where the JSON is a *delta*
to merge into the running state, not a snapshot.
"""

from __future__ import annotations

import json
import re
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import requests

from f1engine import config, fileio

USER_AGENT = "Mozilla/5.0 (pit-wall local analysis)"
TIMEOUT_S = 60
ATTEMPTS = 3
_LINE = re.compile(r"^(\d{2}):(\d{2}):(\d{2})\.(\d{3})(.*)$")


def feed_path(api_path: str, feed: str) -> Path:
    """Where a feed is cached. `api_path` looks like /static/2026/<meeting>/<session>/."""
    relative = api_path.split("/static/", 1)[-1].strip("/")
    return config.RAW_DIR / relative / feed


def _get(url: str) -> requests.Response:
    """GET with a couple of retries: the archive drops a connection now and then (SSL EOF, resets)."""
    for attempt in range(ATTEMPTS - 1):
        try:
            return requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT_S)
        except (requests.ConnectionError, requests.Timeout):  # SSLError is a ConnectionError
            time.sleep(1.5 * (attempt + 1))
    return requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=TIMEOUT_S)


def fetch_feed(api_path: str, feed: str) -> str | None:
    """Text of a feed, downloading it once. Returns None if the archive has no such feed."""
    path = feed_path(api_path, feed)
    if path.exists():
        return path.read_text(encoding="utf-8")
    url = f"{config.ARCHIVE_BASE_URL.rstrip('/')}/{api_path.split('/static/', 1)[-1].strip('/')}/{feed}"
    response = _get(url)
    if response.status_code in (401, 403, 404):
        return None
    response.raise_for_status()
    text = response.content.decode("utf-8-sig")
    fileio.write_text(path, text)
    return text


def parse_stream(text: str) -> Iterator[tuple[float, Any]]:
    """Yield (seconds since the feed started, delta) for each update line."""
    for line in text.splitlines():
        match = _LINE.match(line.strip("\ufeff"))
        if not match:
            continue
        h, m, s, ms, body = match.groups()
        if not body:
            continue
        try:
            payload = json.loads(body)
        except json.JSONDecodeError:
            continue
        yield int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000.0, payload


def _merge(state: Any, delta: Any) -> Any:
    """Merge one delta into the state. Digit-keyed dicts patch list positions."""
    if isinstance(delta, dict):
        if isinstance(state, list):
            for key, value in delta.items():
                if key.isdigit():
                    index = int(key)
                    while len(state) <= index:
                        state.append(None)
                    state[index] = _merge(state[index], value)
                else:  # cannot patch a list with a named key; treat as replacing it
                    return _merge({}, delta)
            return state
        if not isinstance(state, dict):
            state = {}
        for key, value in delta.items():
            state[key] = _merge(state.get(key), value)
        return state
    if isinstance(delta, list):
        return [_merge(None, item) for item in delta]
    return delta


def as_list(node: Any) -> list:
    """A list-valued field as a list.

    A list whose first update arrived as an index patch ({"1": {...}}) is held as a dict keyed by
    index. Callers know which fields are lists, so they convert explicitly (a blanket conversion
    would wrongly turn dicts keyed by racing number into lists).
    """
    if node is None:
        return []
    if isinstance(node, dict):
        return [node[k] for k in sorted(node, key=lambda k: int(k) if str(k).isdigit() else 0)]
    return [item for item in node if item is not None]


def replay(text: str) -> Any:
    """Final merged state of a feed after every update has been applied."""
    state: Any = {}
    for _, delta in parse_stream(text):
        state = _merge(state, delta)
    return state
