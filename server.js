require('dotenv').config();
const express = require('express');
const multer  = require('multer');
const sharp   = require('sharp');
const fetch   = require('node-fetch');
const cors    = require('cors');
const path    = require('path');

const app  = express();
const PORT = process.env.PORT || 3000;

// ─── GEMINI CONFIG ────────────────────────────────────────────────────────────
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';

const GEMINI_MODELS = [
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'gemini-1.5-flash-8b'
];

function geminiUrl(model) {
  return `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${GEMINI_API_KEY}`;
}

// ─── MIDDLEWARE ───────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ─── MULTER ───────────────────────────────────────────────────────────────────
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = [
      'image/jpeg','image/png','image/jpg',
      'image/webp','image/bmp','image/tiff'
    ].includes(file.mimetype);
    ok ? cb(null, true) : cb(new Error('Unsupported file. Please upload JPG, PNG, WEBP, BMP or TIFF.'));
  }
});

// ═══════════════════════════════════════════════════════════════════════════════
//  UNIVERSAL AI PROMPT — CONTEXT-AWARE
//  Knows which document type the user is uploading, so it extracts
//  the right specs from potentially multi-spec instruction texts.
// ═══════════════════════════════════════════════════════════════════════════════

function buildPrompt(instructionText, documentType) {

  const docContext = documentType && documentType !== 'other'
    ? `The user is uploading: "${documentType.toUpperCase()}".
       If the instruction text contains specifications for MULTIPLE document types,
       extract ONLY the specifications that apply to "${documentType}".`
    : `The user has not specified the document type. Extract the most prominent or first set of image/document specifications found.`;

  return `You are an expert document specification analyzer for government job portals, visa offices, passport authorities, banks, universities, and official recruitment boards worldwide — with deep knowledge of Indian government portals like SSC, UPSC, IBPS, SBI, Railways, NTA, and state-level boards.

${docContext}

TASK: Read the instruction text below and extract the exact technical specifications for the document the user is uploading.

Return ONLY a valid JSON object — no markdown, no extra text, no explanation.

JSON FORMAT:
{
  "valid": true or false,
  "documentLabel": "<short label like 'Passport Photo', 'Signature', 'Aadhaar Certificate' etc.>",
  "width": <integer pixels or null>,
  "height": <integer pixels or null>,
  "dimensionString": "<original dimension as written in text, e.g. '3.5cm × 4.5cm' or '413 × 531 pixels' or '2 × 2 inches' or null>",
  "maxSizeKb": <integer KB or null>,
  "minSizeKb": <integer KB or null>,
  "sizeString": "<original size constraint as written, e.g. '20KB–50KB' or 'max 50KB' or '100KB to 300KB' or null>",
  "format": "jpeg" or "png" or "pdf" or null,
  "backgroundColor": "<hex color string like #FFFFFF> or null",
  "dpi": <integer or null>,
  "grayscale": true or false or null,
  "notes": "<any important non-numeric instruction the user must know, or null>"
}

═══ STRICT CONVERSION RULES ═══
- Default DPI = 96 unless text specifies a different DPI/PPI/resolution
- 1 inch at N DPI = N pixels
- 1 cm  = DPI ÷ 2.54 pixels  →  at 96dpi: 1cm ≈ 38px
- 1 mm  = DPI ÷ 25.4 pixels  →  at 96dpi: 1mm ≈ 3.78px
- 1 pt  = DPI ÷ 72 pixels
- 1 MB  = 1024 KB
- 1 byte = 0.001 KB
- Always convert ALL dimensions to INTEGER pixels before returning.

═══ STANDARD SIZES (use when named) ═══
- "passport size" (India)        = 3.5cm × 4.5cm  →  at 96dpi: 132 × 170px
- "passport size" (US/Canada)    = 2 inch × 2 inch → at 96dpi: 192 × 192px
- "stamp size"                   = 33mm × 48mm     →  at 96dpi: 125 × 181px
- "signature" (India govt std)   = 3.5cm × 1.5cm  →  at 96dpi: 132 × 57px
- "thumb impression" (India)     = 3.5cm × 1.5cm  →  at 96dpi: 132 × 57px
- "A4"                           = 210mm × 297mm   →  at 96dpi: 794 × 1123px

═══ BACKGROUND COLORS ═══
- "white background"       → "#FFFFFF"
- "light blue background"  → "#ADD8E6"
- "blue background"        → "#003399"
- "red background"         → "#FF0000"
- "grey" / "gray"          → "#808080"
- "cream" / "off-white"    → "#FFF8F0"

═══ FORMAT RULES ═══
- "jpg", "jpeg", "jfif"         → "jpeg"
- "png"                         → "png"
- "pdf"                         → "pdf"
- "tiff", "bmp", "webp", "gif"  → "jpeg"
- Certificates/IDs often mandate PDF — set format "pdf" if text says so

═══ VALIDITY ═══
- valid = true  → text contains ANY photo/image/document specification
- valid = false → text is completely unrelated to documents (random text, math, etc.)
- Even a single file size, dimension, or format mention = valid

═══ INSTRUCTION TEXT ═══
"""
${instructionText}
"""`;
}

