import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { execFile, spawn } from "node:child_process";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";
import sharp from "sharp";
import { DEFAULT_DRAFT_ROOT, isPathInside, readJsonFile } from "./jianying-lib.mjs";

const execFileAsync = promisify(execFile);
const scriptDir = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(scriptDir, "..");
const ffprobePath = ffprobeStatic.path || ffprobeStatic.default?.path || ffprobeStatic;
const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const hasFlag = (name) => args.includes(`--${name}`);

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

const stamp = () => {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
};

const safeFilePart = (value, fallback = "video") =>
  String(value || fallback)
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, "_")
    .replace(/\s+/g, "_")
    .slice(0, 120) || fallback;

const writeJson = async (file, data) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
};

const seconds = (value) => Number(Number(value || 0).toFixed(3));

const average = (items, key) => {
  const values = items.map((item) => Number(item[key] || 0)).filter(Number.isFinite);
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
};

const minValue = (items, key) => {
  const values = items.map((item) => Number(item[key] || 0)).filter(Number.isFinite);
  return values.length ? Math.min(...values) : 0;
};

const maxValue = (items, key) => {
  const values = items.map((item) => Number(item[key] || 0)).filter(Number.isFinite);
  return values.length ? Math.max(...values) : 0;
};

const parseRate = (value) => {
  const [a, b] = String(value || "").split("/").map(Number);
  if (Number.isFinite(a) && Number.isFinite(b) && b > 0) return a / b;
  return Number(value || 0) || 0;
};

const formatTime = (value) => {
  const total = Math.max(0, Number(value || 0));
  const minutes = Math.floor(total / 60);
  const secs = Math.floor(total % 60);
  const tenths = Math.floor((total - Math.floor(total)) * 10);
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
};

const escapeXml = (value) =>
  String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const probeVideo = async (videoPath) => {
  const { stdout } = await execFileAsync(ffprobePath, [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    videoPath,
  ], { maxBuffer: 20 * 1024 * 1024 });
  const data = JSON.parse(stdout);
  const video = (data.streams || []).find((stream) => stream.codec_type === "video") || {};
  const audio = (data.streams || []).filter((stream) => stream.codec_type === "audio");
  return {
    raw: data,
    duration: Number(data.format?.duration || video.duration || 0),
    size_bytes: Number(data.format?.size || 0),
    bitrate: Number(data.format?.bit_rate || 0),
    width: Number(video.width || 0),
    height: Number(video.height || 0),
    fps: parseRate(video.avg_frame_rate || video.r_frame_rate),
    video_codec: video.codec_name || "",
    audio_stream_count: audio.length,
    audio_codecs: audio.map((stream) => stream.codec_name || "").filter(Boolean),
  };
};

const resolveDraftManifest = async (value) => {
  if (!value) return { draft_root: "", manifest_path: "", manifest: null };
  const direct = resolve(value);
  const draftRoot = existsSync(direct) ? direct : resolve(DEFAULT_DRAFT_ROOT, value);
  if (!isPathInside(draftRoot, resolve(DEFAULT_DRAFT_ROOT))) {
    return { draft_root: draftRoot, manifest_path: "", manifest: null, warning: "draft_outside_default_root" };
  }
  const manifestPath = join(draftRoot, "agent_storyboard_draft_manifest.json");
  const manifest = await readJsonFile(manifestPath, null);
  return {
    draft_root: draftRoot,
    manifest_path: existsSync(manifestPath) ? manifestPath : "",
    manifest,
  };
};

const manifestDurationSeconds = (manifest) => {
  const direct = Number(manifest?.duration_seconds || 0);
  if (direct > 0) return direct;
  const us = Number(manifest?.duration_us || 0);
  if (us > 0) return us / 1_000_000;
  const scenes = Array.isArray(manifest?.scenes) ? manifest.scenes : [];
  const maxEnd = Math.max(
    0,
    ...scenes.map((scene) => {
      const start = Number(scene.target_start_seconds ?? scene.start ?? scene.planner_start_seconds ?? 0);
      const duration = Number(scene.target_duration_seconds ?? scene.duration ?? scene.planner_duration_seconds ?? 0);
      return start + duration;
    }),
  );
  return maxEnd;
};

