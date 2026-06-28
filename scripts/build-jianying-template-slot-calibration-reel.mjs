import { existsSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const DEFAULT_DRAFT_ROOT = "F:\\剪映数据\\草稿\\JianyingPro Drafts";
const DEFAULT_CATALOG_PATH = resolve("jianying_template_catalog.json");
const DEFAULT_BEHAVIOR_PATH = resolve("jianying_template_behavior_contracts.json");
const DEFAULT_REPLACEMENT_ATLAS_PATH = resolve("jianying_template_replacement_visual_atlas.json");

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
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
};

const writeJson = async (file, data) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
};

const stamp = () => {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
};

const seconds = (us) => Number((Number(us || 0) / 1_000_000).toFixed(3));

const visibleText = (value) => String(value || "").replace(/\s/g, "");

const visibleChars = (value) => [...visibleText(value)].length;

const parseTextPayload = (material = {}) => {
  const fallback = material.base_content || material.text || material.content || "";
  try {
    const parsed = JSON.parse(material.content || "{}");
    return {
      parsed,
      text: String(parsed.text ?? fallback ?? ""),
      isJson: true,
    };
  } catch {
    return {
      parsed: null,
      text: String(fallback ?? ""),
      isJson: false,
    };
  }
};

const resizeStyleRanges = (styles = [], oldText = "", newText = "") => {
  if (!Array.isArray(styles) || styles.length === 0) return styles;
  const oldLength = Math.max(1, String(oldText || "").length);
  const newLength = Math.max(0, String(newText || "").length);
  if (newLength === 0) return styles.map((style) => ({ ...style, range: [0, 0] }));

  const sorted = styles
    .map((style, index) => ({ style, index }))
    .sort((a, b) => {
      const aStart = Array.isArray(a.style.range) ? Number(a.style.range[0] || 0) : a.index;
      const bStart = Array.isArray(b.style.range) ? Number(b.style.range[0] || 0) : b.index;
      return aStart - bStart;
    });

  let cursor = 0;
  const resized = sorted.map(({ style, index }, sortedIndex) => {
    const range = Array.isArray(style.range) ? style.range : [0, oldLength];
    const sourceLength = Math.max(0, Number(range[1] || 0) - Number(range[0] || 0));
    const remainingStyles = sorted.length - sortedIndex;
    const remainingChars = newLength - cursor;
    let nextLength = sortedIndex === sorted.length - 1
      ? remainingChars
      : Math.round((sourceLength / oldLength) * newLength);
    if (newLength >= sorted.length) {
      nextLength = Math.max(1, Math.min(nextLength, remainingChars - (remainingStyles - 1)));
    } else {
      nextLength = Math.max(0, Math.min(nextLength, remainingChars));
    }
    const start = cursor;
    const end = Math.min(newLength, start + nextLength);
    cursor = end;
    return { index, style: { ...style, range: [start, end] } };
  });

  return resized.sort((a, b) => a.index - b.index).map((item) => item.style);
};

const updateWords = (words, replacement, durationUs = 0) => {
  if (!words || typeof words !== "object") return words;
  const clean = visibleText(replacement);
  return {
    ...words,
    text: clean ? [clean] : [],
    start_time: clean ? [0] : [],
    end_time: clean ? [Math.max(1, Math.round(Number(durationUs || 0) / 1000))] : [],
  };
};

const replaceTextMaterial = (material, replacement, durationUs = 0) => {
  const payload = parseTextPayload(material);
  const original = payload.text;
  if (payload.isJson) {
    const parsed = {
      ...payload.parsed,
      text: replacement,
    };
    if (Array.isArray(parsed.styles)) parsed.styles = resizeStyleRanges(parsed.styles, original, replacement);
    material.content = JSON.stringify(parsed);
  } else {
    material.content = replacement;
  }

  material.base_content = replacement;
  material.text = replacement;
  if ("recognize_text" in material) material.recognize_text = replacement;
  if ("translate_original_text" in material) material.translate_original_text = replacement;
  if ("ssml_content" in material) material.ssml_content = "";
  if ("current_words" in material) material.current_words = updateWords(material.current_words, replacement, durationUs);
  if ("words" in material) material.words = updateWords(material.words, replacement, durationUs);
  return { original, replacement };
};

