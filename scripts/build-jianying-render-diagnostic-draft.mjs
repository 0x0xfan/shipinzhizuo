import { existsSync } from "node:fs";
import { cp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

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

const toJianyingPath = (file) => resolve(file).replace(/\\/g, "/");

const stamp = () => {
  const date = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
};

const materialArrays = (draft = {}) =>
  Object.fromEntries(Object.entries(draft.materials || {}).filter(([, value]) => Array.isArray(value)));

const countMaterialArrays = (draft = {}) =>
  Object.fromEntries(Object.entries(materialArrays(draft)).map(([key, list]) => [key, list.length]));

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
    const type = track.type || "unknown";
    counts[type] = (counts[type] || 0) + 1;
  }
  return counts;
};

const parseTextPayload = (material = {}) => {
  try {
    const parsed = JSON.parse(material.content || "{}");
    return String(parsed.text ?? material.base_content ?? material.text ?? "");
  } catch {
    return String(material.base_content ?? material.text ?? material.content ?? "");
  }
};

const visibleTextRows = (draft = {}) => {
  const textMaterials = Array.isArray(draft.materials?.texts) ? draft.materials.texts : [];
  const segmentByMaterial = new Map();
  for (const track of draft.tracks || []) {
    for (const segment of track.segments || []) {
      if (!segment?.material_id) continue;
      segmentByMaterial.set(segment.material_id, {
        track_id: track.id || "",
        track_type: track.type || "",
        segment_id: segment.id || "",
        start_us: segmentStartUs(segment),
        duration_us: Number(segment.target_timerange?.duration || 0),
      });
    }
  }
  return textMaterials.map((material) => ({
    material_id: material.id || "",
    text: parseTextPayload(material),
    segment: segmentByMaterial.get(material.id) || null,
  }));
};

const validateDraft = ({ draft, expectedDurationUs }) => {
  const materialIds = collectMaterialIds(draft);
  const refs = collectSegmentRefs(draft);
  const missingRefs = refs.filter((id) => id && !materialIds.has(id));
  const segments = collectSegments(draft);
  const maxEnd = Math.max(0, ...segments.map(({ segment }) => segmentEndUs(segment)));
  const loops = segments
    .filter(({ segment }) => segment.is_loop === true || segment.loop === true)
    .map(({ track, segment }) => ({ track_type: track.type || "", segment_id: segment.id || "" }));
  const hasVideoTrack = (draft.tracks || []).some((track) => track?.type === "video");
  const hasTextTrack = (draft.tracks || []).some((track) => track?.type === "text" && (track.segments || []).length > 0);
  return {
    ok: missingRefs.length === 0 && loops.length === 0 && hasVideoTrack && hasTextTrack && Math.abs(maxEnd - expectedDurationUs) <= 1_000,
    duration_us: draft.duration,
    expected_duration_us: expectedDurationUs,
    timeline_max_end_us: maxEnd,
    duration_seconds: Number((Number(draft.duration || 0) / 1_000_000).toFixed(3)),
    canvas: {
      width: draft.canvas_config?.width || 0,
      height: draft.canvas_config?.height || 0,
      ratio: draft.canvas_config?.ratio || "",
    },
    track_count: (draft.tracks || []).length,
    track_count_by_type: countTracksByType(draft),
    material_ref_count: refs.length,
    missing_material_refs: [...new Set(missingRefs)],
    loops,
    has_video_track: hasVideoTrack,
    has_text_track: hasTextTrack,
    visible_texts: visibleTextRows(draft),
  };
};

const pruneUnreferencedMaterials = (draft) => {
  const keepIds = new Set(collectSegmentRefs(draft));
  const removed = {};
  for (const [key, list] of Object.entries(materialArrays(draft))) {
    const before = list.length;
    draft.materials[key] = list.filter((material) => material?.id && keepIds.has(material.id));
    const count = before - draft.materials[key].length;
    if (count > 0) removed[key] = count;
  }
  return removed;
};

const removePlainTextAnimationRefs = (draft) => {
  let removedRefs = 0;
  for (const track of draft.tracks || []) {
    if (track.type !== "text") continue;
    for (const segment of track.segments || []) {
      if (!Array.isArray(segment.extra_material_refs)) continue;
      removedRefs += segment.extra_material_refs.length;
      segment.extra_material_refs = [];
    }
  }
  if (Array.isArray(draft.materials?.material_animations)) {
    const removedMaterials = draft.materials.material_animations.length;
    draft.materials.material_animations = [];
    return { removed_refs: removedRefs, removed_materials: removedMaterials };
  }
  return { removed_refs: removedRefs, removed_materials: 0 };
};

const stripDraft = ({ draft, mode }) => {
  const before = {
    tracks: countTracksByType(draft),
    materials: countMaterialArrays(draft),
  };
  const removedTracks = {};
  draft.tracks = (draft.tracks || []).filter((track) => {
    const type = track.type || "";
    const remove = ["audio", "sticker", "effect", "video_effect"].includes(type);
    if (remove) removedTracks[type] = (removedTracks[type] || 0) + 1;
    return !remove;
  });

  let plainText = null;
  if (mode === "plain_text") plainText = removePlainTextAnimationRefs(draft);
  const removedMaterials = pruneUnreferencedMaterials(draft);

  return {
    mode,
    before,
    after: {
      tracks: countTracksByType(draft),
      materials: countMaterialArrays(draft),
    },
    removed_tracks: removedTracks,
    removed_materials: removedMaterials,
    plain_text: plainText,
  };
};

