import base64
import os
import uuid

from flask import Flask, abort, jsonify, render_template, request, send_from_directory, url_for
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from PIL import Image, ImageEnhance, ImageFilter, ImageOps
from werkzeug.utils import secure_filename

from cleanup import cleanup_old_files, start_cleanup_scheduler
from config import Config
from validators import ValidationError, validate_image

# OpenCV is intentionally imported but unused today — it's wired in ahead of
# future processing features (denoise/sharpen) beyond the simple recompression
# done in /optimize below.
import cv2  # noqa: F401

app = Flask(__name__)
app.config.from_object(Config)

os.makedirs(app.config["UPLOAD_FOLDER"], exist_ok=True)
os.makedirs(app.config["OUTPUT_FOLDER"], exist_ok=True)


def _clamp_int(value, low, high, default):
    try:
        value = int(value)
    except (TypeError, ValueError):
        return default
    return max(low, min(high, value))


_MIME_TYPES = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp"}


limiter = Limiter(
    get_remote_address,
    app=app,
    default_limits=[app.config["RATELIMIT_DEFAULT"]],
    storage_uri=app.config["RATELIMIT_STORAGE_URI"],
)
limiter.exempt(app.view_functions["static"])


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/upload", methods=["POST"])
def upload():
    if "image" not in request.files:
        return jsonify({"error": "No file part in the request."}), 400

    file = request.files["image"]
    if file.filename == "":
        return jsonify({"error": "No file selected."}), 400

    try:
        image_format = validate_image(file.stream, file.filename)
    except ValidationError as e:
        return jsonify({"error": str(e)}), 400

    ext = "jpg" if image_format == "JPEG" else image_format.lower()
    unique_name = secure_filename(f"{uuid.uuid4().hex}.{ext}")
    save_path = os.path.join(app.config["UPLOAD_FOLDER"], unique_name)

    file.stream.seek(0)
    file.save(save_path)

    cleanup_old_files(app.config["UPLOAD_FOLDER"], app.config["CLEANUP_MAX_AGE_SECONDS"])

    return jsonify(
        {
            "success": True,
            "filename": unique_name,
            "url": url_for("uploaded_file", filename=unique_name),
        }
    )


