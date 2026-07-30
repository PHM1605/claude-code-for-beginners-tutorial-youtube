from PIL import Image

from config import Config


class ValidationError(Exception):
    """Raised when an uploaded file fails the image validation checks."""


def has_allowed_extension(filename):
    if not filename or "." not in filename:
        return False
    ext = filename.rsplit(".", 1)[-1].lower()
    return ext in Config.ALLOWED_EXTENSIONS


def validate_image(file_stream, filename):
    """Validate an uploaded image by extension and by decoding its actual
    content with Pillow, so a renamed .gif/.svg can't slip through by
    spoofing its extension. Returns the detected Pillow format on success.
    """
    if not has_allowed_extension(filename):
        raise ValidationError(
            "Unsupported file extension. Allowed types: JPEG, PNG, WebP."
        )

    file_stream.seek(0)
    try:
        with Image.open(file_stream) as img:
            img.verify()
    except Exception:
        raise ValidationError("File is not a valid image or is corrupted.")

    # verify() leaves the file object unusable for further reads, so reopen.
    file_stream.seek(0)
    try:
        with Image.open(file_stream) as img:
            image_format = img.format
    except Exception:
        raise ValidationError("File is not a valid image or is corrupted.")

    if image_format not in Config.ALLOWED_IMAGE_FORMATS:
        raise ValidationError(
            f"Unsupported image format: {image_format}. "
            "Allowed types: JPEG, PNG, WebP."
        )

    file_stream.seek(0)
    return image_format
