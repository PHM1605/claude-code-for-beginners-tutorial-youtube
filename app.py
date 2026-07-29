"""METAR Reader - fetch and plain-English decode airport weather reports."""
import requests
from flask import Flask, render_template, request

from metar_decoder import decode_metar

app = Flask(__name__)

# JSON endpoint (not the plain-text one) so the response also includes station
# name and flight category alongside the raw METAR text used for decoding.
METAR_API_URL = "https://aviationweather.gov/api/data/metar"


def fetch_metar(airport_code):
    """Fetch raw METAR + station info for an airport code.

    Args:
        airport_code: Full ICAO code (e.g. "KHIO").

    Returns:
        A ``(data, error)`` tuple. On success ``data`` is the station's JSON
        object and ``error`` is ``None``. On failure ``data`` is ``None`` and
        ``error`` is a user-facing message. If the airport code is unknown to
        the API, both are ``None`` (an empty result, not an error).
    """
    params = {"ids": airport_code, "format": "json"}
    try:
        resp = requests.get(METAR_API_URL, params=params, timeout=10)
        resp.raise_for_status()
    except requests.RequestException:
        return None, "Could not reach the weather service. Please try again in a moment."

    try:
        data = resp.json()
    except ValueError:
        return None, "The weather service returned an unexpected response."

    if not data:
        return None, None

    return data[0], None


@app.route("/", methods=["GET", "POST"])
def index():
    """Render the search form (GET) and the decoded result or error (POST)."""
    result = None
    error = None
    airport_input = ""

    if request.method == "POST":
        airport_input = request.form.get("airport", "").strip().upper()

        if not airport_input:
            error = "Please enter an airport code."
        elif not airport_input.isalnum() or not (3 <= len(airport_input) <= 4):
            error = "Airport codes are 3-4 letters, like KHIO, KJFK, or LAX."
        else:
            # US airports are commonly given as 3-letter IATA codes; the
            # weather API expects 4-letter ICAO codes, which for the US are
            # the IATA code prefixed with "K" (e.g. HIO -> KHIO).
            code = airport_input
            if len(code) == 3:
                code = "K" + code

            station_data, fetch_error = fetch_metar(code)

            if fetch_error:
                error = fetch_error
            elif station_data is None:
                error = f'No weather report found for "{airport_input}". Double-check the airport code and try again.'
            else:
                # rawOb (the raw METAR text) is the single source of truth for
                # decoding; the API's own parsed fields are used only for
                # display extras (station name, flight category).
                decoded = decode_metar(station_data["rawOb"])
                result = {
                    "airport_name": station_data.get("name", decoded["station"]),
                    "icao": station_data.get("icaoId", decoded["station"]),
                    "flight_category": station_data.get("fltCat"),
                    "decoded": decoded,
                }

    return render_template(
        "index.html",
        result=result,
        error=error,
        airport_input=airport_input,
    )


if __name__ == "__main__":
    app.run(debug=True)