const runVisualReelBuilder = async ({ draftName, outputRoot, catalogPath, includeUnsafe, only }) => {
  const commandArgs = [
    resolve("scripts", "build-jianying-template-visual-reel.mjs"),
    "--name",
    draftName,
    "--output-root",
    outputRoot,
    "--catalog",
    catalogPath,
  ];
  if (includeUnsafe) commandArgs.push("--include-unsafe");
  if (only) commandArgs.push("--only", only);
  const { stdout, stderr } = await execFileAsync(process.execPath, commandArgs, {
    cwd: resolve("."),
    maxBuffer: 20 * 1024 * 1024,
  });
  if (stderr.trim()) process.stderr.write(stderr);
  const jsonStart = stdout.indexOf("{");
  if (jsonStart < 0) throw new Error(`Visual reel builder did not return JSON: ${stdout}`);
  return JSON.parse(stdout.slice(jsonStart));
};

const materialArrays = (draft = {}) =>
  Object.fromEntries(Object.entries(draft.materials || {}).filter(([, value]) => Array.isArray(value)));

const collectMaterialIds = (draft = {}, ids = new Set()) => {
  for (const list of Object.values(materialArrays(draft))) {
    for (const material of list) {
      if (material?.id) ids.add(material.id);
      if (material?.draft && typeof material.draft === "object") collectMaterialIds(material.draft, ids);
    }
  }
  return ids;
};

const collectSegmentRefs = (draft = {}, refs = []) => {
  for (const track of draft.tracks || []) {
    for (const segment of track.segments || []) {
      if (segment?.material_id) refs.push(segment.material_id);
      for (const ref of segment?.extra_material_refs || []) refs.push(ref);
      for (const ref of segment?.keyframe_refs || []) refs.push(ref);
    }
  }
  for (const nested of draft.materials?.drafts || []) {
    if (nested?.draft && typeof nested.draft === "object") collectSegmentRefs(nested.draft, refs);
  }
  return refs;
};

const collectSegments = (draft = {}) => {
  const segments = [];
  for (const track of draft.tracks || []) {
    for (const segment of track.segments || []) segments.push({ track, segment });
  }
  return segments;
};

const segmentStartUs = (segment = {}) => Number(segment.target_timerange?.start || 0);

const segmentEndUs = (segment = {}) => segmentStartUs(segment) + Number(segment.target_timerange?.duration || 0);

