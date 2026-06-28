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
const DEFAULT_ATLAS_PATH = resolve("jianying_template_visual_atlas.json");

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

const takeVisible = (value, maxChars) => {
  const max = Math.max(0, Number(maxChars || 0));
  return [...visibleText(value)].slice(0, max).join("");
};

const chooseLongestFit = (phrases, maxChars, fallback = "测试") => {
  const max = Math.max(1, Number(maxChars || 1));
  const sorted = [...phrases].sort((a, b) => visibleChars(b) - visibleChars(a));
  return sorted.find((item) => visibleChars(item) <= max) || takeVisible(fallback, max);
};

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
  const overCapacity = changes.filter((change) => Number(change.safe_max_chars || 0) > 0 && Number(change.replacement_visible_chars || 0) > Number(change.safe_max_chars || 0));
  return {
    ok: missingRefs.length === 0 && loops.length === 0 && overCapacity.length === 0 && Math.abs(maxEnd - expectedDurationUs) <= 1_000,
    duration_us: draft.duration,
    expected_duration_us: expectedDurationUs,
    timeline_max_end_us: maxEnd,
    duration_seconds: seconds(draft.duration),
    track_count: (draft.tracks || []).length,
    track_count_by_type: countTracksByType(draft),
    replacement_count: changes.length,
    over_capacity_count: overCapacity.length,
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
  return scenes.find((scene) => {
    const sceneStart = Number(scene.target_start_seconds ?? scene.start ?? 0);
    const sceneDuration = Number(scene.target_duration_seconds ?? scene.duration ?? 0);
    return startSeconds >= sceneStart - 0.001 && startSeconds < sceneStart + sceneDuration - 0.001;
  }) || null;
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

const stressPhrase = ({ slot, contract, scene, visual, state, stressCase = "role_aware_max_safe_text" }) => {
  const role = slot?.contract_role || "";
  const kind = slot?.slot_kind || "";
  const category = contract?.source_contract?.category || scene?.category || visual?.category || "";
  const max = Math.max(1, Number(slot?.safe_max_chars || slot?.replacement_policy?.safe_max_chars || visibleChars(slot?.original_text) || 1));
  const allowCjk = slot?.allow_cjk_replacement !== false;
  const preserveLines = Boolean(slot?.preserve_line_breaks || String(slot?.original_text || "").includes("\n") || kind === "multi_line");
  if (!allowCjk || /ignore_or_auto_transliteration|english|code/.test(role)) {
    return chooseLongestFit(stressCase === "number_main_conversion" ? ["DATA", "NUM", "N1", "A"] : ["TESTOK", "TEST", "OK", "A"], max, "T");
  }
  if (stressCase === "number_main_conversion") {
    if (/main_bigtext|number_value/.test(role)) {
      return chooseLongestFit(["19.9元", "30%", "2万", "6万", "7+30"], max, "6");
    }
    if (/support_text|number_label/.test(role)) {
      return chooseLongestFit(["真实价", "浏览量", "想要数", "收益"], max, "数");
    }
    if (/number_unit|decor_or_optional_text/.test(role)) {
      return chooseLongestFit(["元报价", "次浏览", "人想要", "单"], max, "次");
    }
  }
  if (preserveLines) {
    const first = chooseLongestFit(["文案", "素材", "图文", "报价"], Math.ceil(max / 2), "文");
    const second = chooseLongestFit(["素材", "路径", "证明", "复盘"], Math.floor(max / 2) || 1, "案");
    return `${first}\n${second}`;
  }
  if (/number_value/.test(role)) {
    return chooseLongestFit(["19.9元", "19.9", "2万", "6万", "8"], max, "6");
  }
  if (/number_label/.test(role)) {
    return chooseLongestFit(["真实报价", "浏览量", "想要数", "标价"], max, "数");
  }
  if (/number_unit/.test(role)) {
    return chooseLongestFit(["次浏览", "人想要", "元报价", "单"], max, "次");
  }
  if (/keyword_item/.test(role)) {
    const pool = ["选品", "流量", "转化", "售后", "报价", "交付", "验证", "复盘", "素材", "话术"];
    const index = state.keywordIndex % pool.length;
    state.keywordIndex += 1;
    return chooseLongestFit(pool.slice(index).concat(pool.slice(0, index)), max, "词");
  }
  if (/support_text/.test(role)) {
    return chooseLongestFit(["不要承诺恢复", "先问真实价", "资料工具路径", "交付说清", "风险边界", "补齐素材"], max, "说明");
  }
  if (/decor_or_optional_text/.test(role)) {
    return chooseLongestFit(["重点", "路径", "辅助", "说明", "TEST"], max, "注");
  }
  if (/main_bigtext/.test(role)) {
    if (/number/.test(category)) return chooseLongestFit(["真实报价", "浏览数据", "想要人数", "成交价"], max, "数据");
    if (/question/.test(category)) return chooseLongestFit(["能不能做", "怎么交付", "谁会下单", "为什么急"], max, "问题");
    if (/short_impact|single_char|split/.test(category)) return chooseLongestFit(["别踩坑", "真需求", "看本质", "别承诺"], max, "重点");
    if (/multi_keyword/.test(category)) return chooseLongestFit(["四件事", "关键路径", "资料交付", "需求验证"], max, "关键词");
    return chooseLongestFit(["真实交付路径", "项目本质", "风险边界", "需求很急", "成交关键"], max, "标题");
  }
  return chooseLongestFit(["替换测试", "压力测试", "稳定验证", "测试文案"], max, "测");
};

const updateScenesWithChanges = ({ manifest, changes, stressCase = "role_aware_max_safe_text" }) => {
  const byScene = new Map();
  for (const change of changes) {
    if (!change.scene_id) continue;
    if (!byScene.has(change.scene_id)) byScene.set(change.scene_id, []);
    byScene.get(change.scene_id).push(change);
  }
  for (const scene of manifest.scenes || []) {
    const sceneChanges = byScene.get(scene.scene_id) || [];
    scene.original_screen_text = scene.screen_text || "";
    scene.screen_text = sceneChanges.map((change) => change.replacement_text).filter(Boolean).join(" / ");
    scene.replacement_stress = {
      case: stressCase,
      replacement_count: sceneChanges.length,
      replacements: sceneChanges.map((change) => ({
        slot_id: change.slot_id || "",
        role: change.contract_role || "",
        original_text: change.original_text || "",
        replacement_text: change.replacement_text || "",
        safe_max_chars: change.safe_max_chars || 0,
        replacement_visible_chars: change.replacement_visible_chars || 0,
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
    "# Jianying Template Replacement Stress Reel",
    "",
    `- Draft: \`${report.draft_name}\``,
    `- Draft root: \`${report.draft_root}\``,
    `- Templates: ${report.template_count}`,
    `- Replacements: ${report.validation.replacement_count}`,
    `- Stress case: \`${report.stress_case || "role_aware_max_safe_text"}\``,
    `- OK: ${report.ok}`,
    "",
    "## Summary",
    "",
    `- Duration: ${report.validation.duration_seconds}s`,
    `- Missing material refs: ${report.validation.missing_material_refs.length}`,
    `- Loops: ${report.validation.loops.length}`,
    `- Over capacity replacements: ${report.validation.over_capacity_count}`,
    "",
    "## Scene Cases",
    "",
    "| Scene | Template | Category | Replacements | Screen Text |",
    "| --- | --- | --- | ---: | --- |",
  ];
  for (const scene of report.scenes || []) {
    lines.push(`| ${scene.scene_id} | ${scene.template_id} | ${scene.category || ""} | ${scene.replacement_stress?.replacement_count || 0} | ${String(scene.screen_text || "").replace(/\|/g, "\\|")} |`);
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const outputRoot = resolve(readOption("output-root", DEFAULT_DRAFT_ROOT));
  const catalogPath = resolve(readOption("catalog", DEFAULT_CATALOG_PATH));
  const behaviorPath = resolve(readOption("behavior", DEFAULT_BEHAVIOR_PATH));
  const atlasPath = resolve(readOption("atlas", DEFAULT_ATLAS_PATH));
  const includeUnsafe = hasFlag("include-unsafe");
  const only = readOption("only", "");
  const stressCase = readOption("stress-case", "role_aware_max_safe_text");
  const draftName = readOption("name", `template_replacement_stress_reel_${includeUnsafe ? "all" : "safe"}_${stamp()}`);
  const draftRoot = join(outputRoot, draftName);
  if (existsSync(draftRoot)) throw new Error(`Target draft already exists: ${draftRoot}`);

  const behavior = await readJson(behaviorPath, null);
  if (!behavior?.contracts?.length) throw new Error(`Invalid behavior contract: ${behaviorPath}`);
  const atlas = existsSync(atlasPath) ? await readJson(atlasPath, {}) : {};
  const contracts = contractById(behavior);
  const visualRows = visualById(atlas);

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
  const sceneState = new Map();
  const changes = [];

  const replaceTextsInDraft = (targetDraft, scope = "root") => {
    const texts = Array.isArray(targetDraft.materials?.texts) ? targetDraft.materials.texts : [];
    for (const material of texts) {
      const payload = parseTextPayload(material);
      const info = segmentInfo.get(material.id) || { start_us: 0, duration_us: targetDraft.duration || 0 };
      const scene = scope === "root" ? sceneForSegment(manifest.scenes, info) : null;
      const templateId = scene?.template_id || "";
      const contract = contracts.get(templateId);
      const visual = visualRows.get(templateId);
      const sceneId = scene?.scene_id || "";
      const slot = contract ? matchSlot({ contract, sceneId, original: payload.text, counters: slotCounters }) : null;
      const stateKey = sceneId || scope;
      if (!sceneState.has(stateKey)) sceneState.set(stateKey, { keywordIndex: 0 });
      const state = sceneState.get(stateKey);
      const replacement = slot
        ? stressPhrase({ slot, contract, scene, visual, state, stressCase })
        : chooseLongestFit(["替换测试", "压力测试", "稳定验证"], visibleChars(payload.text) || 4, "测");
      const change = replaceTextMaterial(material, replacement, info.duration_us || targetDraft.duration || 0);
      changes.push({
        ok: true,
        scope,
        scene_id: sceneId,
        template_id: templateId,
        material_id: material.id || "",
        segment_id: info.segment_id || "",
        slot_id: slot?.slot_id || "",
        contract_role: slot?.contract_role || "",
        original_text: change.original,
        replacement_text: change.replacement,
        original_visible_chars: visibleChars(change.original),
        replacement_visible_chars: visibleChars(change.replacement),
        safe_max_chars: slot?.safe_max_chars || slot?.replacement_policy?.safe_max_chars || visibleChars(change.original),
        allow_cjk_replacement: slot?.allow_cjk_replacement !== false,
        target_start_seconds: seconds(info.start_us || 0),
        target_duration_seconds: seconds(info.duration_us || 0),
      });
    }
    const nestedDrafts = Array.isArray(targetDraft.materials?.drafts) ? targetDraft.materials.drafts : [];
    for (const [index, nested] of nestedDrafts.entries()) {
      if (nested?.draft) replaceTextsInDraft(nested.draft, `${scope}.drafts[${index}]`);
    }
  };

  replaceTextsInDraft(draft);
  updateScenesWithChanges({ manifest, changes, stressCase });
  manifest.ok = true;
  manifest.purpose = "replacement_template_visual_stress_reel";
  manifest.policy = {
    ...(manifest.policy || {}),
    text_replacement: stressCase,
    replacement_source: "jianying_template_behavior_contracts",
    visual_timing: "preserve_original_template_duration_and_internal_timing",
    use: "export_mp4_then_build_replacement_visual_atlas",
  };
  manifest.replacement_stress = {
    generated_at: new Date().toISOString(),
    behavior_path: behaviorPath,
    visual_atlas_path: existsSync(atlasPath) ? atlasPath : "",
    stress_case: stressCase,
    replacement_count: changes.length,
  };

  const validation = validateDraft({ draft, expectedDurationUs: manifest.duration_us, changes });
  manifest.ok = validation.ok;
  manifest.validation = validation;

  await writeJson(draftPath, draft);
  await maybeWriteContentMirror(buildResult.draft_root, draft);
  await writeJson(manifestPath, manifest);
  await writeJson(join(buildResult.draft_root, "template_replacement_stress_manifest.json"), manifest);
  await writeJson(join(buildResult.draft_root, "template_replacement_stress_validation.json"), validation);
  await updateDraftMetaSize(buildResult.draft_root);

  const reportRoot = resolve("workbench_trials", `template_replacement_visual_stress_${stamp()}`);
  await mkdir(reportRoot, { recursive: true });
  const report = {
    ok: validation.ok,
    generated_at: new Date().toISOString(),
    draft_name: draftName,
    draft_root: buildResult.draft_root,
    stress_case: stressCase,
    template_count: manifest.scenes.length,
    catalog_path: catalogPath,
    behavior_path: behaviorPath,
    visual_atlas_path: existsSync(atlasPath) ? atlasPath : "",
    validation,
    scenes: manifest.scenes,
    replacements: changes,
    next_manual_step: {
      status: "pending_jianying_export",
      export_mp4_to: `E:\\桌面\\${draftName}.mp4`,
      analyze_command: `npm.cmd run analyze:exported-video -- --video "E:\\桌面\\${draftName}.mp4" --draft ${draftName} --fps 12 --sample-interval 0.25 --output workbench_trials\\video_analysis\\${draftName}`,
      atlas_command: `npm.cmd run build:jianying-template-visual-atlas -- --analysis workbench_trials\\video_analysis\\${draftName}\\video_analysis.json --output jianying_template_replacement_visual_atlas.json --report ..\\docs\\libraries\\模板替换压力视觉图谱_${new Date().toISOString().slice(0, 10)}.md`,
    },
  };
  await writeJson(join(reportRoot, "template_replacement_visual_stress_report.json"), report);
  await writeFile(join(reportRoot, "template_replacement_visual_stress_report.md"), reportMarkdown({ report }), "utf8");

  console.log(JSON.stringify({
    ok: validation.ok,
    draft_name: draftName,
    draft_root: buildResult.draft_root,
    duration_seconds: validation.duration_seconds,
    template_count: manifest.scenes.length,
    replacement_count: validation.replacement_count,
    over_capacity_count: validation.over_capacity_count,
    missing_material_refs: validation.missing_material_refs.length,
    loops: validation.loops.length,
    track_count: validation.track_count,
    manifest: manifestPath,
    validation: join(buildResult.draft_root, "template_replacement_stress_validation.json"),
    report: join(reportRoot, "template_replacement_visual_stress_report.json"),
    next_manual_step: report.next_manual_step,
  }, null, 2));
};

main().catch((error) => {
  console.error(error?.stack || error?.message || String(error));
  process.exitCode = 1;
});
