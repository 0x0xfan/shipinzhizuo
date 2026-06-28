import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import sharp from "sharp";
import { DEFAULT_DRAFT_ROOT, isPathInside } from "./jianying-lib.mjs";

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const firstPositional = () => {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg.startsWith("--")) {
      if (!arg.includes("=")) index += 1;
      continue;
    }
    return arg;
  }
  return "";
};

const readJson = async (file, fallback = null) => {
  try {
    return JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));
  } catch {
    return fallback;
  }
};

const writeText = async (file, text) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, "utf8");
};

const writeJson = async (file, data) => writeText(file, `${JSON.stringify(data, null, 2)}\n`);

const round = (value, digits = 4) => Number(Number(value || 0).toFixed(digits));

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const parseRect = (value) => {
  if (!value) return null;
  const parts = String(value).split(",").map((item) => Number(item.trim()));
  if (parts.length !== 4 || parts.some((item) => !Number.isFinite(item) || item < 0)) {
    throw new Error(`Invalid --preview-rect. Expected x,y,width,height, got: ${value}`);
  }
  return { x: parts[0], y: parts[1], width: parts[2], height: parts[3], source: "manual" };
};

const isBlackPixel = (buffer, offset) => buffer[offset] < 6 && buffer[offset + 1] < 6 && buffer[offset + 2] < 6;

const detectBlackComponents = ({ buffer, width, height }) => {
  const visited = new Uint8Array(width * height);
  const components = [];
  const queue = [];

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const start = y * width + x;
      if (visited[start] || !isBlackPixel(buffer, start * 3)) continue;
      visited[start] = 1;
      queue.length = 0;
      queue.push(start);
      let head = 0;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let count = 0;

      while (head < queue.length) {
        const current = queue[head];
        head += 1;
        const cx = current % width;
        const cy = Math.floor(current / width);
        count += 1;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const neighbors = [
          current - 1,
          current + 1,
          current - width,
          current + width,
        ];
        for (const next of neighbors) {
          if (next < 0 || next >= width * height || visited[next]) continue;
          const nx = next % width;
          const ny = Math.floor(next / width);
          if (Math.abs(nx - cx) + Math.abs(ny - cy) !== 1) continue;
          if (!isBlackPixel(buffer, next * 3)) continue;
          visited[next] = 1;
          queue.push(next);
        }
      }

      const componentWidth = maxX - minX + 1;
      const componentHeight = maxY - minY + 1;
      components.push({
        x: minX,
        y: minY,
        width: componentWidth,
        height: componentHeight,
        area: componentWidth * componentHeight,
        black_pixels: count,
        black_fill_ratio: round(count / Math.max(1, componentWidth * componentHeight)),
        aspect_ratio: round(componentWidth / Math.max(1, componentHeight), 3),
      });
    }
  }

  return components;
};

const detectPreviewRect = async (screenshotPath) => {
  const image = sharp(screenshotPath).removeAlpha().toColourspace("srgb");
  const metadata = await image.metadata();
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  const components = detectBlackComponents({ buffer: data, width: info.width, height: info.height });
  const candidates = components
    .filter((item) =>
      item.area >= 12_000
      && item.aspect_ratio >= 1.55
      && item.aspect_ratio <= 1.95
      && item.black_fill_ratio >= 0.85)
    .sort((a, b) => b.area - a.area);

  if (!candidates.length) {
    throw new Error(`Unable to detect a 16:9 black Jianying preview rect in screenshot: ${screenshotPath}`);
  }

  return {
    ...candidates[0],
    source: "auto_black_component",
    screenshot_width: metadata.width,
    screenshot_height: metadata.height,
  };
};

const cropPreview = async ({ screenshotPath, rect, cropPath }) => {
  await mkdir(dirname(cropPath), { recursive: true });
  await sharp(screenshotPath)
    .extract({
      left: Math.round(rect.x),
      top: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    })
    .png()
    .toFile(cropPath);
};