const countTracksByType = (draft = {}) => {
  const counts = {};
  for (const track of draft.tracks || []) {
    const key = track.type || "unknown";
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
};

const validateDraft = ({ draft, expectedDurationUs, changes }) => {
  const materialIds = collectMaterialIds(draft);
  const refs = collectSegmentRefs(draft);
  const missingRefs = refs.filter((id) => id && !materialIds.has(id));
  const segments = collectSegments(draft);
  const maxEnd = Math.max(0, ...segments.map(({ segment }) => segmentEndUs(segment)));
  const loops = segments
    .filter(({ segment }) => segment.is_loop === true || segment.loop === true)
    .map(({ track, segment }) => ({ track_type: track.type || "", segment_id: segment.id || "" }));
  const overCapacity = changes.filter((change) => Number(change.safe_max_chars || 0) > 0 && Number(change.marker_visible_chars || 0) > Number(change.safe_max_chars || 0));
  const missingSlotMatches = changes.filter((change) => !change.slot_id);
  return {
    ok: missingRefs.length === 0
      && loops.length === 0
      && overCapacity.length === 0
      && missingSlotMatches.length === 0
      && Math.abs(maxEnd - expectedDurationUs) <= 1_000,
    duration_us: draft.duration,
    expected_duration_us: expectedDurationUs,
    timeline_max_end_us: maxEnd,
    duration_seconds: seconds(draft.duration),
    track_count: (draft.tracks || []).length,
    track_count_by_type: countTracksByType(draft),
    calibration_slot_count: changes.length,
    over_capacity_count: overCapacity.length,
    unmatched_text_material_count: missingSlotMatches.length,
    missing_material_refs: [...new Set(missingRefs)],
    loops,
  };
};

const segmentInfoByMaterial = (draft = {}) => {
  const map = new Map();
  for (const track of draft.tracks || []) {
    for (const segment of track.segments || []) {
      if (!segment?.material_id) continue;
      map.set(segment.material_id, {
        track_type: track.type || "",
        segment_id: segment.id || "",
        start_us: segmentStartUs(segment),
        duration_us: Number(segment.target_timerange?.duration || segment.source_timerange?.duration || draft.duration || 0),
      });
    }
  }
  return map;
};

const sceneForSegment = (scenes = [], segmentInfo = {}) => {
  const startSeconds = seconds(segmentInfo.start_us);
  const candidates = scenes.filter((scene) => {
    const sceneStart = Number(scene.target_start_seconds ?? scene.start ?? 0);
    const sceneDuration = Number(scene.target_duration_seconds ?? scene.duration ?? 0);
    return startSeconds + 0.001 >= sceneStart && startSeconds < sceneStart + sceneDuration + 0.001;
  });
  return candidates
    .sort((a, b) => Number(b.target_start_seconds ?? b.start ?? 0) - Number(a.target_start_seconds ?? a.start ?? 0))[0] || null;
};

const contractById = (behavior = {}) =>
  new Map((behavior.contracts || []).map((item) => [item.template_id, item]));

const visualById = (atlas = {}) =>
  new Map((atlas.templates || []).map((item) => [item.template_id, item]));

const textSlotsForTemplate = (contract = {}) => contract.text_slots || [];

const slotKey = (sceneId, original) => `${sceneId || "unknown"}::${original}`;

const matchSlot = ({ contract, sceneId, original, counters }) => {
  const slots = textSlotsForTemplate(contract);
  const exact = slots.filter((slot) => String(slot.original_text || "") === String(original || ""));
  if (exact.length) {
    const key = slotKey(sceneId, original);
    const index = counters.get(key) || 0;
    counters.set(key, index + 1);
    return exact[Math.min(index, exact.length - 1)];
  }
  return slots.find((slot) => visibleChars(slot.original_text) === visibleChars(original)) || null;
};

const cjkMarkers = ["甲", "乙", "丙", "丁", "戊", "己", "庚", "辛", "壬", "癸", "子", "丑", "寅", "卯", "辰", "巳", "午", "未", "申", "酉", "戌", "亥"];

const chooseFit = (candidates, maxChars) => {
  const max = Math.max(1, Number(maxChars || 1));
  return candidates.find((item) => visibleChars(item) <= max) || visibleText(candidates.at(-1) || "X").slice(0, max) || "X";
};

const calibrationMarker = ({ templateId, slotIndex, safeMaxChars, allowCjk }) => {
  const templateNumber = String(templateId || "").match(/\d+/)?.[0] || "0";
  const slotCode = (slotIndex + 1).toString(36).toUpperCase();
  if (allowCjk === false) {
    return chooseFit([
      `M${templateNumber}S${slotCode}`,
      `${templateNumber}S${slotCode}`,
      `S${slotCode}`,
      slotCode,
    ], safeMaxChars);
  }
  const cjk = cjkMarkers[slotIndex % cjkMarkers.length];
  return chooseFit([
    `M${templateNumber}${cjk}${slotCode}`,
    `${templateNumber}${cjk}${slotCode}`,
    `${templateNumber}${cjk}`,
    `${cjk}${slotCode}`,
    cjk,
  ], safeMaxChars);
};

const timingGroupKey = (slot = {}) => {
  const source = slot.source_timerange || {};
  const start = Number(source.start_seconds || 0).toFixed(3);
  const end = Number(source.end_seconds ?? (Number(source.start_seconds || 0) + Number(source.duration_seconds || 0))).toFixed(3);
  return `${start}-${end}`;
};

const timingGroupsForSlots = (slots = []) => {
  const groups = new Map();
  for (const slot of slots) {
    const key = timingGroupKey(slot);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        source_start_seconds: Number(slot.source_timerange?.start_seconds || 0),
        source_end_seconds: Number(slot.source_timerange?.end_seconds || 0),
        slot_ids: [],
      });
    }
    groups.get(key).slot_ids.push(slot.slot_id || "");
  }
  const values = [...groups.values()].sort((a, b) => a.source_start_seconds - b.source_start_seconds);
  return {
    relationship: values.length <= 1
      ? "all_slots_simultaneous"
      : values.some((group) => group.slot_ids.length > 1)
        ? "mixed_simultaneous_and_staggered"
        : "staggered_slots",
    groups: values,
  };
};