// ─── CALL GEMINI (multi-model fallback) ───────────────────────────────────────
async function callGemini(instructionText, documentType, modelIndex = 0) {
  if (modelIndex >= GEMINI_MODELS.length) throw new Error('ALL_MODELS_EXHAUSTED');

  const model  = GEMINI_MODELS[modelIndex];
  const prompt = buildPrompt(instructionText, documentType);

  console.log(`🤖 Model: ${model} | DocType: ${documentType || 'auto'}`);

  const response = await fetch(geminiUrl(model), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.05, maxOutputTokens: 1024 }
    })
  });

  if (response.status === 429) {
    console.log(`⚠️  ${model} quota exceeded → next model…`);
    return callGemini(instructionText, documentType, modelIndex + 1);
  }

  if (response.status === 404 || response.status === 400) {
    console.log(`⚠️  ${model} unavailable → next model…`);
    return callGemini(instructionText, documentType, modelIndex + 1);
  }

  if (!response.ok) {
    const e = await response.text();
    throw new Error(`Gemini ${response.status} on ${model}: ${e}`);
  }

  const data    = await response.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = rawText.replace(/```json\n?/gi,'').replace(/```\n?/gi,'').trim();
  const specs   = JSON.parse(cleaned);

  console.log(`✅ ${model} → `, JSON.stringify(specs));
  return { specs, model };
}