const cornerBackgrounds = (buffer, width, height) => {
  const patch = Math.max(2, Math.round(Math.min(width, height) * 0.08));
  const starts = [
    [0, 0],
    [Math.max(0, width - patch), 0],
    [0, Math.max(0, height - patch)],
    [Math.max(0, width - patch), Math.max(0, height - patch)],
  ];
  return starts.map(([startX, startY]) => {
    let r = 0;
    let g = 0;
    let b = 0;
    let count = 0;
    for (let y = startY; y < Math.min(height, startY + patch); y += 1) {
      for (let x = startX; x < Math.min(width, startX + patch); x += 1) {
        const offset = (y * width + x) * 3;
        r += buffer[offset];
        g += buffer[offset + 1];
        b += buffer[offset + 2];
        count += 1;
      }
    }
    return [r / Math.max(1, count), g / Math.max(1, count), b / Math.max(1, count)];
  });
};

const colorDistance = (buffer, offset, backgrounds) => {
  let best = Number.POSITIVE_INFINITY;
  for (const [r, g, b] of backgrounds) {
    const distance = Math.sqrt(
      (buffer[offset] - r) ** 2
      + (buffer[offset + 1] - g) ** 2
      + (buffer[offset + 2] - b) ** 2,
    );
    if (distance < best) best = distance;
  }
  return best;
};

const analyzePreviewContent = async (cropPath) => {
  const image = sharp(cropPath).removeAlpha().toColourspace("srgb");
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  const backgrounds = cornerBackgrounds(data, info.width, info.height);
  let count = 0;
  let minX = info.width;
  let maxX = -1;
  let minY = info.height;
  let maxY = -1;
  let edgeLike = 0;

  for (let y = 0; y < info.height; y += 1) {
    for (let x = 0; x < info.width; x += 1) {
      const offset = (y * info.width + x) * 3;
      const luma = 0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2];
      const isContent = luma > 24 && colorDistance(data, offset, backgrounds) > 34;
      if (!isContent) continue;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && y > 0) {
        const left = offset - 3;
        const up = offset - info.width * 3;
        const edge =
          Math.abs(data[offset] - data[left])
          + Math.abs(data[offset + 1] - data[left + 1])
          + Math.abs(data[offset + 2] - data[left + 2])
          + Math.abs(data[offset] - data[up])
          + Math.abs(data[offset + 1] - data[up + 1])
          + Math.abs(data[offset + 2] - data[up + 2]);
        if (edge > 140) edgeLike += 1;
      }
    }
  }

  const hasContent = maxX >= minX && maxY >= minY;
  const bboxPixels = hasContent
    ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
    : null;
  const bbox = bboxPixels
    ? {
        x: round(bboxPixels.x / info.width),
        y: round(bboxPixels.y / info.height),
        width: round(bboxPixels.width / info.width),
        height: round(bboxPixels.height / info.height),
        center_x: round((bboxPixels.x + bboxPixels.width / 2) / info.width),
        center_y: round((bboxPixels.y + bboxPixels.height / 2) / info.height),
      }
    : null;

  return {
    width: info.width,
    height: info.height,
    content_pixels: count,
    content_area: round(count / Math.max(1, info.width * info.height), 5),
    edge_like_density: round(edgeLike / Math.max(1, info.width * info.height), 5),
    bbox_pixels: bboxPixels,
    bbox,
    visual_weight: count / Math.max(1, info.width * info.height) >= 0.025
      ? "medium"
      : count / Math.max(1, info.width * info.height) >= 0.012
        ? "light"
        : "weak",
  };
};

const overlaySvg = ({ width, height, bbox, label }) => {
  if (!bbox) return "";
  const x = bbox.x;
  const y = bbox.y;
  const w = bbox.width;
  const h = bbox.height;
  return `
<svg width="${width}" height="${height}">
  <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="#22d3ee" stroke-width="3"/>
  <rect x="${Math.max(0, x)}" y="${Math.max(0, y - 24)}" width="${Math.min(width - x, 220)}" height="22" fill="#111827" opacity="0.82"/>
  <text x="${Math.max(2, x + 4)}" y="${Math.max(16, y - 8)}" fill="#22d3ee" font-size="14" font-family="Arial">${label}</text>
</svg>`;
};

