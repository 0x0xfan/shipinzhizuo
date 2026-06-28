import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import sharp from "sharp";

const DEFAULT_MARKER_MANIFEST = resolve(
  "workbench_trials",
  "slot_marker_frames_number_candidates_20260626_1",
  "slot_marker_frame_manifest.json",
);
const DEFAULT_CAPABILITIES = resolve("workbench_trials", "slot_visual_capabilities_number_candidates_20260626_1.json");
const DEFAULT_OUTPUT = resolve("workbench_trials", "slot_ocr_review_number_candidates_20260626_1.json");
const DEFAULT_REPORT = resolve(
  "..",
  "docs",
  "libraries",
  `number_candidate_slot_ocr_review_${new Date().toISOString().slice(0, 10)}.md`,
);

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const readJson = async (file) => JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));

const writeText = async (file, text) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, "utf8");
};

const writeJson = async (file, data) => writeText(file, `${JSON.stringify(data, null, 2)}\n`);

const compact = (items) => [...new Set(items.filter(Boolean))];

const countBy = (items, fn) => {
  const counts = {};
  for (const item of items) {
    const key = fn(item);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
};

const escapeXml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const normalizeText = (value) =>
  String(value || "")
    .replace(/[選]/g, "选")
    .replace(/[轉]/g, "转")
    .replace(/[後]/g, "后")
    .replace(/[報]/g, "报")
    .replace(/[價]/g, "价")
    .replace(/[實]/g, "实")
    .replace(/[驗]/g, "验")
    .replace(/[證]/g, "证")
    .replace(/[．。·]/g, ".")
    .replace(/[，、]/g, ",")
    .replace(/\s+/g, "")
    .toLowerCase();

const digitRun = (value) => normalizeText(value).replace(/[^\d.]/g, "");

const markerRows = (manifest = {}) => {
  if (Array.isArray(manifest.rows)) return manifest.rows;
  if (Array.isArray(manifest.slots)) return manifest.slots;
  return [];
};

const slotKey = (row = {}) => `${row.template_id || ""}:${row.slot_id || ""}`;

const loadCapabilities = async (capabilitiesPath) => {
  if (!capabilitiesPath || !existsSync(capabilitiesPath)) return new Map();
  const data = await readJson(capabilitiesPath);
  const slots = Array.isArray(data.slots) ? data.slots : [];
  return new Map(slots.map((slot) => [slotKey(slot), slot]));
};

const templateSort = (a, b) => {
  const ai = Number(String(a).match(/\d+/)?.[0] || 0);
  const bi = Number(String(b).match(/\d+/)?.[0] || 0);
  return ai - bi || String(a).localeCompare(String(b));
};

const pathForMarkdown = (file, reportPath) => {
  if (!file) return "";
  return relative(dirname(reportPath), file).replace(/\\/g, "/");
};

const bestSamplePaths = (row = {}, kind) => {
  const samples = Array.isArray(row.samples) ? row.samples : [];
  const paths = samples
    .map((sample) => sample.files?.[kind])
    .filter((file) => file && existsSync(file));
  const fallback = row.files?.[kind];
  return compact([...paths, fallback && existsSync(fallback) ? fallback : ""]).slice(0, 3);
};

const ocrTexts = (row = {}) => {
  const sampleTexts = (row.ocr?.samples || [])
    .flatMap((sample) => [sample.text, sample.normalized_text])
    .filter(Boolean);
  return compact([row.ocr?.text, row.ocr?.normalized_text, ...(row.ocr?.all_text || []), ...sampleTexts]);
};

const diagnoseRow = ({ row, capability }) => {
  const marker = row.marker || "";
  const markerNorm = normalizeText(marker);
  const texts = ocrTexts(row);
  const normalized = normalizeText(texts.join(""));
  const markerMatched = Boolean(row.ocr?.marker_match);
  const riskTags = capability?.risk_tags || [];
  const reasons = [];
  let diagnosis = "matched";

  if (!markerMatched) {
    if (!texts.length || !normalized) {
      diagnosis = "empty_ocr_or_low_visibility";
      reasons.push("ocr_returned_no_text");
    } else if (markerNorm && (normalized.includes(markerNorm) || markerNorm.includes(normalized))) {
      diagnosis = "partial_or_normalization_miss";
      reasons.push("ocr_text_partially_matches_marker");
    } else if (digitRun(marker) && digitRun(normalized) && digitRun(marker) !== digitRun(normalized)) {
      diagnosis = "number_or_neighbor_text_confusion";
      reasons.push("ocr_detected_different_number_text");
    } else if (digitRun(marker) && digitRun(normalized) && digitRun(marker) === digitRun(normalized)) {
      diagnosis = "punctuation_or_decimal_normalization_miss";
      reasons.push("ocr_digits_match_but_marker_failed");
    } else {
      diagnosis = "roi_overlap_or_wrong_text";
      reasons.push("ocr_text_does_not_match_marker");
    }
  }

  if (riskTags.includes("weak_visual_weight")) reasons.push("weak_visual_weight");
  if (riskTags.includes("very_short_visible_window")) reasons.push("very_short_visible_window");
  if (riskTags.includes("margin_risk_window")) reasons.push("margin_risk_window");
  if (/ignore_or_auto_transliteration/.test(row.role || capability?.role || "")) reasons.push("not_a_chinese_meaning_slot");

  return { diagnosis, reasons: compact(reasons), marker_matched: markerMatched };
};

const labelSvg = ({ width, height, text, subtitle = "", fill = "#101010" }) => Buffer.from(`
  <svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${width}" height="${height}" fill="${fill}"/>
    <text x="14" y="24" font-family="Arial, sans-serif" font-size="18" fill="#ffffff">${escapeXml(text)}</text>
    <text x="14" y="50" font-family="Arial, sans-serif" font-size="14" fill="#cfcfcf">${escapeXml(subtitle)}</text>
  </svg>
`);

const imageThumb = async ({ file, width, height, label }) => {
  const labelH = 24;
  const base = existsSync(file)
    ? await sharp(file)
      .resize({ width, height, fit: "contain", background: "#050505" })
      .jpeg({ quality: 88 })
      .toBuffer()
    : await sharp({
      create: {
        width,
        height,
        channels: 3,
        background: "#050505",
      },
    }).jpeg().toBuffer();
  return sharp(base)
    .composite([{ input: labelSvg({ width, height: labelH, text: label, fill: "rgba(0,0,0,0.78)" }), left: 0, top: height - labelH }])
    .jpeg({ quality: 88 })
    .toBuffer();
};

const createSlotTile = async ({ row }) => {
  const width = 840;
  const headerH = 74;
  const overlayW = 260;
  const overlayH = 146;
  const roiW = 260;
  const roiH = 96;
  const gap = 10;
  const height = headerH + overlayH + gap + roiH + 14;
  const overlayFiles = bestSamplePaths(row, "overlay_frame");
  const roiFiles = bestSamplePaths(row, "roi_frame");
  const composites = [
    {
      input: labelSvg({
        width,
        height: headerH,
        text: `${row.template_id} ${row.slot_id}`,
        subtitle: `marker=${row.marker || ""} | ocr=${row.ocr?.text || row.ocr?.normalized_text || ""} | ${row.diagnosis}`,
        fill: row.marker_matched ? "#173b26" : "#4a1717",
      }),
      left: 0,
      top: 0,
    },
  ];

  for (let index = 0; index < 3; index += 1) {
    const left = index * (overlayW + gap);
    composites.push({
      input: await imageThumb({ file: overlayFiles[index], width: overlayW, height: overlayH, label: `overlay ${index + 1}` }),
      left,
      top: headerH,
    });
    composites.push({
      input: await imageThumb({ file: roiFiles[index], width: roiW, height: roiH, label: `roi ${index + 1}` }),
      left,
      top: headerH + overlayH + gap,
    });
  }

  return {
    input: await sharp({
      create: {
        width,
        height,
        channels: 3,
        background: "#111111",
      },
    })
      .composite(composites)
      .jpeg({ quality: 90 })
      .toBuffer(),
    width,
    height,
  };
};

const createTemplateSheet = async ({ templateId, rows, outFile }) => {
  if (!rows.length) return "";
  const tiles = [];
  for (const row of rows) {
    tiles.push(await createSlotTile({ row }));
  }
  const width = Math.max(...tiles.map((tile) => tile.width));
  const height = tiles.reduce((sum, tile) => sum + tile.height + 12, 0) + 28;
  const composites = [
    {
      input: labelSvg({
        width,
        height: 28,
        text: `${templateId} unmatched slot OCR review`,
        fill: "#000000",
      }),
      left: 0,
      top: 0,
    },
  ];
  let top = 40;
  for (const tile of tiles) {
    composites.push({ input: tile.input, left: 0, top });
    top += tile.height + 12;
  }
  await mkdir(dirname(outFile), { recursive: true });
  await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: "#070707",
    },
  })
    .composite(composites)
    .jpeg({ quality: 90 })
    .toFile(outFile);
  return outFile;
};

