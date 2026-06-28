import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { basename, dirname, extname, join, resolve } from "node:path";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import ffprobePath from "ffprobe-static";
import sharp from "sharp";

const execFileAsync = promisify(execFile);

const DEFAULT_CALIBRATION_MANIFEST = resolve("jianying_template_slot_calibration_manifest.json");
const DEFAULT_BEHAVIOR_PATH = resolve("jianying_template_behavior_contracts.json");

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const hasFlag = (name) => args.includes(`--${name}`);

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

const stamp = () => {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
};

const safeFilePart = (value) => String(value || "slot").replace(/[^\w.-]+/g, "_").slice(0, 120);

const round = (value, digits = 3) => Number(Number(value || 0).toFixed(digits));

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const visibleChars = (value) => [...String(value || "").replace(/\s/g, "")].length;

const compact = (items) => [...new Set(items.filter(Boolean))];

const parseListOption = (name) =>
  compact(String(readOption(name, "") || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean));

const manifestScenes = (manifest = {}) => manifest.scenes || manifest.draft?.manifest?.scenes || [];

const replacementSceneChanges = (manifest = {}) => {
  const rows = [];
  for (const scene of manifest.scenes || []) {
    for (const replacement of scene.replacement_stress?.replacements || []) {
      rows.push({
        ok: true,
        scope: "root.scene_replacement_stress",
        scene_id: scene.scene_id || "",
        template_id: scene.template_id || "",
        slot_id: replacement.slot_id || "",
        contract_role: replacement.role || replacement.contract_role || "",
        marker: replacement.replacement_text || "",
        original_text: replacement.original_text || "",
        replacement_text: replacement.replacement_text || "",
        replacement_visible_chars: replacement.replacement_visible_chars || 0,
        safe_max_chars: replacement.safe_max_chars || 0,
        target_start_seconds: Number(scene.target_start_seconds ?? scene.start ?? 0),
        target_duration_seconds: Number(scene.target_duration_seconds ?? scene.duration ?? 0),
      });
    }
  }
  return rows;
};

const manifestChanges = (manifest = {}) => {
  if (Array.isArray(manifest.changes)) return manifest.changes;
  if (Array.isArray(manifest.slot_calibration?.changes)) return manifest.slot_calibration.changes;
  if (Array.isArray(manifest.replacements)) return manifest.replacements;
  return replacementSceneChanges(manifest);
};

const draftNameOf = (item = {}) => item.draft_name || item.draft?.manifest?.draft_name || "";

const behaviorSlotMap = (behavior = {}) => {
  const map = new Map();
  for (const contract of behavior.contracts || []) {
    for (const slot of contract.text_slots || []) {
      map.set(`${contract.template_id}:${slot.slot_id}`, { contract, slot });
    }
  }
  return map;
};

const loadCalibrationManifest = async (manifestPath) => {
  const pointer = await readJson(manifestPath, null);
  if (!pointer) throw new Error(`Calibration manifest is unreadable: ${manifestPath}`);
  if (manifestScenes(pointer).length && manifestChanges(pointer).length) return pointer;
  if (pointer.manifest_path && existsSync(pointer.manifest_path)) {
    const linked = await readJson(pointer.manifest_path, {});
    return {
      ...linked,
      ...pointer,
      scenes: manifestScenes(linked),
      changes: manifestChanges(pointer).length ? manifestChanges(pointer) : manifestChanges(linked),
      slot_calibration: {
        ...(linked.slot_calibration || {}),
        ...(pointer.slot_calibration || {}),
      },
    };
  }
  return pointer;
};

const probeVideo = async (videoPath) => {
  const command = ffprobePath?.path || ffprobePath;
  if (!command || !existsSync(command)) throw new Error("ffprobe-static is not available.");
  const { stdout } = await execFileAsync(command, [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=width,height,r_frame_rate,duration",
    "-of",
    "json",
    videoPath,
  ]);
  const data = JSON.parse(stdout);
  const stream = data.streams?.[0] || {};
  return {
    width: Number(stream.width || 0),
    height: Number(stream.height || 0),
    duration: Number(stream.duration || 0),
    frame_rate: stream.r_frame_rate || "",
  };
};

const extractFrame = async ({ videoPath, time, outFile }) => {
  if (!ffmpegPath || !existsSync(ffmpegPath)) throw new Error("ffmpeg-static is not available.");
  await mkdir(dirname(outFile), { recursive: true });
  await execFileAsync(ffmpegPath, [
    "-hide_banner",
    "-loglevel",
    "error",
    "-ss",
    String(Math.max(0, time)),
    "-i",
    videoPath,
    "-frames:v",
    "1",
    "-q:v",
    "2",
    "-y",
    outFile,
  ], { maxBuffer: 20 * 1024 * 1024 });
};

