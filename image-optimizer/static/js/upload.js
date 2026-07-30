const dropZone = document.getElementById("drop-zone");
const fileInput = document.getElementById("file-input");
const errorMessage = document.getElementById("error-message");
const previewPanes = document.getElementById("preview-panes");
const beforeImage = document.getElementById("before-image");
const beforeSize = document.getElementById("before-size");
const afterPlaceholder = document.getElementById("after-placeholder");
const afterImage = document.getElementById("after-image");
const afterSize = document.getElementById("after-size");
const downloadLink = document.getElementById("download-link");
const optimizeBtn = document.getElementById("optimize-btn");
const progressWrap = document.getElementById("progress-wrap");
const progressFill = document.getElementById("progress-fill");
const progressPercent = document.getElementById("progress-percent");

const ALLOWED_EXTENSIONS = ["jpg", "jpeg", "png", "webp"];
const MAX_SIZE_BYTES = 25 * 1024 * 1024;

let currentFilename = null;

function showError(message) {
    errorMessage.textContent = message;
    errorMessage.hidden = false;
}

function clearError() {
    errorMessage.hidden = true;
    errorMessage.textContent = "";
}

function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    const kb = bytes / 1024;
    if (kb < 1024) return `${kb.toFixed(1)} KB`;
    return `${(kb / 1024).toFixed(2)} MB`;
}

function setProgress(percent) {
    const clamped = Math.max(0, Math.min(100, percent));
    progressFill.style.width = `${clamped}%`;
    progressPercent.textContent = `${Math.round(clamped)}%`;
}

function showProgress() {
    progressWrap.hidden = false;
    setProgress(0);
}

function showIndeterminateProgress() {
    progressWrap.hidden = false;
    progressWrap.classList.add("indeterminate");
}

function hideProgress() {
    progressWrap.hidden = true;
    progressWrap.classList.remove("indeterminate");
}

function resetAfterPane() {
    afterImage.hidden = true;
    afterImage.src = "";
    afterPlaceholder.hidden = false;
    afterSize.textContent = "";
    downloadLink.hidden = true;
    downloadLink.removeAttribute("href");
    optimizeBtn.disabled = false;
    optimizeBtn.textContent = "Optimize Image";
}

function hasAllowedExtension(filename) {
    const parts = filename.split(".");
    if (parts.length < 2) return false;
    const ext = parts.pop().toLowerCase();
    return ALLOWED_EXTENSIONS.includes(ext);
}

// Client-side checks are just a fast UX nicety — the server re-validates
// the actual file content regardless, since these are trivially spoofable.
function handleFile(file) {
    clearError();

    if (!file) return;

    if (!hasAllowedExtension(file.name)) {
        showError("Unsupported file type. Please upload a JPEG, PNG, or WebP image.");
        return;
    }

    if (file.size > MAX_SIZE_BYTES) {
        showError("File is too large. Maximum upload size is 25MB.");
        return;
    }

    uploadFile(file);
}

// XMLHttpRequest (rather than fetch) is used here specifically because it
// exposes upload progress events, which drive the real percentage shown in
// the progress bar.
function uploadFile(file) {
    const formData = new FormData();
    formData.append("image", file);

    dropZone.classList.add("uploading");
    showProgress();

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/upload");

    xhr.upload.addEventListener("progress", (e) => {
        if (e.lengthComputable) {
            setProgress((e.loaded / e.total) * 100);
        }
    });

    xhr.addEventListener("load", () => {
        dropZone.classList.remove("uploading");
        hideProgress();

        let data;
        try {
            data = JSON.parse(xhr.responseText);
        } catch (err) {
            showError("Something went wrong while uploading. Please try again.");
            return;
        }

        if (xhr.status < 200 || xhr.status >= 300) {
            showError(data.error || "Upload failed. Please try again.");
            return;
        }

        currentFilename = data.filename;
        beforeImage.src = data.url;
        beforeSize.textContent = formatBytes(file.size);
        previewPanes.hidden = false;
        resetAfterPane();
    });

    xhr.addEventListener("error", () => {
        dropZone.classList.remove("uploading");
        hideProgress();
        showError("Something went wrong while uploading. Please try again.");
    });

    xhr.send(formData);
}

function optimizeImage() {
    if (!currentFilename) return;

    clearError();
    optimizeBtn.disabled = true;
    optimizeBtn.textContent = "Optimizing…";
    // Optimization is a single request/response with no chunked progress to
    // report, so an indeterminate sweep is used instead of a real percentage.
    showIndeterminateProgress();

    fetch(`/optimize/${encodeURIComponent(currentFilename)}`, { method: "POST" })
        .then(async (response) => {
            const data = await response.json();
            if (!response.ok) {
                showError(data.error || "Optimization failed. Please try again.");
                return;
            }

            afterImage.src = data.url;
            afterImage.hidden = false;
            afterPlaceholder.hidden = true;

            downloadLink.href = data.url;
            downloadLink.download = data.filename;
            downloadLink.hidden = false;

            const saved = 1 - data.optimized_size / data.original_size;
            const sign = saved > 0 ? "-" : saved < 0 ? "+" : "";
            afterSize.textContent =
                `${formatBytes(data.optimized_size)} ` +
                `(${sign}${Math.abs(saved * 100).toFixed(0)}%)`;
        })
        .catch(() => {
            showError("Something went wrong while optimizing. Please try again.");
        })
        .finally(() => {
            hideProgress();
            optimizeBtn.disabled = false;
            optimizeBtn.textContent = "Optimize Image";
        });
}

optimizeBtn.addEventListener("click", optimizeImage);

["dragenter", "dragover"].forEach((eventName) => {
    dropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.add("drag-over");
    });
});

["dragleave", "drop"].forEach((eventName) => {
    dropZone.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.remove("drag-over");
    });
});

dropZone.addEventListener("drop", (e) => {
    const files = e.dataTransfer.files;
    if (files.length > 0) {
        handleFile(files[0]);
    }
});

dropZone.addEventListener("click", () => {
    fileInput.click();
});

dropZone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileInput.click();
    }
});

fileInput.addEventListener("change", () => {
    if (fileInput.files.length > 0) {
        handleFile(fileInput.files[0]);
    }
    fileInput.value = "";
});
