import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";

const DEFAULT_CATALOG_PATH = resolve("jianying_template_catalog.json");
const DEFAULT_STABILITY_PATH = resolve("jianying_template_stability.json");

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

const deepClone = (value) => JSON.parse(JSON.stringify(value));

const stamp = () => {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
};

const toJianyingPath = (file) => resolve(file).replace(/\\/g, "/");

const seconds = (us) => Number((Number(us || 0) / 1_000_000).toFixed(3));

const alignToFrameUs = (valueUs, fps = 30) => {
  if (Number(valueUs || 0) <= 0) return 0;
  const frameUs = 1_000_000 / fps;
  return Math.max(1, Math.round(Math.round(Number(valueUs || 0) / frameUs) * frameUs));
};

const materialArrays = (draft = {}) =>
  Object.fromEntries(Object.entries(draft.materials || {}).filter(([, value]) => Array.isArray(value)));

const ensureMaterialArray = (draft, key) => {
  draft.materials ||= {};
  if (!Array.isArray(draft.materials[key])) draft.materials[key] = [];
  return draft.materials[key];
};

const collectDraftIdsForRemap = (draft = {}, map = new Map()) => {
  const add = (id) => {
    if (typeof id === "string" && id && !map.has(id)) map.set(id, randomUUID().toUpperCase());
  };

  add(draft.id);
  for (const list of Object.values(materialArrays(draft))) {
    for (const material of list) {
      add(material?.id);
      if (material?.draft && typeof material.draft === "object") collectDraftIdsForRemap(material.draft, map);
    }
  }
  for (const track of draft.tracks || []) {
    add(track?.id);
    for (const segment of track.segments || []) {
      add(segment?.id);
      for (const keyframe of segment?.common_keyframes || []) add(keyframe?.id);
    }
  }
  for (const list of Object.values(draft.keyframes || {})) {
    if (!Array.isArray(list)) continue;
    for (const item of list) add(item?.id);
  }
  return map;
};

const remapDraftStrings = (value, map) => {
  if (typeof value === "string") return map.get(value) || value;
  if (Array.isArray(value)) return value.map((item) => remapDraftStrings(item, map));
  if (!value || typeof value !== "object") return value;
  for (const [key, child] of Object.entries(value)) value[key] = remapDraftStrings(child, map);
  return value;
};

const collectTargetRanges = (draft = {}) => {
  const ranges = [];
  for (const track of draft.tracks || []) {
    for (const segment of track.segments || []) {
      const range = segment.target_timerange;
      if (!range) continue;
      ranges.push({
        start: Number(range.start || 0),
        duration: Number(range.duration || 0),
        end: Number(range.start || 0) + Number(range.duration || 0),
      });
    }
  }
  return ranges;
};

const sourceDurationForDraft = (draft = {}) => {
  const ranges = collectTargetRanges(draft);
  if (!ranges.length) return Math.max(1, Number(draft.duration || 0));
  const minStart = Math.min(...ranges.map((range) => range.start));
  const maxEnd = Math.max(...ranges.map((range) => range.end));
  return Math.max(1, maxEnd - minStart, Number(draft.duration || 0));
};

const scaleCommonKeyframes = (segment, scale) => {
  for (const keyframe of segment.common_keyframes || []) {
    if (typeof keyframe.time_offset === "number") keyframe.time_offset = Math.round(keyframe.time_offset * scale);
  }
};

const retimeDraftTracks = ({ draft, sceneStartUs, sceneDurationUs }) => {
  const sourceDurationUs = sourceDurationForDraft(draft);
  const scale = sceneDurationUs / sourceDurationUs;
  const trackSummaries = [];

  for (const track of draft.tracks || []) {
    if (!Array.isArray(track.segments)) continue;
    for (const segment of track.segments) {
      const originalTarget = segment.target_timerange || { start: 0, duration: sourceDurationUs };
      const sourceStart = Number(originalTarget.start || 0);
      const sourceDuration = Math.max(1, Number(originalTarget.duration || sourceDurationUs));
      const newStartUs = sceneStartUs + Math.round(sourceStart * scale);
      const newDurationUs = Math.max(1, Math.round(sourceDuration * scale));
      segment.target_timerange = {
        start: newStartUs,
        duration: newDurationUs,
      };
      if (segment.source_timerange) {
        segment.source_timerange = {
          ...segment.source_timerange,
          start: Number(segment.source_timerange.start || 0),
          duration: Math.min(Number(segment.source_timerange.duration || newDurationUs), newDurationUs),
        };
      }
      scaleCommonKeyframes(segment, scale);
      segment.is_loop = false;
      segment.loop = false;
    }
    trackSummaries.push({
      type: track.type || "unknown",
      segments: track.segments.length,
    });
  }

  draft.duration = sceneDurationUs;
  return {
    source_duration_us: sourceDurationUs,
    target_duration_us: sceneDurationUs,
    scale: Number(scale.toFixed(4)),
    tracks: trackSummaries,
  };
};

