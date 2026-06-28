import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import sharp from "sharp";

const DEFAULT_OUTPUT_PATH = resolve("jianying_template_visual_atlas.json");
const DEFAULT_REPORT_PATH = resolve(
  "..",
  "docs",
  "libraries",
  `模板逐帧视觉图谱_${new Date().toISOString().slice(0, 10)}.md`,
);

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
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
};

const writeText = async (file, text) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, "utf8");
};

const writeJson = async (file, data) => writeText(file, `${JSON.stringify(data, null, 2)}\n`);

const round = (value, digits = 3) => Number(Number(value || 0).toFixed(digits));

const average = (items, key) => {
  const values = items.map((item) => Number(item[key] || 0)).filter(Number.isFinite);
  if (!values.length) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
};

const maxValue = (items, key) => {
  const values = items.map((item) => Number(item[key] || 0)).filter(Number.isFinite);
  return values.length ? Math.max(...values) : 0;
};

const compact = (items) => [...new Set(items.filter(Boolean))];

const escapeXml = (value) =>
  String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const formatTime = (value) => {
  const total = Math.max(0, Number(value || 0));
  const minutes = Math.floor(total / 60);
  const secs = Math.floor(total % 60);
  const tenths = Math.floor((total - Math.floor(total)) * 10);
  return `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${tenths}`;
};

const sceneStart = (scene = {}) => Number(scene.target_start_seconds ?? scene.start ?? scene.planner_start_seconds ?? 0);
const sceneDuration = (scene = {}) => Number(scene.target_duration_seconds ?? scene.duration ?? scene.planner_duration_seconds ?? 0);
const sceneEnd = (scene = {}) => sceneStart(scene) + Math.max(0, sceneDuration(scene));

const framesForScene = (frames, scene) => {
  const start = sceneStart(scene);
  const end = sceneEnd(scene);
  return frames.filter((frame) => Number(frame.time) >= start && Number(frame.time) < end);
};

const bboxAverage = (frames) => {
  const boxes = frames.map((frame) => frame.bbox).filter(Boolean);
  if (!boxes.length) return { x: 0, y: 0, width: 0, height: 0, center_x: 0, center_y: 0 };
  const x = average(boxes, "x");
  const y = average(boxes, "y");
  const width = average(boxes, "width");
  const height = average(boxes, "height");
  return {
    x: round(x, 4),
    y: round(y, 4),
    width: round(width, 4),
    height: round(height, 4),
    center_x: round(x + width / 2, 4),
    center_y: round(y + height / 2, 4),
  };
};

const visualWeightLabel = (area) => {
  if (area >= 0.08) return "strong";
  if (area >= 0.035) return "medium";
  if (area >= 0.018) return "light";
  return "weak";
};

const positionLabel = (bbox) => {
  if (!bbox?.width || !bbox?.height) return "unknown";
  const horizontal = bbox.center_x < 0.38 ? "left" : bbox.center_x > 0.62 ? "right" : "center";
  const vertical = bbox.center_y < 0.38 ? "top" : bbox.center_y > 0.62 ? "bottom" : "middle";
  return `${vertical}_${horizontal}`;
};

const activeWindow = ({ frames, scene }) => {
  if (!frames.length) return { start: 0, end: 0, duration: 0, best_time: 0 };
  const start = sceneStart(scene);
  const maxArea = maxValue(frames, "content_area");
  const threshold = Math.max(0.006, maxArea * 0.35);
  const active = frames.filter((frame) => Number(frame.content_area || 0) >= threshold);
  const best = frames.reduce((winner, frame) => (Number(frame.content_area || 0) > Number(winner.content_area || 0) ? frame : winner), frames[0]);
  if (!active.length) {
    return {
      start: 0,
      end: round(sceneDuration(scene)),
      duration: round(sceneDuration(scene)),
      best_time: round(Number(best.time || start) - start),
    };
  }
  const first = Number(active[0].time || start) - start;
  const last = Number(active.at(-1).time || start) - start;
  return {
    start: round(Math.max(0, first)),
    end: round(Math.max(0, last)),
    duration: round(Math.max(0, last - first)),
    best_time: round(Number(best.time || start) - start),
  };
};

const classifyMotion = ({ frames, duration }) => {
  const diffs = frames.slice(1).map((frame) => Number(frame.diff_mean || 0));
  const mean = diffs.length ? diffs.reduce((sum, value) => sum + value, 0) / diffs.length : 0;
  const high = diffs.filter((value) => value >= 5).length;
  if (duration <= 1.6 && high >= 1) return "short_motion";
  if (mean >= 4 || high >= Math.max(2, diffs.length * 0.25)) return "active_motion";
  if (mean >= 1.8) return "light_motion";
  return "mostly_static";
};