const writeOverlay = async ({ cropPath, metrics, outputPath, label }) => {
  if (!metrics.bbox_pixels) return "";
  await mkdir(dirname(outputPath), { recursive: true });
  await sharp(cropPath)
    .composite([{
      input: Buffer.from(overlaySvg({
        width: metrics.width,
        height: metrics.height,
        bbox: metrics.bbox_pixels,
        label,
      })),
      blend: "over",
    }])
    .png()
    .toFile(outputPath);
  return outputPath;
};

const parseTextContent = (content) => {
  if (!content) return "";
  try {
    const parsed = JSON.parse(content);
    return String(parsed.text || "");
  } catch {
    return String(content || "");
  }
};

const loadDraft = async (draftValue) => {
  const root = resolve(draftValue || "");
  const fallback = resolve(DEFAULT_DRAFT_ROOT, draftValue || "");
  const draftRoot = existsSync(root) ? root : fallback;
  if (!isPathInside(draftRoot, resolve(DEFAULT_DRAFT_ROOT))) {
    throw new Error(`Refusing to read draft outside default Jianying root: ${draftRoot}`);
  }
  const draft = await readJson(join(draftRoot, "draft_content.json"), null);
  if (!draft) throw new Error(`draft_content.json not found or invalid: ${draftRoot}`);
  const validation = await readJson(join(draftRoot, "jianying_render_diagnostic_validation.json"), {});
  const diagnosticManifest = await readJson(join(draftRoot, "jianying_render_diagnostic_manifest.json"), {});
  const stressManifest = await readJson(join(draftRoot, "template_replacement_stress_manifest.json"), {});
  const materials = new Map((draft.materials?.texts || []).map((text) => [text.id, parseTextContent(text.content)]));
  const textSegments = [];
  for (const track of draft.tracks || []) {
    if (track.type !== "text") continue;
    for (const segment of track.segments || []) {
      const start = Number(segment.target_timerange?.start || 0) / 1_000_000;
      const duration = Number(segment.target_timerange?.duration || 0) / 1_000_000;
      textSegments.push({
        track_id: track.id || "",
        segment_id: segment.id || "",
        material_id: segment.material_id || "",
        text: materials.get(segment.material_id) || "",
        start_seconds: round(start, 3),
        end_seconds: round(start + duration, 3),
        duration_seconds: round(duration, 3),
        transform: segment.clip?.transform || null,
        scale: segment.clip?.scale || null,
      });
    }
  }
  const replacements = stressManifest.scenes?.[0]?.replacement_stress?.replacements || [];
  const replacementByText = new Map(replacements.map((item) => [String(item.replacement_text || ""), item]));
  return {
    draft_root: draftRoot,
    draft_name: diagnosticManifest.draft_name || draft.config?.name || "",
    validation,
    diagnostic_manifest_path: join(draftRoot, "jianying_render_diagnostic_manifest.json"),
    validation_path: join(draftRoot, "jianying_render_diagnostic_validation.json"),
    stress_manifest_path: join(draftRoot, "template_replacement_stress_manifest.json"),
    canvas: validation.canvas || { width: 1920, height: 1080, ratio: "16:9" },
    text_segments: textSegments.map((segment) => ({
      ...segment,
      slot: replacementByText.get(segment.text) || null,
    })),
  };
};

const visibleSegmentsAt = (segments, timeSeconds) =>
  segments.filter((segment) => timeSeconds >= segment.start_seconds - 0.001 && timeSeconds < segment.end_seconds + 0.001);

const expectedCenterFromTransform = (transform = {}) => {
  const x = Number(transform?.x || 0);
  const y = Number(transform?.y || 0);
  return {
    x: round(clamp((x + 1) / 2, 0, 1)),
    y: round(clamp((1 - y) / 2, 0, 1)),
  };
};

