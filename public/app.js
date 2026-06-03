/* ══════════════════════════════════════════════════════════════
   AIresizer – Frontend Application Logic
   ══════════════════════════════════════════════════════════════ */

'use strict';

// ── DOM REFERENCES ──────────────────────────────────────────────
const specText       = document.getElementById('specText');
const dropzone       = document.getElementById('dropzone');
const fileInput      = document.getElementById('fileInput');
const dropzoneIdle   = document.getElementById('dropzoneIdle');
const dropzonePreview = document.getElementById('dropzonePreview');
const previewThumb   = document.getElementById('previewThumb');
const previewFilename = document.getElementById('previewFilename');
const previewSize    = document.getElementById('previewSize');
const changeImage    = document.getElementById('changeImage');
const resizeBtn      = document.getElementById('resizeBtn');
const warningBanner  = document.getElementById('warningBanner');
const warningText    = document.getElementById('warningText');
const closeBanner    = document.getElementById('closeBanner');
const loadingOverlay = document.getElementById('loadingOverlay');
const loadingSubtitle = document.getElementById('loadingSubtitle');
const loadingBar     = document.getElementById('loadingBar');
const modalBackdrop  = document.getElementById('modalBackdrop');
const modalClose     = document.getElementById('modalClose');
const resultImage    = document.getElementById('resultImage');
const modalSpecsSummary = document.getElementById('modalSpecsSummary');
const previewDimText = document.getElementById('previewDimText');
const statWidth      = document.getElementById('statWidth');
const statHeight     = document.getElementById('statHeight');
const statSize       = document.getElementById('statSize');
const statFormat     = document.getElementById('statFormat');
const filenameInput  = document.getElementById('filenameInput');
const filenameExt    = document.getElementById('filenameExt');
const formatSelect   = document.getElementById('formatSelect');
const downloadBtn    = document.getElementById('downloadBtn');
const resizeAgainBtn = document.getElementById('resizeAgainBtn');

// ── STATE ────────────────────────────────────────────────────────
let uploadedFile      = null;
let processedImageB64 = null;
let processedSpecs    = null;
let selectedDocType   = 'photograph'; // default

// ── DOCUMENT TYPE CHIP SELECTION ─────────────────────────────────
const doctypeGrid = document.getElementById('doctypeGrid');
if (doctypeGrid) {
  doctypeGrid.addEventListener('click', (e) => {
    const chip = e.target.closest('.doctype-chip');
    if (!chip) return;
    // Deselect all
    doctypeGrid.querySelectorAll('.doctype-chip').forEach(c => {
      c.classList.remove('doctype-chip--selected');
      c.setAttribute('aria-pressed', 'false');
    });
    // Select clicked
    chip.classList.add('doctype-chip--selected');
    chip.setAttribute('aria-pressed', 'true');
    selectedDocType = chip.dataset.value;
  });
}

// ── FILE UPLOAD HANDLING ─────────────────────────────────────────

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function showFilePreview(file) {
  uploadedFile = file;
  const url = URL.createObjectURL(file);
  previewThumb.src = url;
  previewFilename.textContent = file.name.length > 35
    ? file.name.substring(0, 32) + '...'
    : file.name;
  previewSize.textContent = formatBytes(file.size);
  dropzoneIdle.style.display = 'none';
  dropzonePreview.classList.add('visible');
  // Update filename suggestion in modal
  const baseName = file.name.replace(/\.[^/.]+$/, '');
  filenameInput.value = baseName || 'resized_photo';
}

function clearFilePreview() {
  uploadedFile = null;
  previewThumb.src = '';
  dropzonePreview.classList.remove('visible');
  dropzoneIdle.style.display = '';
  fileInput.value = '';
}

// Click on dropzone → open file dialog
// IMPORTANT: fileInput has position:absolute covering the full dropzone,
// so a direct click on the dropzone already clicks the fileInput natively.
// We must NOT call fileInput.click() again or a second dialog will open.
dropzone.addEventListener('click', (e) => {
  if (e.target === changeImage) return;
  if (e.target === fileInput) return; // ← already opened natively, skip
  fileInput.click();
});

// Keyboard accessibility
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    fileInput.click();
  }
});