const riskTagsFor = ({ frames, scene, metrics, bbox }) => {
  const tags = [];
  const duration = sceneDuration(scene);
  if (metrics.mean_content_area < 0.01) tags.push("too_empty");
  if (metrics.mean_content_area < 0.018) tags.push("weak_visual_weight");
  if (frames.some((frame) => frame.flags?.blank)) tags.push("blank_frame_seen");
  if (frames.some((frame) => frame.flags?.margin_risk)) tags.push("margin_risk");
  if (metrics.mean_diff < 1.8 && duration > 2.5) tags.push("long_static_hold");
  if (duration > 4.5 && metrics.mean_diff < 2.2) tags.push("duration_too_long_for_motion");
  if (bbox.center_x < 0.14 || bbox.center_x > 0.86 || bbox.center_y < 0.14 || bbox.center_y > 0.86) tags.push("edge_weighted_composition");
  return compact(tags);
};

const recommendedPolicy = ({ scene, metrics, risks, motion }) => {
  const sourceDuration = sceneDuration(scene);
  let maxAutoHold = sourceDuration;
  if (risks.includes("too_empty") || risks.includes("weak_visual_weight")) maxAutoHold = Math.min(maxAutoHold, 2.2);
  else if (motion === "mostly_static") maxAutoHold = Math.min(maxAutoHold + 0.6, 3.5);
  else maxAutoHold = Math.min(maxAutoHold + 1.2, 4.5);

  const useLevel = risks.includes("too_empty") || risks.includes("margin_risk")
    ? "limited"
    : metrics.visual_weight === "weak"
      ? "support_only"
      : "candidate";

  return {
    use_level: useLevel,
    max_auto_hold_seconds: round(Math.max(0.8, maxAutoHold)),
    needs_manual_review: risks.includes("margin_risk") || risks.includes("blank_frame_seen"),
    planner_notes: compact([
      risks.includes("too_empty") ? "avoid_as_main_screen_until_remade_or_retested" : "",
      risks.includes("long_static_hold") ? "use_as_short_motion_card_not_long_hold" : "",
      metrics.visual_weight === "strong" ? "can_support_main_visual_when_text_capacity_matches" : "",
    ]),
  };
};

const pickFrames = (frames, maxCount = 8) => {
  if (frames.length <= maxCount) return frames;
  const selected = [];
  for (let i = 0; i < maxCount; i += 1) {
    const index = Math.round((i / Math.max(1, maxCount - 1)) * (frames.length - 1));
    selected.push(frames[index]);
  }
  return compact(selected);
};

const createTemplateSheet = async ({ scene, sampleFrames, outFile }) => {
  const selected = pickFrames(sampleFrames, 8).filter((frame) => frame?.path && existsSync(frame.path));
  if (!selected.length) return "";
  const thumbW = 320;
  const thumbH = 180;
  const labelH = 32;
  const cols = Math.min(4, selected.length);
  const rows = Math.ceil(selected.length / cols);
  const start = sceneStart(scene);
  const composites = [];
  for (const [index, frame] of selected.entries()) {
    const rel = Number(frame.time || 0) - start;
    const label = `${scene.template_id || ""}  +${round(rel, 2)}s`;
    const labelSvg = Buffer.from(`
      <svg width="${thumbW}" height="${labelH}" xmlns="http://www.w3.org/2000/svg">
        <rect x="0" y="0" width="${thumbW}" height="${labelH}" fill="rgba(0,0,0,0.76)"/>
        <text x="8" y="22" font-family="Arial, sans-serif" font-size="17" fill="#ffffff">${escapeXml(label)}</text>
      </svg>
    `);
    const thumb = await sharp(frame.path)
      .resize({ width: thumbW, height: thumbH, fit: "contain", background: "#111111" })
      .composite([{ input: labelSvg, top: thumbH - labelH, left: 0 }])
      .jpeg({ quality: 88 })
      .toBuffer();
    composites.push({
      input: thumb,
      left: (index % cols) * thumbW,
      top: Math.floor(index / cols) * thumbH,
    });
  }
  await mkdir(dirname(outFile), { recursive: true });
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
    .toFile(outFile);
  return outFile;
};

const buildRows = async ({ analysis, frameMetrics, outputDir }) => {
  const manifestScenes = analysis.draft?.manifest?.scenes || [];
  const metricFrames = frameMetrics.frames || [];
  const sampleFrames = analysis.sample_frames || [];
  const sheetsDir = join(outputDir, "template_contact_sheets");
  const rows = [];
  for (const scene of manifestScenes) {
    const frames = framesForScene(metricFrames, scene);
    const samples = framesForScene(sampleFrames, scene);
    const bbox = bboxAverage(frames.filter((frame) => Number(frame.content_area || 0) > 0.004));
    const metrics = {
      sampled_metric_frames: frames.length,
      sampled_contact_frames: samples.length,
      mean_content_area: round(average(frames, "content_area"), 4),
      max_content_area: round(maxValue(frames, "content_area"), 4),
      mean_edge_density: round(average(frames, "edge_density"), 4),
      mean_diff: round(average(frames.slice(1), "diff_mean"), 3),
      visual_weight: visualWeightLabel(average(frames, "content_area")),
      composition_position: positionLabel(bbox),
    };
    const active = activeWindow({ frames, scene });
    const motion = classifyMotion({ frames, duration: sceneDuration(scene) });
    const risks = riskTagsFor({ frames, scene, metrics, bbox });
    const policy = recommendedPolicy({ scene, metrics, risks, motion });
    const sheetPath = await createTemplateSheet({
      scene,
      sampleFrames: samples,
      outFile: join(sheetsDir, `${scene.template_id || scene.scene_id || `scene_${scene.index}`}.jpg`),
    });
    rows.push({
      template_id: scene.template_id || "",
      template_name: scene.template_name || "",
      scene_id: scene.scene_id || "",
      visual_structure: scene.visual_structure || "",
      category: scene.category || "",
      stability_grade: scene.stability_grade || "",
      start_seconds: round(sceneStart(scene)),
      duration_seconds: round(sceneDuration(scene)),
      source_duration_seconds: round(Number(scene.source_duration_seconds || sceneDuration(scene))),
      original_text: scene.screen_text || "",
      metrics,
      bbox,
      active_window_seconds: active,
      motion_profile: motion,
      risk_tags: risks,
      recommended_policy: policy,
      contact_sheet: sheetPath,
    });
  }
  return rows;
};