// ─── REGEX FALLBACK PARSER ────────────────────────────────────────────────────
// Runs automatically when ALL Gemini models are quota-exhausted.
// Handles any instruction format: mm, cm, inches, px, KB, MB, bytes, DPI, etc.
function parseSpecsWithRegex(text, documentType) {
  const t = text;

  // ── DPI detection ─────────────────────────────────────────────
  let dpi = 96;
  const dpiM = t.match(/(\d{2,4})\s*(?:dpi|ppi|dots?\s*per\s*inch)/i);
  if (dpiM) dpi = parseInt(dpiM[1]);

  // ── Unit converters ───────────────────────────────────────────
  const mmToPx  = v => Math.round(parseFloat(v) * (dpi / 25.4));
  const cmToPx  = v => Math.round(parseFloat(v) * (dpi / 2.54));
  const inToPx  = v => Math.round(parseFloat(v) * dpi);
  const mbToKb  = v => Math.round(parseFloat(v) * 1024);
  const byToKb  = v => Math.round(parseFloat(v) / 1024);

  // ── Dimension extraction ──────────────────────────────────────
  let width = null, height = null;

  function parseDim(val, unit) {
    const v = parseFloat(val), u = (unit||'').toLowerCase();
    if (u.includes('mm'))  return mmToPx(v);
    if (u.includes('cm'))  return cmToPx(v);
    if (u.includes('in')||u===`"`||u===`'`) return inToPx(v);
    if (u.includes('px')||u.includes('pixel')||u.includes('dot')) return Math.round(v);
    if (v >= 50 && v <= 9999) return Math.round(v);
    return null;
  }

  // WxH with units on each: "35mm×45mm", "2"×2"", "3.5cm x 4.5cm"
  let m = t.match(/(\d+(?:\.\d+)?)\s*(mm|cm|in(?:ch(?:es)?)?|"|px|pixels?)?\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*(mm|cm|in(?:ch(?:es)?)?|"|px|pixels?)/i);
  if (m) { const u = m[4]||m[2]; width = parseDim(m[1], m[2]||u); height = parseDim(m[3], m[4]||u); }

  // WxH shared unit: "35 × 45 mm", "2 x 2 inches"
  if (!width) {
    m = t.match(/(\d+(?:\.\d+)?)\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*(mm|cm|in(?:ch(?:es)?)?|"|px|pixels?)/i);
    if (m) { width = parseDim(m[1], m[3]); height = parseDim(m[2], m[3]); }
  }

  // Separate width/height keywords
  if (!width) {
    const wm = t.match(/(?:width|wide|w)\s*[:\s=]+\s*(\d+(?:\.\d+)?)\s*(mm|cm|in(?:ch(?:es)?)?|"|px|pixels?)?/i);
    const hm = t.match(/(?:height|tall|h)\s*[:\s=]+\s*(\d+(?:\.\d+)?)\s*(mm|cm|in(?:ch(?:es)?)?|"|px|pixels?)?/i);
    if (wm && hm) { width = parseDim(wm[1], wm[2]); height = parseDim(hm[1], hm[2]); }
  }

  // Bare pixel pairs: "413x531"
  if (!width) {
    m = t.match(/\b(\d{2,4})\s*[×xX*]\s*(\d{2,4})\b/);
    if (m) { width = parseInt(m[1]); height = parseInt(m[2]); }
  }

  // Named standard sizes
  if (!width) {
    if (/passport\s*size/i.test(t)) {
      width = mmToPx(35); height = mmToPx(45);         // India standard
    } else if (/stamp\s*size/i.test(t)) {
      width = mmToPx(33); height = mmToPx(48);
    } else if (/signature/i.test(t) && documentType === 'signature') {
      width = mmToPx(35); height = mmToPx(15);         // India govt std
    }
  }

  // ── FILE SIZE EXTRACTION (comprehensive — 7 patterns) ──────────────────────────────
  let maxSizeKb = null, minSizeKb = null;
  let sizeString = null;  // original human-readable string

  // Helper: convert any unit to KB
  const toKb = (val, unit) => {
    const v = parseFloat(val), u = (unit || '').toLowerCase();
    if (/mb?|mega/.test(u)) return Math.round(v * 1024);
    if (/byte(?!s*kb|s*mb)/.test(u) && !u.includes('k')) return Math.round(v / 1024);
    return Math.round(v); // default KB
  };

  let sm;

  // Pattern 1: Unit on BOTH sides — "20KB to 50KB", "100KB–50KB", "100KB and 150KB"
  sm = t.match(/(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?)\s*(?:to|-|–|and|~)\s*(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?)/i)
     || t.match(/(\d+(?:\.\d+)?)\s*(m\s*b?|megabytes?)\s*(?:to|-|–|and|~)\s*(\d+(?:\.\d+)?)\s*(m\s*b?|megabytes?)/i);
  if (sm) {
    minSizeKb = toKb(sm[1], sm[2]); maxSizeKb = toKb(sm[3], sm[4]);
    sizeString = `${sm[1].trim()}${sm[2].trim()}–${sm[3].trim()}${sm[4].trim()}`;
  }

  // Pattern 2: Shared unit at END — "20 to 50 KB", "100-150KB", "100 – 150 KB"
  if (!maxSizeKb) {
    sm = t.match(/(\d+(?:\.\d+)?)\s*(?:to|-|–|~)\s*(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?|m\s*b?|megabytes?)/i);
    if (sm) {
      minSizeKb = toKb(sm[1], sm[3]); maxSizeKb = toKb(sm[2], sm[3]);
      sizeString = `${sm[1].trim()}–${sm[2].trim()}${sm[3].trim()}`;
    }
  }

  // Pattern 3: "between X and Y KB" or "between X KB and Y KB"
  if (!maxSizeKb) {
    sm = t.match(/between\s+(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?|m\s*b?|megabytes?)?\s*(?:and|to)\s+(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?|m\s*b?|megabytes?)/i);
    if (sm) {
      const u = sm[4] || sm[2];
      minSizeKb = toKb(sm[1], sm[2] || u); maxSizeKb = toKb(sm[3], sm[4] || u);
      sizeString = `${sm[1].trim()}–${sm[3].trim()}${u ? u.trim() : 'KB'}`;
    }
  }

  // Pattern 4: "ranging between X KB and Y KB" or "ranging from X to Y KB"
  if (!maxSizeKb) {
    sm = t.match(/ranging\s+(?:between|from)\s+(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?|m\s*b?|megabytes?)?\s*(?:and|to)\s+(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?|m\s*b?|megabytes?)/i);
    if (sm) {
      const u = sm[4] || sm[2];
      minSizeKb = toKb(sm[1], sm[2] || u); maxSizeKb = toKb(sm[3], sm[4] || u);
      sizeString = `${sm[1].trim()}–${sm[3].trim()}${u ? u.trim() : 'KB'}`;
    }
  }

  // Pattern 5: Separate min/max keywords — "minimum 100KB" and "maximum 150KB"
  if (!maxSizeKb) {
    const minKwPat = /(?:min(?:imum)?|at\s+least|not\s+less\s+than)\s*:?\s*(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?|m\s*b?|megabytes?)/i;
    const maxKwPat = /(?:max(?:imum)?|not\s+(?:exceed(?:ing)?|more\s+than)|up\s+to|upto|no\s+more\s+than|below|under|less\s+than)\s*:?\s*(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?|m\s*b?|megabytes?)/i;
    const minM = t.match(minKwPat), maxM = t.match(maxKwPat);
    if (minM) { minSizeKb = toKb(minM[1], minM[2]); }
    if (maxM) { maxSizeKb = toKb(maxM[1], maxM[2]); }
    if (minSizeKb || maxSizeKb) {
      sizeString = (minSizeKb ? `min ${minSizeKb}KB` : '') + (minSizeKb && maxSizeKb ? ' / ' : '') + (maxSizeKb ? `max ${maxSizeKb}KB` : '');
    }
  }

  // Pattern 6: Max-only variations — "≤ 50KB", "<50KB", "50KB max", "max 50KB"
  if (!maxSizeKb) {
    sm = t.match(/[<≤]\s*(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?|m\s*b?|megabytes?)/i)
      || t.match(/(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?|m\s*b?|megabytes?)\s*(?:max(?:imum)?|or\s+less|maximum)/i)
      || t.match(/(?:max(?:imum)?|not\s+exceed(?:ing)?)\s*:?\s*(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?|m\s*b?|megabytes?)/i);
    if (sm) { maxSizeKb = toKb(sm[1], sm[2]); sizeString = `max ${maxSizeKb}KB`; }
  }

  // Pattern 7: Bare KB near document keywords (last resort)
  if (!maxSizeKb) {
    sm = t.match(/(?:photo|image|file|picture|size|document|signature|certificate)\b.*?(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?)/i)
      || t.match(/(\d+(?:\.\d+)?)\s*(k\s*b?|kilobytes?).*?(?:photo|image|file|size|document|signature)\b/i);
    if (sm) { maxSizeKb = toKb(sm[1], sm[2]); sizeString = `max ${maxSizeKb}KB`; }
  }

  // Swap if accidentally reversed
  if (minSizeKb && maxSizeKb && minSizeKb > maxSizeKb) {
    [minSizeKb, maxSizeKb] = [maxSizeKb, minSizeKb];
  }

  if (maxSizeKb) maxSizeKb = Math.round(maxSizeKb);
  if (minSizeKb) minSizeKb = Math.round(minSizeKb);

  // ── Format extraction ─────────────────────────────────────────
  let format = null;
  if      (/\bjpe?g\b/i.test(t))  format = 'jpeg';
  else if (/\bpng\b/i.test(t))   format = 'png';
  else if (/\bpdf\b/i.test(t))   format = 'pdf';
  else if (/\bwebp\b|\bbmp\b|\btiff?\b/i.test(t)) format = 'jpeg';

  // ── Background color ──────────────────────────────────────────
  let backgroundColor = null;
  if (/white\s*(?:background|bg|backdrop)/i.test(t)) backgroundColor = '#FFFFFF';
  else if (/light\s*blue/i.test(t)) backgroundColor = '#ADD8E6';
  else if (/blue\s*(?:background|bg)/i.test(t)) backgroundColor = '#003399';
  else if (/(?:background|bg).*?white/i.test(t)) backgroundColor = '#FFFFFF';

  // ── Build dimension string ─────────────────────────────────────────
  let dimensionString = null;
  if (width && height) {
    // Try to reconstruct the original dimension text
    const dm = t.match(/(\d+(?:\.\d+)?)\s*(mm|cm|in(?:ch(?:es)?)?|"|px|pixels?)?\s*[×xX*]\s*(\d+(?:\.\d+)?)\s*(mm|cm|in(?:ch(?:es)?)?|"|px|pixels?)/i);
    if (dm) dimensionString = dm[0].trim();
    else dimensionString = `${width}×${height}px`;
  }

  // ── Validity ──────────────────────────────────────────────────
  const hasSpec = (width && width > 0) || maxSizeKb || format;
  console.log(`📐 Regex → dim:${dimensionString} min:${minSizeKb}KB max:${maxSizeKb}KB fmt:${format}`);

  if (!hasSpec) return { valid: false };
  return {
    valid: true,
    documentLabel:   documentType || 'Document',
    dimensionString: dimensionString,
    width:           width  && width > 0  ? width  : null,
    height:          height && height > 0 ? height : null,
    maxSizeKb:       maxSizeKb || null,
    minSizeKb:       minSizeKb || null,
    sizeString:      sizeString || null,
    format:          format || null,
    backgroundColor: backgroundColor,
    dpi:             dpi,
    grayscale:       null,
    notes:           null
  };
}



// ═══════════════════════════════════════════════════════════════════════════════
//  IMAGE PROCESSOR — binary-search compression to hit exact size range
// ═══════════════════════════════════════════════════════════════════════════════
async function processImage(imageBuffer, specs) {
  const { width, height, maxSizeKb, minSizeKb, format, backgroundColor, dpi, grayscale } = specs;
  const targetFormat = (['jpeg','png'].includes(format)) ? format : 'jpeg';
  const outputDpi    = dpi || 96;

  // Parse background color
  let bg = { r:255, g:255, b:255 };
  if (backgroundColor) {
    const hex = backgroundColor.replace('#','');
    if (/^[0-9A-Fa-f]{6}$/.test(hex))
      bg = { r: parseInt(hex.slice(0,2),16), g: parseInt(hex.slice(2,4),16), b: parseInt(hex.slice(4,6),16) };
  }

  // Build the sharp transform pipeline (resize, background, grayscale)
  const buildPipeline = (buf) => {
    let img = sharp(buf);
    if (width || height)
      img = img.resize({ width: width||undefined, height: height||undefined, fit:'cover', position:'centre', background: bg });
    img = img.flatten({ background: bg });
    if (grayscale === true) img = img.grayscale();
    return img;
  };

  // Encode at a given quality (1-100 for JPEG, maps to compression for PNG)
  const encode = async (quality) => {
    const q = Math.max(1, Math.min(100, quality));
    if (targetFormat === 'jpeg') {
      return buildPipeline(imageBuffer)
        .jpeg({ quality: q, mozjpeg: true })
        .withMetadata({ density: outputDpi })
        .toBuffer();
    } else {
      // PNG: quality 100 → compressionLevel 0 (largest), quality 1 → compressionLevel 9 (smallest)
      const cl = Math.round((100 - q) / 11);
      return buildPipeline(imageBuffer)
        .png({ compressionLevel: Math.min(9, cl) })
        .withMetadata({ density: outputDpi })
        .toBuffer();
    }
  };

  let outputBuffer;

  if (maxSizeKb && minSizeKb && maxSizeKb > minSizeKb) {
    // ── RANGE MODE: binary search for quality that lands in [minSizeKb, maxSizeKb] ──
    let lo = 8, hi = 95;
    let inRangeBuf   = null;  // file is in [minSizeKb, maxSizeKb] – ideal
    let bestUnderMax = null;  // largest file that’s still ≤ maxSizeKb (fallback)

    while (lo <= hi) {
      const mid = Math.round((lo + hi) / 2);
      const buf = await encode(mid);
      const sizeKb = buf.length / 1024;

      if (sizeKb >= minSizeKb && sizeKb <= maxSizeKb) {
        inRangeBuf = buf;
        break;                  // perfect ✔️
      } else if (sizeKb > maxSizeKb) {
        hi = mid - 1;           // too big → reduce quality
      } else {
        // too small (< minSizeKb) → increase quality to get bigger file
        bestUnderMax = buf;     // this is under max; keep as fallback
        lo = mid + 1;
      }
    }
    outputBuffer = inRangeBuf || bestUnderMax || await encode(92);
    const finalKb = Math.round(outputBuffer.length / 1024);
    console.log(`📦 Range result: ${finalKb}KB (target: ${minSizeKb}–${maxSizeKb}KB) — ${inRangeBuf ? '✅ in range' : '⚠️ best possible'}`);

  } else if (maxSizeKb) {
    // ── MAX ONLY: binary search to stay under maxSizeKb ──────────────────────
    let lo = 8, hi = 95;
    outputBuffer = await encode(92);
    if (outputBuffer.length > maxSizeKb * 1024) {
      while (lo <= hi) {
        const mid = Math.round((lo + hi) / 2);
        const buf = await encode(mid);
        outputBuffer = buf;
        if (buf.length <= maxSizeKb * 1024) {
          lo = mid + 1;     // fits — try higher quality
        } else {
          hi = mid - 1;     // too big — try lower quality
        }
      }
    }
    const finalKb = Math.round(outputBuffer.length / 1024);
    console.log(`📦 Max-size result: ${finalKb}KB (target: ≤${maxSizeKb}KB)`);

  } else {
    // ── NO SIZE CONSTRAINT: encode at best quality ────────────────────────────
    outputBuffer = await encode(92);
  }

  const meta = await sharp(outputBuffer).metadata();
  return { buffer: outputBuffer, format: targetFormat, width: meta.width, height: meta.height };
}

// ═══════════════════════════════════════════════════════════════════════════════
//  API ROUTE
// ═══════════════════════════════════════════════════════════════════════════════
app.post('/api/process', upload.single('image'), async (req, res) => {
  try {
    const { text, documentType } = req.body;
    const imageFile = req.file;

    if (!text || text.trim().length < 3)
      return res.status(400).json({ success:false, error:'MISSING_TEXT',  message:'Please paste the official form instructions.' });
    if (!imageFile)
      return res.status(400).json({ success:false, error:'MISSING_IMAGE', message:'Please upload an image file.' });

    // ── Step 1: Extract specs (AI first → regex fallback) ──────
    let specs, usedModel;
    try {
      ({ specs, model: usedModel } = await callGemini(text.trim(), documentType || 'other'));
    } catch (err) {
      if (err.message === 'ALL_MODELS_EXHAUSTED') {
        console.log('🔄 All AI models exhausted — using regex fallback parser');
        specs     = parseSpecsWithRegex(text.trim(), documentType || 'other');
        usedModel = 'regex-parser';
      } else {
        console.error('AI error:', err.message);
        return res.status(502).json({ success:false, error:'AI_ERROR', message:`AI error: ${err.message}` });
      }
    }

    if (!specs || specs.valid === false)
      return res.status(400).json({ success:false, error:'INVALID_SPECS', message:'You have not pasted the correct instructions. Please paste valid form instructions properly.' });

    // ── Image processing ───────────────────────────────────────
    let result;
    try {
      result = await processImage(imageFile.buffer, specs);
    } catch (e) {
      console.error('Processing error:', e.message);
      return res.status(500).json({ success:false, error:'PROCESSING_ERROR', message:'Failed to process image. Please try a different file.' });
    }

    // ── Respond ────────────────────────────────────────────────
    const mimeType = result.format === 'png' ? 'image/png' : 'image/jpeg';
    return res.json({
      success: true,
      processedImageBase64: `data:${mimeType};base64,${result.buffer.toString('base64')}`,
      usedModel,
      specs: {
        documentLabel:   specs.documentLabel   || documentType || 'Document',
        width:           result.width,
        height:          result.height,
        dimensionString: specs.dimensionString || null,
        maxSizeKb:       specs.maxSizeKb       || null,
        minSizeKb:       specs.minSizeKb       || null,
        sizeString:      specs.sizeString      || null,
        format:          result.format,
        backgroundColor: specs.backgroundColor || null,
        dpi:             specs.dpi             || 96,
        grayscale:       specs.grayscale       || false,
        notes:           specs.notes           || null,
        fileSizeKb:      Math.round(result.buffer.length / 1024)
      }
    });

  } catch (err) {
    console.error('Unhandled:', err);
    return res.status(500).json({ success:false, error:'SERVER_ERROR', message:'Unexpected error. Please try again.' });
  }
});

app.get('/api/health', (_,res) => res.json({ status:'ok', service:'AIresizer', version:'2.2.0', models: GEMINI_MODELS }));
app.get('*', (_,res) => res.sendFile(path.join(__dirname,'public','index.html')));

// ─── LISTEN ON ALL INTERFACES (local network + mobile access) ────────────────
const os = require('os');
app.listen(PORT, '0.0.0.0', () => {
  // Find local network IP so user can access from mobile/other devices
  let localIP = 'localhost';
  for (const ifaces of Object.values(os.networkInterfaces())) {
    for (const iface of ifaces) {
      if (iface.family === 'IPv4' && !iface.internal) { localIP = iface.address; break; }
    }
    if (localIP !== 'localhost') break;
  }
  console.log(`\n🚀 AIresizer v2.2 running!`);
  console.log(`📱 This device  →  http://localhost:${PORT}`);
  console.log(`🌐 Other devices →  http://${localIP}:${PORT}  (same WiFi network)`);
  console.log(`🤖 Models: ${GEMINI_MODELS.join(' → ')}`);
  console.log(`📋 Context-aware universal parser — ready!\n`);
});
