# METAR Reader

A small Flask web app that takes an airport code, fetches the current METAR
weather report from [aviationweather.gov](https://aviationweather.gov), and
decodes it into a plain-English summary — no aviation jargon required.

Enter a code like `KJFK`, `KHIO`, or just `HIO`, and get back things like:

> Winds from the northwest at 7 knots. Visibility 10 miles. Sky clear.
> Temperature 13°C, dew point 11°C. Altimeter 30.03 inHg.

## How it works

- **`app.py`** — the Flask web server. Takes the airport code from the form,
  fetches the raw METAR text and station info from the aviationweather.gov
  JSON API, and renders the result.
- **`metar_decoder.py`** — the decoder. A standalone function that parses raw
  METAR text (wind, visibility, sky cover, weather phenomena, temperature,
  altimeter, etc.) into a human-readable summary. It has no dependency on
  Flask, so it can be tested directly against any raw METAR string.
- **`templates/` / `static/`** — the HTML template and stylesheet for the
  single-page form/results UI.

## Installation

Requires Python 3.9+.

1. Clone the repository:

   ```bash
   git clone <this-repo-url>
   cd claude-code-for-beginners-tutorial-youtube/metar-reader
   ```

2. Create and activate a virtual environment:

   ```bash
   python3 -m venv venv
   source venv/bin/activate      # Windows: venv\Scripts\activate
   ```

3. Install dependencies:

   ```bash
   pip install -r requirements.txt
   ```

   To also run the test suite, install the dev dependencies instead:

   ```bash
   pip install -r requirements-dev.txt
   ```

4. Run the app:

   ```bash
   python3 app.py
   ```

5. Open [http://127.0.0.1:5000](http://127.0.0.1:5000) in your browser and
   enter an airport code.

## Trying the decoder directly

You don't need the web server to try out the decoding logic — it's a pure
function you can call from a Python shell:

```bash
python3 -c "
from metar_decoder import decode_metar
d = decode_metar('METAR KHIO 290953Z AUTO 31007KT 10SM CLR 13/11 A3003 RMK AO2 SLP165 T01330106 \$')
print(d['summary'])
"
```

## Running the tests

`tests/test_app.py` exercises the Flask routes (`app.py`) end-to-end — form
validation, error handling, and decoding — against mock METAR readings. The
aviationweather.gov API call (`requests.get`) is mocked in every test, so
they run offline and deterministically; no network access or API key needed.

Install the dev dependencies (see [Installation](#installation)), then run:

```bash
python3 -m pytest -v
```

Coverage includes:

- Form validation: empty input, wrong length, non-alphanumeric codes.
- Error handling: unknown airport, network failure, malformed API response.
- The 3-letter → 4-letter (`K`-prefixed) airport code lookup.
- Full decode-and-render checks against three distinct mock METAR readings:
  a clear-sky US report, an international report with rain and a hPa
  altimeter, and a report with fractional visibility and calm wind.

## Notes

- 3-letter airport codes are automatically prefixed with `K` (the US
  convention) before being looked up — e.g. `HIO` becomes `KHIO`.
- If an airport code isn't recognized by aviationweather.gov, the app will
  say so rather than showing stale or made-up data.
- There is no linter configured for this project.
