"""Fetching optional archive feeds: retried on dropped connections, cached once, missing feeds are None."""

import pytest
import requests

from f1engine import config
from f1engine.ingest import archive

API_PATH = "/static/2026/2026-08-23_Dutch_Grand_Prix/2026-08-23_Race/"
FEED = "PitStopSeries.jsonStream"


class Reply:
    def __init__(self, status=200, body=b'00:00:01.000{"PitTimes": {}}'):
        self.status_code = status
        self.content = body

    def raise_for_status(self):
        if self.status_code >= 400:
            raise requests.HTTPError(str(self.status_code))


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "RAW_DIR", tmp_path)
    monkeypatch.setattr(archive.time, "sleep", lambda _s: None)


def test_a_dropped_connection_is_retried_and_the_feed_is_cached(monkeypatch):
    calls = []

    def flaky(url, **_kwargs):
        calls.append(url)
        if len(calls) < 3:
            raise requests.exceptions.SSLError("EOF occurred in violation of protocol")
        return Reply()

    monkeypatch.setattr(requests, "get", flaky)
    assert archive.fetch_feed(API_PATH, FEED).startswith("00:00:01.000")
    assert len(calls) == 3
    monkeypatch.setattr(
        requests, "get", lambda *a, **k: pytest.fail("a cached feed must not be fetched again")
    )
    assert archive.fetch_feed(API_PATH, FEED).startswith("00:00:01.000")


def test_the_error_surfaces_once_the_retries_are_used_up(monkeypatch):
    calls = []

    def down(url, **_kwargs):
        calls.append(url)
        raise requests.ConnectionError("no route")

    monkeypatch.setattr(requests, "get", down)
    with pytest.raises(requests.ConnectionError):
        archive.fetch_feed(API_PATH, FEED)
    assert len(calls) == archive.ATTEMPTS


def test_a_feed_the_archive_does_not_have_is_none_and_not_cached(monkeypatch):
    monkeypatch.setattr(requests, "get", lambda *a, **k: Reply(status=404, body=b""))
    assert archive.fetch_feed(API_PATH, FEED) is None
    assert not archive.feed_path(API_PATH, FEED).exists()
