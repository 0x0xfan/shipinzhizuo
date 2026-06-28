import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";

const DEFAULT_CALIBRATION_MANIFEST = resolve("jianying_template_slot_calibration_manifest.json");
const DEFAULT_BEHAVIOR_PATH = resolve("jianying_template_behavior_contracts.json");
const DEFAULT_OUTPUT_PATH = resolve("jianying_template_slot_visual_capabilities.json");
const DEFAULT_REPORT_PATH = resolve(
  "..",
  "docs",
  "libraries",
  `模板槽位视觉能力表_${new Date().toISOString().slice(0, 10)}.md`,
);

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

const countBy = (items, fn) => {
  const counts = {};
  for (const item of items) {
    const key = fn(item);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
};

const sceneStart = (scene = {}) => Number(scene.target_start_seconds ?? scene.start ?? scene.planner_start_seconds ?? 0);
const sceneDuration = (scene = {}) => Number(scene.target_duration_seconds ?? scene.duration ?? scene.planner_duration_seconds ?? 0);
const sceneEnd = (scene = {}) => sceneStart(scene) + Math.max(0, sceneDuration(scene));

const framesForRange = (frames, start, end) =>
  frames.filter((frame) => Number(frame.time) >= start - 0.001 && Number(frame.time) < end + 0.001);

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

const transformPositionLabel = (transform = {}) => {
  const x = Number(transform?.x || 0);
  const y = Number(transform?.y || 0);
  const horizontal = x < -0.25 ? "left" : x > 0.25 ? "right" : "center";
  const vertical = y > 0.25 ? "top" : y < -0.25 ? "bottom" : "middle";
  return `${vertical}_${horizontal}`;
};

const activeWindow = ({ frames, start, end }) => {
  if (!frames.length) return { start: 0, end: 0, duration: 0, best_time: 0 };
  const maxArea = maxValue(frames, "content_area");
  const threshold = Math.max(0.006, maxArea * 0.35);
  const active = frames.filter((frame) => Number(frame.content_area || 0) >= threshold);
  const best = frames.reduce((winner, frame) => (Number(frame.content_area || 0) > Number(winner.content_area || 0) ? frame : winner), frames[0]);
  if (!active.length) {
    return {
      start: 0,
      end: round(end - start),
      duration: round(end - start),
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

const timingGroupForSlot = (scene = {}, slotId = "") => {
  const groups = scene.slot_timing?.groups || [];
  return groups.find((group) => (group.slot_ids || []).includes(slotId)) || null;
};

const behaviorSlotMap = (behavior = {}) => {
  const map = new Map();
  for (const contract of behavior.contracts || []) {
    for (const slot of contract.text_slots || []) {
      map.set(`${contract.template_id}:${slot.slot_id}`, { contract, slot });
    }
  }
  return map;
};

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

const metricSummary = ({ frames, start, end }) => {
  const nonEmpty = frames.filter((frame) => Number(frame.content_area || 0) > 0.004);
  const bbox = bboxAverage(nonEmpty);
  const meanContent = average(frames, "content_area");
  const blankCount = frames.filter((frame) => frame.flags?.blank).length;
  const marginCount = frames.filter((frame) => frame.flags?.margin_risk).length;
  const highChangeCount = frames.filter((frame) => frame.flags?.high_change).length;
  return {
    sampled_frames: frames.length,
    mean_content_area: round(meanContent, 4),
    max_content_area: round(maxValue(frames, "content_area"), 4),
    mean_edge_density: round(average(frames, "edge_density"), 4),
    mean_diff: round(average(frames.slice(1), "diff_mean"), 3),
    visual_weight: visualWeightLabel(meanContent),
    blank_frame_ratio: frames.length ? round(blankCount / frames.length, 4) : 1,
    margin_risk_frame_ratio: frames.length ? round(marginCount / frames.length, 4) : 0,
    high_change_frame_ratio: frames.length ? round(highChangeCount / frames.length, 4) : 0,
    bbox,
    window_position: positionLabel(bbox),
    active_window_seconds: activeWindow({ frames, start, end }),
  };
};

const riskTagsForSlot = ({ slot, scene, metrics, timingGroup }) => {
  const tags = [];
  const duration = Number(slot.target_duration_seconds || 0);
  if (!metrics.sampled_frames) tags.push("no_sampled_frames");
  if (metrics.blank_frame_ratio > 0.25) tags.push("blank_or_exit_window");
  if (metrics.mean_content_area < 0.01) tags.push("too_empty_window");
  if (metrics.mean_content_area < 0.018) tags.push("weak_visual_weight");
  if (metrics.margin_risk_frame_ratio > 0.2) tags.push("margin_risk_window");
  if (duration > 2.5 && metrics.mean_diff < 1.8) tags.push("long_static_slot_window");
  if (duration < 0.45) tags.push("very_short_visible_window");
  if ((timingGroup?.slot_ids || []).length > 1) tags.push("simultaneous_slot_group");
  if (scene.slot_timing?.relationship === "mixed_simultaneous_and_staggered") tags.push("mixed_timing_template");
  tags.push("marker_not_ocr_verified");
  return compact(tags);
};

const suitabilityForSlot = ({ slot, behaviorSlot, metrics, risks }) => {
  const role = slot.contract_role || behaviorSlot?.slot.contract_role || "";
  const safeMax = Number(slot.safe_max_chars || behaviorSlot?.slot.safe_max_chars || 0);
  const weak = risks.includes("too_empty_window") || risks.includes("weak_visual_weight");
  const margin = risks.includes("margin_risk_window");
  const short = risks.includes("very_short_visible_window");
  const longStatic = risks.includes("long_static_slot_window");
  const base = {
    main_text: "avoid",
    support_text: "avoid",
    number_value: "avoid",
    decor_text: "candidate",
  };

  if (/main_bigtext/.test(role)) {
    base.main_text = weak || margin ? "manual_review" : "candidate";
    base.support_text = weak ? "manual_review" : "candidate";
  } else if (/support_text/.test(role)) {
    base.main_text = "avoid";
    base.support_text = weak || margin ? "manual_review" : "candidate";
  } else if (/number_value|number_label|number_unit|number_context/.test(role)) {
    base.number_value = weak || margin ? "manual_review" : "candidate";
    base.main_text = /number_value/.test(role) && !weak && !margin ? "candidate" : "avoid";
  } else if (/keyword_item/.test(role)) {
    base.main_text = safeMax >= 3 && !weak && !margin && !short ? "candidate" : "manual_review";
    base.support_text = weak || margin ? "manual_review" : "candidate";
  } else if (/ignore_or_auto_transliteration/.test(role)) {
    base.main_text = "avoid";
    base.support_text = "avoid";
    base.decor_text = "manual_review";
  }

  if (longStatic && base.main_text === "candidate") base.main_text = "short_hold_only";
  return base;
};

const adjustmentRulesForSlot = ({ slot, behaviorSlot, risks, timingGroup, metrics }) => {
  const role = slot.contract_role || behaviorSlot?.slot.contract_role || "";
  const rules = [];
  if (risks.includes("marker_not_ocr_verified")) rules.push("run_marker_ocr_or_manual_frame_check_before_position_claim");
  if (risks.includes("margin_risk_window")) rules.push("prefer_smaller_replacement_or_center_safe_variant");
  if (risks.includes("weak_visual_weight")) rules.push("avoid_as_main_text_unless_font_scale_is_increased_or_template_is_remade");
  if (risks.includes("blank_or_exit_window")) rules.push("trim_to_active_window_or_avoid_holding_past_exit_animation");
  if (risks.includes("long_static_slot_window")) rules.push("limit_hold_duration_or_split_scene_before_draft_generation");
  if ((timingGroup?.slot_ids || []).length > 1) rules.push("preserve_parallel_timing_for_this_slot_group");
  if (slot.source_timerange || behaviorSlot?.slot.source_timerange) rules.push("scale_source_start_and_duration_proportionally_when_adapting_voice_time");
  if (/ignore_or_auto_transliteration/.test(role)) rules.push("do_not_put_chinese_main_meaning_in_english_or_code_slot");
  if (metrics.sampled_frames === 0) rules.push("manual_review_required_no_visual_samples");
  return compact(rules);
};

const buildRows = ({ analysis, frameMetrics, calibration, behavior }) => {
  const scenes = manifestScenes(calibration);
  const sceneById = new Map(scenes.map((scene) => [scene.scene_id, scene]));
  const changeRows = manifestChanges(calibration);
  const behaviorSlots = behaviorSlotMap(behavior);
  const frames = frameMetrics.frames || [];
  const rows = [];

  for (const change of changeRows) {
    const scene = sceneById.get(change.scene_id) || {};
    const slotKey = `${change.template_id}:${change.slot_id}`;
    const behaviorSlot = behaviorSlots.get(slotKey);
    const start = Number(change.target_start_seconds ?? sceneStart(scene));
    const end = Number(change.target_end_seconds ?? (start + Number(change.target_duration_seconds || sceneDuration(scene))));
    const slotFrames = framesForRange(frames, start, end);
    const metrics = metricSummary({ frames: slotFrames, start, end });
    const timingGroup = timingGroupForSlot(scene, change.slot_id);
    const enrichedSlot = {
      ...change,
      contract_role: change.contract_role || behaviorSlot?.slot.contract_role || "",
      safe_max_chars: change.safe_max_chars || behaviorSlot?.slot.safe_max_chars || 0,
      source_timerange: change.source_timerange || behaviorSlot?.slot.source_timerange || null,
      transform: change.transform || behaviorSlot?.slot.transform || null,
      scale: change.scale ?? behaviorSlot?.slot.scale ?? null,
    };
    const risks = riskTagsForSlot({ slot: enrichedSlot, scene, metrics, timingGroup });
    const suitability = suitabilityForSlot({ slot: enrichedSlot, behaviorSlot, metrics, risks });
    rows.push({
      template_id: change.template_id || "",
      template_name: scene.template_name || behaviorSlot?.contract.template_name || "",
      scene_id: change.scene_id || "",
      slot_id: change.slot_id || "",
      marker: change.marker || "",
      original_text: change.original_text || behaviorSlot?.slot.original_text || "",
      role: enrichedSlot.contract_role,
      safe_max_chars: enrichedSlot.safe_max_chars,
      timing: {
        scene_start_seconds: round(sceneStart(scene)),
        scene_duration_seconds: round(sceneDuration(scene)),
        slot_start_seconds: round(start),
        slot_end_seconds: round(end),
        slot_duration_seconds: round(end - start),
        source_timerange: enrichedSlot.source_timerange,
        source_timing_group: timingGroup,
        relationship: scene.slot_timing?.relationship || "",
      },
      json_geometry: {
        transform: enrichedSlot.transform,
        transform_position: transformPositionLabel(enrichedSlot.transform),
        scale: enrichedSlot.scale,
      },
      visual_window_metrics: metrics,
      risk_tags: risks,
      suitability,
      adjustment_rules: adjustmentRulesForSlot({ slot: enrichedSlot, behaviorSlot, risks, timingGroup, metrics }),
      evidence: {
        analysis_path: analysis.inputs?.analysis_path || analysis.files?.analysis || "",
        video_path: analysis.video_path || "",
        evidence_level: analysis.evidence_status || "exported_frame_window_metrics_without_marker_ocr",
        note: risks.includes("marker_not_ocr_verified")
          ? "Position and size are inferred from the slot time window plus JSON geometry; marker-level OCR/localization is still required before claiming exact per-glyph visual bbox."
          : "",
      },
    });
  }
  return rows;
};

const reportMarkdown = ({ capability, outputPath }) => {
  const rel = (file) => file ? relative(dirname(capability.inputs.report_path), file).replace(/\\/g, "/") : "";
  const lines = [
    "# 模板槽位视觉能力表",
    "",
    `- Analysis: \`${capability.inputs.analysis_path}\``,
    `- Calibration manifest: \`${capability.inputs.calibration_manifest_path}\``,
    `- JSON: \`${outputPath}\``,
    `- Evidence status: \`${capability.evidence_status}\``,
    `- Slots: ${capability.summary.slot_count}`,
    `- Manual review slots: ${capability.summary.manual_review_count}`,
    "",
    "## Summary",
    "",
    `- Strong: ${capability.summary.visual_weight_counts.strong || 0}`,
    `- Medium: ${capability.summary.visual_weight_counts.medium || 0}`,
    `- Light: ${capability.summary.visual_weight_counts.light || 0}`,
    `- Weak: ${capability.summary.visual_weight_counts.weak || 0}`,
    "",
    "## Risk Counts",
    "",
  ];
  for (const [tag, count] of Object.entries(capability.summary.risk_tag_counts)) {
    lines.push(`- ${tag}: ${count}`);
  }
  lines.push("");
  lines.push("## Slot Rows");
  lines.push("");
  lines.push("| Template | Slot | Role | Marker | Timing | Weight | Window Pos | JSON Pos | Risks | Main | Support | Number | Rules |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const row of capability.slots) {
    const timing = `${row.timing.slot_start_seconds}-${row.timing.slot_end_seconds}s`;
    lines.push(
      `| ${row.template_id} | ${row.slot_id} | ${row.role || ""} | ${row.marker || ""} | ${timing} | ${row.visual_window_metrics.visual_weight} | ${row.visual_window_metrics.window_position} | ${row.json_geometry.transform_position} | ${row.risk_tags.join("<br>") || ""} | ${row.suitability.main_text} | ${row.suitability.support_text} | ${row.suitability.number_value} | ${row.adjustment_rules.join("<br>") || ""} |`,
    );
  }
  lines.push("");
  if (capability.evidence_status !== "verified_same_calibration_export") {
    lines.push("## Boundary");
    lines.push("");
    lines.push("This report is not the final calibration visual verdict because the analysis video does not match the calibration draft. Use it only to validate the script logic and table shape.");
    lines.push("");
  }
  if (capability.inputs.video_path) {
    lines.push(`Video: \`${rel(capability.inputs.video_path) || capability.inputs.video_path}\``);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const analysisPath = resolve(readOption("analysis", "") || firstPositional());
  if (!analysisPath || !existsSync(analysisPath)) throw new Error("Pass --analysis <video_analysis.json>");
  const calibrationManifestPath = resolve(readOption("calibration-manifest", DEFAULT_CALIBRATION_MANIFEST));
  if (!existsSync(calibrationManifestPath)) throw new Error(`Calibration manifest not found: ${calibrationManifestPath}`);
  const behaviorPath = resolve(readOption("behavior", DEFAULT_BEHAVIOR_PATH));
  if (!existsSync(behaviorPath)) throw new Error(`Behavior contracts not found: ${behaviorPath}`);

  const analysis = await readJson(analysisPath, null);
  if (!analysis?.ok) throw new Error(`Invalid video analysis: ${analysisPath}`);
  const frameMetricsPath = resolve(analysis.files?.frame_metrics || `${dirname(analysisPath)}\\frame_metrics.json`);
  const frameMetrics = await readJson(frameMetricsPath, null);
  if (!frameMetrics?.frames?.length) throw new Error(`Invalid frame metrics: ${frameMetricsPath}`);
  let calibration = await readJson(calibrationManifestPath, null);
  if (!manifestScenes(calibration).length && calibration?.manifest_path && existsSync(calibration.manifest_path)) {
    const linkedManifest = await readJson(calibration.manifest_path, {});
    calibration = {
      ...linkedManifest,
      ...calibration,
      scenes: manifestScenes(linkedManifest),
      changes: manifestChanges(calibration).length ? manifestChanges(calibration) : manifestChanges(linkedManifest),
      slot_calibration: {
        ...(linkedManifest.slot_calibration || {}),
        ...(calibration.slot_calibration || {}),
      },
    };
  }
  const behavior = await readJson(behaviorPath, null);
  if (!manifestChanges(calibration).length) throw new Error(`Calibration manifest has no slot changes: ${calibrationManifestPath}`);

  const calibrationDraftName = draftNameOf(calibration);
  const analysisDraftName = analysis.draft?.manifest?.draft_name || "";
  const draftMatches = Boolean(calibrationDraftName && analysisDraftName && calibrationDraftName === analysisDraftName);
  if (!draftMatches && !hasFlag("allow-draft-mismatch")) {
    throw new Error(`Analysis draft (${analysisDraftName || "unknown"}) does not match calibration draft (${calibrationDraftName || "unknown"}). Pass --allow-draft-mismatch only for proxy/debug runs.`);
  }

  const evidenceStatus = draftMatches ? "verified_same_calibration_export" : "proxy_analysis_not_final_visual_evidence";
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT_PATH));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT_PATH));
  const slots = buildRows({
    analysis: {
      ...analysis,
      evidence_status: evidenceStatus,
      inputs: { analysis_path: analysisPath },
    },
    frameMetrics,
    calibration,
    behavior,
  });
  const capability = {
    ok: true,
    generated_at: new Date().toISOString(),
    evidence_status: evidenceStatus,
    inputs: {
      analysis_path: analysisPath,
      video_path: analysis.video_path || "",
      frame_metrics_path: frameMetricsPath,
      calibration_manifest_path: calibrationManifestPath,
      behavior_path: behaviorPath,
      report_path: reportPath,
      output_path: outputPath,
      calibration_draft_name: calibrationDraftName,
      analysis_draft_name: analysisDraftName,
      draft_matches: draftMatches,
    },
    summary: {
      slot_count: slots.length,
      manual_review_count: slots.filter((row) => row.risk_tags.some((tag) => /manual|weak|margin|blank|ocr|no_sample/.test(tag))).length,
      visual_weight_counts: countBy(slots, (row) => row.visual_window_metrics.visual_weight),
      relationship_counts: countBy(slots, (row) => row.timing.relationship || "unknown"),
      role_counts: countBy(slots, (row) => row.role || "unknown"),
      risk_tag_counts: slots.reduce((counts, row) => {
        for (const tag of row.risk_tags) counts[tag] = (counts[tag] || 0) + 1;
        return counts;
      }, {}),
      suitability_counts: {
        main_text: countBy(slots, (row) => row.suitability.main_text),
        support_text: countBy(slots, (row) => row.suitability.support_text),
        number_value: countBy(slots, (row) => row.suitability.number_value),
        decor_text: countBy(slots, (row) => row.suitability.decor_text),
      },
    },
    slots,
  };

  await writeJson(outputPath, capability);
  await writeText(reportPath, reportMarkdown({ capability, outputPath }));
  console.log(JSON.stringify({
    ok: true,
    evidence_status: capability.evidence_status,
    output: outputPath,
    report: reportPath,
    slot_count: capability.summary.slot_count,
    manual_review_count: capability.summary.manual_review_count,
    visual_weight_counts: capability.summary.visual_weight_counts,
    risk_tag_counts: capability.summary.risk_tag_counts,
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
