import os

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


class Config:
    SECRET_KEY = os.environ.get("SECRET_KEY", "dev-secret-key-change-in-production")

    UPLOAD_FOLDER = os.path.join(BASE_DIR, "uploads")
    # Optimize outputs are ephemeral (deleted right after being served, see
    # /outputs/<filename> in app.py) so they live in their own subfolder with
    # their own short cleanup window rather than mixing with originals.
    OUTPUT_FOLDER = os.path.join(UPLOAD_FOLDER, "outputs")
    MAX_CONTENT_LENGTH = 25 * 1024 * 1024  # 25MB

    ALLOWED_EXTENSIONS = {"jpg", "jpeg", "png", "webp"}
    ALLOWED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP"}  # Pillow's Image.format values

    QUALITY_MIN = 1
    QUALITY_MAX = 95
    QUALITY_DEFAULT = 85

    RESIZE_MIN_PERCENT = 10
    RESIZE_MAX_PERCENT = 200

    STRIP_METADATA_DEFAULT = True

    # Additive sliders (0 = off) since sharpen and blur are independent
    # effects rather than one blur<->sharpen axis.
    SHARPEN_MIN = 0
    SHARPEN_MAX = 100
    SHARPEN_DEFAULT = 0

    BLUR_MIN = 0
    BLUR_MAX = 20
    BLUR_DEFAULT = 0

    # Percent sliders (100% = neutral), consistent with RESIZE_*_PERCENT.
    CONTRAST_MIN = 0
    CONTRAST_MAX = 200
    CONTRAST_DEFAULT = 100

    BRIGHTNESS_MIN = 0
    BRIGHTNESS_MAX = 200
    BRIGHTNESS_DEFAULT = 100

    # Guards against a resize request producing a pixel count large enough to
    # be a memory-exhaustion risk (e.g. 200% upscale of an already-large upload).
    MAX_PIXELS = 40_000_000

    # Speed/quality presets map to encoder params:
    # - jpeg_subsampling: 0=4:4:4 (sharpest chroma), 1=4:2:2, 2=4:2:0 (smallest/fastest)
    # - webp_method: Pillow's WebP encoder effort, 0 (fastest) to 6 (best compression)
    # A preset may also softly clamp the quality slider ("quality_min"/"quality_max")
    # rather than hard-overriding it, so e.g. picking "speed" with the slider at 95
    # still lands at 80, not an error.
    PRESETS = {
        "speed": {
            "jpeg_subsampling": 2,
            "progressive": False,
            "webp_method": 0,
            "quality_max": 80,
        },
        "balanced": {
            "jpeg_subsampling": None,  # let Pillow pick based on quality
            "progressive": True,
            "webp_method": 4,
        },
        "max_quality": {
            "jpeg_subsampling": 0,
            "progressive": True,
            "webp_method": 6,
            "quality_min": 90,
        },
    }
    DEFAULT_PRESET = "balanced"

    # Files older than this are swept up by the cleanup scheduler. This is a
    # backstop only — outputs are normally deleted immediately after being
    # served, so their window just needs to catch abandoned/undownloaded ones.
    CLEANUP_MAX_AGE_SECONDS = 30 * 60  # 30 minutes
    OUTPUT_CLEANUP_MAX_AGE_SECONDS = 5 * 60  # 5 minutes
    CLEANUP_INTERVAL_SECONDS = 10 * 60  # 10 minutes

    RATELIMIT_DEFAULT = "30 per minute"
    # In-memory storage resets on restart and doesn't share state across
    # multiple worker processes. Swap for a redis:// URI in production.
    RATELIMIT_STORAGE_URI = "memory://"