const reportMarkdown = ({ atlas, outputJson }) => {
  const lines = [
    "# Jianying Template Frame Visual Atlas",
    "",
    `- Analysis: \`${atlas.inputs.analysis_path}\``,
    `- Video: \`${atlas.inputs.video_path}\``,
    `- JSON: \`${outputJson}\``,
    `- Templates: ${atlas.summary.template_count}`,
    `- Needs manual review: ${atlas.summary.manual_review_count}`,
    "",
    "## Summary",
    "",
    `- Strong visual weight: ${atlas.summary.visual_weight_counts.strong || 0}`,
    `- Medium visual weight: ${atlas.summary.visual_weight_counts.medium || 0}`,
    `- Light visual weight: ${atlas.summary.visual_weight_counts.light || 0}`,
    `- Weak visual weight: ${atlas.summary.visual_weight_counts.weak || 0}`,
    "",
    "## Template Atlas",
    "",
    "| Template | Duration | Weight | Position | Motion | Active Window | Risk Tags | Max Auto Hold | Contact Sheet |",
    "| --- | ---: | --- | --- | --- | --- | --- | ---: | --- |",
  ];
  for (const row of atlas.templates) {
    const sheet = row.contact_sheet
      ? relative(dirname(atlas.inputs.report_path), row.contact_sheet).replace(/\\/g, "/")
      : "";
    lines.push(
      `| ${row.template_id} ${row.template_name || ""} | ${row.duration_seconds}s | ${row.metrics.visual_weight} | ${row.metrics.composition_position} | ${row.motion_profile} | ${row.active_window_seconds.start}-${row.active_window_seconds.end}s | ${row.risk_tags.join("<br>") || ""} | ${row.recommended_policy.max_auto_hold_seconds}s | ${sheet ? `[sheet](${sheet})` : ""} |`,
    );
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
};

const countBy = (items, fn) => {
  const counts = {};
  for (const item of items) {
    const key = fn(item);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
};

const main = async () => {
  const analysisPath = resolve(firstPositional() || readOption("analysis", ""));
  if (!analysisPath || !existsSync(analysisPath)) throw new Error("Pass --analysis <video_analysis.json>");
  const analysis = await readJson(analysisPath, null);
  if (!analysis?.ok) throw new Error(`Invalid video analysis: ${analysisPath}`);
  const frameMetricsPath = resolve(analysis.files?.frame_metrics || join(dirname(analysisPath), "frame_metrics.json"));
  const frameMetrics = await readJson(frameMetricsPath, null);
  if (!frameMetrics?.frames?.length) throw new Error(`Invalid frame metrics: ${frameMetricsPath}`);

  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT_PATH));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT_PATH));
  const outputDir = dirname(analysisPath);
  const templates = await buildRows({ analysis, frameMetrics, outputDir });
  const atlas = {
    ok: true,
    generated_at: new Date().toISOString(),
    inputs: {
      analysis_path: analysisPath,
      video_path: analysis.video_path || "",
      frame_metrics_path: frameMetricsPath,
      output_dir: outputDir,
      report_path: reportPath,
    },
    summary: {
      template_count: templates.length,
      manual_review_count: templates.filter((row) => row.recommended_policy.needs_manual_review).length,
      visual_weight_counts: countBy(templates, (row) => row.metrics.visual_weight),
      motion_counts: countBy(templates, (row) => row.motion_profile),
      risk_tag_counts: templates.reduce((counts, row) => {
        for (const tag of row.risk_tags) counts[tag] = (counts[tag] || 0) + 1;
        return counts;
      }, {}),
    },
    templates,
  };

  await writeJson(outputPath, atlas);
  await writeText(reportPath, reportMarkdown({ atlas, outputJson: outputPath }));
  console.log(JSON.stringify({
    ok: true,
    output: outputPath,
    report: reportPath,
    template_count: atlas.summary.template_count,
    manual_review_count: atlas.summary.manual_review_count,
    sheets_dir: join(outputDir, "template_contact_sheets"),
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
