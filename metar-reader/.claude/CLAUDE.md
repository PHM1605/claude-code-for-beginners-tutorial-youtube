# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

METAR Reader is a single-page Flask app that takes an airport code, fetches the raw METAR weather report from aviationweather.gov, and decodes it into a plain-English summary.

- **Language/runtime:** Python 3.9+
- **Framework:** Flask
- **Package management:** `venv` + `pip`, dependencies pinned in `requirements.txt` / `requirements-dev.txt`
- **Testing:** pytest

## Setup

```bash
python3 -m venv venv                  # venv already exists at ./venv
source venv/bin/activate              # Windows: venv\Scripts\activate
pip install -r requirements-dev.txt   # includes requirements.txt + pytest
```

## Common Commands

```bash
# Run the dev server
python3 app.py                        # http://127.0.0.1:5000, debug=True

# Run the full test suite
python3 -m pytest -v

# Run a single test
python3 -m pytest -v tests/test_app.py::test_decodes_clear_sky_us_metar

# Run a single test file
python3 -m pytest -v tests/test_app.py
```

There is no linter, formatter, or type-checker configured in this project.

## Code Style

- Standard PEP 8 formatting (4-space indents, `snake_case` for functions/variables, `UPPER_CASE` for module-level constants).
- Docstrings on public functions/modules explain intent, not mechanics.
- Prefer pure functions decoupled from Flask/HTTP where logic can be tested standalone (see `metar_decoder.py`).

## Architecture

- **`app.py`** — Flask entry point and routes. Fetches METAR data from the aviationweather.gov JSON API and renders results.
- **`metar_decoder.py`** — Core decoding logic, intentionally decoupled from Flask so it can be tested/run standalone. Exposes `decode_metar(raw_text: str) -> dict`.
- **`templates/`** — Jinja2 templates rendered by Flask routes.
- **`static/`** — CSS/JS/assets served directly.
- **`tests/`** — pytest test suite; `requests.get` is mocked so tests run offline.

## Testing Conventions

- Tests live under `tests/`, named `test_*.py`, using pytest fixtures (see `tests/test_app.py` for the established pattern).
- External HTTP calls are mocked (`unittest.mock.patch`) so the suite runs offline and deterministically — follow this pattern when adding new tests that touch `app.py`.
- For logic-only changes (e.g. to `metar_decoder.py`), you can verify ad hoc without the test suite by calling `decode_metar()` directly against sample input.

## Environment & Configuration

- No environment variables or secrets are required — the aviationweather.gov API used here is public and unauthenticated.
- `app.run(debug=True)` in `app.py` is dev-only; do not ship with debug mode enabled.