const buildRows = ({ markerManifest, capabilityMap }) =>
  markerRows(markerManifest).map((row) => {
    const capability = capabilityMap.get(slotKey(row)) || {};
    const diagnosis = diagnoseRow({ row, capability });
    return {
      template_id: row.template_id || "",
      scene_id: row.scene_id || "",
      slot_id: row.slot_id || "",
      role: row.role || capability.role || "",
      marker: row.marker || "",
      original_text: row.original_text || capability.original_text || "",
      ocr_status: row.ocr_status || row.ocr?.status || "",
      ocr_text: row.ocr?.text || "",
      ocr_normalized_text: row.ocr?.normalized_text || "",
      ocr_all_text: ocrTexts(row),
      marker_matched: diagnosis.marker_matched,
      diagnosis: diagnosis.diagnosis,
      diagnosis_reasons: diagnosis.reasons,
      target_start_seconds: Number(row.target_start_seconds || 0),
      target_duration_seconds: Number(row.target_duration_seconds || 0),
      json_geometry: row.json_geometry || capability.json_geometry || {},
      visual_weight: capability.visual_window_metrics?.visual_weight || "",
      window_position: capability.visual_window_metrics?.window_position || "",
      risk_tags: capability.risk_tags || [],
      suitability: capability.suitability || {},
      files: row.files || {},
      samples: row.samples || [],
    };
  });

