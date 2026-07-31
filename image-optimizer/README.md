# Image Optimizer

A single-page Flask app with a drag-and-drop UI for uploading images. Shows the uploaded image in a "Before" pane next to an optimized "After" version, with adjustable quality, resize, metadata, and speed/quality settings.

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

- **`app.py`** — Flask entry point: `/` renders the UI, `/upload` accepts the image, `/optimize/<filename>` applies the chosen settings and returns the result, `/uploads/<filename>` serves the original back. Rate limiting (Flask-Limiter) and 25MB cap (`MAX_CONTENT_LENGTH`) are enforced here.
- **`config.py`** — upload folder, size/format limits, rate limit, cleanup intervals, and the quality/resize/preset defaults and bounds.
- **`validators.py`** — checks the file extension, then decodes the actual bytes with Pillow to confirm the real format matches (catches a `.gif` renamed to `.png`, for example).
- **`cleanup.py`** — background thread that sweeps `uploads/` and `uploads/outputs/` on independent age windows (see "Retention" below).
- **`templates/`**, **`static/`** — drag-and-drop UI, optimization settings panel, CSS, and upload/optimize JS.

OpenCV (`opencv-python-headless`) is included in `requirements.txt` and imported in `app.py` but not yet used — it's there for a possible future processing feature beyond what Pillow already covers below.

### Optimization settings

- **Quality** (1–95, default 85) — JPEG/WebP encode quality. Ignored for PNG (lossless); the slider is disabled client-side when the *output* format is PNG — either because the source is PNG, or because "Convert to PNG" is selected below.
- **Resize** (10–200%, default 100%) — scales both dimensions by the same percentage, so aspect ratio is always preserved. Guarded server-side against producing more than `Config.MAX_PIXELS` (40MP) to avoid a memory-exhaustion request (e.g. 200% of an already-large upload).
- **Format** (Same as original / JPEG / PNG / WebP, default: same as original) — converts to a different format regardless of what was uploaded. Converting an image with transparency (PNG/WebP with alpha) to JPEG flattens it onto a white background rather than the black that a naive RGB conversion would produce.
- **Strip metadata** (default: on) — drops EXIF and ICC profile data. When off, EXIF (JPEG/WebP) and ICC profile (all formats) are preserved; arbitrary PNG text chunks are not.
- **Sharpen** (0–100, default 0) — 0 disables it; higher values raise `PIL.ImageEnhance.Sharpness`'s factor up to 3.0.
- **Blur** (0–20, default 0) — 0 disables it; higher values raise a `PIL.ImageFilter.GaussianBlur` radius up to 10px. Independent of Sharpen (both can be nonzero at once), not a single blur↔sharpen axis.
- **Contrast** (0–200%, default 100%) — direct `PIL.ImageEnhance.Contrast` factor (100% = unchanged), same slider convention as Resize.
- **Brightness** (0–200%, default 100%) — direct `PIL.ImageEnhance.Brightness` factor (100% = unchanged).
- **Auto-orient** — always applied, regardless of the metadata toggle. The image is physically rotated to match its EXIF orientation before any other processing, and the EXIF Orientation tag is cleared from the output (via `PIL.ImageOps.exif_transpose`) so a kept EXIF blob doesn't re-apply a now-stale rotation when reopened elsewhere.
- **Speed vs quality presets** — map to encoder parameters and *softly* nudge the quality slider's effective value (they don't hard-override it or reject a combination):
  | Preset | JPEG chroma subsampling | Progressive JPEG | WebP method | Quality nudge |
  |---|---|---|---|---|
  | Speed | 4:2:0 (fastest) | off | 0 (fastest) | capped at 80 |
  | Balanced (default) | Pillow's default for the quality level | on | 4 | none — slider used as-is |
  | Max quality | 4:4:4 (sharpest chroma) | on | 6 (best) | floored at 90 |

  E.g. picking "Speed" with the slider at 95 actually encodes at quality 80, not 95 — the UI's live summary reflects each setting's raw value plus a note on what the preset does, without recomputing the exact clamped number (so the label never has to be kept in exact sync with the server's clamp math).

### Retention

Nothing produced by `/optimize` is retained: the result is generated to a scratch file under `uploads/outputs/`, read into memory, embedded directly in the JSON response as a `data:` URI, and the scratch file is deleted before the response is returned — there's deliberately no second URL to fetch it from (an earlier version served it from its own URL, but that raced the download link against the preview `<img>` tag's fetch, since both would consume the same single-use file). The `uploads/outputs/` sweep in `cleanup.py` is only a backstop for a scratch file orphaned by a crash mid-request.

Original uploads in `uploads/` persist across repeated `/optimize` calls (so you can retune settings without re-uploading) until they age out via the scheduled cleanup sweep.

## Notes

- `app.run(debug=True)` is dev-only; don't ship with debug mode enabled.
- The rate limiter uses in-memory storage (`memory://`), which resets on restart and doesn't share state across multiple worker processes. Swap in a `redis://` URI for production.
- Uploaded files land in `uploads/` (gitignored) and are cleaned up automatically; no manual cleanup needed for local testing.
