import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_DRAFT_ROOT, readJsonFile, writeJsonFile } from "./jianying-lib.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(scriptDir, "..");
const projectRoot = resolve(appRoot, "..");
const todayId = new Date().toISOString().slice(0, 10);

export const DEFAULT_TEMPLATE_CATALOG_PATH = join(appRoot, "jianying_template_catalog.json");
export const DEFAULT_TEMPLATE_REPORT_PATH = join(projectRoot, "docs", "libraries", `模板能力库_${todayId}.md`);

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const toSeconds = (valueUs = 0) => Number((Number(valueUs || 0) / 1_000_000).toFixed(3));

const normalizeText = (value) => String(value || "").replace(/\s+/g, "");

const visualCharCount = (value) => [...normalizeText(value)].length;

const safeId = (value) => {
  const match = String(value || "").match(/^mb\d+/i);
  if (match) return match[0].toLowerCase();
  return String(value || "template")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_\-\u4e00-\u9fa5]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || "template";
};

const materialArrays = (draft = {}) =>
  Object.fromEntries(Object.entries(draft.materials || {}).filter(([, value]) => Array.isArray(value)));

const materialMap = (draft = {}) => {
  const map = new Map();
  for (const [kind, list] of Object.entries(materialArrays(draft))) {
    for (const material of list) {
      if (material?.id) map.set(material.id, { kind, material });
    }
  }
  return map;
};

const parseTextPayload = (material = {}) => {
  const fallback = material.base_content || material.text || material.content || "";
  try {
    const parsed = JSON.parse(material.content || "{}");
    return {
      text: parsed.text ?? fallback,
      payload: parsed,
      parse_ok: true,
    };
  } catch {
    return {
      text: fallback,
      payload: null,
      parse_ok: false,
    };
  }
};

const collectStyleRanges = (payload) => {
  const ranges = [];
  const walk = (value, path = []) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, path.concat(index)));
      return;
    }
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value.range) && value.range.length === 2) {
      ranges.push({ path: path.join("."), range: value.range.map((item) => Number(item || 0)) });
    }
    for (const [key, child] of Object.entries(value)) walk(child, path.concat(key));
  };
  walk(payload?.styles || []);
  return ranges;
};

