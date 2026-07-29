# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A single-page Flask app ("METAR Reader") that takes an airport code, fetches the raw METAR weather report from aviationweather.gov, and decodes it into a plain-English summary.

## Commands

```bash
# Setup (venv already exists at ./venv)
source venv/bin/activate
pip install -r requirements-dev.txt   # includes requirements.txt + pytest

# Run the dev server
python3 app.py          # serves on http://127.0.0.1:5000, debug=True

# Run the test suite
python3 -m pytest -v

# Quick manual test of the decoder against real METAR text
python3 -c "
from metar_decoder import decode_metar
d = decode_metar('METAR KHIO 290953Z AUTO 31007KT 10SM CLR 13/11 A3003 RMK AO2 SLP165 T01330106 \$')
print(d['summary'])
"

# Exercise the full HTTP flow without a browser
curl -s -X POST http://127.0.0.1:5000/ -d "airport=KHIO"
```

`tests/test_app.py` covers `app.py`'s Flask routes end-to-end (form validation, error handling, and decoding) with `requests.get` mocked so tests run offline against canned METAR readings — see that file for the pattern to follow when adding more. There is no linter or build step configured; for decoder-only changes, verification can still be done ad hoc by running `decode_metar()` against sample raw METAR strings.

## Architecture

**`metar_decoder.py`** is the core of the app and is intentionally decoupled from Flask/HTTP — it's a pure function `decode_metar(raw_text: str) -> dict` that tokenizes a raw METAR string and regex-matches each whitespace-separated token against known METAR group formats (wind, visibility, sky cover, weather phenomena, temp/dewpoint, altimeter, station/time). Order of tokens in the raw string is *not* assumed beyond skipping the report-type/station/time prefix and stopping at `RMK`; each token is matched independently against all known patterns. When extending decoding (new weather codes, new group types), add to the relevant dict/regex constant at the top of the file and a branch in the `decode_metar` token loop — follow the existing pattern of building both a machine-usable value and a human-readable phrase for each group.

The decoder returns a dict with both a single friendly `summary` string (built by `_build_summary`) and a `details` list of sentences (built by `_build_details`) — the template renders both. `_build_summary` and `_build_details` are separate passes over the same parsed fields, not derived from each other, so a new field generally needs to be threaded into both if it should appear in both places.

**`app.py`** fetches METAR data as JSON from `https://aviationweather.gov/api/data/metar?ids=<code>&format=json` (not the plain-text endpoint) so it can also surface `name` (station name) and `fltCat` (flight category) alongside the raw METAR text (`rawOb`), which is what gets passed to `decode_metar`. The JSON response's own parsed fields (temp, wind, etc.) are intentionally *not* used for decoding — `rawOb` is the single source of truth for weather decoding — because the JSON schema omits some groups the decoder needs (e.g. weather phenomena intensity/descriptor combinations, gusts in all cases).

3-letter airport codes are auto-prefixed with `K` (US convention) before hitting the API; the original user input is preserved for display/re-population of the form on error.

**`templates/index.html`** is a single template that handles both the empty form (GET) and the results/error state (POST) — `app.py`'s `index()` route renders it for both methods rather than using separate templates or JSON responses.

## Data source notes

- API used: `https://aviationweather.gov/api/data/metar?ids=<ICAO>&format=json` — returns an array (empty if the code is unknown), one object per station.
- Visibility appears in the raw METAR in three different formats depending on the country of origin: whole statute miles (`10SM`), fractional statute miles as two tokens (`1` `1/2SM`), or whole meters with no unit (`9999`, `0800`). All three are handled in `metar_decoder.py`; watch for this when adding new visibility-related logic.
- Altimeter appears as either `A####` (inHg, hundredths, US-style) or `Q####` (hPa, international); the decoder normalizes to inHg for display and shows hPa alongside when only `Q` was present.
