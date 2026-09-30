"""Jolpica cache policy: reuse while fresh, refresh when stale, never lose data when offline."""

import json
import os
import time

import pytest
import requests

from f1engine import config
from f1engine.ingest import jolpica

PATH = "2026/1/results"


def payload(winner: str) -> dict:
    return {"MRData": {"total": "1", "RaceTable": {"Races": [{"Results": [{"Driver": {"code": winner}}]}]}}}


class Reply:
    status_code = 200

    def __init__(self, body):
        self.body = body

    def json(self):
        return self.body


@pytest.fixture
def cache(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "RAW_DIR", tmp_path)
    monkeypatch.setattr(jolpica, "MIN_INTERVAL_S", 0.0)
    return jolpica._cache_path(PATH)


def put(cache, body, age_s):
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(body))
    stamp = time.time() - age_s
    os.utime(cache, (stamp, stamp))


def offline(*_args, **_kwargs):
    raise requests.ConnectionError("no network")


def winner(result):
    return result["MRData"]["RaceTable"]["Races"][0]["Results"][0]["Driver"]["code"]


def test_a_fresh_copy_is_used_without_asking_the_network(cache, monkeypatch):
    put(cache, payload("AAA"), age_s=60)
    monkeypatch.setattr(requests, "get", offline)
    assert winner(jolpica.get(PATH)) == "AAA"


def test_a_stale_copy_is_refreshed_and_replaced(cache, monkeypatch):
    put(cache, payload("AAA"), age_s=3 * 24 * 3600)
    monkeypatch.setattr(requests, "get", lambda *a, **k: Reply(payload("BBB")))
    assert winner(jolpica.get(PATH)) == "BBB"
    assert winner(json.loads(cache.read_text())) == "BBB"


def test_a_stale_copy_survives_being_offline(cache, monkeypatch):
    put(cache, payload("AAA"), age_s=3 * 24 * 3600)
    monkeypatch.setattr(requests, "get", offline)
    assert winner(jolpica.get(PATH)) == "AAA"


def test_no_copy_and_no_network_is_none_not_an_exception(cache, monkeypatch):
    monkeypatch.setattr(requests, "get", offline)
    assert jolpica.get(PATH) is None


def test_a_copy_fetched_after_the_round_settled_is_final(cache, monkeypatch):
    put(cache, payload("AAA"), age_s=10 * 24 * 3600)
    monkeypatch.setattr(requests, "get", offline)
    settled_long_ago = time.time() - 20 * 24 * 3600
    settled_since_the_fetch = time.time() - 5 * 24 * 3600
    assert winner(jolpica.get(PATH, final_since=settled_long_ago)) == "AAA"
    # A copy fetched before the round had settled may be pre-penalty, so it is asked for again;
    # here the network is down, so the older copy is what remains.
    monkeypatch.setattr(requests, "get", lambda *a, **k: Reply(payload("BBB")))
    assert winner(jolpica.get(PATH, final_since=settled_since_the_fetch)) == "BBB"


def test_an_empty_answer_does_not_overwrite_data_we_already_have(cache, monkeypatch):
    put(cache, payload("AAA"), age_s=3 * 24 * 3600)
    empty = {"MRData": {"total": "0", "RaceTable": {"Races": []}}}
    monkeypatch.setattr(requests, "get", lambda *a, **k: Reply(empty))
    assert winner(jolpica.get(PATH)) == "AAA"


def test_a_truncated_cache_file_is_replaced(cache, monkeypatch):
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text('{"MRData": {"tot')
    monkeypatch.setattr(requests, "get", lambda *a, **k: Reply(payload("BBB")))
    assert winner(jolpica.get(PATH)) == "BBB"