const validateDraftVideoMatch = ({ draftInfo, probe, toleranceSeconds }) => {
  if (!draftInfo?.manifest) {
    return {
      checked: Boolean(draftInfo?.draft_root),
      ok: !draftInfo?.draft_root,
      reason: draftInfo?.draft_root ? "draft_manifest_missing" : "no_draft_provided",
      expected_duration_seconds: 0,
      actual_duration_seconds: seconds(probe.duration),
      delta_seconds: 0,
    };
  }
  const expected = manifestDurationSeconds(draftInfo.manifest);
  const actual = Number(probe.duration || 0);
  const delta = Math.abs(actual - expected);
  return {
    checked: true,
    ok: expected > 0 && delta <= toleranceSeconds,
    reason: expected > 0 && delta <= toleranceSeconds ? "duration_match" : "duration_mismatch",
    expected_duration_seconds: seconds(expected),
    actual_duration_seconds: seconds(actual),
    delta_seconds: seconds(delta),
    tolerance_seconds: toleranceSeconds,
  };
};

const averageHash = (luma, width, height) => {
  const grid = 8;
  const values = [];
  for (let gy = 0; gy < grid; gy += 1) {
    for (let gx = 0; gx < grid; gx += 1) {
      const x0 = Math.floor((gx / grid) * width);
      const x1 = Math.max(x0 + 1, Math.floor(((gx + 1) / grid) * width));
      const y0 = Math.floor((gy / grid) * height);
      const y1 = Math.max(y0 + 1, Math.floor(((gy + 1) / grid) * height));
      let sum = 0;
      let count = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          sum += luma[y * width + x];
          count += 1;
        }
      }
      values.push(sum / Math.max(1, count));
    }
  }
  const avg = values.reduce((sum, value) => sum + value, 0) / values.length;
  let bits = "";
  for (const value of values) bits += value >= avg ? "1" : "0";
  let hex = "";
  for (let index = 0; index < bits.length; index += 4) {
    hex += Number.parseInt(bits.slice(index, index + 4), 2).toString(16);
  }
  return hex;
};