const sceneById = (manifest = {}) => new Map(manifestScenes(manifest).map((scene) => [scene.scene_id, scene]));

const sceneStart = (scene = {}) => Number(scene.target_start_seconds ?? scene.start ?? scene.planner_start_seconds ?? 0);

const sceneDuration = (scene = {}) => Number(scene.target_duration_seconds ?? scene.duration ?? scene.planner_duration_seconds ?? 0);

const centerFromTransform = (transform = {}) => ({
  x: clamp((Number(transform?.x || 0) + 1) / 2, 0.05, 0.95),
  y: clamp((1 - Number(transform?.y || 0)) / 2, 0.05, 0.95),
});

const roiFromSlot = ({ slot, width, height, roiScale = 1 }) => {
  const center = centerFromTransform(slot.transform || {});
  const scale = Math.max(0.4, Number(slot.scale || 1));
  const safeChars = Math.max(1, Number(slot.safe_max_chars || visibleChars(slot.original_text) || visibleChars(slot.marker) || 2));
  const wRatio = clamp((0.13 + safeChars * 0.026 + Math.sqrt(scale) * 0.075) * roiScale, 0.16, 0.96);
  const hRatio = clamp((0.11 + Math.sqrt(scale) * 0.055) * roiScale, 0.12, 0.9);
  const rawLeft = Math.round((center.x - wRatio / 2) * width);
  const rawTop = Math.round((center.y - hRatio / 2) * height);
  const roiW = Math.max(8, Math.min(width, Math.round(wRatio * width)));
  const roiH = Math.max(8, Math.min(height, Math.round(hRatio * height)));
  const left = clamp(rawLeft, 0, Math.max(0, width - roiW));
  const top = clamp(rawTop, 0, Math.max(0, height - roiH));
  return {
    x: round(left / width, 4),
    y: round(top / height, 4),
    width: round(roiW / width, 4),
    height: round(roiH / height, 4),
    pixel: {
      left,
      top,
      width: roiW,
      height: roiH,
    },
    center,
  };
};

const drawOverlay = async ({ fullFrame, outFile, roi }) => {
  const meta = await sharp(fullFrame).metadata();
  const svg = Buffer.from(`
    <svg width="${meta.width}" height="${meta.height}" xmlns="http://www.w3.org/2000/svg">
      <rect x="${roi.pixel.left}" y="${roi.pixel.top}" width="${roi.pixel.width}" height="${roi.pixel.height}"
        fill="none" stroke="#00e5ff" stroke-width="5"/>
    </svg>
  `);
  await sharp(fullFrame).composite([{ input: svg, left: 0, top: 0 }]).jpeg({ quality: 90 }).toFile(outFile);
};

const normalizeOcrText = (value) => String(value || "")
  .normalize("NFKC")
  .replace(/\s+/g, "")
  .toLowerCase()
  .replace(/選/g, "选")
  .replace(/轉/g, "转")
  .replace(/後/g, "后")
  .replace(/報/g, "报")
  .replace(/價/g, "价")
  .replace(/實/g, "实")
  .replace(/驗/g, "验")
  .replace(/證/g, "证")
  .replace(/[il|]/g, "1")
  .replace(/旧/g, "10")
  .replace(/呷/g, "甲")
  .replace(/z/g, "乙")
  .replace(/[üu]/g, "2")
  .replace(/@/g, "丙");

const rowSampleId = (row, sample) => `${row.template_id}:${row.slot_id}:s${sample.sample_index}`;

const normalizeDecimalPunctuation = (value) =>
  String(value || "")
    .replace(/[·•・．。]/g, ".")
    .replace(/[，、]/g, ",");

const markerMatchesOcrText = ({ marker, text }) => {
  const normalizedMarker = normalizeDecimalPunctuation(normalizeOcrText(marker));
  const normalizedText = normalizeDecimalPunctuation(normalizeOcrText(text));
  if (!normalizedMarker) return false;
  return normalizedText.includes(normalizedMarker);
};