@app.route("/optimize/<filename>", methods=["POST"])
def optimize(filename):
    safe_name = secure_filename(filename)
    if safe_name != filename:
        abort(404)

    source_path = os.path.join(app.config["UPLOAD_FOLDER"], safe_name)
    if not os.path.isfile(source_path):
        abort(404)

    ext = safe_name.rsplit(".", 1)[-1].lower()

    payload = request.get_json(silent=True) or {}

    preset_name = payload.get("preset", Config.DEFAULT_PRESET)
    if preset_name not in Config.PRESETS:
        return jsonify({"error": "Invalid preset."}), 400
    preset = Config.PRESETS[preset_name]

    quality = _clamp_int(
        payload.get("quality"), Config.QUALITY_MIN, Config.QUALITY_MAX, Config.QUALITY_DEFAULT
    )
    # Presets softly nudge the slider's effective value rather than erroring
    # on an "incompatible" combination — see Config.PRESETS docstring comment.
    if "quality_min" in preset:
        quality = max(quality, preset["quality_min"])
    if "quality_max" in preset:
        quality = min(quality, preset["quality_max"])

    resize_percent = _clamp_int(
        payload.get("resize_percent"), Config.RESIZE_MIN_PERCENT, Config.RESIZE_MAX_PERCENT, 100
    )
    strip_metadata = bool(payload.get("strip_metadata", Config.STRIP_METADATA_DEFAULT))

    sharpen = _clamp_int(
        payload.get("sharpen"), Config.SHARPEN_MIN, Config.SHARPEN_MAX, Config.SHARPEN_DEFAULT
    )
    blur = _clamp_int(payload.get("blur"), Config.BLUR_MIN, Config.BLUR_MAX, Config.BLUR_DEFAULT)
    contrast = _clamp_int(
        payload.get("contrast"), Config.CONTRAST_MIN, Config.CONTRAST_MAX, Config.CONTRAST_DEFAULT
    )
    brightness = _clamp_int(
        payload.get("brightness"),
        Config.BRIGHTNESS_MIN,
        Config.BRIGHTNESS_MAX,
        Config.BRIGHTNESS_DEFAULT,
    )

    # "original" (the default) keeps the source format; otherwise the output
    # extension is decoupled from the source ext entirely.
    format_name = payload.get("format", "original")
    if format_name == "original":
        output_ext = ext
    else:
        normalized = "jpg" if format_name == "jpeg" else format_name
        if normalized not in Config.ALLOWED_EXTENSIONS:
            return jsonify({"error": "Invalid format."}), 400
        output_ext = normalized

    original_size = os.path.getsize(source_path)
    optimized_name = secure_filename(f"{uuid.uuid4().hex}.{output_ext}")
    optimized_path = os.path.join(app.config["OUTPUT_FOLDER"], optimized_name)

    with Image.open(source_path) as img:
        # Always auto-orient first so pixel data matches how the photo was
        # actually framed, regardless of whether metadata is kept afterward.
        img = ImageOps.exif_transpose(img)

        exif_bytes = None
        icc_profile = None
        if not strip_metadata:
            # Read these from the already-transposed image: exif_transpose
            # clears the Orientation tag from its output, so grabbing the
            # bytes beforehand would re-apply a now-stale rotation on open.
            exif_bytes = img.info.get("exif")
            icc_profile = img.info.get("icc_profile")

        if resize_percent != 100:
            new_width = max(1, round(img.width * resize_percent / 100))
            new_height = max(1, round(img.height * resize_percent / 100))
            if new_width * new_height > Config.MAX_PIXELS:
                return jsonify({"error": "Requested resize is too large."}), 400
            img = img.resize((new_width, new_height), Image.LANCZOS)

        # Spatial filters before global tone adjustments; each only runs when
        # off its default so an untouched slider can't perturb pixels via
        # floating-point rounding on a pure recompression.
        if blur:
            img = img.filter(ImageFilter.GaussianBlur(radius=blur / 2))
        if sharpen:
            img = ImageEnhance.Sharpness(img).enhance(1 + sharpen / 50)
        if contrast != Config.CONTRAST_DEFAULT:
            img = ImageEnhance.Contrast(img).enhance(contrast / 100)
        if brightness != Config.BRIGHTNESS_DEFAULT:
            img = ImageEnhance.Brightness(img).enhance(brightness / 100)

        save_kwargs = {"optimize": True}
        if output_ext in ("jpg", "jpeg"):
            # A naive convert("RGB") on an image with an alpha channel keeps
            # whatever RGB values sit under the transparent pixels (often
            # black) instead of the visually-expected white background —
            # only reachable now that format conversion allows PNG -> JPEG.
            if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
                rgba = img.convert("RGBA")
                background = Image.new("RGB", img.size, (255, 255, 255))
                background.paste(rgba, mask=rgba.split()[-1])
                img = background
            else:
                img = img.convert("RGB")
            save_kwargs.update(quality=quality, progressive=preset["progressive"])
            if preset["jpeg_subsampling"] is not None:
                save_kwargs["subsampling"] = preset["jpeg_subsampling"]
            if exif_bytes:
                save_kwargs["exif"] = exif_bytes
            if icc_profile:
                save_kwargs["icc_profile"] = icc_profile
        elif output_ext == "webp":
            save_kwargs.update(quality=quality, method=preset["webp_method"])
            if exif_bytes:
                save_kwargs["exif"] = exif_bytes
            if icc_profile:
                save_kwargs["icc_profile"] = icc_profile
        elif output_ext == "png":
            save_kwargs.update(compress_level=9)
            if icc_profile:
                save_kwargs["icc_profile"] = icc_profile

        img.save(optimized_path, **save_kwargs)

    try:
        optimized_size = os.path.getsize(optimized_path)

        # Recompression can lose to an already well-compressed source (e.g. a
        # photo re-saved from a lossy original). Never hand back something
        # bigger than what came in — but only when the request was a pure
        # recompression; a deliberate resize, format change, or pixel
        # adjustment is expected to change the byte count and shouldn't be
        # silently discarded (a format change also can't reuse the original
        # file's URL below, since its extension/content-type wouldn't match).
        no_transform_requested = (
            resize_percent == 100
            and output_ext == ext
            and sharpen == Config.SHARPEN_DEFAULT
            and blur == Config.BLUR_DEFAULT
            and contrast == Config.CONTRAST_DEFAULT
            and brightness == Config.BRIGHTNESS_DEFAULT
        )
        if no_transform_requested and optimized_size >= original_size:
            return jsonify(
                {
                    "success": True,
                    "filename": safe_name,
                    "url": url_for("uploaded_file", filename=safe_name),
                    "original_size": original_size,
                    "optimized_size": original_size,
                    "quality": quality,
                    "preset": preset_name,
                    "format": output_ext,
                }
            )

        with open(optimized_path, "rb") as f:
            encoded = base64.b64encode(f.read()).decode("ascii")
    finally:
        # The output is embedded directly in the response below (so the
        # preview <img> and the download link share one payload instead of
        # both fetching a single-use URL), so the on-disk temp file's job
        # ends here — nothing about it is retained afterward.
        os.remove(optimized_path)

    return jsonify(
        {
            "success": True,
            "filename": optimized_name,
            "url": f"data:{_MIME_TYPES[output_ext]};base64,{encoded}",
            "original_size": original_size,
            "optimized_size": optimized_size,
            "quality": quality,
            "preset": preset_name,
            "format": output_ext,
        }
    )


@app.route("/uploads/<filename>")
def uploaded_file(filename):
    safe_name = secure_filename(filename)
    if safe_name != filename:
        abort(404)
    return send_from_directory(app.config["UPLOAD_FOLDER"], safe_name)


@app.errorhandler(413)
def file_too_large(e):
    return jsonify({"error": "File exceeds the 25MB upload limit."}), 413


@app.errorhandler(429)
def rate_limit_exceeded(e):
    return jsonify({"error": "Rate limit exceeded. Please slow down and try again."}), 429


# Guard against the Werkzeug reloader importing this module twice (which
# would otherwise start two competing cleanup threads) while still starting
# the scheduler under `flask run`, gunicorn, etc.
if not app.debug or os.environ.get("WERKZEUG_RUN_MAIN") == "true":
    start_cleanup_scheduler(
        [
            (app.config["UPLOAD_FOLDER"], app.config["CLEANUP_MAX_AGE_SECONDS"]),
            (app.config["OUTPUT_FOLDER"], app.config["OUTPUT_CLEANUP_MAX_AGE_SECONDS"]),
        ],
        app.config["CLEANUP_INTERVAL_SECONDS"],
    )

if __name__ == "__main__":
    app.run(debug=True)