const mergeKeyframes = (target, source) => {
  target.keyframes ||= {};
  for (const [key, list] of Object.entries(source.keyframes || {})) {
    if (!Array.isArray(list) || !list.length) continue;
    target.keyframes[key] ||= [];
    target.keyframes[key].push(...list);
  }
  if (Array.isArray(source.keyframe_graph_list) && source.keyframe_graph_list.length) {
    target.keyframe_graph_list ||= [];
    target.keyframe_graph_list.push(...source.keyframe_graph_list);
  }
};

const appendDraftIntoOutput = (output, source) => {
  output.materials ||= {};
  for (const [key, list] of Object.entries(materialArrays(source))) {
    if (!list.length) continue;
    ensureMaterialArray(output, key).push(...list);
  }
  output.tracks ||= [];
  for (const track of source.tracks || []) {
    if (Array.isArray(track.segments) && track.segments.length > 0) output.tracks.push(track);
  }
  mergeKeyframes(output, source);
};

const videoTrackSkeleton = (baseDraft = {}) => {
  const source = (baseDraft.tracks || []).find((track) => track?.type === "video");
  if (source) {
    return {
      ...deepClone(source),
      id: randomUUID().toUpperCase(),
      segments: [],
    };
  }
  return {
    attribute: 0,
    flag: 0,
    id: randomUUID().toUpperCase(),
    is_default_name: true,
    name: "video",
    segments: [],
    type: "video",
  };
};

const makeEmptyOutputDraft = (baseDraft, draftName, durationUs) => {
  const output = deepClone(baseDraft);
  output.id = randomUUID().toUpperCase();
  output.name = draftName;
  output.duration = durationUs;
  output.create_time = Math.floor(Date.now() / 1000);
  output.update_time = Math.floor(Date.now() / 1000);
  output.canvas_config = {
    ...(output.canvas_config || {}),
    width: 1920,
    height: 1080,
    ratio: "16:9",
  };
  output.tracks = [videoTrackSkeleton(baseDraft)];
  output.materials = Object.fromEntries(Object.keys(output.materials || {}).map((key) => [key, []]));
  output.keyframes = Object.fromEntries(Object.keys(output.keyframes || {}).map((key) => [key, []]));
  output.keyframe_graph_list = [];
  return output;
};

const listAuxiliaryEntries = async (sourceDir) => {
  const entries = await readdir(sourceDir, { withFileTypes: true });
  return entries.filter((entry) => {
    if (entry.name.startsWith(".") || entry.name === "draft_content.json" || entry.name === "draft_meta_info.json") return false;
    if (entry.name === "template-2.tmp" || entry.name === "template.tmp") return false;
    return true;
  });
};

const mergeAuxiliaryFiles = async ({ sourceDir, targetDir }) => {
  const copied = [];
  const conflicts = [];
  for (const entry of await listAuxiliaryEntries(sourceDir)) {
    const sourcePath = join(sourceDir, entry.name);
    const targetPath = join(targetDir, entry.name);
    if (!existsSync(targetPath)) {
      await cp(sourcePath, targetPath, { recursive: true, force: false });
      copied.push(entry.name);
      continue;
    }
    try {
      const sourceInfo = await stat(sourcePath);
      const targetInfo = await stat(targetPath);
      if (sourceInfo.isFile() && targetInfo.isFile() && sourceInfo.size !== targetInfo.size) conflicts.push(entry.name);
    } catch {
      conflicts.push(entry.name);
    }
  }
  return { copied, conflicts };
};

