import { existsSync } from "node:fs";
import { cp, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";

export const DEFAULT_PRESET_ROOT = "F:\\剪映数据\\预设\\JianyingPro Presets";
export const DEFAULT_CATALOG_PATH = resolve("jianying_preset_catalog.json");
export const DEFAULT_DRAFT_ROOT = "F:\\剪映数据\\草稿\\JianyingPro Drafts";
const execFileAsync = promisify(execFile);

export const presetRoot = () => resolve(process.env.JIANYING_PRESET_ROOT || DEFAULT_PRESET_ROOT);

export const isPathInside = (file, base) => {
  const rel = relative(base, file);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

export const readJsonFile = async (file, fallback = null) => {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
};

export const writeJsonFile = async (file, data) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(data, null, 2)}\n`, "utf8");
};

export const toPresetUrl = (file, root = presetRoot()) => {
  if (!file || !isPathInside(file, root)) return "";
  return `/jianying-presets/${relative(root, file).replace(/\\/g, "/").split("/").map(encodeURIComponent).join("/")}`;
};

const safeId = (value) =>
  String(value || "preset")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_\-\u4e00-\u9fa5]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || "preset";

const classifyPresetRole = (name) => {
  if (/开场|钩子|标题|小标题|六字中间|重点|毛刺|数字|金句/.test(name)) return "title_text";
  if (/提问|问题|疑问/.test(name)) return "question";
  if (/步骤|序号|流程|三排|多排|并列|字幕组/.test(name)) return "step";
  if (/风险|警告|避坑|注意/.test(name)) return "risk";
  if (/赞赏|结尾|CTA|领取|收尾/.test(name)) return "cta";
  if (/背景/.test(name)) return "background";
  return "general";
};

const enabledNamePattern = /小标题|重点|数字|提问|金句|步骤|序号|三排|多排|并列|字幕|开场|标题|风险|结尾|CTA|领取|六字中间/;

const resourceSummary = (draft) => {
  const materials = draft?.materials || {};
  const count = (key) => (Array.isArray(materials[key]) ? materials[key].length : 0);
  return {
    texts: count("texts"),
    audios: count("audios"),
    videos: count("videos"),
    images: count("images"),
    stickers: count("stickers"),
    effects: count("effects") + count("video_effects") + count("audio_effects"),
    animations: count("material_animations"),
  };
};

export const buildJianyingPresetCatalog = async ({ root = presetRoot(), output = DEFAULT_CATALOG_PATH } = {}) => {
  const normalizedRoot = resolve(root);
  const textRoot = join(normalizedRoot, "Text_V2");
  const combinationRoot = join(normalizedRoot, "Combination", "Presets");
  const resourceRoot = join(normalizedRoot, "Combination", "Resources");
  const warnings = [];
  const textPresets = [];
  const combinationPresets = [];
  const audioResources = [];

  if (existsSync(textRoot)) {
    const files = (await readdir(textRoot, { withFileTypes: true })).filter((entry) => entry.isFile() && entry.name.endsWith(".textpreset"));
    for (const fileEntry of files) {
      const file = join(textRoot, fileEntry.name);
      const data = await readJsonFile(file, {});
      const name = data.name || basename(file, ".textpreset");
      const cover = data.cover_image_path && existsSync(data.cover_image_path)
        ? data.cover_image_path
        : join(textRoot, `${basename(file, ".textpreset")}.jpeg`);
      textPresets.push({
        id: `text_${safeId(name)}`,
        kind: "text",
        name,
        role: classifyPresetRole(name),
        enabled: true,
        file,
        cover_path: existsSync(cover) ? cover : "",
        cover_url: existsSync(cover) ? toPresetUrl(cover, normalizedRoot) : "",
        font_name: data.style?.font_name || "",
        flower_res_id: data.style?.flowerResId || "",
        font_resource_id: data.style?.font_resource_id || "",
      });
    }
  } else {
    warnings.push(`Text preset folder not found: ${textRoot}`);
  }

  if (existsSync(combinationRoot)) {
    const dirs = (await readdir(combinationRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory());
    for (const dirEntry of dirs) {
      const dir = join(combinationRoot, dirEntry.name);
      const metadataFile = join(dir, `${dirEntry.name}.json`);
      const draftPath = join(dir, "preset_draft", "draft_content.json");
      const metadata = await readJsonFile(metadataFile, {});
      const draft = await readJsonFile(draftPath, null);
      const name = metadata.name || dirEntry.name;
      const coverPath = existsSync(join(dir, `${dirEntry.name}.jpeg`)) ? join(dir, `${dirEntry.name}.jpeg`) : "";
      combinationPresets.push({
        id: `combo_${safeId(name)}`,
        kind: "combination",
        name,
        role: classifyPresetRole(name),
        enabled: enabledNamePattern.test(name) && Boolean(draft),
        dir,
        metadata_file: existsSync(metadataFile) ? metadataFile : "",
        draft_path: existsSync(draftPath) ? draftPath : "",
        cover_path: coverPath,
        cover_url: coverPath ? toPresetUrl(coverPath, normalizedRoot) : "",
        duration_us: Number(metadata.rough_cut_duration || draft?.duration || 0),
        draft_version: metadata.draft_version || draft?.version || "",
        resources: resourceSummary(draft),
      });
    }
  } else {
    warnings.push(`Combination preset folder not found: ${combinationRoot}`);
  }

  if (existsSync(resourceRoot)) {
    const resourceFiles = await readdir(resourceRoot, { withFileTypes: true });
    for (const entry of resourceFiles) {
      if (!entry.isFile()) continue;
      const file = join(resourceRoot, entry.name);
      const extension = extname(entry.name).toLowerCase();
      if (![".mp3", ".aac", ".wav"].includes(extension)) continue;
      const info = await stat(file);
      audioResources.push({
        id: `sfx_${safeId(basename(entry.name, extension))}`,
        kind: "audio",
        name: entry.name,
        file,
        size: info.size,
        extension,
        role: /warning|alert|警/i.test(entry.name) ? "risk" : "accent",
      });
    }
  }

  const catalog = {
    ok: true,
    generated_at: new Date().toISOString(),
    preset_root: normalizedRoot,
    stats: {
      text_presets: textPresets.length,
      combination_presets: combinationPresets.length,
      enabled_combination_presets: combinationPresets.filter((item) => item.enabled).length,
      audio_resources: audioResources.length,
    },
    text_presets: textPresets,
    combination_presets: combinationPresets,
    audio_resources: audioResources,
    warnings,
  };

  if (output) await writeJsonFile(resolve(output), catalog);
  return catalog;
};

export const loadOrBuildCatalog = async (catalogPath = DEFAULT_CATALOG_PATH) => {
  const existing = await readJsonFile(resolve(catalogPath), null);
  if (existing?.ok) return existing;
  return buildJianyingPresetCatalog({ output: catalogPath });
};

export const findLatestRewriteRoot = async (root = resolve("workbench_rewrites")) => {
  const entries = existsSync(root)
    ? (await readdir(root, { withFileTypes: true })).filter((entry) => entry.isDirectory())
    : [];
  let latest = null;
  for (const entry of entries) {
    const dir = join(root, entry.name);
    const info = await stat(dir);
    if (!latest || info.mtimeMs > latest.mtimeMs) latest = { dir, mtimeMs: info.mtimeMs };
  }
  return latest?.dir || "";
};

export const normalizeRewriteRoot = async (value = "") => {
  if (value) return resolve(value);
  const latest = await findLatestRewriteRoot();
  if (!latest) throw new Error("No rewrite folder found. Run rewrite first.");
  return latest;
};

export const loadRewriteInputs = async (rewriteRoot = "") => {
  const root = await normalizeRewriteRoot(rewriteRoot);
  return {
    rewrite_root: root,
    segments: await readJsonFile(join(root, "rewrite_segments.json"), []),
    material_requirements: await readJsonFile(join(root, "material_requirements.json"), []),
    import_asset_context: await readJsonFile(join(root, "import_asset_context.json"), {}),
    source_brief: await readJsonFile(join(root, "source_brief.json"), {}),
  };
};

const clipText = (text, max) => String(text || "").trim().replace(/\s+/g, "").slice(0, max);

const mapSceneRole = (segment = {}) => {
  const role = segment.section_role || segment.display_role || "";
  if (/hook|hero/.test(role)) return "hook";
  if (/warning|risk/.test(role) || /risk/.test(segment.claim_type || "")) return "risk";
  if (/cta/.test(role)) return "cta";
  if (/step|method/.test(role) || /method/.test(segment.claim_type || "")) return "step";
  if (/proof|claim|demand|marketplace|result/.test(role) || /claim/.test(segment.claim_type || "")) return "proof";
  return "problem";
};

const visualTypeFor = (sceneRole, assetCount) => {
  if (sceneRole === "hook") return "开场大字";
  if (sceneRole === "step") return "步骤说明";
  if (sceneRole === "cta") return "结论 CTA";
  if (assetCount >= 2) return "两图对比";
  if (assetCount >= 1) return "单图证明";
  if (sceneRole === "proof") return "待补素材提示";
  return "纯大字";
};

const estimatedVoiceDuration = (text) => {
  const cleaned = String(text || "").replace(/\s+/g, "");
  const chineseCount = [...cleaned].length;
  return Math.max(1.2, Math.min(7.0, chineseCount / 6.8 + 0.25));
};

const minReadableHold = (visualType, asset = {}) => {
  const text = [
    visualType,
    asset.role,
    asset.purpose,
    asset.query,
    asset.capture_spec?.target_kind,
    asset.capture_spec?.evidence_goal,
  ].join(" ");
  if (/两图|对比/.test(visualType)) return 3.5;
  if (/聊天|订单|表格|长截图|网页|详情|指标|浏览|想要|数据/.test(text)) return 4.5;
  if (/截图|证明|闲鱼|搜索|飞书/.test(text)) return 3.5;
  if (/纯大字|开场/.test(visualType)) return 1.6;
  return 2.2;
};

const selectPreset = (catalog, sceneRole, visualType) => {
  const combinations = (catalog.combination_presets || []).filter((item) => item.enabled);
  const texts = (catalog.text_presets || []).filter((item) => item.enabled !== false);
  const matchRole = (item) =>
    item.role === sceneRole ||
    (sceneRole === "hook" && item.role === "title_text") ||
    (sceneRole === "proof" && /小标题|重点|数字|字幕/.test(item.name)) ||
    (sceneRole === "step" && /步骤|序号|三排|多排|并列|字幕/.test(item.name)) ||
    (sceneRole === "cta" && /金句|结尾|赞赏|领取|CTA/.test(item.name));
  const combo = combinations.find(matchRole) || combinations.find((item) => /字幕|标题/.test(item.name)) || combinations[0] || null;
  const text = texts.find(matchRole) || texts[0] || null;
  return {
    combination_id: combo?.id || "",
    combination_name: combo?.name || "",
    combination_draft_path: combo?.draft_path || "",
    text_preset_id: text?.id || "",
    text_preset_name: text?.name || "",
    visual_type: visualType,
  };
};

const selectSfx = (catalog, sceneRole) => {
  const resources = catalog.audio_resources || [];
  const roleMatch = resources.find((item) => item.role === sceneRole);
  const fallback = resources[0];
  const selected = roleMatch || fallback;
  return selected ? { id: selected.id, name: selected.name, file: selected.file } : null;
};

const segmentAssets = (segment, materialRequirements) => {
  const refs = Array.isArray(segment.asset_refs) ? segment.asset_refs : [];
  const slots = Array.isArray(segment.material_slots) ? segment.material_slots : [];
  const matchedRequirements = materialRequirements.filter(
    (item) => item.segment_id === segment.segment_id || item.segment_order === segment.order,
  );
  return [...refs, ...slots, ...matchedRequirements].filter(Boolean);
};

const cleanVoiceText = (text) =>
  String(text || "")
    .replace(/\[[^\]]{0,240}\]/g, "")
    .replace(/\s+/g, "")
    .trim();

const splitIntoSentences = (text) => {
  const cleaned = cleanVoiceText(text);
  if (!cleaned) return [];
  const parts = cleaned.match(/[^。！？!?；;：:]+[。！？!?；;：:]?/g) || [cleaned];
  const chunks = [];
  let buffer = "";
  const splitLongPart = (part, size = 24) => {
    const chars = [...part];
    const result = [];
    for (let index = 0; index < chars.length; index += size) {
      result.push(chars.slice(index, index + size).join(""));
    }
    return result;
  };
  const flush = () => {
    if (buffer) chunks.push(buffer);
    buffer = "";
  };

  for (const part of parts.flatMap((item) => splitLongPart(item.trim())).filter(Boolean)) {
    const next = `${buffer}${part}`;
    const nextLength = [...next].length;
    if (buffer && nextLength > 28) {
      flush();
      buffer = part;
    } else {
      buffer = next;
    }
    if ([...buffer].length >= 18 && /[。！？!?；;]/.test(buffer.at(-1) || "")) flush();
  }
  flush();
  return chunks.length ? chunks : [cleaned];
};

const textIncludesAny = (text, words) => words.some((word) => String(text || "").includes(word));

const refineSceneRole = (segment, text, index) => {
  const base = mapSceneRole(segment);
  if (index === 0 && base === "hook") return "hook";
  if (textIncludesAny(text, ["最后", "领取", "评论", "666", "下期", "再见", "CTA"])) return "cta";
  if (textIncludesAny(text, ["注意", "不要", "违规", "侵权", "隐私", "风险", "边界", "别"])) return "risk";
  if (textIncludesAny(text, ["第一天", "第二天", "第三天", "步骤", "先", "再", "然后", "下载", "注册", "上架", "自动"])) return "step";
  if (textIncludesAny(text, ["证明", "需求", "刚需", "搜索", "浏览", "想要", "数据", "成交", "收益", "标价", "实际", "价格", "一单"])) return "proof";
  if (textIncludesAny(text, ["为什么", "问题", "痛点", "客户", "买的"])) return "problem";
  return base === "hook" ? "problem" : base;
};

const deriveScreenText = (sceneText, segment) => {
  const text = cleanVoiceText(sceneText || segment.title || "");
  const rules = [
    [/(\d+(?:\.\d+)?[万千百]?[人次]?想要)/, "$1"],
    [/(\d+(?:\.\d+)?[万千百]?[次]?浏览)/, "$1"],
    [/页面标价\s*([0-9]+(?:\.[0-9]+)?)/, "标价$1"],
    [/实际是\s*([0-9]+(?:\.[0-9]+)?)/, "实际$1"],
    [/一套课程/, "只给一套课程"],
    [/四件事/, "四件事讲清楚"],
    [/到底卖什么/, "到底卖什么"],
    [/项目本质/, "项目本质"],
    [/不卖实物/, "不卖实物"],
    [/虚拟类产品/, "卖虚拟产品"],
    [/不是让你自己/, "不是自己恢复"],
    [/客户买的不是/, "买的是解决办法"],
    [/边界/, "这是边界"],
    [/自动发货/, "自动发货"],
    [/新手执行/, "新手执行步骤"],
    [/第一天/, "第一天看同行"],
    [/第二天/, "第二天搭账号"],
    [/第三天/, "第三天跑交付"],
  ];

  for (const [pattern, replacement] of rules) {
    const match = text.match(pattern);
    if (!match) continue;
    return clipText(String(replacement).replace("$1", match[1] || match[0]), 16);
  }

  const clauses = text
    .split(/[，。！？!?；;：:、]/)
    .map((item) => item.trim())
    .filter((item) => [...item].length >= 3);
  const picked = clauses.find((item) => [...item].length <= 16) || clauses[0] || text;
  return clipText(picked, 16);
};

const screenTextFrom = (sceneText, segment, index) => {
  const configured = Array.isArray(segment.screen_text) ? segment.screen_text[index] : index === 0 ? segment.screen_text : "";
  const derived = deriveScreenText(sceneText, segment);
  const source = index === 0 ? configured || derived : derived || configured || segment.keywords?.[index];
  return clipText(source, 16);
};

const highlightTextFrom = (sceneText, segment, index) => {
  const configured = index === 0 ? segment.highlight_text : segment.keywords?.[index] || "";
  if (configured) return clipText(configured, 12);
  const match = String(sceneText || "").match(/[0-9]+(?:\.[0-9]+)?[万亿千百]?|[一二三四五六七八九十]天|[^\s，。！？!?；;：:]{2,8}/u);
  return clipText(match?.[0] || "", 12);
};

const shouldAttachAssetToScene = (sceneRole, hasAssets, index) => {
  if (!hasAssets) return false;
  if (["hook", "proof", "step"].includes(sceneRole)) return true;
  return index === 0;
};

const expandSegmentForStoryboard = (segment, materialRequirements) => {
  const sentences = splitIntoSentences(segment.voice_text || segment.title);
  const assets = segmentAssets(segment, materialRequirements);
  const result = [];
  let assetCursor = 0;

  for (const [index, voiceText] of sentences.entries()) {
    const sceneRole = refineSceneRole(segment, voiceText, index);
    const attachAsset = shouldAttachAssetToScene(sceneRole, assets.length > assetCursor, index);
    const sceneAssets = attachAsset ? [assets[assetCursor++]] : [];
    result.push({
      segment,
      source_segment_id: segment.segment_id || "",
      sub_index: index + 1,
      voice_text: voiceText,
      screen_text: screenTextFrom(voiceText, segment, index),
      highlight_text: highlightTextFrom(voiceText, segment, index),
      scene_role: sceneRole,
      assets: sceneAssets,
    });
  }

  if (!result.length) {
    result.push({
      segment,
      source_segment_id: segment.segment_id || "",
      sub_index: 1,
      voice_text: String(segment.voice_text || segment.title || "").trim(),
      screen_text: screenTextFrom(segment.title || "", segment, 0),
      highlight_text: highlightTextFrom(segment.title || "", segment, 0),
      scene_role: mapSceneRole(segment),
      assets: assets.slice(0, 1),
    });
  }

  return result;
};

export const buildJianyingStoryboard = async ({
  rewriteRoot = "",
  catalogPath = DEFAULT_CATALOG_PATH,
  output = "",
  maxDuration = 30,
} = {}) => {
  const inputs = await loadRewriteInputs(rewriteRoot);
  const catalog = await loadOrBuildCatalog(catalogPath);
  const scenes = inputs.segments.flatMap((segment) => expandSegmentForStoryboard(segment, inputs.material_requirements));
  const cards = [];
  let cursor = 0;

  for (const [index, scene] of scenes.entries()) {
    if (maxDuration > 0 && cursor >= maxDuration) break;
    const { segment } = scene;
    const assets = scene.assets || [];
    const primaryAsset = assets[0] || null;
    const sceneRole = scene.scene_role || mapSceneRole(segment);
    const visualType = visualTypeFor(sceneRole, assets.length);
    const minHold = minReadableHold(visualType, primaryAsset || {});
    const voiceDuration = estimatedVoiceDuration(scene.voice_text || segment.voice_text || segment.title);
    const duration = Math.max(voiceDuration, minHold);
    if (maxDuration > 0 && cursor + duration > maxDuration && cards.length > 0) break;
    const end = cursor + duration;
    const preset = selectPreset(catalog, sceneRole, visualType);
    const sfx = ["hook", "risk", "cta"].includes(sceneRole) ? selectSfx(catalog, sceneRole) : null;

    cards.push({
      card_id: `jy_card_${String(index + 1).padStart(3, "0")}`,
      source_segment_id: segment.segment_id || "",
      source_sub_index: scene.sub_index,
      order: index + 1,
      voice_text: String(scene.voice_text || segment.voice_text || segment.title || "").trim(),
      screen_text: scene.screen_text,
      highlight_text: scene.highlight_text,
      scene_role: sceneRole,
      visual_type: visualType,
      evidence_need: String(primaryAsset?.purpose || primaryAsset?.reason || primaryAsset?.query || segment.visual_task || "").slice(0, 160),
      primary_asset: primaryAsset
        ? {
            asset_id: primaryAsset.asset_id || primaryAsset.task_id || "",
            source: primaryAsset.source || primaryAsset.acquisition_source || "",
            local_path: primaryAsset.local_path || primaryAsset.file || "",
            local_url: primaryAsset.local_url || "",
            purpose: primaryAsset.purpose || primaryAsset.reason || "",
            status: primaryAsset.status || "",
          }
        : null,
      preset_ref: preset,
      sfx_ref: sfx,
      timing: {
        start: Number(cursor.toFixed(3)),
        end: Number(end.toFixed(3)),
        duration: Number((end - cursor).toFixed(3)),
        min_readable_hold: minHold,
        voice_estimate: Number(voiceDuration.toFixed(3)),
        screenshot_in: primaryAsset ? 0.32 : 0,
        screenshot_out: primaryAsset ? 0.2 : 0,
        text_delay: primaryAsset ? 0.22 : 0,
        text_in: 0.26,
        text_out: 0.18,
      },
    });
    cursor = end;
  }

  const storyboard = {
    ok: true,
    generated_at: new Date().toISOString(),
    rewrite_root: inputs.rewrite_root,
    catalog_path: resolve(catalogPath),
    max_duration: maxDuration,
    duration: Number(cursor.toFixed(3)),
    truncated: maxDuration > 0 && inputs.segments.length > cards.length,
    cards,
    rules: {
      pure_text: "1.2-2.0s",
      simple_screenshot: ">=2.2s",
      dense_screenshot: ">=3.5s",
      table_order_chat_longpage: ">=4.5s",
      two_image_compare: ">=3.5s, both visible >=2.2s",
      screenshot_in: "0.25-0.45s",
      screenshot_out: "0.15-0.25s",
    },
  };

  const outputFile = output ? resolve(output) : join(inputs.rewrite_root, "jianying_storyboard.json");
  await writeJsonFile(outputFile, storyboard);
  return { ...storyboard, output: outputFile };
};

export const checkJianyingStoryboard = async (storyboardPath) => {
  const storyboard = await readJsonFile(resolve(storyboardPath), null);
  if (!storyboard) throw new Error(`Storyboard not found or invalid: ${storyboardPath}`);
  const errors = [];
  const warnings = [];
  const cards = Array.isArray(storyboard.cards) ? storyboard.cards : [];

  if (cards.length < 1) errors.push({ rule: "empty_storyboard", message: "No storyboard cards generated." });
  if (cards.length > 20) warnings.push({ rule: "too_many_cards", message: `Storyboard has ${cards.length} cards; first MVP should stay within 20.` });

  for (const card of cards) {
    if ([...String(card.screen_text || "")].length > 16) {
      errors.push({ rule: "screen_text_too_long", card_id: card.card_id, message: "Screen text exceeds 16 chars." });
    }
    if ([...String(card.highlight_text || "")].length > 12) {
      errors.push({ rule: "highlight_text_too_long", card_id: card.card_id, message: "Highlight text exceeds 12 chars." });
    }
    if (/证明|单图|两图/.test(card.visual_type || "") && !card.primary_asset) {
      warnings.push({ rule: "proof_without_asset", card_id: card.card_id, message: "Proof-style card has no primary asset." });
    }
    if ((card.timing?.duration || 0) + 0.001 < (card.timing?.min_readable_hold || 0)) {
      errors.push({ rule: "below_min_readable_hold", card_id: card.card_id, message: "Card duration is below minimum readable hold." });
    }
    const text = [card.evidence_need, card.primary_asset?.purpose, card.primary_asset?.source].join(" ");
    if (/成交|收益|爆款/.test(text) && /search|搜索|demand/.test(text)) {
      errors.push({ rule: "search_asset_as_result_proof", card_id: card.card_id, message: "Search material cannot prove sales/revenue/hit claim." });
    }
  }

  return {
    ok: errors.length === 0,
    checked_at: new Date().toISOString(),
    storyboard: resolve(storyboardPath),
    cards: cards.length,
    errors,
    warnings,
  };
};

const escapeHtml = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  }[char]));

const safeScriptJson = (value) => JSON.stringify(value, null, 2).replace(/</g, "\\u003c");

const toJianyingPath = (file) => resolve(file).replace(/\\/g, "/");

const updateCopiedDraftMeta = async (draftRoot, draftName) => {
  const metaPath = join(draftRoot, "draft_meta_info.json");
  const meta = await readJsonFile(metaPath, null);
  if (!meta) return false;
  const now = Math.floor(Date.now() / 1000);
  const nextMeta = {
    ...meta,
    cloud_draft_cover: false,
    cloud_draft_sync: false,
    draft_fold_path: toJianyingPath(draftRoot),
    draft_id: randomUUID().toUpperCase(),
    draft_name: draftName,
    draft_root_path: toJianyingPath(dirname(draftRoot)),
    tm_draft_create: now,
    tm_draft_modified: now,
  };
  await writeJsonFile(metaPath, nextMeta);
  return true;
};

const seconds = (value) => Number(value || 0).toFixed(3).replace(/\.?0+$/, "");

const toMicroseconds = (secondsValue) => Math.round(Number(secondsValue || 0) * 1_000_000);

const draftTimelineDurationUs = (draft) =>
  Math.max(
    Number(draft.duration || 0),
    ...((draft.tracks || []).flatMap((track) => track.segments || []).map((segment) => {
      const range = segment.target_timerange || {};
      return Number(range.start || 0) + Number(range.duration || 0);
    })),
    0,
  );

const capcutCliCommand = () => {
  const localEntry = resolve("node_modules", "capcut-cli", "dist", "index.js");
  if (existsSync(localEntry)) return { bin: process.execPath, prefix: [localEntry] };
  return { bin: process.platform === "win32" ? "npx.cmd" : "npx", prefix: ["--yes", "capcut-cli@0.9.0"] };
};

const runCapcutCli = async (args, { cwd = process.cwd() } = {}) => {
  const { bin, prefix } = capcutCliCommand();
  try {
    const { stdout } = await execFileAsync(bin, [...prefix, ...args], {
      cwd,
      windowsHide: true,
      maxBuffer: 20 * 1024 * 1024,
    });
    return stdout.trim();
  } catch (error) {
    const detail = [error.stdout, error.stderr, error.message].filter(Boolean).join("\n").trim();
    throw new Error(`capcut-cli failed: ${detail}`);
  }
};

const firstExistingStoryboardAsset = (cards = []) =>
  cards
    .map((card) => card.primary_asset?.local_path || "")
    .find((file) => file && existsSync(file));

const normalizeDraftShellAfterCli = async (draftRoot, draftName) => {
  const draftPath = join(draftRoot, "draft_content.json");
  const draft = await readJsonFile(draftPath, null);
  if (!draft) return null;
  const durationUs = draftTimelineDurationUs(draft);
  draft.name = draftName;
  draft.duration = durationUs;
  draft.canvas_config = {
    ...(draft.canvas_config || {}),
    width: 1080,
    height: 1920,
    ratio: "9:16",
  };
  await writeJsonFile(draftPath, draft);

  const metaPath = join(draftRoot, "draft_meta_info.json");
  const meta = await readJsonFile(metaPath, null);
  if (meta) {
    const now = Math.floor(Date.now() / 1000);
    await writeJsonFile(metaPath, {
      ...meta,
      cloud_draft_cover: false,
      cloud_draft_sync: false,
      draft_fold_path: toJianyingPath(draftRoot),
      draft_name: draftName,
      draft_root_path: toJianyingPath(dirname(draftRoot)),
      tm_duration: durationUs,
      tm_draft_modified: now,
    });
  }
  return durationUs;
};

const writeVisibleDraftTimeline = async (draftRoot, cards = [], draftName) => {
  if (!cards.length || !existsSync(join(draftRoot, "draft_content.json"))) {
    return { ok: false, reason: "missing_draft_or_cards" };
  }

  const totalSeconds = Math.max(...cards.map((card) => Number(card.timing?.end || 0)), 0);
  const backgroundAsset = firstExistingStoryboardAsset(cards);
  const written = {
    background_asset: backgroundAsset || "",
    title_segments: 0,
    subtitle_segments: 0,
  };

  if (backgroundAsset && totalSeconds > 0) {
    await runCapcutCli([
      "add-video",
      draftRoot,
      backgroundAsset,
      "0",
      seconds(totalSeconds),
      "--track-name",
      "background",
      "--jianying",
      "--quiet",
    ]);
  }

  for (const card of cards) {
    const start = Number(card.timing?.start || 0);
    const duration = Math.max(Number(card.timing?.duration || 0), 0.1);
    if (card.screen_text) {
      await runCapcutCli([
        "add-text",
        draftRoot,
        seconds(start),
        seconds(duration),
        card.screen_text,
        "--font-size",
        "22",
        "--color",
        "#FFD54A",
        "--x",
        "0",
        "--y",
        "-0.52",
        "--track-name",
        "title",
        "--jianying",
        "--quiet",
      ]);
      written.title_segments += 1;
    }
    if (card.voice_text) {
      await runCapcutCli([
        "add-text",
        draftRoot,
        seconds(start),
        seconds(duration),
        card.voice_text,
        "--font-size",
        "8",
        "--color",
        "#FFFFFF",
        "--x",
        "0",
        "--y",
        "0.72",
        "--track-name",
        "subtitle",
        "--jianying",
        "--quiet",
      ]);
      written.subtitle_segments += 1;
    }
  }

  const durationUs = await normalizeDraftShellAfterCli(draftRoot, draftName);
  return {
    ok: true,
    ...written,
    duration_us: durationUs ?? toMicroseconds(totalSeconds),
  };
};

const buildDraftPreviewHtml = (manifest) => {
  const cards = (manifest.cards || []).map((card) => ({
    card_id: card.card_id || "",
    start: Number(card.timing?.start || 0),
    end: Number(card.timing?.end || 0),
    duration: Number(card.timing?.duration || 0),
    voice_text: card.voice_text || "",
    screen_text: card.screen_text || "",
    highlight_text: card.highlight_text || "",
    scene_role: card.scene_role || "",
    visual_type: card.visual_type || "",
    evidence_need: card.evidence_need || "",
    asset_url: card.primary_asset?.local_url || "",
    asset_id: card.primary_asset?.asset_id || "",
    preset_name: card.preset_ref?.combination_name || card.preset_ref?.text_preset_name || "",
    sfx_name: card.sfx_ref?.name || "",
  }));
  const duration = Math.max(0, ...cards.map((card) => card.end || 0));
  const previewData = {
    title: "剪映分镜预览",
    generated_at: manifest.generated_at,
    duration,
    cards,
  };

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(previewData.title)}</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #111315;
      --panel: #1b1f23;
      --panel-soft: #23282e;
      --line: #343b43;
      --text: #f7f4ed;
      --muted: #aab2bc;
      --accent: #f4c84a;
      --blue: #6ab6ff;
      --red: #ff6d64;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: var(--bg);
      color: var(--text);
      font-family: "Microsoft YaHei", "PingFang SC", system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
    }
    main {
      display: grid;
      grid-template-columns: minmax(320px, 430px) minmax(360px, 1fr);
      gap: 24px;
      width: min(1180px, calc(100vw - 32px));
      margin: 0 auto;
      padding: 24px 0;
      align-items: start;
    }
    .stage-shell {
      position: sticky;
      top: 18px;
      display: grid;
      gap: 14px;
    }
    .phone {
      position: relative;
      width: min(100%, 390px);
      aspect-ratio: 9 / 16;
      overflow: hidden;
      border: 1px solid var(--line);
      border-radius: 20px;
      background: #070809;
      box-shadow: 0 18px 60px rgba(0, 0, 0, 0.42);
    }
    .asset {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      background: radial-gradient(circle at 35% 22%, rgba(255, 255, 255, 0.1), transparent 34%), #0d1114;
    }
    .asset img {
      width: 100%;
      height: 100%;
      object-fit: contain;
      display: block;
    }
    .asset-placeholder {
      padding: 26px;
      color: var(--muted);
      text-align: center;
      line-height: 1.7;
      border: 1px dashed rgba(255, 255, 255, 0.22);
      margin: 22px;
      border-radius: 14px;
    }
    .caption {
      position: absolute;
      left: 20px;
      right: 20px;
      bottom: 74px;
      display: grid;
      gap: 10px;
      text-align: center;
    }
    .screen-text {
      display: inline-block;
      justify-self: center;
      max-width: 100%;
      padding: 10px 14px;
      border-radius: 8px;
      background: rgba(10, 12, 14, 0.82);
      border: 1px solid rgba(255, 255, 255, 0.16);
      color: #fff4bf;
      font-size: 30px;
      font-weight: 900;
      line-height: 1.15;
      text-shadow: 0 2px 0 rgba(0, 0, 0, 0.5);
      word-break: break-word;
    }
    .highlight {
      justify-self: center;
      max-width: 100%;
      padding: 6px 10px;
      border-radius: 999px;
      background: var(--accent);
      color: #14110a;
      font-weight: 800;
      line-height: 1.2;
    }
    .meta-strip {
      position: absolute;
      left: 14px;
      right: 14px;
      top: 14px;
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
      font-size: 12px;
    }
    .pill {
      padding: 5px 8px;
      border-radius: 999px;
      background: rgba(0, 0, 0, 0.52);
      border: 1px solid rgba(255, 255, 255, 0.15);
      color: var(--text);
    }
    .voice {
      position: absolute;
      left: 16px;
      right: 16px;
      bottom: 16px;
      padding: 10px 12px;
      border-radius: 10px;
      background: rgba(0, 0, 0, 0.72);
      color: #f2f2f2;
      font-size: 14px;
      line-height: 1.45;
      max-height: 74px;
      overflow: hidden;
    }
    .controls {
      display: grid;
      gap: 10px;
      width: min(100%, 390px);
      padding: 14px;
      border: 1px solid var(--line);
      border-radius: 12px;
      background: var(--panel);
    }
    .control-row {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    button {
      border: 0;
      border-radius: 8px;
      padding: 9px 13px;
      background: var(--accent);
      color: #15130d;
      font-weight: 800;
      cursor: pointer;
    }
    input[type="range"] {
      flex: 1;
      accent-color: var(--accent);
    }
    .time {
      min-width: 96px;
      text-align: right;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .side {
      display: grid;
      gap: 14px;
    }
    h1 {
      margin: 0;
      font-size: 22px;
      line-height: 1.3;
    }
    .sub {
      margin: -6px 0 4px;
      color: var(--muted);
      line-height: 1.6;
    }
    .cards {
      display: grid;
      gap: 10px;
    }
    .card {
      display: grid;
      grid-template-columns: 74px 1fr;
      gap: 12px;
      padding: 12px;
      border: 1px solid var(--line);
      border-radius: 10px;
      background: var(--panel);
      cursor: pointer;
    }
    .card.active {
      border-color: var(--accent);
      background: #26251e;
    }
    .thumb {
      width: 74px;
      aspect-ratio: 9 / 16;
      border-radius: 8px;
      overflow: hidden;
      background: var(--panel-soft);
      display: grid;
      place-items: center;
      color: var(--muted);
      font-size: 12px;
    }
    .thumb img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .card-body {
      min-width: 0;
      display: grid;
      gap: 6px;
    }
    .card-title {
      font-weight: 850;
      color: #fff2bd;
      overflow-wrap: anywhere;
    }
    .card-voice {
      color: var(--text);
      line-height: 1.5;
    }
    .card-meta {
      display: flex;
      gap: 6px;
      flex-wrap: wrap;
      color: var(--muted);
      font-size: 12px;
    }
    .tag {
      padding: 3px 7px;
      border-radius: 999px;
      background: var(--panel-soft);
      border: 1px solid var(--line);
    }
    @media (max-width: 840px) {
      main {
        grid-template-columns: 1fr;
        width: min(100vw - 24px, 520px);
        padding: 12px 0 20px;
      }
      .stage-shell { position: static; }
      .phone, .controls { margin: 0 auto; }
    }
  </style>
</head>
<body>
  <main>
    <section class="stage-shell">
      <div class="phone" aria-label="分镜播放预览">
        <div class="asset" id="asset"></div>
        <div class="meta-strip">
          <span class="pill" id="role"></span>
          <span class="pill" id="visual"></span>
        </div>
        <div class="caption">
          <div class="screen-text" id="screenText"></div>
          <div class="highlight" id="highlight"></div>
        </div>
        <div class="voice" id="voiceText"></div>
      </div>
      <div class="controls">
        <div class="control-row">
          <button id="playButton" type="button">播放</button>
          <input id="scrubber" type="range" min="0" max="${duration.toFixed(3)}" value="0" step="0.01" aria-label="时间轴">
          <span class="time" id="timeText">0.0 / ${duration.toFixed(1)}s</span>
        </div>
        <div class="sub" id="presetText"></div>
      </div>
    </section>
    <section class="side">
      <h1>剪映分镜预览</h1>
      <p class="sub">这是当前剪映草稿包的播放式预览，用来检查节奏、截图停留时间、屏幕大字和素材匹配；它还不是剪映导出的 mp4。</p>
      <div class="cards" id="cards"></div>
    </section>
  </main>
  <script>
    const preview = ${safeScriptJson(previewData)};
    const cardsEl = document.getElementById("cards");
    const assetEl = document.getElementById("asset");
    const screenTextEl = document.getElementById("screenText");
    const highlightEl = document.getElementById("highlight");
    const voiceTextEl = document.getElementById("voiceText");
    const roleEl = document.getElementById("role");
    const visualEl = document.getElementById("visual");
    const presetTextEl = document.getElementById("presetText");
    const playButton = document.getElementById("playButton");
    const scrubber = document.getElementById("scrubber");
    const timeText = document.getElementById("timeText");
    let currentTime = 0;
    let playing = false;
    let lastTick = 0;

    const formatTime = (value) => value.toFixed(1) + "s";
    const escapeText = (value) => String(value || "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[char]));

    const currentCard = () =>
      preview.cards.find((card) => currentTime >= card.start && currentTime < card.end) ||
      preview.cards[preview.cards.length - 1] ||
      null;

    const renderList = () => {
      cardsEl.innerHTML = preview.cards.map((card, index) => {
        const thumb = card.asset_url
          ? '<img src="' + escapeText(card.asset_url) + '" alt="">'
          : '<span>' + escapeText(card.visual_type || "大字") + '</span>';
        return '<article class="card" data-index="' + index + '">' +
          '<div class="thumb">' + thumb + '</div>' +
          '<div class="card-body">' +
          '<div class="card-title">' + escapeText(card.screen_text || card.card_id) + '</div>' +
          '<div class="card-voice">' + escapeText(card.voice_text) + '</div>' +
          '<div class="card-meta">' +
          '<span class="tag">' + escapeText(formatTime(card.start)) + "-" + escapeText(formatTime(card.end)) + '</span>' +
          '<span class="tag">' + escapeText(card.scene_role) + '</span>' +
          '<span class="tag">' + escapeText(card.visual_type) + '</span>' +
          '</div>' +
          '</div>' +
          '</article>';
      }).join("");
      for (const item of cardsEl.querySelectorAll(".card")) {
        item.addEventListener("click", () => {
          const card = preview.cards[Number(item.dataset.index)];
          currentTime = card ? card.start : 0;
          render();
        });
      }
    };

    const render = () => {
      const card = currentCard();
      scrubber.value = String(Math.min(currentTime, preview.duration));
      timeText.textContent = formatTime(Math.min(currentTime, preview.duration)) + " / " + formatTime(preview.duration);
      if (!card) {
        assetEl.innerHTML = '<div class="asset-placeholder">没有可预览的分镜</div>';
        return;
      }
      assetEl.innerHTML = card.asset_url
        ? '<img src="' + escapeText(card.asset_url) + '" alt="' + escapeText(card.asset_id) + '">'
        : '<div class="asset-placeholder">纯文字 / 待补素材<br>' + escapeText(card.evidence_need || card.visual_type) + '</div>';
      screenTextEl.textContent = card.screen_text || card.card_id;
      highlightEl.textContent = card.highlight_text || card.visual_type || "";
      highlightEl.style.display = card.highlight_text ? "inline-block" : "none";
      voiceTextEl.textContent = card.voice_text || "";
      roleEl.textContent = card.scene_role || "scene";
      visualEl.textContent = card.visual_type || "visual";
      presetTextEl.textContent = card.preset_name
        ? "预设：" + card.preset_name + (card.sfx_name ? " / 音效：" + card.sfx_name : "")
        : "预设：未匹配";
      for (const [index, item] of [...cardsEl.querySelectorAll(".card")].entries()) {
        item.classList.toggle("active", preview.cards[index]?.card_id === card.card_id);
      }
    };

    const tick = (timestamp) => {
      if (!playing) return;
      if (!lastTick) lastTick = timestamp;
      currentTime += (timestamp - lastTick) / 1000;
      lastTick = timestamp;
      if (currentTime >= preview.duration) {
        currentTime = preview.duration;
        playing = false;
        playButton.textContent = "重播";
      }
      render();
      if (playing) requestAnimationFrame(tick);
    };

    playButton.addEventListener("click", () => {
      if (currentTime >= preview.duration) currentTime = 0;
      playing = !playing;
      playButton.textContent = playing ? "暂停" : "播放";
      lastTick = 0;
      if (playing) requestAnimationFrame(tick);
      render();
    });
    scrubber.addEventListener("input", () => {
      currentTime = Number(scrubber.value || 0);
      render();
    });

    renderList();
    render();
  </script>
</body>
</html>
`;
};