const classifySlotKind = (text, ranges = []) => {
  const normalized = normalizeText(text);
  if (!normalized) return "empty";
  if (/^[A-Za-z0-9\s.,!?'"’:/\-]+$/.test(String(text || ""))) return "english_or_code";
  if (String(text || "").includes("\n")) return "multi_line";
  const count = visualCharCount(text);
  if (count <= 2) return "short_keyword";
  if (count <= 4) return "keyword";
  if (count <= 8) return "short_phrase";
  return ranges.length > 1 ? "styled_phrase" : "phrase";
};

const replacementPolicyForSlot = (text, ranges = []) => {
  const lines = String(text || "").split(/\r?\n/);
  const chars = visualCharCount(text);
  const maxLineChars = Math.max(0, ...lines.map((line) => visualCharCount(line)));
  const policy = {
    mode: "same_or_shorter",
    safe_max_chars: Math.max(chars, 1),
    safe_max_line_chars: Math.max(maxLineChars, 1),
    preserve_line_breaks: lines.length > 1,
    preserve_style_ranges: ranges.length > 1,
    allow_long_sentence: false,
  };
  if (/^[A-Za-z0-9\s.,!?'"’:/\-]+$/.test(String(text || "")) && chars >= 6) {
    policy.mode = "english_or_code_same_or_shorter";
  }
  return policy;
};

const textSlotFromSegment = ({ templateId, scope, trackIndex, segmentIndex, segment, material }) => {
  const parsed = parseTextPayload(material);
  const ranges = collectStyleRanges(parsed.payload);
  const text = parsed.text;
  return {
    slot_id: `${templateId}_${scope}_text_${trackIndex}_${segmentIndex}`,
    scope,
    material_id: material?.id || "",
    segment_id: segment?.id || "",
    original_text: text,
    visual_chars: visualCharCount(text),
    line_count: String(text || "").split(/\r?\n/).length,
    style_range_count: ranges.length,
    style_ranges: ranges,
    slot_kind: classifySlotKind(text, ranges),
    replacement_policy: replacementPolicyForSlot(text, ranges),
    clip: segment?.clip || null,
    target_timerange: segment?.target_timerange || null,
  };
};

const collectTextSlots = (draft, templateId, scope = "root") => {
  const slots = [];
  const map = materialMap(draft);
  const used = new Set();
  const tracks = Array.isArray(draft?.tracks) ? draft.tracks : [];
  tracks.forEach((track, trackIndex) => {
    if (track.type !== "text") return;
    (track.segments || []).forEach((segment, segmentIndex) => {
      const material = map.get(segment.material_id)?.material;
      if (!material) return;
      used.add(material.id);
      slots.push(textSlotFromSegment({ templateId, scope, trackIndex, segmentIndex, segment, material }));
    });
  });
  const orphanTexts = Array.isArray(draft?.materials?.texts) ? draft.materials.texts : [];
  orphanTexts.forEach((material, index) => {
    if (!material?.id || used.has(material.id)) return;
    slots.push(textSlotFromSegment({
      templateId,
      scope: `${scope}.orphan`,
      trackIndex: "orphan",
      segmentIndex: index,
      segment: null,
      material,
    }));
  });
  const nestedDrafts = Array.isArray(draft?.materials?.drafts) ? draft.materials.drafts : [];
  nestedDrafts.forEach((nested, index) => {
    const nestedDraft = nested?.draft && typeof nested.draft === "object" ? nested.draft : nested;
    if (nestedDraft?.materials || nestedDraft?.tracks) {
      slots.push(...collectTextSlots(nestedDraft, templateId, `${scope}.drafts.${index}`));
    }
  });
  return slots;
};

const countTrackSegments = (draft = {}) => {
  const counts = {};
  for (const track of draft.tracks || []) {
    const count = Array.isArray(track.segments) ? track.segments.length : 0;
    if (count > 0) counts[track.type || "unknown"] = (counts[track.type || "unknown"] || 0) + count;
  }
  return counts;
};

const countMaterials = (draft = {}) =>
  Object.fromEntries(Object.entries(materialArrays(draft)).map(([key, list]) => [key, list.length]).filter(([, count]) => count > 0));

const classifyTemplateRoles = (name) => {
  const roles = [];
  if (/提问|问/.test(name)) roles.push("question");
  if (/重点|放大|彩色|四字|五字|三字|顶/.test(name)) roles.push("emphasis_keyword");
  if (/多字|多字幕|多信息|两排|左侧字幕组/.test(name)) roles.push("multi_text");
  if (/切割|透明|分裂|翻转|背后/.test(name)) roles.push("text_effect");
  if (/举例|计重点/.test(name)) roles.push("explanation");
  if (/底层|右侧|左侧/.test(name)) roles.push("caption");
  if (/小标题|标题/.test(name)) roles.push("title");
  if (!roles.length) roles.push("text_motion");
  return [...new Set(roles)];
};

const visualStructureFor = ({ materialCounts, trackTypes, nestedDrafts }) => {
  if ((materialCounts.images || 0) > 0 || (materialCounts.videos || 0) > 0) return "media_template";
  if (nestedDrafts > 0) return "compound_text_template";
  if ((trackTypes.sticker || 0) > 0 || (trackTypes.effect || 0) > 0) return "decorated_text_template";
  return "text_only_template";
};

const timingPolicyFor = ({ durationUs, trackTypes, styleSensitive }) => {
  const seconds = toSeconds(durationUs);
  const hasOnlyTextAudio = Object.keys(trackTypes).every((type) => ["text", "audio"].includes(type));
  const maxScale = seconds <= 2 ? 1.8 : seconds <= 4 ? 1.5 : 1.2;
  const minScale = seconds > 5 ? 0.8 : 0.65;
  return {
    original_duration_seconds: seconds,
    frame_alignment: "30fps_recommended",
    stretch_policy: hasOnlyTextAudio && !styleSensitive ? "scale_visual_timing" : "scale_with_manual_review",
    min_recommended_seconds: Number((seconds * minScale).toFixed(3)),
    max_recommended_seconds: Number((seconds * maxScale).toFixed(3)),
    can_extend_hold: true,
    can_loop_main_text: false,
  };
};

const riskListFor = ({ canvas, coverExists, trackTypes, materialCounts, textSlots, nestedDrafts, durationUs }) => {
  const risks = [];
  if (canvas.width !== 1920 || canvas.height !== 1080) risks.push({ code: "bad_canvas", severity: "blocker", message: "canvas is not 1920x1080" });
  if (!coverExists) risks.push({ code: "missing_cover", severity: "warning", message: "draft_cover.jpg is missing" });
  const complexTracks = Object.keys(trackTypes).filter((type) => !["text", "audio"].includes(type));
  if (complexTracks.length) risks.push({ code: "complex_tracks", severity: "review", message: `contains non text/audio tracks: ${complexTracks.join(", ")}` });
  if (nestedDrafts > 0) risks.push({ code: "nested_drafts", severity: "review", message: "contains compound/nested draft material; text replacement must recurse" });
  if ((materialCounts.video_effects || 0) + (materialCounts.effects || 0) + (materialCounts.stickers || 0) > 0) {
    risks.push({ code: "decorative_materials", severity: "review", message: "contains stickers/effects that need Jianying-open verification" });
  }
  const styleSensitive = textSlots.filter((slot) => slot.replacement_policy.preserve_style_ranges || slot.replacement_policy.preserve_line_breaks);
  if (styleSensitive.length) risks.push({ code: "style_sensitive_text", severity: "warning", message: `${styleSensitive.length} text slots require style/line preservation` });
  const tightSlots = textSlots.filter((slot) => slot.replacement_policy.safe_max_chars <= 2);
  if (tightSlots.length) risks.push({ code: "short_text_slots", severity: "warning", message: `${tightSlots.length} slots are limited to 1-2 chars` });
  if (toSeconds(durationUs) > 5) risks.push({ code: "long_template", severity: "warning", message: "template is longer than 5 seconds; planner should not compress heavily" });
  return risks;
};

const autoUseLevel = (risks) => {
  if (risks.some((risk) => risk.severity === "blocker")) return "blocked";
  if (risks.some((risk) => risk.severity === "review")) return "requires_jianying_open_test";
  return "safe_text_audio_candidate";
};

const analyzeTemplate = async (dir) => {
  const name = basename(dir);
  const id = safeId(name);
  const draftPath = join(dir, "draft_content.json");
  const metaPath = join(dir, "draft_meta_info.json");
  const coverPath = join(dir, "draft_cover.jpg");
  const draft = await readJsonFile(draftPath, null);
  const meta = await readJsonFile(metaPath, {});
  const info = await stat(dir);
  if (!draft) {
    return {
      id,
      name,
      folder_path: dir,
      draft_content_path: existsSync(draftPath) ? draftPath : "",
      readable: false,
      auto_use_level: "blocked",
      risks: [{ code: "unreadable_draft", severity: "blocker", message: "draft_content.json is missing or unreadable" }],
    };
  }
  const trackTypes = countTrackSegments(draft);
  const materialCounts = countMaterials(draft);
  const textSlots = collectTextSlots(draft, id);
  const nestedDrafts = Array.isArray(draft.materials?.drafts) ? draft.materials.drafts.length : 0;
  const canvas = {
    width: Number(draft.canvas_config?.width || 0),
    height: Number(draft.canvas_config?.height || 0),
    ratio: draft.canvas_config?.ratio || "",
  };
  const coverExists = existsSync(coverPath);
  const risks = riskListFor({ canvas, coverExists, trackTypes, materialCounts, textSlots, nestedDrafts, durationUs: draft.duration || 0 });
  const level = autoUseLevel(risks);
  const styleSensitive = risks.some((risk) => risk.code === "style_sensitive_text");
  return {
    id,
    name,
    folder_path: dir,
    draft_content_path: draftPath,
    draft_meta_path: existsSync(metaPath) ? metaPath : "",
    cover_path: coverExists ? coverPath : "",
    readable: true,
    draft_id: meta.draft_id || draft.id || "",
    modified_at: info.mtime.toISOString(),
    duration_us: Number(draft.duration || 0),
    duration_seconds: toSeconds(draft.duration || 0),
    canvas,
    roles: classifyTemplateRoles(name),
    visual_structure: visualStructureFor({ materialCounts, trackTypes, nestedDrafts }),
    track_types: trackTypes,
    material_counts: materialCounts,
    text_slot_count: textSlots.length,
    text_slots: textSlots,
    timing: timingPolicyFor({ durationUs: draft.duration || 0, trackTypes, styleSensitive }),
    media_requirements: {
      user_images: materialCounts.images || 0,
      user_videos: materialCounts.videos || 0,
      internal_stickers: materialCounts.stickers || 0,
      internal_effects: (materialCounts.effects || 0) + (materialCounts.video_effects || 0),
      nested_drafts: nestedDrafts,
    },
    replacement: {
      text_replacement: nestedDrafts > 0 ? "recursive_required" : "top_level_text_slots",
      image_replacement: (materialCounts.images || 0) > 0 ? "review_required" : "not_required",
      audio_policy: (materialCounts.audios || 0) > 0 ? "keep_template_sfx_by_default" : "no_template_sfx",
    },
    risks,
    auto_use_level: level,
    planner_ready: level !== "blocked",
    direct_draft_ready: level === "safe_text_audio_candidate",
  };
};

const buildMarkdownReport = (catalog) => {
  const lines = [];
  lines.push(`# 模板能力库 ${catalog.generated_date}`);
  lines.push("");
  lines.push("## 范围");
  lines.push("");
  lines.push(`- 模板根目录：\`${catalog.template_root}\``);
  lines.push(`- 扫描规则：目录名匹配 \`${catalog.filters.name_pattern}\``);
  lines.push(`- 输出 JSON：\`${catalog.output_path}\``);
  lines.push("");
  lines.push("## 总结");
  lines.push("");
  lines.push(`- 总模板数：${catalog.stats.total}`);
  lines.push(`- 可读模板：${catalog.stats.readable}`);
  lines.push(`- 画布合格 1920x1080：${catalog.stats.canvas_1920x1080}`);
  lines.push(`- 直接自动候选：${catalog.stats.safe_text_audio_candidate}`);
  lines.push(`- 需要剪映打开验证：${catalog.stats.requires_jianying_open_test}`);
  lines.push(`- 阻塞不可用：${catalog.stats.blocked}`);
  lines.push("");
  lines.push("## 入库表");
  lines.push("");
  lines.push("| 模板 | 时长 | 结构 | 自动等级 | 文字槽 | 主要风险 |");
  lines.push("| --- | ---: | --- | --- | ---: | --- |");
  for (const item of catalog.templates) {
    const risks = (item.risks || []).map((risk) => risk.code).join(", ") || "-";
    lines.push(`| ${item.name} | ${item.duration_seconds ?? "-"}s | ${item.visual_structure || "-"} | ${item.auto_use_level || "-"} | ${item.text_slot_count || 0} | ${risks} |`);
  }
  lines.push("");
  lines.push("## 文字槽规则");
  lines.push("");
  lines.push("原则：规划 Agent 不能把长句硬塞进短字槽。每个文字槽默认只能放“等长或更短”的视觉词；多行、多样式文本必须保留原来的行数和样式分段。");
  for (const item of catalog.templates.filter((template) => template.readable)) {
    lines.push("");
    lines.push(`### ${item.name}`);
    lines.push("");
    lines.push(`- 自动等级：${item.auto_use_level}`);
    lines.push(`- 角色：${item.roles.join(", ")}`);
    lines.push(`- 时长策略：${item.timing.stretch_policy}，建议 ${item.timing.min_recommended_seconds}s - ${item.timing.max_recommended_seconds}s`);
    lines.push(`- 替换策略：${item.replacement.text_replacement}`);
    if (item.risks.length) lines.push(`- 风险：${item.risks.map((risk) => `${risk.code}(${risk.severity})`).join(", ")}`);
    lines.push("");
    lines.push("| 槽位 | 原文字 | 安全字数 | 类型 | 样式分段 | 规则 |");
    lines.push("| --- | --- | ---: | --- | ---: | --- |");
    for (const slot of item.text_slots) {
      const text = String(slot.original_text || "").replace(/\n/g, "\\n").replace(/\|/g, "\\|");
      const rules = [
        slot.replacement_policy.preserve_line_breaks ? "保留换行" : "",
        slot.replacement_policy.preserve_style_ranges ? "保留样式分段" : "",
        slot.replacement_policy.mode,
      ].filter(Boolean).join("；");
      lines.push(`| ${slot.slot_id} | ${text} | ${slot.replacement_policy.safe_max_chars} | ${slot.slot_kind} | ${slot.style_range_count} | ${rules} |`);
    }
  }
  lines.push("");
  lines.push("## 给画面规划 Agent 的硬规则");
  lines.push("");
  lines.push("- 只能从 `planner_ready=true` 的模板里选；`blocked` 模板不得调用。");
  lines.push("- `requires_jianying_open_test` 只能进入实验草稿，不能直接进入生产草稿。");
  lines.push("- 每个视觉词长度必须小于等于对应文字槽 `safe_max_chars`。");
  lines.push("- `preserve_line_breaks=true` 的槽位必须保持原换行结构。");
  lines.push("- `preserve_style_ranges=true` 的槽位不能把所有样式扩到整句文本。");
  lines.push("- 模板主文字动画不能循环填时长；只能按 `timing.stretch_policy` 放慢或延长停留。");
  return `${lines.join("\n")}\n`;
};

export const buildJianyingTemplateCatalog = async ({
  root = DEFAULT_DRAFT_ROOT,
  output = DEFAULT_TEMPLATE_CATALOG_PATH,
  report = DEFAULT_TEMPLATE_REPORT_PATH,
  pattern = "^mb\\d+(?!\\d)",
} = {}) => {
  const normalizedRoot = resolve(root);
  const warnings = [];
  const regex = new RegExp(pattern);
  if (!existsSync(normalizedRoot)) throw new Error(`Template root not found: ${normalizedRoot}`);
  const entries = (await readdir(normalizedRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && regex.test(entry.name))
    .map((entry) => join(normalizedRoot, entry.name))
    .sort((a, b) => basename(a).localeCompare(basename(b), "zh-Hans-CN"));
  const templates = [];
  for (const dir of entries) {
    templates.push(await analyzeTemplate(dir));
  }
  const stats = {
    total: templates.length,
    readable: templates.filter((item) => item.readable).length,
    canvas_1920x1080: templates.filter((item) => item.canvas?.width === 1920 && item.canvas?.height === 1080).length,
    safe_text_audio_candidate: templates.filter((item) => item.auto_use_level === "safe_text_audio_candidate").length,
    requires_jianying_open_test: templates.filter((item) => item.auto_use_level === "requires_jianying_open_test").length,
    blocked: templates.filter((item) => item.auto_use_level === "blocked").length,
    text_slots: templates.reduce((sum, item) => sum + (item.text_slot_count || 0), 0),
  };
  const catalog = {
    ok: stats.blocked === 0,
    generated_at: new Date().toISOString(),
    generated_date: todayId,
    template_root: normalizedRoot,
    output_path: output ? resolve(output) : "",
    report_path: report ? resolve(report) : "",
    filters: { name_pattern: pattern },
    stats,
    templates,
    warnings,
  };
  if (output) await writeJsonFile(resolve(output), catalog);
  if (report) {
    await mkdir(dirname(resolve(report)), { recursive: true });
    await writeFile(resolve(report), buildMarkdownReport(catalog), "utf8");
  }
  return catalog;
};

const root = readOption("root", DEFAULT_DRAFT_ROOT);
const output = readOption("output", DEFAULT_TEMPLATE_CATALOG_PATH);
const report = readOption("report", DEFAULT_TEMPLATE_REPORT_PATH);
const pattern = readOption("pattern", "^mb\\d+(?!\\d)");
const catalog = await buildJianyingTemplateCatalog({ root, output, report, pattern });

console.log(
  JSON.stringify(
    {
      ok: catalog.ok,
      output: catalog.output_path,
      report: catalog.report_path,
      template_root: catalog.template_root,
      stats: catalog.stats,
      warnings: catalog.warnings,
    },
    null,
    2,
  ),
);