const segmentStartUs = (segment = {}) => Number(segment.target_timerange?.start || 0);
const segmentEndUs = (segment = {}) => segmentStartUs(segment) + Number(segment.target_timerange?.duration || 0);
const segmentsOverlap = (a = {}, b = {}) => segmentStartUs(a) < segmentEndUs(b) && segmentStartUs(b) < segmentEndUs(a);
const trackCanAcceptSegment = (track = {}, segment = {}) =>
  (track.segments || []).every((existing) => !segmentsOverlap(existing, segment));

const compactDraftTracks = (draft = {}) => {
  const preserved = [];
  const compactable = [];
  for (const track of draft.tracks || []) {
    if (!Array.isArray(track.segments) || track.segments.length === 0) {
      if ((track.type || "") === "video") preserved.push(track);
      continue;
    }
    compactable.push(track);
  }

  const lanesByType = new Map();
  for (const track of compactable.sort((a, b) => segmentStartUs(a.segments[0]) - segmentStartUs(b.segments[0]))) {
    const type = track.type || "unknown";
    if (!lanesByType.has(type)) lanesByType.set(type, []);
    const lanes = lanesByType.get(type);
    for (const segment of track.segments || []) {
      let lane = lanes.find((candidate) => trackCanAcceptSegment(candidate, segment));
      if (!lane) {
        lane = {
          ...deepClone(track),
          id: randomUUID().toUpperCase(),
          segments: [],
        };
        lanes.push(lane);
      }
      lane.segments.push(segment);
    }
  }

  const compacted = [];
  for (const lane of lanesByType.values()) {
    for (const track of lane) {
      track.segments.sort((a, b) => segmentStartUs(a) - segmentStartUs(b));
      compacted.push(track);
    }
  }
  draft.tracks = [...preserved, ...compacted];
  return draft;
};

