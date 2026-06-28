import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";

const DEFAULT_DRAFT_ROOT = "F:\\剪映数据\\草稿\\JianyingPro Drafts";
const DEFAULT_CATALOG_PATH = resolve("jianying_template_catalog.json");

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

const normalizePathForJianying = (file) => resolve(file).replace(/\\/g, "/");

const stamp = () => {
  const date = new Date();
  const pad = (value, size = 2) => String(value).padStart(size, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    "_",
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("");
};

const visibleChars = (text) => [...String(text || "").replace(/\s/g, "")].length;

const splitVisibleLines = (text) => String(text || "").split(/\r?\n/).map((line) => visibleChars(line));

const explicitReplacements = new Map([
  ["关键帧", "测试点"],
  ["让文字跟随口播文字  动起来", "测试文案动起来"],
  ["<动态>", "<测试>"],
  ["神奇效果（Shengqiba）", "测试效果"],
  ["我裂开了", "已替换"],
  ["重点", "测试"],
  ["字词", "文字"],
  ["这四种方法", "这一个测试"],
  ["4", "7"],
  ["轻轻松松~", "验证通过"],
  ["高级感", "测试感"],
  ["     YUEJIANYUE\nSHUANG", "     TEST\nOK"],
  ["拉满\n", "测试\n"],
  ["第二段文本字幕", "测试段字幕"],
  ["背后透明效果", "透明测试"],
  ["一样能让画面", "测试画面"],
  ["生动有趣", "稳定可用"],
  ["SHENDONGYOUQU", "TESTOK"],
  ["gao", "abc"],
  ["ji", "ok"],
  ["gan", "run"],
  ["层", "测"],
  ["级", "试"],
  ["排", "文"],
  ["版", "案"],
  ["构", "画"],
  ["图", "面"],
  ["关键区隔离", "测试区隔"],
  ["位置", "左上"],
  ["大小", "大字"],
  ["字体", "黑体"],
  ["颜色", "黄色"],
  ["通常分为", "测试分为"],
  ["字幕类型", "模板类型"],
  ["''                           ''", "【】"],
  ["口播底字\nJiu  Shi  Zi  Mi", "口播测试\nTEST"],
  ["重", "测"],
  ["要", "试"],
  ["信息", "信息"],
  ["关键词", "测试词"],
  ["个人IP技能之一", "测试技能一"],
  ["剪辑", "剪辑"],
  ["空间结构", "画面结构"],
  ["语言结构设计", "语言结构"],
  ["口播视频", "口播画面"],
  ["字幕\n大法", "文字\n测试"],
]);

const fallbackText = (original) => {
  const text = String(original || "");
  const lineCapacities = splitVisibleLines(text);
  if (lineCapacities.length > 1) {
    return lineCapacities.map((capacity, index) => {
      const base = index === 0 ? "测试文字" : "TEST";
      return [...base].slice(0, Math.max(1, capacity)).join("");
    }).join("\n");
  }
  const capacity = Math.max(1, visibleChars(text));
  if (/^[A-Za-z0-9\s'"\-_<>()]+$/.test(text)) return [..."TESTOK"].slice(0, capacity).join("");
  return [..."测试文本已替换"].slice(0, capacity).join("");
};

const replacementFor = (original) => explicitReplacements.get(String(original || "")) || fallbackText(original);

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
  if (!Array.isArray(styles) || !styles.length) return styles;
  const oldLength = Math.max(1, String(oldText || "").length);
  const newLength = Math.max(0, String(newText || "").length);
  if (newLength === 0) {
    return styles.map((style) => ({ ...style, range: [0, 0] }));
  }

  const sorted = styles.map((style, index) => ({ style, index })).sort((a, b) => {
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
  const clean = String(replacement || "").replace(/\s+/g, "");
  return {
    ...words,
    text: clean ? [clean] : [],
    start_time: clean ? [0] : [],
    end_time: clean ? [Math.max(1, Math.round(durationUs / 1000))] : [],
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
    if (Array.isArray(parsed.styles)) {
      parsed.styles = resizeStyleRanges(parsed.styles, original, replacement);
    }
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

const buildSegmentDurationByMaterial = (draft = {}) => {
  const durations = new Map();
  for (const track of draft.tracks || []) {
    for (const segment of track.segments || []) {
      if (!segment?.material_id) continue;
      const duration = Number(segment.target_timerange?.duration || segment.source_timerange?.duration || draft.duration || 0);
      if (!durations.has(segment.material_id)) durations.set(segment.material_id, duration);
    }
  }
  return durations;
};

const replaceTextMaterialsInDraft = (draft = {}, scope = "root") => {
  const changes = [];
  const durations = buildSegmentDurationByMaterial(draft);
  const texts = Array.isArray(draft.materials?.texts) ? draft.materials.texts : [];
  for (const material of texts) {
    const { text } = parseTextPayload(material);
    const replacement = replacementFor(text);
    const change = replaceTextMaterial(material, replacement, durations.get(material.id) || draft.duration || 0);
    changes.push({
      scope,
      material_id: material.id || "",
      original_text: change.original,
      replacement_text: change.replacement,
      original_visible_chars: visibleChars(change.original),
      replacement_visible_chars: visibleChars(change.replacement),
      line_count: String(change.original || "").split(/\r?\n/).length,
    });
  }

  const nestedDrafts = Array.isArray(draft.materials?.drafts) ? draft.materials.drafts : [];
  for (const [index, nested] of nestedDrafts.entries()) {
    if (nested?.draft) changes.push(...replaceTextMaterialsInDraft(nested.draft, `${scope}.drafts[${index}]`));
  }
  return changes;
};

const setDraftDurationFromTracks = (draft = {}) => {
  const duration = Math.max(
    Number(draft.duration || 0),
    ...((draft.tracks || []).flatMap((track) => track.segments || []).map((segment) => {
      const range = segment.target_timerange || {};
      return Number(range.start || 0) + Number(range.duration || 0);
    })),
    0,
  );
  draft.duration = duration;
  return duration;
};

const collectMaterialIds = (draft = {}) => {
  const ids = new Set();
  for (const list of Object.values(draft.materials || {})) {
    if (!Array.isArray(list)) continue;
    for (const material of list) {
      if (material?.id) ids.add(material.id);
      if (material?.draft) {
        for (const id of collectMaterialIds(material.draft)) ids.add(id);
      }
    }
  }
  return ids;
};

const collectSegmentRefs = (draft = {}) => {
  const refs = [];
  for (const track of draft.tracks || []) {
    for (const segment of track.segments || []) {
      if (segment?.material_id) refs.push(segment.material_id);
      for (const ref of segment?.extra_material_refs || []) refs.push(ref);
    }
  }
  for (const nested of draft.materials?.drafts || []) {
    if (nested?.draft) refs.push(...collectSegmentRefs(nested.draft));
  }
  return refs;
};

const validateDraft = (draft, changes) => {
  const materialIds = collectMaterialIds(draft);
  const refs = collectSegmentRefs(draft);
  const missingRefs = refs.filter((id) => id && !materialIds.has(id));
  const durationUs = setDraftDurationFromTracks(draft);
  return {
    ok: missingRefs.length === 0 && durationUs > 0 && changes.length > 0,
    duration_us: durationUs,
    text_replacements: changes.length,
    missing_material_refs: [...new Set(missingRefs)],
    canvas: {
      width: draft.canvas_config?.width || 0,
      height: draft.canvas_config?.height || 0,
      ratio: draft.canvas_config?.ratio || "",
    },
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
    draft_fold_path: normalizePathForJianying(draftRoot),
    draft_id: randomUUID().toUpperCase(),
    draft_name: draftName,
    draft_need_rename_folder: false,
    draft_root_path: normalizePathForJianying(dirname(draftRoot)),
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
};

const maybeWriteContentMirror = async (draftRoot, draft) => {
  for (const name of ["template-2.tmp"]) {
    const file = join(draftRoot, name);
    if (existsSync(file)) await writeJson(file, draft);
  }
};

const makeOneDraft = async ({ template, batchId, outputRoot }) => {
  const sourceDir = template.folder_path;
  if (!sourceDir || !existsSync(sourceDir)) {
    return { template_id: template.id, template_name: template.name, ok: false, error: "source_folder_missing" };
  }

  const draftName = `test_mb_replace_${batchId}_${template.id}`;
  const draftRoot = join(outputRoot, draftName);
  if (existsSync(draftRoot)) {
    return { template_id: template.id, template_name: template.name, ok: false, error: "target_exists", draft_root: draftRoot };
  }

  await cp(sourceDir, draftRoot, {
    recursive: true,
    force: false,
    filter: (src) => !/[\\/]\\.locked$/.test(src) && !/[\\/]\\.DS_Store$/.test(src),
  });

  const draftPath = join(draftRoot, "draft_content.json");
  const draft = await readJson(draftPath, null);
  if (!draft) {
    return { template_id: template.id, template_name: template.name, ok: false, error: "draft_content_unreadable", draft_root: draftRoot };
  }

  draft.id = randomUUID().toUpperCase();
  draft.name = draftName;
  draft.update_time = Math.floor(Date.now() / 1000);
  const changes = replaceTextMaterialsInDraft(draft);
  const validation = validateDraft(draft, changes);
  await writeJson(draftPath, draft);
  await maybeWriteContentMirror(draftRoot, draft);
  const meta = await updateDraftMeta({ draftRoot, draftName, durationUs: validation.duration_us });
  await updateMaterialSize(draftRoot);

  const result = {
    ok: validation.ok,
    template_id: template.id,
    template_name: template.name,
    draft_name: draftName,
    draft_root: draftRoot,
    source_folder: sourceDir,
    draft_id: meta.draft_id,
    validation,
    replacements: changes,
    manual_check: {
      status: "pending_jianying_open",
      check: "Open this draft in Jianying and verify no crash, no missing visual effect, and text replacement appears correctly.",
    },
  };
  await writeJson(join(draftRoot, "template_replacement_test_manifest.json"), result);
  await writeJson(join(draftRoot, "template_replacement_validation.json"), validation);
  return result;
};

const main = async () => {
  const catalogPath = resolve(readOption("catalog", DEFAULT_CATALOG_PATH));
  const outputRoot = resolve(readOption("output-root", DEFAULT_DRAFT_ROOT));
  const only = readOption("only", "").split(",").map((item) => item.trim()).filter(Boolean);
  const catalog = await readJson(catalogPath, null);
  if (!catalog?.templates) throw new Error(`Template catalog not found or invalid: ${catalogPath}`);

  const matchesOnly = (template) => only.includes(template.id) || only.includes(template.name);
  const targets = catalog.templates
    .filter((template) => template.readable)
    .filter((template) => (only.length ? matchesOnly(template) : template.auto_use_level === "requires_jianying_open_test"));
  if (!targets.length) {
    throw new Error(only.length
      ? `No readable templates matched --only=${only.join(",")}.`
      : "No templates matched requires_jianying_open_test.");
  }

  const batchId = stamp();
  const results = [];
  for (const template of targets) {
    results.push(await makeOneDraft({ template, batchId, outputRoot }));
  }

  const report = {
    ok: results.every((item) => item.ok),
    generated_at: new Date().toISOString(),
    batch_id: batchId,
    catalog_path: catalogPath,
    output_root: outputRoot,
    total: results.length,
    ok_count: results.filter((item) => item.ok).length,
    failed_count: results.filter((item) => !item.ok).length,
    drafts: results,
  };

  const reportRoot = resolve("workbench_trials", `template_replacement_${batchId}`);
  await mkdir(reportRoot, { recursive: true });
  await writeJson(join(reportRoot, "template_replacement_batch_report.json"), report);
  await writeFile(
    join(reportRoot, "template_replacement_batch_report.md"),
    [
      "# Template Replacement Smoke Test",
      "",
      `- Batch: ${batchId}`,
      `- Total: ${report.total}`,
      `- OK: ${report.ok_count}`,
      `- Failed: ${report.failed_count}`,
      "",
      "| Template | Draft | Replacements | Missing refs | Manual check |",
      "| --- | --- | ---: | ---: | --- |",
      ...results.map((item) => [
        item.template_name || item.template_id,
        item.draft_name || item.error,
        item.validation?.text_replacements ?? 0,
        item.validation?.missing_material_refs?.length ?? 0,
        item.ok ? "pending_jianying_open" : item.error,
      ].map((cell) => String(cell).replace(/\|/g, "\\|")).join(" | ")).map((row) => `| ${row} |`),
      "",
    ].join("\n"),
    "utf8",
  );

  console.log(JSON.stringify({
    ok: report.ok,
    batch_id: report.batch_id,
    total: report.total,
    ok_count: report.ok_count,
    failed_count: report.failed_count,
    report: join(reportRoot, "template_replacement_batch_report.json"),
    drafts: results.map((item) => ({
      template: item.template_name || item.template_id,
      draft_name: item.draft_name,
      draft_root: item.draft_root,
      ok: item.ok,
      replacements: item.validation?.text_replacements || 0,
      missing_refs: item.validation?.missing_material_refs?.length || 0,
      error: item.error || "",
    })),
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
