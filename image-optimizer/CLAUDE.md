# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repo context

This directory is one app inside a multi-project tutorial monorepo (`claude-code-for-beginners-tutorial-youtube`); the git root is one level up, alongside sibling projects like `metar-reader/`. Treat `image-optimizer/` as self-contained — don't assume shared dependencies or config with siblings.

## Commands

```bash
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
python3 app.py               # runs on http://127.0.0.1:5000, debug=True
```

There is no test suite, linter, or build step in this project currently.

## Architecture

Flask app with no database and no persistent storage of results — everything revolves around one synchronous request flow:

1. **`POST /upload`** (`app.py`) — validates the file via `validators.validate_image` (extension check + Pillow decode, so a renamed `.gif`/`.svg` can't spoof its way past the extension check), saves it under `uploads/<uuid>.<ext>`, and returns a URL for the "Before" pane. Originals persist across repeated `/optimize` calls so settings can be retuned without re-uploading.
2. **`POST /optimize/<filename>`** (`app.py`) — reopens the saved original, applies auto-orient (always), optional resize, optional metadata strip, blur/sharpen/contrast/brightness adjustments, a speed/quality preset (`Config.PRESETS`: `speed`/`balanced`/`max_quality`), and an optional format conversion, then encodes to a scratch file in `uploads/outputs/`. That scratch file is read into memory, base64-embedded directly into the JSON response as a `data:` URI, and deleted before the response returns — **there is deliberately no second URL to fetch the optimized image from** (an earlier version served it from its own route, which raced the download link against the preview `<img>` fetch since both consumed the same single-use file). Don't reintroduce a `/outputs/<filename>` route as a "fix" for anything; the data-URI approach is intentional.
3. **`GET /uploads/<filename>`** — serves the original back for the "Before" pane.

Key invariants to preserve when touching this flow:
- `resize_percent` is clamped server-side against `Config.MAX_PIXELS` (40MP) even after an already-validated upload, to stop a 200% upscale of a large image from being a memory-exhaustion vector.
- EXIF/ICC bytes must be read from the image *after* `ImageOps.exif_transpose()`, not before — `exif_transpose` clears the Orientation tag from its output, so grabbing metadata beforehand would re-apply a now-stale rotation when the output is reopened elsewhere.
- Presets (`Config.PRESETS`) only *softly* nudge the quality slider (`quality_min`/`quality_max`) rather than hard-overriding or rejecting a combination — e.g. "speed" at slider=95 encodes at 80, not an error. The client-side settings summary in `static/js/upload.js` reflects each raw setting plus a note on the preset's effect, without trying to recompute the server's exact clamped number.
- `ext` (the *source* extension, from the uploaded filename) and `output_ext` (the *target* extension — the requested `format`, or `ext` when `format == "original"`) are deliberately separate variables. `output_ext` drives the save-kwargs branch, the temp filename, and the response MIME type; `ext` still matters for what counts as "no format change" in the guard below. Don't collapse them back into one variable.
- Converting an image with an alpha channel (`RGBA`/`LA`/paletted-with-transparency) to JPEG must composite onto a white background first — a plain `img.convert("RGB")` keeps whatever RGB values sit under the transparent pixels (often black), which only became reachable once format conversion allowed PNG/WebP-with-alpha → JPEG.
- The blur/sharpen/contrast/brightness adjustments each only run when their value is off its documented default, so an untouched slider can't perturb pixels via floating-point rounding on an otherwise-pure recompression.
- A pure recompression (`resize_percent == 100`, `output_ext == ext`, and all four adjustment sliders at default) that comes out *larger* than the original returns the original bytes unchanged instead of a bigger "optimized" file. A deliberate resize, format change, or pixel adjustment is exempt from this check since changing the byte count is expected — and for a format change specifically, the original file's URL couldn't be reused anyway since its extension/content-type wouldn't match.
- `cv2` is imported in `app.py` but intentionally unused — reserved for a possible future processing feature. Don't remove it as dead-code cleanup without checking whether that's still the intent.

Supporting modules:
- **`config.py`** — single `Config` class: upload/output folders, `MAX_CONTENT_LENGTH` (25MB), allowed formats, quality/resize/sharpen/blur/contrast/brightness bounds, `PRESETS`, and the two independent cleanup age windows.
- **`cleanup.py`** — background daemon thread (`start_cleanup_scheduler`) sweeping `uploads/` and `uploads/outputs/` on separate age windows; guarded in `app.py` against double-starting under the Werkzeug reloader (`WERKZEUG_RUN_MAIN` check). The outputs sweep is only a backstop for a scratch file orphaned by a crash mid-request, since normal flow deletes it immediately.
- **`templates/index.html`**, **`static/js/upload.js`**, **`static/css/style.css`** — single-page drag-and-drop UI with Before/After panes and the quality/resize/format/metadata/sharpen/blur/contrast/brightness/preset controls. The quality slider's disabled state depends on the *effective output format* (`static/js/upload.js`'s `updateQualityAvailability`) — the selected Format radio if not "original", else the uploaded file's own extension — not just the uploaded file's type, since format conversion can now make quality relevant (or not) independent of what was uploaded.

## Production notes

- `app.run(debug=True)` in `app.py` is dev-only.
- Rate limiting (Flask-Limiter, 30/min per IP) uses `memory://` storage — resets on restart, doesn't share state across worker processes. Swap to a `redis://` URI before running multiple workers.
