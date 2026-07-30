import os

BASE_DIR = os.path.dirname(os.path.abspath(__file__))


class Config:
    SECRET_KEY = os.environ.get("SECRET_KEY", "dev-secret-key-change-in-production")

    UPLOAD_FOLDER = os.path.join(BASE_DIR, "uploads")
    MAX_CONTENT_LENGTH = 25 * 1024 * 1024  # 25MB

    ALLOWED_EXTENSIONS = {"jpg", "jpeg", "png", "webp"}
    ALLOWED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP"}  # Pillow's Image.format values

    OPTIMIZE_QUALITY = 75

    # Files older than this are swept up by the cleanup scheduler.
    CLEANUP_MAX_AGE_SECONDS = 30 * 60  # 30 minutes
    CLEANUP_INTERVAL_SECONDS = 10 * 60  # 10 minutes

    RATELIMIT_DEFAULT = "30 per minute"
    # In-memory storage resets on restart and doesn't share state across
    # multiple worker processes. Swap for a redis:// URI in production.
    RATELIMIT_STORAGE_URI = "memory://"