const cornerColorSamples = (buffer, width, height) => {
  const patch = Math.max(2, Math.round(Math.min(width, height) * 0.06));
  const origins = [
    [0, 0],
    [Math.max(0, width - patch), 0],
    [0, Math.max(0, height - patch)],
    [Math.max(0, width - patch), Math.max(0, height - patch)],
  ];
  return origins.map(([startX, startY]) => {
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

const minDistanceToBackground = (buffer, offset, backgrounds) => {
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

const analyzeFrame = ({ buffer, width, height, previous, time, index }) => {
  const pixelCount = width * height;
  const luma = new Uint8Array(pixelCount);
  const backgrounds = cornerColorSamples(buffer, width, height);
  let sum = 0;
  let sumSq = 0;
  let contentCount = 0;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  let diffSum = 0;
  let changed = 0;

  for (let pixel = 0; pixel < pixelCount; pixel += 1) {
    const offset = pixel * 3;
    const y = Math.round(0.2126 * buffer[offset] + 0.7152 * buffer[offset + 1] + 0.0722 * buffer[offset + 2]);
    luma[pixel] = y;
    sum += y;
    sumSq += y * y;
    if (previous) {
      const d =
        Math.abs(buffer[offset] - previous[offset])
        + Math.abs(buffer[offset + 1] - previous[offset + 1])
        + Math.abs(buffer[offset + 2] - previous[offset + 2]);
      diffSum += d / 3;
      if (d / 3 > 18) changed += 1;
    }
    if (minDistanceToBackground(buffer, offset, backgrounds) > 36) {
      const x = pixel % width;
      const row = Math.floor(pixel / width);
      contentCount += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (row < minY) minY = row;
      if (row > maxY) maxY = row;
    }
  }

  let edgeCount = 0;
  for (let y = 1; y < height; y += 1) {
    for (let x = 1; x < width; x += 1) {
      const idx = y * width + x;
      const edge = Math.abs(luma[idx] - luma[idx - 1]) + Math.abs(luma[idx] - luma[idx - width]);
      if (edge > 55) edgeCount += 1;
    }
  }

  const mean = sum / pixelCount;
  const variance = Math.max(0, sumSq / pixelCount - mean * mean);
  const hasContent = maxX >= minX && maxY >= minY;
  const bbox = hasContent
    ? {
        x: Number((minX / width).toFixed(4)),
        y: Number((minY / height).toFixed(4)),
        width: Number(((maxX - minX + 1) / width).toFixed(4)),
        height: Number(((maxY - minY + 1) / height).toFixed(4)),
      }
    : null;

  const marginRisk = Boolean(
    bbox
      && (bbox.x < 0.02
        || bbox.y < 0.02
        || bbox.x + bbox.width > 0.98
        || bbox.y + bbox.height > 0.98),
  );

  return {
    index,
    time: seconds(time),
    brightness: Number(mean.toFixed(2)),
    contrast: Number(Math.sqrt(variance).toFixed(2)),
    content_area: Number((contentCount / pixelCount).toFixed(4)),
    edge_density: Number((edgeCount / Math.max(1, (width - 1) * (height - 1))).toFixed(4)),
    diff_mean: previous ? Number((diffSum / pixelCount).toFixed(2)) : 0,
    changed_ratio: previous ? Number((changed / pixelCount).toFixed(4)) : 0,
    bbox,
    hash: averageHash(luma, width, height),
    flags: {
      blank: contentCount / pixelCount < 0.003 && mean < 8,
      too_empty: contentCount / pixelCount < 0.01,
      crowded: contentCount / pixelCount > 0.38 || edgeCount / Math.max(1, (width - 1) * (height - 1)) > 0.24,
      margin_risk: marginRisk,
      high_change: previous ? diffSum / pixelCount > 18 || changed / pixelCount > 0.22 : false,
    },
  };
};

const runFrameAnalysis = async ({ videoPath, probe, analysisFps, everyFrame, limitSeconds }) => {
  const width = Number(readOption("analysis-width", "160"));
  const scaledHeight = Math.max(2, Math.round((probe.height / probe.width) * width / 2) * 2 || 90);
  const effectiveFps = everyFrame ? Math.max(1, probe.fps || 30) : Math.max(0.25, Number(analysisFps || 6));
  const filters = [];
  if (!everyFrame) filters.push(`fps=${effectiveFps}`);
  filters.push(`scale=${width}:${scaledHeight}`);
  filters.push("format=rgb24");
  const ffmpegArgs = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-i",
    videoPath,
  ];
  if (limitSeconds > 0) ffmpegArgs.push("-t", String(limitSeconds));
  ffmpegArgs.push("-vf", filters.join(","), "-an", "-sn", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1");

  const child = spawn(ffmpegPath, ffmpegArgs, { stdio: ["ignore", "pipe", "pipe"] });
  const frameSize = width * scaledHeight * 3;
  const frames = [];
  let pending = Buffer.alloc(0);
  let previous = null;
  let stderr = "";

  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString();
  });

  child.stdout.on("data", (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= frameSize) {
      const frame = pending.subarray(0, frameSize);
      pending = pending.subarray(frameSize);
      const index = frames.length;
      const time = index / effectiveFps;
      frames.push(analyzeFrame({ buffer: frame, width, height: scaledHeight, previous, time, index }));
      previous = Buffer.from(frame);
    }
  });

  await new Promise((resolvePromise, reject) => {
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolvePromise();
      else reject(new Error(`ffmpeg frame analysis failed with code ${code}: ${stderr}`));
    });
  });

  return {
    analysis_width: width,
    analysis_height: scaledHeight,
    effective_fps: effectiveFps,
    every_frame: everyFrame,
    frames,
  };
};

const compactRuns = (frames, predicate, minSeconds, effectiveFps) => {
  const runs = [];
  let start = null;
  const close = (endIndex) => {
    if (start === null) return;
    const startFrame = frames[start];
    const endFrame = frames[Math.max(start, endIndex)];
    const duration = Math.max(0, endFrame.time - startFrame.time + 1 / effectiveFps);
    if (duration >= minSeconds) {
      runs.push({
        start: startFrame.time,
        end: seconds(endFrame.time + 1 / effectiveFps),
        duration: seconds(duration),
        frame_start: startFrame.index,
        frame_end: endFrame.index,
      });
    }
    start = null;
  };

  frames.forEach((frame, index) => {
    if (predicate(frame)) {
      if (start === null) start = index;
    } else {
      close(index - 1);
    }
  });
  close(frames.length - 1);
  return runs;
};