const ocrRowForSample = ({ row, sample, ocr }) => {
  const ocrText = ocr?.text || "";
  const normalizedText = normalizeOcrText(ocrText);
  return {
    sample_index: sample.sample_index,
    capture_time_seconds: sample.capture_time_seconds,
    roi_frame: sample.files.roi_frame,
    overlay_frame: sample.files.overlay_frame,
    ok: Boolean(ocr?.ok),
    text: ocrText,
    normalized_text: normalizedText,
    marker_match: markerMatchesOcrText({ marker: row.marker, text: ocrText }),
    error: ocr?.error || "",
    lines: ocr?.lines || [],
  };
};

const runWindowsOcr = async ({ rows, outputDir }) => {
  const scriptPath = resolve("scripts", "windows-ocr-images.ps1");
  if (!existsSync(scriptPath)) throw new Error(`Windows OCR helper not found: ${scriptPath}`);
  const inputPath = join(outputDir, "windows_ocr_input.json");
  const outputPath = join(outputDir, "windows_ocr_output.json");
  const items = rows.flatMap((row) => row.samples.map((sample) => ({
    id: rowSampleId(row, sample),
    path: sample.files.roi_frame,
  })));
  await writeJson(inputPath, items);
  await execFileAsync("powershell", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-File",
    scriptPath,
    "-InputJson",
    inputPath,
    "-OutputJson",
    outputPath,
  ], { maxBuffer: 20 * 1024 * 1024 });
  const ocrRows = await readJson(outputPath, []);
  const byId = new Map((Array.isArray(ocrRows) ? ocrRows : [ocrRows]).map((row) => [row.id, row]));
  for (const row of rows) {
    const sampleOcrs = row.samples.map((sample) => ocrRowForSample({
      row,
      sample,
      ocr: byId.get(rowSampleId(row, sample)) || null,
    }));
    const best = sampleOcrs.find((sample) => sample.marker_match)
      || sampleOcrs.find((sample) => sample.text)
      || sampleOcrs[0]
      || null;
    const anyOk = sampleOcrs.some((sample) => sample.ok);
    const allText = compact(sampleOcrs.map((sample) => sample.text));
    row.ocr_status = anyOk ? "windows_ocr_complete" : "windows_ocr_failed";
    row.ocr = {
      engine: "windows_media_ocr",
      ok: anyOk,
      text: best?.text || "",
      all_text: allText,
      normalized_text: best?.normalized_text || "",
      marker_match: sampleOcrs.some((sample) => sample.marker_match),
      matched_sample_index: sampleOcrs.find((sample) => sample.marker_match)?.sample_index ?? null,
      sample_count: sampleOcrs.length,
      samples: sampleOcrs,
      marker: row.marker,
      error: anyOk ? "" : compact(sampleOcrs.map((sample) => sample.error)).join("; "),
      lines: best?.lines || [],
    };
  }
  return { input_path: inputPath, output_path: outputPath };
};

const cropRoi = async ({ fullFrame, outFile, roi }) => {
  await sharp(fullFrame)
    .extract({
      left: Math.round(roi.pixel.left),
      top: Math.round(roi.pixel.top),
      width: Math.round(roi.pixel.width),
      height: Math.round(roi.pixel.height),
    })
    .resize({ width: Math.max(320, Math.round(roi.pixel.width * 1.5)), withoutEnlargement: false })
    .sharpen()
    .jpeg({ quality: 92 })
    .toFile(outFile);
};

const pickCaptureTime = ({ slot, scene }) => {
  const start = Number(slot.target_start_seconds ?? sceneStart(scene));
  const duration = Math.max(0.08, Number(slot.target_duration_seconds || sceneDuration(scene) || 0.5));
  const safeOffset = duration < 0.5 ? duration * 0.5 : Math.min(duration * 0.52, duration - 0.12);
  return round(start + Math.max(0.04, safeOffset), 3);
};

const pickCaptureTimes = ({ slot, scene, samplesPerSlot }) => {
  const count = Math.max(1, Math.min(7, Number(samplesPerSlot || 1)));
  if (count === 1) return [pickCaptureTime({ slot, scene })];
  const start = Number(slot.target_start_seconds ?? sceneStart(scene));
  const duration = Math.max(0.08, Number(slot.target_duration_seconds || sceneDuration(scene) || 0.5));
  const minOffset = Math.min(duration * 0.35, 0.08);
  const maxOffset = Math.max(minOffset, duration - Math.min(duration * 0.2, 0.12));
  const times = [];
  for (let index = 0; index < count; index += 1) {
    const ratio = count === 1 ? 0.5 : (index + 1) / (count + 1);
    const offset = clamp(duration * ratio, minOffset, maxOffset);
    times.push(round(start + offset, 3));
  }
  return compact([pickCaptureTime({ slot, scene }), ...times]).sort((a, b) => a - b).slice(0, count);
};