const updateScenesWithCalibration = ({ manifest, contracts, visualRows, changes }) => {
  const byScene = new Map();
  for (const change of changes) {
    if (!change.scene_id) continue;
    if (!byScene.has(change.scene_id)) byScene.set(change.scene_id, []);
    byScene.get(change.scene_id).push(change);
  }

  for (const scene of manifest.scenes || []) {
    const sceneChanges = byScene.get(scene.scene_id) || [];
    const contract = contracts.get(scene.template_id);
    const visual = visualRows.get(scene.template_id);
    scene.original_screen_text = scene.screen_text || "";
    scene.screen_text = sceneChanges.map((change) => change.marker).filter(Boolean).join(" / ");
    scene.slot_timing = timingGroupsForSlots(textSlotsForTemplate(contract));
    scene.slot_calibration = {
      case: "unique_visible_slot_markers",
      status: sceneChanges.length ? "ready_for_exported_frame_analysis" : "no_text_slots_matched",
      replacement_visual_atlas_status: visual ? "available" : "missing",
      slot_count: sceneChanges.length,
      markers: sceneChanges.map((change) => ({
        calibration_id: change.calibration_id,
        marker: change.marker,
        slot_id: change.slot_id,
        role: change.contract_role,
        output_material_id: change.output_material_id,
        output_segment_id: change.output_segment_id,
        target_start_seconds: change.target_start_seconds,
        target_duration_seconds: change.target_duration_seconds,
      })),
    };
  }
};

const updateDraftMetaSize = async (draftRoot) => {
  const metaPath = join(draftRoot, "draft_meta_info.json");
  const contentPath = join(draftRoot, "draft_content.json");
  const meta = await readJson(metaPath, {});
  const info = await stat(contentPath);
  meta.draft_timeline_materials_size_ = info.size;
  meta.tm_draft_modified = Date.now() * 1000;
  await writeJson(metaPath, meta);
};

const maybeWriteContentMirror = async (draftRoot, draft) => {
  for (const name of ["template-2.tmp"]) {
    const file = join(draftRoot, name);
    if (existsSync(file)) await writeJson(file, draft);
  }
};