const issueSummary = ({ frames, effectiveFps, probe }) => {
  const staticRuns = compactRuns(
    frames,
    (frame) => frame.index > 0 && frame.diff_mean < 2.2 && frame.changed_ratio < 0.012,
    2.5,
    effectiveFps,
  );
  const blankRuns = compactRuns(frames, (frame) => frame.flags.blank, 0.5, effectiveFps);
  const crowdedRuns = compactRuns(frames, (frame) => frame.flags.crowded, 1.0, effectiveFps);
  const marginRuns = compactRuns(frames, (frame) => frame.flags.margin_risk, 1.0, effectiveFps);
  const hashGroups = new Map();
  for (const frame of frames) {
    const bucket = hashGroups.get(frame.hash) || [];
    bucket.push(frame.time);
    hashGroups.set(frame.hash, bucket);
  }
  const repeatedHashes = [...hashGroups.entries()]
    .map(([hash, times]) => ({
      hash,
      count: times.length,
      first: seconds(times[0]),
      last: seconds(times[times.length - 1]),
      span: seconds(times[times.length - 1] - times[0]),
    }))
    .filter((item) => item.count >= Math.max(6, Math.round(effectiveFps * 2)) && item.span > 5)
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  const sceneChanges = frames
    .filter((frame) => frame.flags.high_change)
    .map((frame) => ({
      time: frame.time,
      diff_mean: frame.diff_mean,
      changed_ratio: frame.changed_ratio,
    }))
    .slice(0, 200);

  return {
    duration: seconds(probe.duration),
    analyzed_frames: frames.length,
    average_brightness: Number(average(frames, "brightness").toFixed(2)),
    average_content_area: Number(average(frames, "content_area").toFixed(4)),
    average_edge_density: Number(average(frames, "edge_density").toFixed(4)),
    max_content_area: Number(maxValue(frames, "content_area").toFixed(4)),
    min_content_area: Number(minValue(frames, "content_area").toFixed(4)),
    static_runs: staticRuns,
    blank_runs: blankRuns,
    crowded_runs: crowdedRuns,
    margin_risk_runs: marginRuns,
    repeated_hashes: repeatedHashes,
    scene_change_candidates: sceneChanges,
    audio_present: probe.audio_stream_count > 0,
  };
};