const readAnalysisDraftName = async (analysisPath) => {
  if (!analysisPath || !existsSync(analysisPath)) return "";
  const analysis = await readJson(analysisPath, {});
  return analysis.draft?.manifest?.draft_name || "";
};

const main = async () => {
  const videoPath = resolve(readOption("video", ""));
  if (!videoPath || !existsSync(videoPath)) throw new Error("Pass --video <exported calibration mp4>");
  const calibrationManifestPath = resolve(readOption("calibration-manifest", DEFAULT_CALIBRATION_MANIFEST));
  const calibration = await loadCalibrationManifest(calibrationManifestPath);
  const behaviorPath = resolve(readOption("behavior", DEFAULT_BEHAVIOR_PATH));
  const behavior = existsSync(behaviorPath) ? await readJson(behaviorPath, {}) : {};
  const behaviorSlots = behaviorSlotMap(behavior);
  const calibrationDraftName = draftNameOf(calibration);
  const analysisPath = readOption("analysis", "");
  const analysisDraftName = await readAnalysisDraftName(analysisPath ? resolve(analysisPath) : "");
  if (analysisDraftName && calibrationDraftName && analysisDraftName !== calibrationDraftName && !hasFlag("allow-draft-mismatch")) {
    throw new Error(`Analysis draft (${analysisDraftName}) does not match calibration draft (${calibrationDraftName}). Pass --allow-draft-mismatch only for proxy/debug extraction.`);
  }

  const outputDir = resolve(readOption(
    "output-dir",
    join("workbench_trials", `template_slot_marker_frames_${safeFilePart(basename(videoPath, extname(videoPath)))}_${stamp()}`),
  ));
  const roiScale = clamp(Number(readOption("roi-scale", "1") || 1), 0.35, 3);
  const samplesPerSlot = Math.max(1, Math.min(7, Number(readOption("samples-per-slot", "1") || 1)));
  const onlyTemplates = new Set(parseListOption("only"));
  const onlySlots = new Set(parseListOption("only-slots"));
  const fullDir = join(outputDir, "full_frames");
  const roiDir = join(outputDir, "roi_frames");
  const overlayDir = join(outputDir, "overlay_frames");
  await mkdir(fullDir, { recursive: true });
  await mkdir(roiDir, { recursive: true });
  await mkdir(overlayDir, { recursive: true });

  const probe = await probeVideo(videoPath);
  const scenes = sceneById(calibration);
  const limit = Number(readOption("limit", "0"));
  const changes = manifestChanges(calibration)
    .filter((slot) => slot?.slot_id)
    .filter((slot) => !onlyTemplates.size || onlyTemplates.has(slot.template_id || ""))
    .filter((slot) => !onlySlots.size || onlySlots.has(slot.slot_id || ""))
    .map((slot) => {
      const behaviorRow = behaviorSlots.get(`${slot.template_id || ""}:${slot.slot_id || ""}`) || {};
      const behaviorSlot = behaviorRow.slot || {};
      const scene = scenes.get(slot.scene_id) || {};
      const sourceRange = behaviorSlot.source_timerange || null;
      const start = Number(slot.target_start_seconds ?? (sourceRange ? sceneStart(scene) + Number(sourceRange.start_seconds || 0) : sceneStart(scene)));
      const duration = Number(slot.target_duration_seconds ?? sourceRange?.duration_seconds ?? sceneDuration(scene) ?? 0);
      return {
        ...slot,
        contract_role: slot.contract_role || behaviorSlot.contract_role || "",
        marker: slot.marker || slot.replacement_text || slot.original_text || behaviorSlot.original_text || "",
        original_text: slot.original_text || behaviorSlot.original_text || "",
        safe_max_chars: slot.safe_max_chars || behaviorSlot.safe_max_chars || 0,
        transform: slot.transform || behaviorSlot.transform || null,
        scale: slot.scale ?? behaviorSlot.scale ?? null,
        source_timerange: slot.source_timerange || sourceRange,
        target_start_seconds: start,
        target_duration_seconds: duration,
      };
    })
    .slice(0, limit > 0 ? limit : undefined);
  const rows = [];

  for (const [index, slot] of changes.entries()) {
    const scene = scenes.get(slot.scene_id) || {};
    const base = `${String(index + 1).padStart(3, "0")}_${safeFilePart(slot.template_id)}_${safeFilePart(slot.slot_id)}_${safeFilePart(slot.marker)}`;
    const roi = roiFromSlot({ slot, width: probe.width, height: probe.height, roiScale });
    const samples = [];
    const captureTimes = pickCaptureTimes({ slot, scene, samplesPerSlot });
    for (const [sampleIndex, captureTime] of captureTimes.entries()) {
      const sampleBase = samplesPerSlot > 1 ? `${base}_s${sampleIndex + 1}` : base;
      const fullFrame = join(fullDir, `${sampleBase}.jpg`);
      const roiFrame = join(roiDir, `${sampleBase}.jpg`);
      const overlayFrame = join(overlayDir, `${sampleBase}.jpg`);
      await extractFrame({ videoPath, time: captureTime, outFile: fullFrame });
      await cropRoi({ fullFrame, outFile: roiFrame, roi });
      await drawOverlay({ fullFrame, outFile: overlayFrame, roi });
      samples.push({
        sample_index: sampleIndex + 1,
        capture_time_seconds: captureTime,
        files: {
          full_frame: fullFrame,
          roi_frame: roiFrame,
          overlay_frame: overlayFrame,
        },
      });
    }
    rows.push({
      slot_index: index + 1,
      template_id: slot.template_id || "",
      scene_id: slot.scene_id || "",
      slot_id: slot.slot_id || "",
      role: slot.contract_role || "",
      marker: slot.marker || "",
      original_text: slot.original_text || "",
      capture_time_seconds: samples[0]?.capture_time_seconds ?? null,
      target_start_seconds: slot.target_start_seconds,
      target_duration_seconds: slot.target_duration_seconds,
      json_geometry: {
        transform: slot.transform || null,
        scale: slot.scale ?? null,
      },
      roi,
      files: samples[0]?.files || {},
      samples,
      ocr_status: "not_requested",
    });
  }

  const ocrMode = String(readOption("ocr", "")).toLowerCase();
  let ocrArtifacts = null;
  let ocrEngine = "none";
  let ocrStatus = "roi_images_ready_for_ocr_or_visual_model";
  if (ocrMode === "windows") {
    try {
      ocrArtifacts = await runWindowsOcr({ rows, outputDir });
      ocrEngine = "windows_media_ocr";
      ocrStatus = "windows_ocr_complete";
    } catch (error) {
      ocrStatus = "windows_ocr_failed";
      if (hasFlag("require-ocr")) throw error;
      for (const row of rows) {
        row.ocr_status = "windows_ocr_failed";
        row.ocr = {
          engine: "windows_media_ocr",
          ok: false,
          text: "",
          normalized_text: "",
          marker_match: false,
          marker: row.marker,
          error: error?.message || String(error),
          lines: [],
        };
      }
    }
  }

  const manifest = {
    ok: true,
    generated_at: new Date().toISOString(),
    evidence_status: analysisDraftName && analysisDraftName !== calibrationDraftName
      ? "proxy_extraction_not_final_visual_evidence"
      : "roi_extraction_from_calibration_video",
    inputs: {
      video_path: videoPath,
      calibration_manifest_path: calibrationManifestPath,
      behavior_path: behaviorPath,
      calibration_draft_name: calibrationDraftName,
      analysis_path: analysisPath ? resolve(analysisPath) : "",
      analysis_draft_name: analysisDraftName,
      output_dir: outputDir,
      only_templates: [...onlyTemplates],
      only_slots: [...onlySlots],
    },
    probe,
    roi_scale: roiScale,
    samples_per_slot: samplesPerSlot,
    summary: {
      extracted_slots: rows.length,
      total_calibrated_slots: manifestChanges(calibration).filter((slot) => slot?.slot_id).length,
      roi_samples: rows.reduce((count, row) => count + row.samples.length, 0),
      ocr_engine: ocrEngine,
      ocr_status: ocrStatus,
      ocr_marker_matches: rows.filter((row) => row.ocr?.marker_match).length,
    },
    ocr_artifacts: ocrArtifacts,
    rows,
  };
  await writeJson(join(outputDir, "slot_marker_frame_manifest.json"), manifest);
  console.log(JSON.stringify({
    ok: true,
    evidence_status: manifest.evidence_status,
    output_dir: outputDir,
    manifest: join(outputDir, "slot_marker_frame_manifest.json"),
    extracted_slots: rows.length,
    total_calibrated_slots: manifest.summary.total_calibrated_slots,
    roi_dir: roiDir,
    overlay_dir: overlayDir,
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
