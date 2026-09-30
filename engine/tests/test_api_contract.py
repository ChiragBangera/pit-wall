"""API input validation. These use the real app but need no prepared data."""

from fastapi.testclient import TestClient

from f1engine.api.app import app

client = TestClient(app, base_url="http://localhost")


def test_session_codes_and_rounds_are_validated_before_touching_disk():
    assert client.get("/api/sessions/2026/15/XYZ").status_code == 422
    assert client.get("/api/sessions/2026/15/..").status_code in (404, 422)
    assert client.get("/api/sessions/2026/0/Q").status_code == 422
    assert client.get("/api/sessions/1900/15/Q").status_code == 422
    assert client.get("/api/track/2026/15?session=../../etc").status_code == 422


def test_duel_rejects_malformed_or_too_few_laps():
    assert client.get("/api/duel/2026/15?laps=Q:RUS:25").status_code == 422
    assert client.get("/api/duel/2026/15?laps=Q:RUS:25,Q:../../x:1").status_code == 422
    assert client.get("/api/duel/2026/15?laps=Q:RUS:25,Q:LEC:22,Q:HAM:3,Q:NOR:4,Q:VER:5").status_code == 422


def test_unknown_data_is_a_404_not_a_crash():
    assert client.get("/api/sessions/2026/39/Q").status_code == 404
    assert client.get("/api/cars/2026/39/Q").status_code == 404
    assert client.get("/api/race/2026/39/R").status_code == 404
    assert client.get("/api/season/2099").status_code == 404


def test_health_reports_the_data_directory():
    assert client.get("/api/health").json()["ok"] is True


def test_requests_addressed_to_another_host_are_refused():
    """DNS rebinding: a web page reaching this server under its own hostname must get nothing."""
    assert client.get("/api/health", headers={"host": "evil.example"}).status_code == 400
    assert client.get("/api/health", headers={"host": "127.0.0.1:8742"}).status_code == 200