const sceneText = (scene) =>
  (scene.text_replacements || scene.replacements || [])
    .map((item) => String(item.text ?? item.replacement_text ?? "").trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(" / ");

const summarizeScenes = ({ frames, manifest }) => {
  const scenes = manifest?.scenes || [];
  if (!Array.isArray(scenes) || !scenes.length) return [];
  return scenes.map((scene, index) => {
    const start = Number(scene.target_start_seconds ?? scene.start ?? scene.planner_start_seconds ?? 0);
    const duration = Number(scene.target_duration_seconds ?? scene.duration ?? scene.planner_duration_seconds ?? 0);
    const end = start + Math.max(0, duration);
    const sceneFrames = frames.filter((frame) => frame.time >= start && frame.time < end);
    const flags = [];
    if (sceneFrames.some((frame) => frame.flags.blank)) flags.push("blank_or_empty");
    if (average(sceneFrames, "content_area") < 0.01) flags.push("too_empty");
    if (average(sceneFrames, "content_area") > 0.32 || average(sceneFrames, "edge_density") > 0.22) flags.push("possibly_crowded");
    if (sceneFrames.some((frame) => frame.flags.margin_risk)) flags.push("margin_risk");
    if (sceneFrames.length > 2 && average(sceneFrames.slice(1), "diff_mean") < 1.8) flags.push("static_hold");
    return {
      index: index + 1,
      scene_id: scene.scene_id || "",
      template_id: scene.template_id || "",
      template_name: scene.template_name || "",
      start: seconds(start),
      end: seconds(end),
      duration: seconds(duration),
      text: sceneText(scene),
      sampled_frames: sceneFrames.length,
      mean_content_area: Number(average(sceneFrames, "content_area").toFixed(4)),
      mean_edge_density: Number(average(sceneFrames, "edge_density").toFixed(4)),
      mean_diff: Number(average(sceneFrames.slice(1), "diff_mean").toFixed(2)),
      flags,
    };
  });
};

const extractSampleFrames = async ({ videoPath, outputDir, sampleInterval, sampleWidth, limitSeconds }) => {
  const framesDir = join(outputDir, "sample_frames");
  await mkdir(framesDir, { recursive: true });
  const pattern = join(framesDir, "frame_%05d.jpg");
  const argsForFfmpeg = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-i",
    videoPath,
  ];
  if (limitSeconds > 0) argsForFfmpeg.push("-t", String(limitSeconds));
  argsForFfmpeg.push("-vf", `fps=1/${sampleInterval},scale=${sampleWidth}:-2`, "-q:v", "3", pattern);
  await execFileAsync(ffmpegPath, argsForFfmpeg, { maxBuffer: 20 * 1024 * 1024 });
  const files = (await readdir(framesDir))
    .filter((name) => name.toLowerCase().endsWith(".jpg"))
    .sort()
    .map((name, index) => ({
      index,
      time: seconds(index * sampleInterval),
      path: join(framesDir, name),
    }));
  return { framesDir, files };
};

const createContactSheets = async ({ frameFiles, outputDir, sampleInterval }) => {
  const sheetsDir = join(outputDir, "contact_sheets");
  await mkdir(sheetsDir, { recursive: true });
  const thumbW = 320;
  const thumbH = 180;
  const cols = 5;
  const rows = 4;
  const perSheet = cols * rows;
  const sheets = [];

  for (let sheetIndex = 0; sheetIndex * perSheet < frameFiles.length; sheetIndex += 1) {
    const chunk = frameFiles.slice(sheetIndex * perSheet, sheetIndex * perSheet + perSheet);
    const composites = [];
    for (let index = 0; index < chunk.length; index += 1) {
      const frame = chunk[index];
      const label = `${formatTime(frame.time)}  #${frame.index}`;
      const labelSvg = Buffer.from(`
        <svg width="${thumbW}" height="28" xmlns="http://www.w3.org/2000/svg">
          <rect x="0" y="0" width="${thumbW}" height="28" fill="rgba(0,0,0,0.72)"/>
          <text x="8" y="19" font-family="Arial, sans-serif" font-size="16" fill="#ffffff">${escapeXml(label)}</text>
        </svg>
      `);
      const thumb = await sharp(frame.path)
        .resize({ width: thumbW, height: thumbH, fit: "contain", background: "#111111" })
        .composite([{ input: labelSvg, top: thumbH - 28, left: 0 }])
        .jpeg({ quality: 88 })
        .toBuffer();
      composites.push({
        input: thumb,
        left: (index % cols) * thumbW,
        top: Math.floor(index / cols) * thumbH,
      });
    }
    const sheetPath = join(sheetsDir, `contact_sheet_${String(sheetIndex + 1).padStart(3, "0")}.jpg`);
    await sharp({
      create: {
        width: cols * thumbW,
        height: rows * thumbH,
        channels: 3,
        background: "#111111",
      },
    })
      .composite(composites)
      .jpeg({ quality: 90 })
      .toFile(sheetPath);
    sheets.push({
      path: sheetPath,
      first_time: chunk[0]?.time ?? 0,
      last_time: chunk[chunk.length - 1]?.time ?? 0,
      sample_interval: sampleInterval,
      frame_count: chunk.length,
    });
  }
  return sheets;
};