const updateDraftMeta = async ({ draftRoot, draftName, durationUs }) => {
  const metaPath = join(draftRoot, "draft_meta_info.json");
  const meta = await readJson(metaPath, {});
  const nowUs = Date.now() * 1000;
  const updated = {
    ...meta,
    cloud_draft_cover: false,
    cloud_draft_sync: false,
    draft_cover: existsSync(join(draftRoot, "draft_cover.jpg")) ? "draft_cover.jpg" : "",
    draft_fold_path: toJianyingPath(draftRoot),
    draft_id: randomUUID().toUpperCase(),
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
  const mirrorMetaPath = join(draftRoot, "template.tmp");
  if (existsSync(mirrorMetaPath)) await writeJson(mirrorMetaPath, meta);
  return info.size;
};

const maybeWriteContentMirror = async (draftRoot, draft) => {
  for (const name of ["template-2.tmp"]) {
    const file = join(draftRoot, name);
    if (existsSync(file)) await writeJson(file, draft);
  }
};

const main = async () => {
  const sourceDraft = resolve(readOption("source-draft"));
  if (!sourceDraft || !existsSync(sourceDraft)) throw new Error(`Missing --source-draft: ${sourceDraft}`);
  const mode = readOption("mode", "text_only");
  if (!["text_only", "plain_text"].includes(mode)) throw new Error(`Unsupported --mode: ${mode}`);
  const outputRoot = resolve(readOption("output-root", dirname(sourceDraft)));
  const sourceName = basename(sourceDraft);
  const draftName = readOption("name", `${sourceName}_${mode}_diagnostic_${stamp()}`);
  const draftRoot = join(outputRoot, draftName);
  if (existsSync(draftRoot)) throw new Error(`Target draft already exists: ${draftRoot}`);

  await cp(sourceDraft, draftRoot, {
    recursive: true,
    force: false,
    filter: (src) => !/[\\/]\.locked$/.test(src) && !/[\\/]\.DS_Store$/.test(src),
  });

  const draftPath = join(draftRoot, "draft_content.json");
  const draft = await readJson(draftPath, null);
  if (!draft) throw new Error(`Unreadable copied draft_content.json: ${draftPath}`);

  draft.id = randomUUID().toUpperCase();
  draft.name = draftName;
  draft.create_time = Math.floor(Date.now() / 1000);
  draft.update_time = Math.floor(Date.now() / 1000);
  draft.duration = Number(draft.duration || 0);
  draft.canvas_config = {
    ...(draft.canvas_config || {}),
    width: 1920,
    height: 1080,
    ratio: "16:9",
  };

  const strip = stripDraft({ draft, mode });
  const validation = validateDraft({ draft, expectedDurationUs: draft.duration });

  await writeJson(draftPath, draft);
  await maybeWriteContentMirror(draftRoot, draft);
  const meta = await updateDraftMeta({ draftRoot, draftName, durationUs: draft.duration });
  const materialSize = await updateMaterialSize(draftRoot);

  const manifest = {
    ok: validation.ok,
    generated_at: new Date().toISOString(),
    purpose: "jianying_5_9_render_crash_isolation",
    source_draft: sourceDraft,
    draft_name: draftName,
    draft_root: draftRoot,
    mode,
    hypothesis: mode === "plain_text"
      ? "If this static text-only copy still crashes in Jianying 5.9, the blocker is not caused by sticker/audio/text-animation materials alone."
      : "If this text-only copy previews while the source crashes, the blocker is likely in the removed sticker/audio chain.",
    strip,
    validation,
    meta: {
      draft_id: meta.draft_id || "",
      material_size: materialSize,
    },
    next_step: {
      preview_in_jianying_5_9: true,
      do_not_use_as_visual_qualification: true,
      if_preview_crashes: "try the plain_text diagnostic if this was text_only; otherwise record a 5.9/runtime blocker",
      if_preview_works: "capture screenshot or export MP4, then isolate which removed material class caused the source crash",
    },
  };

  await writeJson(join(draftRoot, "jianying_render_diagnostic_manifest.json"), manifest);
  await writeJson(join(draftRoot, "jianying_render_diagnostic_validation.json"), validation);
  console.log(JSON.stringify({
    ok: validation.ok,
    draft_name: draftName,
    draft_root: draftRoot,
    mode,
    duration_seconds: validation.duration_seconds,
    track_count: validation.track_count,
    track_count_by_type: validation.track_count_by_type,
    missing_material_refs: validation.missing_material_refs.length,
    loops: validation.loops.length,
    removed_tracks: strip.removed_tracks,
    removed_materials: strip.removed_materials,
    visible_texts: validation.visible_texts.map((row) => row.text),
    manifest: join(draftRoot, "jianying_render_diagnostic_manifest.json"),
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
