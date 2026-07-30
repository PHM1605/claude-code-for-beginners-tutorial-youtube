# Image Optimizer

A single-page Flask app with a drag-and-drop UI for uploading images. Shows the uploaded image in a "Before" pane, with an "After" pane reserved for optimization features to come.

- **Language/runtime:** Python 3.9+
- **Framework:** Flask
- **Formats:** JPEG, PNG, WebP only (SVG/GIF rejected, including if renamed to a spoofed extension)
- **Limits:** 25MB max upload, 30 requests/min per IP

## Setup

```bash
python3 -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements.txt
```

## Run

```bash
python3 app.py
```

Open http://127.0.0.1:5000 and drag an image onto the drop zone (or click it to browse).

## How it works

- **`app.py`** — Flask entry point: `/` renders the UI, `/upload` accepts the image, `/uploads/<filename>` serves it back. Rate limiting (Flask-Limiter) and 25MB cap (`MAX_CONTENT_LENGTH`) are enforced here.
- **`config.py`** — upload folder, size/format limits, rate limit, cleanup intervals.
- **`validators.py`** — checks the file extension, then decodes the actual bytes with Pillow to confirm the real format matches (catches a `.gif` renamed to `.png`, for example).
- **`cleanup.py`** — background thread that deletes files in `uploads/` older than 30 minutes, checked every 10 minutes.
- **`templates/`**, **`static/`** — drag-and-drop UI, CSS, and upload JS.

OpenCV (`opencv-python-headless`) is included in `requirements.txt` and imported in `app.py` but not yet used — it's there for upcoming optimization/processing features that will populate the "After" pane.

## Notes

- `app.run(debug=True)` is dev-only; don't ship with debug mode enabled.
- The rate limiter uses in-memory storage (`memory://`), which resets on restart and doesn't share state across multiple worker processes. Swap in a `redis://` URI for production.
- Uploaded files land in `uploads/` (gitignored) and are cleaned up automatically; no manual cleanup needed for local testing.