const summarizeTemplates = (rows) => {
  const byTemplate = new Map();
  for (const row of rows) {
    if (!byTemplate.has(row.template_id)) {
      byTemplate.set(row.template_id, {
        template_id: row.template_id,
        slot_count: 0,
        matched_count: 0,
        unmatched_count: 0,
        diagnosis_counts: {},
        unmatched_slots: [],
      });
    }
    const item = byTemplate.get(row.template_id);
    item.slot_count += 1;
    if (row.marker_matched) item.matched_count += 1;
    else {
      item.unmatched_count += 1;
      item.unmatched_slots.push(row.slot_id);
    }
    item.diagnosis_counts[row.diagnosis] = (item.diagnosis_counts[row.diagnosis] || 0) + 1;
  }
  return [...byTemplate.values()].sort((a, b) => templateSort(a.template_id, b.template_id));
};

const reportMarkdown = ({ review, reportPath }) => {
  const lines = [
    "# Number Candidate Slot OCR Review",
    "",
    `- Marker manifest: \`${review.inputs.marker_manifest_path}\``,
    `- Capabilities: \`${review.inputs.capabilities_path || "not provided"}\``,
    `- JSON: \`${review.inputs.output_path}\``,
    `- Slots: ${review.summary.slot_count}`,
    `- OCR marker matches: ${review.summary.matched_count}/${review.summary.slot_count}`,
    `- Unmatched slots: ${review.summary.unmatched_count}`,
    "",
    "## Diagnosis Counts",
    "",
    "| Diagnosis | Count |",
    "| --- | ---: |",
    ...Object.entries(review.summary.diagnosis_counts)
      .sort((a, b) => b[1] - a[1])
      .map(([key, value]) => `| ${key} | ${value} |`),
    "",
    "## Template Summary",
    "",
    "| Template | Slots | Matched | Unmatched | Main diagnosis | Contact sheet |",
    "| --- | ---: | ---: | ---: | --- | --- |",
    ...review.templates.map((template) => {
      const topDiagnosis = Object.entries(template.diagnosis_counts).sort((a, b) => b[1] - a[1])[0]?.[0] || "";
      const sheet = review.contact_sheets.find((item) => item.template_id === template.template_id)?.path || "";
      const link = sheet ? `[open](${pathForMarkdown(sheet, reportPath)})` : "";
      return `| ${template.template_id} | ${template.slot_count} | ${template.matched_count} | ${template.unmatched_count} | ${topDiagnosis} | ${link} |`;
    }),
    "",
    "## Unmatched Slots",
    "",
    "| Template | Slot | Marker | OCR text | Diagnosis | Reasons |",
    "| --- | --- | --- | --- | --- | --- |",
    ...review.rows
      .filter((row) => !row.marker_matched)
      .map((row) => `| ${row.template_id} | ${row.slot_id} | ${String(row.marker || "").replace(/\n/g, "<br>")} | ${String(row.ocr_text || row.ocr_normalized_text || "").replace(/\n/g, "<br>")} | ${row.diagnosis} | ${row.diagnosis_reasons.join(", ")} |`),
    "",
    "## Decision",
    "",
    "- This review does not promote any slot into automatic planner use.",
    "- Slots with `empty_ocr_or_low_visibility` or `roi_overlap_or_wrong_text` remain manual-review until a better marker capture or manual visual confirmation exists.",
    "- Slots with `partial_or_normalization_miss` can be considered for OCR normalizer repair, then rerun the review.",
    "- Number templates remain blocked for production main-number use until the strict pool reaches the required threshold with real MP4 evidence.",
    "",
  ];
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const markerManifestPath = resolve(readOption("marker-manifest", DEFAULT_MARKER_MANIFEST));
  const capabilitiesPath = resolve(readOption("capabilities", DEFAULT_CAPABILITIES));
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT));
  const sheetsDir = resolve(readOption("sheets-dir", join(dirname(outputPath), "slot_ocr_review_contact_sheets")));

  if (!existsSync(markerManifestPath)) throw new Error(`Marker manifest not found: ${markerManifestPath}`);
  const markerManifest = await readJson(markerManifestPath);
  const capabilityMap = await loadCapabilities(capabilitiesPath);
  const rows = buildRows({ markerManifest, capabilityMap });
  const unmatched = rows.filter((row) => !row.marker_matched);
  const templates = summarizeTemplates(rows);

  const contactSheets = [];
  for (const templateId of compact(unmatched.map((row) => row.template_id)).sort(templateSort)) {
    const templateRows = unmatched.filter((row) => row.template_id === templateId);
    const path = await createTemplateSheet({
      templateId,
      rows: templateRows,
      outFile: join(sheetsDir, `${templateId}_unmatched_slots.jpg`),
    });
    if (path) contactSheets.push({ template_id: templateId, path });
  }

  const review = {
    ok: true,
    generated_at: new Date().toISOString(),
    inputs: {
      marker_manifest_path: markerManifestPath,
      capabilities_path: existsSync(capabilitiesPath) ? capabilitiesPath : "",
      output_path: outputPath,
      report_path: reportPath,
      sheets_dir: sheetsDir,
    },
    summary: {
      slot_count: rows.length,
      matched_count: rows.filter((row) => row.marker_matched).length,
      unmatched_count: unmatched.length,
      template_count: templates.length,
      templates_with_unmatched: contactSheets.length,
      contact_sheet_count: contactSheets.length,
      diagnosis_counts: countBy(rows, (row) => row.diagnosis),
      unmatched_diagnosis_counts: countBy(unmatched, (row) => row.diagnosis),
    },
    templates,
    contact_sheets: contactSheets,
    rows,
  };

  await writeJson(outputPath, review);
  await writeText(reportPath, reportMarkdown({ review, reportPath }));
  console.log(JSON.stringify({
    ok: true,
    output: outputPath,
    report: reportPath,
    slots: review.summary.slot_count,
    matched: review.summary.matched_count,
    unmatched: review.summary.unmatched_count,
    contact_sheets: review.summary.contact_sheet_count,
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});