const writeMarkdownReport = async ({ file, videoPath, outputDir, probe, summary, scenes, sample, sheets, draftInfo, draftMatch }) => {
  const highRiskScenes = scenes.filter((scene) => scene.flags.length).slice(0, 80);
  const lines = [
    "# Exported Video Frame Analysis",
    "",
    `- Video: \`${videoPath}\``,
    `- Output: \`${outputDir}\``,
    `- Duration: ${seconds(probe.duration)}s`,
    `- Canvas: ${probe.width}x${probe.height}`,
    `- FPS: ${Number((probe.fps || 0).toFixed(3))}`,
    `- Audio present: ${summary.audio_present ? "yes" : "no"}`,
    `- Analyzed frames: ${summary.analyzed_frames}`,
    "",
    "## Summary",
    "",
    `- Average content area: ${summary.average_content_area}`,
    `- Average edge density: ${summary.average_edge_density}`,
    `- Static runs >= 2.5s: ${summary.static_runs.length}`,
    `- Blank runs >= 0.5s: ${summary.blank_runs.length}`,
    `- Crowded runs >= 1s: ${summary.crowded_runs.length}`,
    `- Margin-risk runs >= 1s: ${summary.margin_risk_runs.length}`,
    `- Repeated visual hashes: ${summary.repeated_hashes.length}`,
    "",
  ];

  if (draftInfo?.manifest_path) {
    lines.push(
      "## Draft Link",
      "",
      `- Manifest: \`${draftInfo.manifest_path}\``,
      `- Draft root: \`${draftInfo.draft_root}\``,
      `- Draft/video match: ${draftMatch.ok ? "ok" : "failed"} (${draftMatch.reason})`,
      `- Expected duration: ${draftMatch.expected_duration_seconds}s`,
      `- Actual duration: ${draftMatch.actual_duration_seconds}s`,
      `- Delta: ${draftMatch.delta_seconds}s`,
      "",
    );
  }

  lines.push("## Contact Sheets", "");
  for (const sheet of sheets.slice(0, 20)) {
    lines.push(`- \`${sheet.path}\` (${formatTime(sheet.first_time)} - ${formatTime(sheet.last_time)})`);
  }
  if (sheets.length > 20) lines.push(`- ... ${sheets.length - 20} more sheets`);
  lines.push("");

  lines.push("## Issue Windows", "");
  const addRuns = (title, runs) => {
    lines.push(`### ${title}`, "");
    if (!runs.length) {
      lines.push("- none", "");
      return;
    }
    for (const run of runs.slice(0, 40)) {
      lines.push(`- ${formatTime(run.start)} - ${formatTime(run.end)} (${run.duration}s)`);
    }
    if (runs.length > 40) lines.push(`- ... ${runs.length - 40} more`);
    lines.push("");
  };
  addRuns("Static", summary.static_runs);
  addRuns("Blank Or Empty", summary.blank_runs);
  addRuns("Possibly Crowded", summary.crowded_runs);
  addRuns("Margin Risk", summary.margin_risk_runs);

  lines.push("## Scene Flags", "");
  if (!highRiskScenes.length) {
    lines.push("- none", "");
  } else {
    for (const scene of highRiskScenes) {
      lines.push(
        `- ${scene.scene_id || `scene_${scene.index}`} ${formatTime(scene.start)}-${formatTime(scene.end)} `
        + `template=${scene.template_id || ""} flags=${scene.flags.join(", ")} text=${scene.text || ""}`,
      );
    }
    lines.push("");
  }

  lines.push("## Files", "");
  lines.push(`- JSON: \`${join(outputDir, "video_analysis.json")}\``);
  lines.push(`- Frame metrics: \`${join(outputDir, "frame_metrics.json")}\``);
  lines.push(`- Sample frames: \`${sample.framesDir}\``);
  lines.push("");

  await writeFile(file, `${lines.join("\n")}\n`, "utf8");
};

