"""Tests for app.py's Flask routes.

The aviationweather.gov API call (requests.get) is mocked in every test so
these run offline and deterministically. Each mocked response carries a real
raw METAR string, so the tests also verify that app.py's full request path
(form validation -> fetch -> decode_metar -> template) renders the weather
correctly, not just that the route returns 200.
"""
from unittest.mock import Mock, patch

import pytest
import requests

from app import app

RAW_KHIO = (
    "METAR KHIO 290953Z AUTO 31007KT 10SM CLR 13/11 A3003 "
    "RMK AO2 SLP165 T01330106 $"
)
RAW_EGLL = "METAR EGLL 291020Z 24012KT 9999 -RA BKN008 12/10 Q1008"
RAW_KXYZ = "METAR KXYZ 291053Z 00000KT 1 1/2SM BR OVC005 08/07 A3012"


@pytest.fixture
def client():
    app.config.update(TESTING=True)
    return app.test_client()


def _api_response(stations):
    """A fake requests.Response for a given list of station JSON objects."""
    resp = Mock()
    resp.raise_for_status = Mock()
    resp.json = Mock(return_value=stations)
    return resp


def _station(icao, name, raw_ob, flight_category="VFR"):
    return {"icaoId": icao, "name": name, "fltCat": flight_category, "rawOb": raw_ob}


# --- Form validation (no API call should happen) ---


def test_get_shows_empty_form(client):
    resp = client.get("/")
    assert resp.status_code == 200
    assert b"Get Weather" in resp.data


def test_post_empty_airport_shows_error(client):
    resp = client.post("/", data={"airport": ""})
    assert b"Please enter an airport code." in resp.data


def test_post_wrong_length_shows_format_error(client):
    resp = client.post("/", data={"airport": "TOOLONG"})
    assert b"Airport codes are 3-4 letters" in resp.data


def test_post_non_alphanumeric_shows_format_error(client):
    resp = client.post("/", data={"airport": "K!X"})
    assert b"Airport codes are 3-4 letters" in resp.data


# --- API/error handling (requests.get mocked) ---


def test_post_unknown_airport_shows_not_found_error(client):
    with patch("app.requests.get", return_value=_api_response([])):
        resp = client.post("/", data={"airport": "ZZZZ"})
    assert b"No weather report found" in resp.data


def test_post_network_failure_shows_service_error(client):
    with patch("app.requests.get", side_effect=requests.RequestException("boom")):
        resp = client.post("/", data={"airport": "KHIO"})
    assert b"Could not reach the weather service" in resp.data


def test_post_bad_json_shows_generic_error(client):
    bad_resp = Mock()
    bad_resp.raise_for_status = Mock()
    bad_resp.json = Mock(side_effect=ValueError("not json"))
    with patch("app.requests.get", return_value=bad_resp):
        resp = client.post("/", data={"airport": "KHIO"})
    assert b"unexpected response" in resp.data


def test_three_letter_code_is_prefixed_with_k(client):
    mock_get = Mock(
        return_value=_api_response(
            [_station("KHIO", "Portland-Hillsboro Airport, OR, US", RAW_KHIO)]
        )
    )
    with patch("app.requests.get", mock_get):
        client.post("/", data={"airport": "HIO"})

    assert mock_get.call_args.kwargs["params"]["ids"] == "KHIO"


# --- Decoding mock METAR readings end-to-end ---


def test_decodes_clear_sky_us_metar(client):
    station = _station("KHIO", "Portland-Hillsboro Airport, OR, US", RAW_KHIO, "VFR")
    with patch("app.requests.get", return_value=_api_response([station])):
        resp = client.post("/", data={"airport": "KHIO"})
    body = resp.data.decode()

    assert "Portland-Hillsboro Airport, OR, US" in body
    assert "Clear skies, 55°F, wind 8 mph from the northwest." in body
    assert "Wind: 8 mph from the northwest." in body
    assert "Visibility: 10 miles." in body
    assert "Temperature: 55°F (13°C)." in body
    assert "Dew point: 52°F (11°C)." in body
    assert "Barometric pressure: 30.03 inHg." in body
    assert "Flight category: <strong>VFR</strong>" in body


def test_decodes_international_metar_with_rain_and_hpa_altimeter(client):
    station = _station("EGLL", "London Heathrow Airport, GB", RAW_EGLL, "IFR")
    with patch("app.requests.get", return_value=_api_response([station])):
        resp = client.post("/", data={"airport": "EGLL"})
    body = resp.data.decode()

    assert "Light rain, 54°F, wind 14 mph from the west-southwest." in body
    assert "Current weather: Light rain." in body
    assert "Sky conditions: mostly cloudy (broken clouds) at 800 feet." in body
    assert "Visibility: 10+ miles." in body
    assert "Barometric pressure: 29.77 inHg (1008 hPa)." in body


def test_decodes_metar_with_fractional_visibility_and_calm_wind(client):
    station = _station("KXYZ", "Example Airport, US", RAW_KXYZ, flight_category=None)
    with patch("app.requests.get", return_value=_api_response([station])):
        resp = client.post("/", data={"airport": "KXYZ"})
    body = resp.data.decode()

    assert "Mist, 46°F, wind calm, visibility 1.5 miles." in body
    assert "Wind: calm." in body
    assert "Visibility: 1.5 miles." in body
    assert "Flight category:" not in body