// Change button inside preview
changeImage.addEventListener('click', (e) => {
  e.stopPropagation();
  clearFilePreview();
  fileInput.click();
});

// File input change
fileInput.addEventListener('change', () => {
  if (fileInput.files && fileInput.files[0]) {
    showFilePreview(fileInput.files[0]);
  }
});

// Drag & Drop
dropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropzone.classList.add('drag-over');
});

dropzone.addEventListener('dragleave', (e) => {
  if (!dropzone.contains(e.relatedTarget)) {
    dropzone.classList.remove('drag-over');
  }
});

dropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  dropzone.classList.remove('drag-over');
  const file = e.dataTransfer?.files?.[0];
  if (file && file.type.startsWith('image/')) {
    showFilePreview(file);
  } else if (file) {
    showWarning('Only image files are supported (JPG, PNG, WEBP, BMP).');
  }
});

// ── WARNING BANNER ───────────────────────────────────────────────

function showWarning(msg) {
  warningText.textContent = msg;
  warningBanner.setAttribute('aria-hidden', 'false');
  // Flash the banner in place instead of scrolling — prevents the
  // page jumping to the top when validation fails.
  warningBanner.classList.remove('warning-flash');
  void warningBanner.offsetWidth; // force reflow to restart animation
  warningBanner.classList.add('warning-flash');
}

function hideWarning() {
  warningBanner.setAttribute('aria-hidden', 'true');
}

closeBanner.addEventListener('click', hideWarning);

// ── LOADING OVERLAY ──────────────────────────────────────────────

let loadingInterval = null;
const loadingSteps = [
  { text: 'Reading form instructions…',    progress: 20 },
  { text: 'Gemini AI analyzing specs…',    progress: 45 },
  { text: 'Extracting dimensions & size…', progress: 65 },
  { text: 'Processing your image…',         progress: 80 },
  { text: 'Applying compression…',          progress: 92 },
];

function showLoading() {
  loadingOverlay.setAttribute('aria-hidden', 'false');
  loadingBar.style.width = '0%';
  loadingSubtitle.textContent = loadingSteps[0].text;
  let step = 0;
  loadingInterval = setInterval(() => {
    if (step < loadingSteps.length) {
      loadingSubtitle.textContent = loadingSteps[step].text;
      loadingBar.style.width = loadingSteps[step].progress + '%';
      step++;
    }
  }, 900);
}

function hideLoading() {
  clearInterval(loadingInterval);
  loadingBar.style.width = '100%';
  setTimeout(() => {
    loadingOverlay.setAttribute('aria-hidden', 'true');
    loadingBar.style.width = '0%';
  }, 350);
}

// ── MODAL ────────────────────────────────────────────────────────

function showModal(imageBase64, specs, usedModel) {
  processedImageB64 = imageBase64;
  processedSpecs    = specs;

  // Set preview image
  resultImage.src = imageBase64;

  // Populate stats
  const w = specs.width  ? `${specs.width}px`  : 'Auto';
  const h = specs.height ? `${specs.height}px` : 'Auto';
  statWidth.textContent  = w;
  statHeight.textContent = h;
  
  // Summary line — show original units from the instruction text
  const dimLabel  = specs.dimensionString || (specs.width && specs.height ? `${specs.width}×${specs.height}px` : null);
  const sizeLabel = specs.sizeString
    || (specs.minSizeKb && specs.maxSizeKb ? `${specs.minSizeKb}–${specs.maxSizeKb}KB`
       : specs.maxSizeKb ? `max ${specs.maxSizeKb}KB` : null);

  const parts = [];
  if (dimLabel)              parts.push(dimLabel);
  if (sizeLabel)             parts.push(sizeLabel);
  if (specs.dpi && specs.dpi !== 96) parts.push(`${specs.dpi}DPI`);
  if (specs.grayscale)       parts.push('Grayscale');
  parts.push(specs.format.toUpperCase());
  modalSpecsSummary.textContent = `Result: ${parts.join(' · ')}`;

  // Also update stat cards to show original units where possible
  statWidth.textContent  = specs.dimensionString ? specs.dimensionString.split(/[×x]/)[0].trim() : (specs.width  ? `${specs.width}px`  : 'Auto');
  statHeight.textContent = specs.dimensionString ? specs.dimensionString.split(/[×x]/)[1]?.trim() ?? (specs.height ? `${specs.height}px` : 'Auto') : (specs.height ? `${specs.height}px` : 'Auto');
  statSize.textContent   = `${specs.fileSizeKb}KB${sizeLabel ? ` (${sizeLabel})` : ''}`;
  statFormat.textContent = specs.format.toUpperCase();
  previewDimText.textContent = dimLabel || specs.format.toUpperCase();

  // Show AI notes if any
  const notesEl = document.getElementById('aiNotes');
  if (notesEl) {
    if (specs.notes) {
      notesEl.textContent = `📋 AI Note: ${specs.notes}`;
      notesEl.style.display = 'block';
    } else {
      notesEl.style.display = 'none';
    }
  }

  // Show model used
  const modelEl = document.getElementById('modelUsed');
  if (modelEl && usedModel) {
    modelEl.textContent = `Processed by ${usedModel}`;
  }

  // Set default filename from uploaded file
  if (!filenameInput.value) {
    const base = uploadedFile?.name?.replace(/\.[^/.]+$/, '') || 'resized_photo';
    filenameInput.value = base;
  }

  // Show modal
  modalBackdrop.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
  modalBackdrop.focus?.();
}