const mapVisibleSlots = ({ visibleSegments, metrics }) => {
  const detected = metrics.bbox || null;
  return visibleSegments.map((segment) => {
    const expected = expectedCenterFromTransform(segment.transform || {});
    const delta = detected
      ? {
          x: round(Math.abs(detected.center_x - expected.x)),
          y: round(Math.abs(detected.center_y - expected.y)),
        }
      : null;
    const geometryMatch = Boolean(delta && delta.x <= 0.08 && delta.y <= 0.12);
    return {
      slot_id: segment.slot?.slot_id || "",
      role: segment.slot?.role || "",
      text: segment.text,
      material_id: segment.material_id,
      segment_id: segment.segment_id,
      track_id: segment.track_id,
      timing: {
        start_seconds: segment.start_seconds,
        end_seconds: segment.end_seconds,
        duration_seconds: segment.duration_seconds,
      },
      json_transform: segment.transform,
      expected_center_from_json_transform: expected,
      detected_bbox: detected,
      detected_center_delta: delta,
      geometry_match: geometryMatch,
      mapping_status:
        segment.slot?.slot_id && detected && geometryMatch
          ? "mapped_static_frame_to_json_slot"
          : segment.slot?.slot_id && detected
            ? "mapped_but_geometry_delta_requires_review"
            : "mapping_incomplete",
    };
  });
};

const normalizeOcrOutput = (ocrOutput, ocrPath) => {
  if (!ocrOutput) {
    return {
      checked: false,
      path: ocrPath || "",
      ok: false,
      text: "",
      error: "",
      line_count: 0,
      expected_text_seen: false,
    };
  }
  const rows = Array.isArray(ocrOutput) ? ocrOutput : [ocrOutput];
  const okRows = rows.filter((row) => row?.ok);
  const text = rows.map((row) => String(row?.text || "")).filter(Boolean).join("\n");
  return {
    checked: true,
    path: ocrPath || "",
    ok: okRows.length > 0,
    text,
    error: rows.map((row) => String(row?.error || "")).filter(Boolean).join(" | "),
    line_count: rows.reduce((sum, row) => sum + (Array.isArray(row?.lines) ? row.lines.length : 0), 0),
    expected_text_seen: /19[.\s]*9|19\.9|元/.test(text),
    raw: rows,
  };
};