export const generateJianyingDraftPackage = async ({
  storyboardPath = "",
  catalogPath = DEFAULT_CATALOG_PATH,
  outputRoot = DEFAULT_DRAFT_ROOT,
} = {}) => {
  const storyboard = await readJsonFile(resolve(storyboardPath), null);
  if (!storyboard) throw new Error(`Storyboard not found: ${storyboardPath}`);
  const catalog = await loadOrBuildCatalog(catalogPath);
  const runId = `jianying_${new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14)}`;
  const draftName = `钱十七剪映草稿_${runId.slice("jianying_".length)}`;
  const draftRoot = resolve(outputRoot, runId);
  await mkdir(resolve(outputRoot), { recursive: true });

  const firstPreset = (storyboard.cards || []).map((card) => card.preset_ref?.combination_draft_path).find(Boolean)
    || (catalog.combination_presets || []).find((item) => item.enabled && item.draft_path)?.draft_path;
  let copiedTemplate = "";
  if (firstPreset && existsSync(firstPreset)) {
    await cp(dirname(firstPreset), draftRoot, { recursive: true, force: true });
    await updateCopiedDraftMeta(draftRoot, draftName);
    copiedTemplate = draftRoot;
  } else {
    await mkdir(draftRoot, { recursive: true });
  }

  const cards = (storyboard.cards || []).map((card) => ({
    card_id: card.card_id,
    voice_text: card.voice_text,
    screen_text: card.screen_text,
    highlight_text: card.highlight_text,
    scene_role: card.scene_role,
    visual_type: card.visual_type,
    evidence_need: card.evidence_need,
    timing: card.timing,
    preset_ref: card.preset_ref,
    primary_asset: card.primary_asset,
    sfx_ref: card.sfx_ref,
  }));
  const timelineWrite = copiedTemplate
    ? await writeVisibleDraftTimeline(draftRoot, cards, draftName)
    : { ok: false, reason: "no_template_draft" };

  const manifest = {
    ok: true,
    generated_at: new Date().toISOString(),
    draft_name: draftName,
    draft_root: draftRoot,
    copied_template_draft: copiedTemplate,
    storyboard_path: resolve(storyboardPath),
    status: copiedTemplate ? "template_copied_experimental" : "manifest_only",
    note: copiedTemplate
      ? "已复制一个剪映组合预设草稿到剪映草稿目录；请在剪映中打开验证文本/素材替换能力。"
      : "没有可复制的组合预设草稿，已生成分镜与替换清单。",
    timeline_write: timelineWrite,
    preview_url: `/jianying-drafts/${encodeURIComponent(runId)}/preview.html`,
    cards,
  };

  await writeFile(join(draftRoot, "preview.html"), buildDraftPreviewHtml(manifest), "utf8");
  await writeJsonFile(join(draftRoot, "jianying_draft_manifest.json"), manifest);
  await writeJsonFile(join(draftRoot, "storyboard_cards.json"), storyboard.cards || []);
  await writeFile(
    join(draftRoot, "README.txt"),
    [
      "剪映草稿 MVP 实验包",
      "",
      "1. template_draft/ 是从第一个可用组合预设复制出来的实验草稿。",
      "2. jianying_draft_manifest.json 记录每张分镜卡片应该替换的文字、素材、花字预设和音效。",
      "3. 第一版只验证剪映能打开草稿、预设资源存在、分镜与替换清单完整；不承诺自动导出 mp4。",
      "",
    ].join("\r\n"),
    "utf8",
  );
  return manifest;
};