function closeModal() {
  modalBackdrop.setAttribute('aria-hidden', 'true');
  document.body.style.overflow = '';
}

modalClose.addEventListener('click', closeModal);

// Close on backdrop click
modalBackdrop.addEventListener('click', (e) => {
  if (e.target === modalBackdrop) closeModal();
});

// Close on Escape key
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalBackdrop.getAttribute('aria-hidden') === 'false') {
    closeModal();
  }
});

// ── FORMAT SELECTOR ──────────────────────────────────────────────

formatSelect.addEventListener('change', () => {
  const fmt = formatSelect.value;
  filenameExt.textContent = `.${fmt}`;
});

// ── FILE TO BASE64 ───────────────────────────────────────────────

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ── MAIN RESIZE ACTION ───────────────────────────────────────────

resizeBtn.addEventListener('click', async () => {
  hideWarning();

  // Validate inputs
  const text = specText.value.trim();
  if (!text) {
    showWarning('Please paste your form instructions in the text box first.');
    specText.focus();
    return;
  }

  if (!uploadedFile) {
    showWarning('Please upload an image file before resizing.');
    dropzone.focus();
    return;
  }

  // Disable button
  resizeBtn.disabled = true;
  resizeBtn.querySelector('.btn-resize__text').textContent = 'Processing…';

  showLoading();

  try {
    // Build form data
    const formData = new FormData();
    formData.append('text', text);
    formData.append('image', uploadedFile, uploadedFile.name);
    formData.append('documentType', selectedDocType);

    // Call backend
    const response = await fetch('/api/process', {
      method: 'POST',
      body: formData
    });

    const result = await response.json();

    hideLoading();

    if (!response.ok || !result.success) {
      if (result.error === 'INVALID_SPECS') {
        showWarning('You have not pasted the correct instructions. Please paste valid form instructions properly.');
      } else if (result.error === 'AI_ERROR') {
        showWarning(`AI service error: ${result.message || 'Please try again.'}`);
      } else {
        showWarning(result.message || 'An error occurred. Please try again.');
      }
      return;
    }

    // Success → show modal
    showModal(result.processedImageBase64, result.specs, result.usedModel);

  } catch (err) {
    hideLoading();
    console.error('Resize error:', err);
    showWarning('Network error — could not reach the server. Please check your connection and try again.');
  } finally {
    resizeBtn.disabled = false;
    resizeBtn.querySelector('.btn-resize__text').textContent = 'AI Resize';
  }
});

// ── DOWNLOAD ─────────────────────────────────────────────────────

