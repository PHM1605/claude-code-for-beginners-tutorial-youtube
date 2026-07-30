import os
import uuid

from flask import Flask, abort, jsonify, render_template, request, send_from_directory, url_for
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from PIL import Image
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
    optimized_name = secure_filename(f"{uuid.uuid4().hex}.{ext}")
    optimized_path = os.path.join(app.config["UPLOAD_FOLDER"], optimized_name)

    original_size = os.path.getsize(source_path)

    with Image.open(source_path) as img:
        save_kwargs = {"optimize": True}
        if ext in ("jpg", "jpeg"):
            img = img.convert("RGB")
            save_kwargs.update(quality=Config.OPTIMIZE_QUALITY, progressive=True)
        elif ext == "webp":
            save_kwargs.update(quality=Config.OPTIMIZE_QUALITY)
        img.save(optimized_path, **save_kwargs)

    optimized_size = os.path.getsize(optimized_path)

    # Recompression can lose to an already well-compressed source (e.g. a
    # photo re-saved from a lossy original). Never hand back something
    # bigger than what came in.
    if optimized_size >= original_size:
        os.remove(optimized_path)
        optimized_name = safe_name
        optimized_size = original_size

    return jsonify(
        {
            "success": True,
            "filename": optimized_name,
            "url": url_for("uploaded_file", filename=optimized_name),
            "original_size": original_size,
            "optimized_size": optimized_size,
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
        app.config["UPLOAD_FOLDER"],
        app.config["CLEANUP_MAX_AGE_SECONDS"],
        app.config["CLEANUP_INTERVAL_SECONDS"],
    )

if __name__ == "__main__":
    app.run(debug=True)
