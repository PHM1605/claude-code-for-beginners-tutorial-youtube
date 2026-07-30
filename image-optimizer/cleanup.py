import os
import threading
import time


def cleanup_old_files(folder, max_age_seconds):
    """Remove files in `folder` whose mtime is older than max_age_seconds."""
    now = time.time()
    for name in os.listdir(folder):
        path = os.path.join(folder, name)
        if not os.path.isfile(path):
            continue
        if now - os.path.getmtime(path) > max_age_seconds:
            try:
                os.remove(path)
            except OSError:
                pass


def start_cleanup_scheduler(folder, max_age_seconds, interval_seconds):
    """Run cleanup_old_files on a background daemon thread on a fixed interval."""

    def _loop():
        while True:
            time.sleep(interval_seconds)
            cleanup_old_files(folder, max_age_seconds)

    thread = threading.Thread(target=_loop, daemon=True)
    thread.start()
    return thread