async function downloadAsJpgOrPng(format) {
  if (!processedImageB64) return;
  const filename = (filenameInput.value.trim() || 'resized_photo');
  const ext = format === 'png' ? 'png' : 'jpg';

  if (format === 'png' && processedImageB64.startsWith('data:image/jpeg')) {
    // Convert JPEG to PNG via canvas
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const img = new Image();
    img.onload = () => {
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      ctx.drawImage(img, 0, 0);
      canvas.toBlob((blob) => {
        triggerDownload(URL.createObjectURL(blob), `${filename}.${ext}`);
      }, 'image/png');
    };
    img.src = processedImageB64;
    return;
  }

  // Direct download for same format
  triggerDownload(processedImageB64, `${filename}.${ext}`);
}

async function downloadAsPdf() {
  if (!processedImageB64 || typeof PDFLib === 'undefined') {
    // Fallback if pdf-lib not loaded
    showWarning('PDF library not loaded. Please try JPG or PNG format.');
    return;
  }

  try {
    const filename = (filenameInput.value.trim() || 'resized_photo');
    const { PDFDocument } = PDFLib;

    // Fetch image as bytes
    const imgBytes = await fetch(processedImageB64).then(r => r.arrayBuffer());

    const pdfDoc = await PDFDocument.create();

    let embeddedImage;
    if (processedImageB64.includes('image/png')) {
      embeddedImage = await pdfDoc.embedPng(imgBytes);
    } else {
      embeddedImage = await pdfDoc.embedJpg(imgBytes);
    }

    const { width, height } = embeddedImage.scale(1);
    const page = pdfDoc.addPage([width, height]);
    page.drawImage(embeddedImage, { x: 0, y: 0, width, height });

    const pdfBytes = await pdfDoc.save();
    const blob = new Blob([pdfBytes], { type: 'application/pdf' });
    triggerDownload(URL.createObjectURL(blob), `${filename}.pdf`);
  } catch (err) {
    console.error('PDF generation error:', err);
    showWarning('Failed to generate PDF. Please try downloading as JPG instead.');
    closeModal();
  }
}

function triggerDownload(url, filename) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Cleanup object URLs after delay
  if (url.startsWith('blob:')) {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

downloadBtn.addEventListener('click', async () => {
  const fmt = formatSelect.value;
  downloadBtn.disabled = true;
  downloadBtn.querySelector('span:last-child').textContent = 'Preparing…';

  try {
    if (fmt === 'pdf') {
      await downloadAsPdf();
    } else {
      await downloadAsJpgOrPng(fmt);
    }
  } finally {
    downloadBtn.disabled = false;
    downloadBtn.querySelector('span:last-child').textContent = 'Download Image';
  }
});

// ── RESIZE AGAIN ─────────────────────────────────────────────────

resizeAgainBtn.addEventListener('click', () => {
  closeModal();
  clearFilePreview();
  specText.value = '';
  processedImageB64 = null;
  processedSpecs    = null;
  filenameInput.value = '';
  formatSelect.value = 'jpg';
  filenameExt.textContent = '.jpg';
  hideWarning();
  // Scroll to top
  window.scrollTo({ top: 0, behavior: 'smooth' });
  setTimeout(() => specText.focus(), 400);
});

// ── TEXTAREA PASTE HINT ───────────────────────────────────────────
specText.addEventListener('paste', () => {
  // Small UX: briefly highlight textarea on paste
  specText.style.borderColor = 'var(--primary)';
  setTimeout(() => { specText.style.borderColor = ''; }, 600);
});

// ── THEME TOGGLE ─────────────────────────────────────────
// The inline script in <head> already applied the saved theme before
// first paint (prevents flash). Here we wire up the toggle button.
(function initTheme() {
  const root    = document.documentElement;
  const btn     = document.getElementById('themeToggle');
  if (!btn) return;

  function applyTheme(theme) {
    if (theme === 'light') {
      root.setAttribute('data-theme', 'light');
    } else {
      root.removeAttribute('data-theme');
    }
    localStorage.setItem('airesizer-theme', theme);
  }

  btn.addEventListener('click', () => {
    const current = root.getAttribute('data-theme');
    applyTheme(current === 'light' ? 'dark' : 'light');
  });
})();

// ── INIT ─────────────────────────────────────────────────────────
// Ensure filenameExt matches default format
filenameExt.textContent = `.${formatSelect.value}`;