const reportMarkdown = ({ report }) => {
  const lines = [
    "# Jianying Template Slot Calibration Reel",
    "",
    `- Draft: \`${report.draft_name}\``,
    `- Draft root: \`${report.draft_root}\``,
    `- Templates: ${report.template_count}`,
    `- Calibrated slots: ${report.validation.calibration_slot_count}`,
    `- OK: ${report.ok}`,
    "",
    "## Validation",
    "",
    `- Duration: ${report.validation.duration_seconds}s`,
    `- Missing material refs: ${report.validation.missing_material_refs.length}`,
    `- Loops: ${report.validation.loops.length}`,
    `- Over-capacity markers: ${report.validation.over_capacity_count}`,
    `- Unmatched text materials: ${report.validation.unmatched_text_material_count}`,
    "",
    "## Scene Slots",
    "",
    "| Scene | Template | Timing relationship | Slots | Markers |",
    "| --- | --- | --- | ---: | --- |",
  ];
  for (const scene of report.scenes || []) {
    const markers = (scene.slot_calibration?.markers || []).map((item) => `${item.slot_id}=${item.marker}`).join("<br>");
    lines.push(`| ${scene.scene_id} | ${scene.template_id} | ${scene.slot_timing?.relationship || ""} | ${scene.slot_calibration?.slot_count || 0} | ${markers.replace(/\|/g, "\\|")} |`);
  }
  lines.push("");
  lines.push("## Next Step");
  lines.push("");
  lines.push(report.next_manual_step);
  lines.push("");
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const outputRoot = resolve(readOption("output-root", DEFAULT_DRAFT_ROOT));
  const catalogPath = resolve(readOption("catalog", DEFAULT_CATALOG_PATH));
  const behaviorPath = resolve(readOption("behavior", DEFAULT_BEHAVIOR_PATH));
  const replacementAtlasPath = resolve(readOption("replacement-atlas", DEFAULT_REPLACEMENT_ATLAS_PATH));
  const includeUnsafe = hasFlag("include-unsafe");
  const only = readOption("only", "");
  const draftName = readOption("name", `template_slot_calibration_reel_${includeUnsafe ? "all" : "safe"}_${stamp()}`);
  const draftRoot = join(outputRoot, draftName);
  if (existsSync(draftRoot)) throw new Error(`Target draft already exists: ${draftRoot}`);

  const behavior = await readJson(behaviorPath, null);
  if (!behavior?.contracts?.length) throw new Error(`Invalid behavior contract: ${behaviorPath}`);
  const replacementAtlas = existsSync(replacementAtlasPath) ? await readJson(replacementAtlasPath, {}) : {};
  const contracts = contractById(behavior);
  const visualRows = visualById(replacementAtlas);

  const buildResult = await runVisualReelBuilder({ draftName, outputRoot, catalogPath, includeUnsafe, only });
  const draftPath = join(buildResult.draft_root, "draft_content.json");
  const manifestPath = join(buildResult.draft_root, "agent_storyboard_draft_manifest.json");
  const draft = await readJson(draftPath, null);
  const manifest = await readJson(manifestPath, null);
  if (!draft || !manifest?.scenes?.length) throw new Error(`Generated draft or manifest is unreadable: ${buildResult.draft_root}`);

  draft.name = draftName;
  draft.update_time = Math.floor(Date.now() / 1000);
  draft.id = randomUUID().toUpperCase();

  const segmentInfo = segmentInfoByMaterial(draft);
  const slotCounters = new Map();
  const sceneSlotCounters = new Map();
  const changes = [];

  const replaceTextsInDraft = (targetDraft, scope = "root") => {
    const texts = Array.isArray(targetDraft.materials?.texts) ? targetDraft.materials.texts : [];
    for (const material of texts) {
      const payload = parseTextPayload(material);
      const info = segmentInfo.get(material.id) || { start_us: 0, duration_us: targetDraft.duration || 0 };
      const scene = scope === "root" ? sceneForSegment(manifest.scenes, info) : null;
      const templateId = scene?.template_id || "";
      const contract = contracts.get(templateId);
      const sceneId = scene?.scene_id || "";
      const slot = contract ? matchSlot({ contract, sceneId, original: payload.text, counters: slotCounters }) : null;
      const slotIndex = sceneSlotCounters.get(sceneId) || 0;
      sceneSlotCounters.set(sceneId, slotIndex + 1);
      const safeMaxChars = slot?.safe_max_chars || slot?.replacement_policy?.safe_max_chars || visibleChars(payload.text) || 1;
      const marker = calibrationMarker({
        templateId,
        slotIndex,
        safeMaxChars,
        allowCjk: slot?.allow_cjk_replacement !== false,
      });
      const change = replaceTextMaterial(material, marker, info.duration_us || targetDraft.duration || 0);
      changes.push({
        ok: Boolean(slot),
        calibration_id: slot?.slot_id ? `${templateId}:${slot.slot_id}` : `${templateId || "unknown"}:${material.id || ""}`,
        scope,
        scene_id: sceneId,
        template_id: templateId,
        slot_id: slot?.slot_id || "",
        contract_role: slot?.contract_role || "",
        original_text: change.original,
        original_visible_chars: visibleChars(change.original),
        marker: change.replacement,
        marker_visible_chars: visibleChars(change.replacement),
        marker_scope: "template_scene_scoped",
        safe_max_chars: safeMaxChars,
        allow_cjk_replacement: slot?.allow_cjk_replacement !== false,
        preserve_line_breaks: Boolean(slot?.preserve_line_breaks),
        preserve_style_ranges: Boolean(slot?.preserve_style_ranges),
        source_timerange: slot?.source_timerange || null,
        output_material_id: material.id || "",
        output_segment_id: info.segment_id || "",
        output_track_type: info.track_type || "",
        target_start_seconds: seconds(info.start_us || 0),
        target_duration_seconds: seconds(info.duration_us || 0),
        target_end_seconds: seconds(Number(info.start_us || 0) + Number(info.duration_us || 0)),
        transform: slot?.transform || null,
        scale: slot?.scale ?? null,
      });
    }
    const nestedDrafts = Array.isArray(targetDraft.materials?.drafts) ? targetDraft.materials.drafts : [];
    for (const [index, nested] of nestedDrafts.entries()) {
      if (nested?.draft) replaceTextsInDraft(nested.draft, `${scope}.drafts[${index}]`);
    }
  };

  replaceTextsInDraft(draft);
  updateScenesWithCalibration({ manifest, contracts, visualRows, changes });

  const selectedTemplateIds = new Set((manifest.scenes || []).map((scene) => scene.template_id));
  const expectedSlots = (behavior.contracts || [])
    .filter((contract) => selectedTemplateIds.has(contract.template_id))
    .flatMap((contract) => (contract.text_slots || []).map((slot) => `${contract.template_id}:${slot.slot_id}`));
  const matchedSlots = new Set(changes.filter((change) => change.slot_id).map((change) => `${change.template_id}:${change.slot_id}`));
  const missingContractSlots = expectedSlots.filter((slotId) => !matchedSlots.has(slotId));
  const duplicateMarkers = Object.entries(
    changes.reduce((acc, change) => {
      const key = `${change.scene_id}:${change.marker}`;
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {}),
  )
    .filter(([, count]) => count > 1)
    .map(([key, count]) => ({ key, count }));

  manifest.purpose = "template_slot_visual_calibration_reel";
  manifest.policy = {
    ...(manifest.policy || {}),
    text_replacement: "slot_calibration_markers",
    replacement_source: "jianying_template_behavior_contracts",
    visual_timing: "preserve_original_template_duration_and_internal_timing",
    marker_scope: "markers are unique within each template scene when safe capacity allows; one-char slots are resolved by scene and slot manifest",
    use: "export_mp4_then_analyze_frames_to_map_visible_slots_back_to_json",
  };
  manifest.slot_calibration = {
    generated_at: new Date().toISOString(),
    behavior_path: behaviorPath,
    replacement_visual_atlas_path: existsSync(replacementAtlasPath) ? replacementAtlasPath : "",
    expected_contract_slots: expectedSlots.length,
    calibrated_slots: changes.length,
    matched_contract_slots: matchedSlots.size,
    missing_contract_slots: missingContractSlots,
    duplicate_markers_in_scene: duplicateMarkers,
  };

  const validation = validateDraft({ draft, expectedDurationUs: manifest.duration_us, changes });
  validation.expected_contract_slots = expectedSlots.length;
  validation.matched_contract_slots = matchedSlots.size;
  validation.missing_contract_slots = missingContractSlots;
  validation.duplicate_markers_in_scene = duplicateMarkers;
  validation.ok = validation.ok && missingContractSlots.length === 0;
  manifest.ok = validation.ok;
  manifest.validation = validation;

  await writeJson(draftPath, draft);
  await maybeWriteContentMirror(buildResult.draft_root, draft);
  await writeJson(manifestPath, manifest);
  await writeJson(join(buildResult.draft_root, "template_slot_calibration_manifest.json"), manifest);
  await writeJson(join(buildResult.draft_root, "template_slot_calibration_validation.json"), validation);
  await updateDraftMetaSize(buildResult.draft_root);

  const reportRoot = resolve("workbench_trials", `template_slot_calibration_${stamp()}`);
  await mkdir(reportRoot, { recursive: true });
  const report = {
    ok: validation.ok,
    generated_at: new Date().toISOString(),
    draft_name: draftName,
    draft_root: buildResult.draft_root,
    template_count: manifest.scenes.length,
    validation,
    changes,
    scenes: manifest.scenes,
    next_manual_step: `Open ${draftName} in Jianying 5.9, export MP4, then run: npm.cmd run analyze:exported-video -- --video "<exported_mp4_path>" --draft ${draftName} --fps 12 --sample-interval 0.25 --output workbench_trials\\video_analysis\\${draftName}`,
  };
  await writeJson(join(reportRoot, "template_slot_calibration_report.json"), report);
  await writeFile(join(reportRoot, "template_slot_calibration_report.md"), reportMarkdown({ report }), "utf8");
  await writeJson(resolve("jianying_template_slot_calibration_manifest.json"), {
    generated_at: report.generated_at,
    draft_name: draftName,
    draft_root: buildResult.draft_root,
    report_root: reportRoot,
    manifest_path: join(buildResult.draft_root, "template_slot_calibration_manifest.json"),
    validation_path: join(buildResult.draft_root, "template_slot_calibration_validation.json"),
    template_count: report.template_count,
    validation,
    changes,
  });

  console.log(JSON.stringify({
    ok: validation.ok,
    draft_name: draftName,
    draft_root: buildResult.draft_root,
    duration_seconds: validation.duration_seconds,
    template_count: manifest.scenes.length,
    calibrated_slots: validation.calibration_slot_count,
    expected_contract_slots: validation.expected_contract_slots,
    matched_contract_slots: validation.matched_contract_slots,
    missing_contract_slots: validation.missing_contract_slots.length,
    over_capacity_count: validation.over_capacity_count,
    unmatched_text_material_count: validation.unmatched_text_material_count,
    duplicate_markers_in_scene: validation.duplicate_markers_in_scene.length,
    missing_material_refs: validation.missing_material_refs.length,
    loops: validation.loops.length,
    track_count: validation.track_count,
    manifest: join(buildResult.draft_root, "template_slot_calibration_manifest.json"),
    validation: join(buildResult.draft_root, "template_slot_calibration_validation.json"),
    report: join(reportRoot, "template_slot_calibration_report.json"),
    latest_manifest: resolve("jianying_template_slot_calibration_manifest.json"),
    next_manual_step: report.next_manual_step,
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