const reportMarkdown = ({ result }) => {
  const lines = [
    "# 剪映静态预览帧槽位视觉证据",
    "",
    `- Draft: \`${result.inputs.draft_root}\``,
    `- Screenshot: \`${result.inputs.screenshot_path}\``,
    `- Time: ${result.probe_time_seconds}s`,
    `- Evidence level: \`${result.evidence_level}\``,
    `- Preview crop: \`${result.files.preview_crop}\``,
    `- Overlay: \`${result.files.overlay}\``,
    "",
    "## Result",
    "",
    `- Preview rect: x=${result.preview_rect.x}, y=${result.preview_rect.y}, w=${result.preview_rect.width}, h=${result.preview_rect.height}`,
    `- Content area: ${result.preview_metrics.content_area}`,
    `- Content bbox: ${result.preview_metrics.bbox ? JSON.stringify(result.preview_metrics.bbox) : "none"}`,
    `- Visible JSON slots at ${result.probe_time_seconds}s: ${result.visible_slot_count}`,
    `- OCR checked: ${result.ocr.checked ? "yes" : "no"}`,
    `- OCR ok: ${result.ocr.ok ? "yes" : "no"}`,
    `- OCR text: ${result.ocr.text || "(empty)"}`,
    `- OCR error: ${result.ocr.error || "(none)"}`,
    "",
    "## Slot Mapping",
    "",
    "| Slot | Role | Text | Material | Segment | JSON Center | Detected Center | Delta | Status |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const slot of result.slot_mappings) {
    const jsonCenter = slot.expected_center_from_json_transform
      ? `${slot.expected_center_from_json_transform.x},${slot.expected_center_from_json_transform.y}`
      : "";
    const detected = slot.detected_bbox
      ? `${slot.detected_bbox.center_x},${slot.detected_bbox.center_y}`
      : "";
    const delta = slot.detected_center_delta
      ? `${slot.detected_center_delta.x},${slot.detected_center_delta.y}`
      : "";
    lines.push(
      `| ${slot.slot_id} | ${slot.role} | ${slot.text} | ${slot.material_id} | ${slot.segment_id} | ${jsonCenter} | ${detected} | ${delta} | ${slot.mapping_status} |`,
    );
  }
  lines.push("");
  lines.push("## Boundary");
  lines.push("");
  lines.push("- This is static Jianying UI screenshot evidence, not exported MP4 evidence.");
  lines.push("- It can verify the first visible slot mapping for this paused frame only.");
  lines.push("- It must not be used as production visual qualification for the whole template or for later staggered slots.");
  lines.push("- Full replacement-stress verification still requires MP4 export or stable preview frame sampling.");
  lines.push("");
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const screenshotPath = resolve(readOption("screenshot", "") || firstPositional());
  if (!screenshotPath || !existsSync(screenshotPath)) throw new Error("Pass --screenshot <png>");
  const draftArg = readOption("draft", "");
  if (!draftArg) throw new Error("Pass --draft <draft folder or name>");
  const draft = await loadDraft(draftArg);
  const timeSeconds = Number(readOption("time", "0"));
  const outputDir = resolve(readOption("output-dir", "workbench_trials/static_preview_analysis"));
  const outputPath = resolve(readOption("output", join(outputDir, "static_preview_visual_evidence.json")));
  const reportPath = resolve(readOption("report", join(outputDir, "static_preview_visual_evidence.md")));
  const cropPath = resolve(readOption("crop", join(outputDir, "preview_crop.png")));
  const overlayPath = resolve(readOption("overlay", join(outputDir, "preview_content_overlay.png")));
  const ocrOutputArg = readOption("ocr-output", "");
  const ocrOutputPath = ocrOutputArg ? resolve(ocrOutputArg) : "";
  const ocrOutput = ocrOutputPath && existsSync(ocrOutputPath) ? await readJson(ocrOutputPath, null) : null;
  const previewRect = parseRect(readOption("preview-rect", "")) || await detectPreviewRect(screenshotPath);

  await cropPreview({ screenshotPath, rect: previewRect, cropPath });
  const metrics = await analyzePreviewContent(cropPath);
  const overlay = await writeOverlay({
    cropPath,
    metrics,
    outputPath: overlayPath,
    label: `content @ ${timeSeconds}s`,
  });
  const visibleSegments = visibleSegmentsAt(draft.text_segments, timeSeconds);
  const slotMappings = mapVisibleSlots({ visibleSegments, metrics });
  const result = {
    ok: true,
    generated_at: new Date().toISOString(),
    evidence_level: "static_jianying_ui_screenshot_limited",
    usable_for_automatic_planner: false,
    probe_time_seconds: round(timeSeconds, 3),
    inputs: {
      screenshot_path: screenshotPath,
      draft_root: draft.draft_root,
      diagnostic_manifest_path: draft.diagnostic_manifest_path,
      validation_path: draft.validation_path,
      stress_manifest_path: draft.stress_manifest_path,
    },
    files: {
      output_json: outputPath,
      report: reportPath,
      preview_crop: cropPath,
      overlay,
    },
    canvas: draft.canvas,
    preview_rect: previewRect,
    preview_metrics: metrics,
    all_text_segments: draft.text_segments,
    visible_slot_count: visibleSegments.length,
    slot_mappings: slotMappings,
    ocr: normalizeOcrOutput(ocrOutput, ocrOutputPath),
    checks: {
      preview_detected: Boolean(previewRect.width && previewRect.height),
      content_detected: Boolean(metrics.bbox),
      visible_slot_count_matches_static_frame_expectation: visibleSegments.length === 1,
      mapped_slot_count: slotMappings.filter((slot) => slot.mapping_status === "mapped_static_frame_to_json_slot").length,
      all_visible_slots_mapped: visibleSegments.length > 0 && slotMappings.every((slot) => slot.mapping_status === "mapped_static_frame_to_json_slot"),
      ocr_expected_text_seen: normalizeOcrOutput(ocrOutput, ocrOutputPath).expected_text_seen,
    },
    boundaries: [
      "static_screenshot_only_not_mp4",
      "paused_first_frame_only",
      "does_not_verify_later_staggered_slots",
      "does_not_qualify_template_for_production",
    ],
  };

  await writeJson(outputPath, result);
  await writeText(reportPath, reportMarkdown({ result }));
  console.log(JSON.stringify({
    ok: true,
    evidence_level: result.evidence_level,
    output: outputPath,
    report: reportPath,
    crop: cropPath,
    overlay,
    visible_slot_count: result.visible_slot_count,
    mapped_slot_count: result.checks.mapped_slot_count,
    all_visible_slots_mapped: result.checks.all_visible_slots_mapped,
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
