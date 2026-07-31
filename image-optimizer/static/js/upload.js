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

const settingsPanel = document.getElementById("settings-panel");
const qualitySlider = document.getElementById("quality-slider");
const qualityValue = document.getElementById("quality-value");
const qualityHint = document.getElementById("quality-hint");
const resizeSlider = document.getElementById("resize-slider");
const resizeValue = document.getElementById("resize-value");
const stripMetadataToggle = document.getElementById("strip-metadata-toggle");
const presetRadios = document.querySelectorAll('input[name="preset"]');
const formatRadios = document.querySelectorAll('input[name="format"]');
const sharpenSlider = document.getElementById("sharpen-slider");
const sharpenValue = document.getElementById("sharpen-value");
const blurSlider = document.getElementById("blur-slider");
const blurValue = document.getElementById("blur-value");
const contrastSlider = document.getElementById("contrast-slider");
const contrastValue = document.getElementById("contrast-value");
const brightnessSlider = document.getElementById("brightness-slider");
const brightnessValue = document.getElementById("brightness-value");
const paramsSummary = document.getElementById("params-summary");

const ALLOWED_EXTENSIONS = ["jpg", "jpeg", "png", "webp"];
const MAX_SIZE_BYTES = 25 * 1024 * 1024;

// Mirrors config.py's Config.PRESETS — for describing the preset's effect in
// the live summary only. This is a client-side label, not a source of truth:
// the server independently clamps quality by these same rules regardless of
// what this text says.
const PRESET_INFO = {
    speed: { label: "Speed", description: "fastest encode; quality softly capped at 80" },
    balanced: { label: "Balanced", description: "uses the quality slider as-is" },
    max_quality: { label: "Max quality", description: "best visual quality; quality softly raised to at least 90" },
};

const FORMAT_LABELS = {
    original: "Same as original",
    jpg: "JPEG",
    png: "PNG",
    webp: "WebP",
};

let currentFilename = null;
let currentExt = null;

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

function getSelectedPreset() {
    return document.querySelector('input[name="preset"]:checked').value;
}

function getSelectedFormat() {
    return document.querySelector('input[name="format"]:checked').value;
}

// Quality only applies to JPEG/WebP output — and now that format conversion
// exists, "output is PNG" depends on the format radios, not just the
// uploaded file's own extension, so this reacts to both.
function updateQualityAvailability() {
    const selectedFormat = getSelectedFormat();
    const effectiveFormat = selectedFormat === "original" ? currentExt : selectedFormat;
    const isPng = effectiveFormat === "png";

    qualitySlider.disabled = isPng;
    qualityHint.textContent = isPng
        ? "Not applicable to PNG (lossless) — ignored for this image."
        : "Applies to JPEG and WebP only.";
}

// Reflects the currently chosen slider/toggle/preset/format values as text —
// this is intentionally just a label update, not a re-render of the image,
// so it stays cheap enough to run on every input event.
function updateParamsSummary() {
    const quality = qualitySlider.value;
    const resize = resizeSlider.value;
    const metadataState = stripMetadataToggle.checked ? "stripped" : "kept";
    const preset = PRESET_INFO[getSelectedPreset()];
    const formatLabel = FORMAT_LABELS[getSelectedFormat()];
    const sharpen = sharpenSlider.value;
    const blur = blurSlider.value;
    const contrast = contrastSlider.value;
    const brightness = brightnessSlider.value;

    qualityValue.textContent = quality;
    resizeValue.textContent = `${resize}%`;
    sharpenValue.textContent = sharpen;
    blurValue.textContent = blur;
    contrastValue.textContent = `${contrast}%`;
    brightnessValue.textContent = `${brightness}%`;

    paramsSummary.textContent =
        `Format ${formatLabel} · Quality ${quality} · Resize ${resize}% · Metadata ${metadataState} · ` +
        `Sharpen ${sharpen} · Blur ${blur} · Contrast ${contrast}% · Brightness ${brightness}% · ` +
        `${preset.label} (${preset.description})`;
}

function resetSettingsPanel(ext) {
    qualitySlider.value = 85;
    resizeSlider.value = 100;
    stripMetadataToggle.checked = true;
    sharpenSlider.value = 0;
    blurSlider.value = 0;
    contrastSlider.value = 100;
    brightnessSlider.value = 100;
    presetRadios.forEach((radio) => {
        radio.checked = radio.value === "balanced";
    });
    formatRadios.forEach((radio) => {
        radio.checked = radio.value === "original";
    });

    updateQualityAvailability();
    updateParamsSummary();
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
        currentExt = data.filename.split(".").pop().toLowerCase();
        beforeImage.src = data.url;
        beforeSize.textContent = formatBytes(file.size);
        previewPanes.hidden = false;
        settingsPanel.hidden = false;
        resetAfterPane();
        resetSettingsPanel(currentExt);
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

    const body = {
        quality: Number(qualitySlider.value),
        resize_percent: Number(resizeSlider.value),
        strip_metadata: stripMetadataToggle.checked,
        preset: getSelectedPreset(),
        format: getSelectedFormat(),
        sharpen: Number(sharpenSlider.value),
        blur: Number(blurSlider.value),
        contrast: Number(contrastSlider.value),
        brightness: Number(brightnessSlider.value),
    };

    fetch(`/optimize/${encodeURIComponent(currentFilename)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
    })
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

qualitySlider.addEventListener("input", updateParamsSummary);
resizeSlider.addEventListener("input", updateParamsSummary);
stripMetadataToggle.addEventListener("change", updateParamsSummary);
sharpenSlider.addEventListener("input", updateParamsSummary);
blurSlider.addEventListener("input", updateParamsSummary);
contrastSlider.addEventListener("input", updateParamsSummary);
brightnessSlider.addEventListener("input", updateParamsSummary);
presetRadios.forEach((radio) => {
    radio.addEventListener("change", updateParamsSummary);
});
formatRadios.forEach((radio) => {
    radio.addEventListener("change", () => {
        updateQualityAvailability();
        updateParamsSummary();
    });
});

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