const countTracksByType = (draft = {}) => {
  const counts = {};
  for (const track of draft.tracks || []) {
    const key = track.type || "unknown";
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
};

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

const validateOutputDraft = ({ draft, expectedDurationUs }) => {
  const materialIds = collectMaterialIds(draft);
  const refs = collectSegmentRefs(draft);
  const missingRefs = refs.filter((id) => id && !materialIds.has(id));
  const segments = collectSegments(draft);
  const maxEnd = Math.max(
    0,
    ...segments.map(({ segment }) => Number(segment.target_timerange?.start || 0) + Number(segment.target_timerange?.duration || 0)),
  );
  const loops = segments
    .filter(({ segment }) => segment.is_loop === true || segment.loop === true)
    .map(({ track, segment }) => ({ track_type: track.type || "", segment_id: segment.id || "" }));
  const hasVideoTrack = (draft.tracks || []).some((track) => track?.type === "video");
  return {
    ok: missingRefs.length === 0 && loops.length === 0 && hasVideoTrack && Math.abs(maxEnd - expectedDurationUs) <= 1_000,
    duration_us: draft.duration,
    expected_duration_us: expectedDurationUs,
    timeline_max_end_us: maxEnd,
    duration_seconds: seconds(draft.duration),
    has_video_track: hasVideoTrack,
    track_count: (draft.tracks || []).length,
    track_count_by_type: countTracksByType(draft),
    material_ref_count: refs.length,
    missing_material_refs: [...new Set(missingRefs)],
    loops,
  };
};

const defaultDraftMaterialsIndex = () => [0, 1, 2, 3, 6, 7, 8].map((type) => ({ type, value: [] }));

const updateDraftMeta = async ({ draftRoot, draftName, durationUs }) => {
  const metaPath = join(draftRoot, "draft_meta_info.json");
  const meta = await readJson(metaPath, {});
  const nowUs = Date.now() * 1000;
  const updated = {
    ...meta,
    cloud_draft_cover: false,
    cloud_draft_sync: false,
    draft_cover: existsSync(join(draftRoot, "draft_cover.jpg")) ? "draft_cover.jpg" : meta.draft_cover || "",
    draft_fold_path: toJianyingPath(draftRoot),
    draft_id: randomUUID().toUpperCase(),
    draft_materials: Array.isArray(meta.draft_materials) && meta.draft_materials.length ? meta.draft_materials : defaultDraftMaterialsIndex(),
    draft_materials_copied_info: Array.isArray(meta.draft_materials_copied_info) ? meta.draft_materials_copied_info : [],
    draft_name: draftName,
    draft_need_rename_folder: false,
    draft_root_path: toJianyingPath(dirname(draftRoot)),
    draft_removable_storage_device: `${resolve(draftRoot).slice(0, 2)}`,
    tm_draft_create: nowUs,
    tm_draft_modified: nowUs,
    tm_draft_removed: 0,
    tm_duration: durationUs,
  };
  await writeJson(metaPath, updated);
  return updated;
};

const updateMaterialSize = async (draftRoot) => {
  const metaPath = join(draftRoot, "draft_meta_info.json");
  const contentPath = join(draftRoot, "draft_content.json");
  const meta = await readJson(metaPath, {});
  const info = await stat(contentPath);
  meta.draft_timeline_materials_size_ = info.size;
  await writeJson(metaPath, meta);
  return info.size;
};

const maybeWriteContentMirror = async (draftRoot, draft) => {
  for (const name of ["template-2.tmp"]) {
    const file = join(draftRoot, name);
    if (existsSync(file)) await writeJson(file, draft);
  }
};

const originalText = (template = {}) =>
  (template.text_slots || [])
    .map((slot) => slot.original_text)
    .filter(Boolean)
    .join(" / ");

const selectTemplates = ({ catalog, stability, includeUnsafe, only }) => {
  const stabilityById = new Map((stability?.templates || []).map((item) => [item.template_id, item]));
  const onlySet = new Set(
    String(only || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  );
  const included = [];
  const excluded = [];
  for (const template of catalog.templates || []) {
    const id = template.id || template.template_id || "";
    const row = stabilityById.get(id);
    const reason = [];
    if (!/^mb\d+$/i.test(id)) reason.push("not_mb_template");
    if (!template.readable) reason.push("unreadable");
    if (onlySet.size && !onlySet.has(id)) reason.push("not_in_only_filter");
    if (!includeUnsafe && row?.jianying_5_9_export_safe === false) reason.push("jianying_5_9_not_export_safe");
    if (reason.length) excluded.push({ template_id: id, template_name: template.name || "", reason });
    else included.push({ ...template, stability: row || null });
  }
  included.sort((a, b) => String(a.id).localeCompare(String(b.id), "en", { numeric: true }));
  excluded.sort((a, b) => String(a.template_id).localeCompare(String(b.template_id), "en", { numeric: true }));
  return { included, excluded };
};

const main = async () => {
  const catalogPath = resolve(readOption("catalog", DEFAULT_CATALOG_PATH));
  const stabilityPath = resolve(readOption("stability", DEFAULT_STABILITY_PATH));
  const includeUnsafe = hasFlag("include-unsafe");
  const only = readOption("only", "");
  const catalog = await readJson(catalogPath, null);
  if (!catalog?.templates?.length) throw new Error(`Invalid template catalog: ${catalogPath}`);
  const stability = existsSync(stabilityPath) ? await readJson(stabilityPath, null) : null;
  const { included: templates, excluded } = selectTemplates({ catalog, stability, includeUnsafe, only });
  if (!templates.length) throw new Error("No templates selected for visual reel.");

  const outputRoot = resolve(readOption("output-root", catalog.template_root || dirname(templates[0].folder_path)));
  const draftName = readOption("name", `template_visual_reel_${includeUnsafe ? "all" : "safe"}_${stamp()}`);
  const draftRoot = join(outputRoot, draftName);
  if (existsSync(draftRoot)) throw new Error(`Target draft already exists: ${draftRoot}`);

  const firstTemplate = templates[0];
  await cp(firstTemplate.folder_path, draftRoot, {
    recursive: true,
    force: false,
    filter: (src) => !/[\\/]\\.locked$/.test(src) && !/[\\/]\\.DS_Store$/.test(src),
  });

  const baseDraft = await readJson(join(firstTemplate.folder_path, "draft_content.json"), null);
  if (!baseDraft) throw new Error(`First template draft is unreadable: ${firstTemplate.folder_path}`);
  const durationsUs = templates.map((template) => alignToFrameUs(Number(template.duration_us || 0) || sourceDurationForDraft(template)));
  const totalDurationUs = durationsUs.reduce((sum, duration) => sum + duration, 0);
  const outputDraft = makeEmptyOutputDraft(baseDraft, draftName, totalDurationUs);

  const scenes = [];
  let cursorUs = 0;
  for (const [index, template] of templates.entries()) {
    const templateDraft = await readJson(template.draft_content_path || join(template.folder_path, "draft_content.json"), null);
    if (!templateDraft) throw new Error(`Template draft unreadable: ${template.folder_path}`);
    const aux = index === 0 ? { copied: [], conflicts: [] } : await mergeAuxiliaryFiles({ sourceDir: template.folder_path, targetDir: draftRoot });
    const clonedDraft = deepClone(templateDraft);
    const idMap = collectDraftIdsForRemap(clonedDraft);
    remapDraftStrings(clonedDraft, idMap);
    const sceneDurationUs = durationsUs[index];
    const timing = retimeDraftTracks({
      draft: clonedDraft,
      sceneStartUs: cursorUs,
      sceneDurationUs,
    });
    appendDraftIntoOutput(outputDraft, clonedDraft);
    scenes.push({
      scene_id: `template_${template.id}`,
      template_id: template.id,
      template_name: template.name || basename(template.folder_path || ""),
      start: seconds(cursorUs),
      end: seconds(cursorUs + sceneDurationUs),
      duration: seconds(sceneDurationUs),
      target_start_seconds: seconds(cursorUs),
      target_duration_seconds: seconds(sceneDurationUs),
      source_duration_seconds: seconds(timing.source_duration_us),
      screen_text: originalText(template),
      visual_structure: template.visual_structure || "",
      category: template.stability?.category || "",
      stability_grade: template.stability?.grade_label || "",
      jianying_5_9_export_safe: template.stability?.jianying_5_9_export_safe !== false,
      original_template_folder: template.folder_path,
      timing,
      auxiliary_files: aux,
    });
    cursorUs += sceneDurationUs;
  }

  outputDraft.duration = totalDurationUs;
  compactDraftTracks(outputDraft);

  const draftPath = join(draftRoot, "draft_content.json");
  await writeJson(draftPath, outputDraft);
  await maybeWriteContentMirror(draftRoot, outputDraft);
  const meta = await updateDraftMeta({ draftRoot, draftName, durationUs: totalDurationUs });
  await updateMaterialSize(draftRoot);

  const validation = validateOutputDraft({ draft: outputDraft, expectedDurationUs: totalDurationUs });
  const manifest = {
    ok: validation.ok,
    generated_at: new Date().toISOString(),
    draft_name: draftName,
    draft_root: draftRoot,
    draft_id: meta.draft_id,
    catalog_path: catalogPath,
    stability_path: existsSync(stabilityPath) ? stabilityPath : "",
    purpose: "original_template_visual_reel",
    policy: {
      text_replacement: "none_keep_original_template_text",
      voiceover: "none_keep_template_sfx_only",
      visual_timing: "preserve_original_template_duration_and_sequence_templates",
      frame_alignment: "30fps",
      default_filter: includeUnsafe ? "all_readable_mb_templates" : "jianying_5_9_export_safe_mb_templates",
    },
    source_scene_range: {
      selected: scenes.length,
      excluded: excluded.length,
      first_scene_id: scenes[0]?.scene_id || "",
      last_scene_id: scenes.at(-1)?.scene_id || "",
    },
    duration_us: totalDurationUs,
    duration_seconds: seconds(totalDurationUs),
    scenes,
    excluded_templates: excluded,
    validation,
    manual_check: {
      status: "pending_jianying_export",
      check: "Open this template reel in Jianying 5.9, export MP4, then run analyze:exported-video with this draft name.",
    },
  };

  await writeJson(join(draftRoot, "agent_storyboard_draft_manifest.json"), manifest);
  await writeJson(join(draftRoot, "template_visual_reel_manifest.json"), manifest);
  await writeJson(join(draftRoot, "template_visual_reel_validation.json"), validation);

  console.log(JSON.stringify({
    ok: validation.ok,
    draft_name: draftName,
    draft_root: draftRoot,
    duration_seconds: seconds(totalDurationUs),
    template_count: scenes.length,
    excluded_count: excluded.length,
    missing_material_refs: validation.missing_material_refs.length,
    loops: validation.loops.length,
    track_count: validation.track_count,
    manifest: join(draftRoot, "agent_storyboard_draft_manifest.json"),
    validation: join(draftRoot, "template_visual_reel_validation.json"),
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