const main = async () => {
  const videoInput = readOption("video", firstPositional());
  if (!videoInput) throw new Error("Missing --video <mp4> or positional video path.");
  const videoPath = resolve(videoInput);
  if (!existsSync(videoPath)) throw new Error(`Video file not found: ${videoPath}`);

  const probe = await probeVideo(videoPath);
  if (!probe.width || !probe.height) throw new Error(`No video stream found: ${videoPath}`);

  const draftInfo = await resolveDraftManifest(readOption("draft", ""));
  const draftMatch = validateDraftVideoMatch({
    draftInfo,
    probe,
    toleranceSeconds: Math.max(0.1, Number(readOption("duration-tolerance", "1.5"))),
  });
  if (draftInfo.draft_root && !draftMatch.ok && !hasFlag("allow-draft-mismatch")) {
    throw new Error(
      `Exported video does not match draft duration: expected ${draftMatch.expected_duration_seconds}s, `
      + `actual ${draftMatch.actual_duration_seconds}s, delta ${draftMatch.delta_seconds}s. `
      + "Pass --allow-draft-mismatch only for smoke tests.",
    );
  }
  const outputDir = resolve(
    readOption(
      "output",
      join(appRoot, "workbench_trials", "video_analysis", `${safeFilePart(basename(videoPath, extname(videoPath)))}_${stamp()}`),
    ),
  );
  await mkdir(outputDir, { recursive: true });

  const everyFrame = hasFlag("every-frame");
  const analysisFps = Number(readOption("fps", "6"));
  const limitSeconds = Number(readOption("limit-seconds", "0"));
  const sampleInterval = Math.max(0.25, Number(readOption("sample-interval", "2")));
  const sampleWidth = Math.max(160, Number(readOption("sample-width", "640")));

  const frameAnalysis = await runFrameAnalysis({
    videoPath,
    probe,
    analysisFps,
    everyFrame,
    limitSeconds,
  });
  const summary = issueSummary({
    frames: frameAnalysis.frames,
    effectiveFps: frameAnalysis.effective_fps,
    probe: {
      ...probe,
      duration: limitSeconds > 0 ? Math.min(probe.duration, limitSeconds) : probe.duration,
    },
  });
  const scenes = summarizeScenes({ frames: frameAnalysis.frames, manifest: draftInfo.manifest });
  const sample = await extractSampleFrames({ videoPath, outputDir, sampleInterval, sampleWidth, limitSeconds });
  const sheets = await createContactSheets({ frameFiles: sample.files, outputDir, sampleInterval });

  const frameMetricsPath = join(outputDir, "frame_metrics.json");
  const analysisPath = join(outputDir, "video_analysis.json");
  const markdownPath = join(outputDir, "video_analysis.md");

  await writeJson(frameMetricsPath, {
    video_path: videoPath,
    probe,
    frame_analysis: {
      analysis_width: frameAnalysis.analysis_width,
      analysis_height: frameAnalysis.analysis_height,
      effective_fps: frameAnalysis.effective_fps,
      every_frame: frameAnalysis.every_frame,
    },
    frames: frameAnalysis.frames,
  });

  const analysis = {
    ok: true,
    generated_at: new Date().toISOString(),
    video_path: videoPath,
    output_dir: outputDir,
    probe,
    draft: draftInfo,
    draft_video_match: draftMatch,
    analysis_settings: {
      every_frame: everyFrame,
      analysis_fps: everyFrame ? "source" : analysisFps,
      effective_fps: frameAnalysis.effective_fps,
      limit_seconds: limitSeconds,
      sample_interval: sampleInterval,
      sample_width: sampleWidth,
    },
    summary,
    scene_summaries: scenes,
    sample_frames: sample.files,
    contact_sheets: sheets,
    files: {
      frame_metrics: frameMetricsPath,
      report: markdownPath,
      analysis: analysisPath,
    },
  };

  await writeJson(analysisPath, analysis);
  await writeMarkdownReport({
    file: markdownPath,
    videoPath,
    outputDir,
    probe,
    summary,
    scenes,
    sample,
    sheets,
    draftInfo,
    draftMatch,
  });

  console.log(JSON.stringify({
    ok: true,
    video_path: videoPath,
    output_dir: outputDir,
    duration_seconds: seconds(probe.duration),
    draft_video_match: draftMatch,
    analyzed_frames: frameAnalysis.frames.length,
    audio_present: summary.audio_present,
    static_runs: summary.static_runs.length,
    blank_runs: summary.blank_runs.length,
    crowded_runs: summary.crowded_runs.length,
    margin_risk_runs: summary.margin_risk_runs.length,
    report: markdownPath,
    analysis: analysisPath,
    first_contact_sheet: sheets[0]?.path || "",
  }, null, 2));
};

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
