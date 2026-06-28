import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const DEFAULT_CATALOG = resolve("jianying_template_catalog.json");
const DEFAULT_ACCEPTANCE = resolve("jianying_template_acceptance.json");
const DEFAULT_OUTPUT = resolve("jianying_bigtext_contracts.json");
const DEFAULT_REPORT = resolve("..", "docs", "libraries", "模板大字合同表_2026-06-23.md");

const args = process.argv.slice(2);

const readOption = (name, fallback = "") => {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] || fallback : fallback;
};

const readJson = async (file) => JSON.parse(await readFile(file, "utf8"));

const writeText = async (file, text) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, "utf8");
};

const writeJson = async (file, data) => writeText(file, `${JSON.stringify(data, null, 2)}\n`);

const cleanForScreen = (value) =>
  String(value || "")
    .replace(/(\d)\.(\d)/g, "$1DECIMALPOINT$2")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .replaceAll("DECIMALPOINT", ".")
    .trim();

const visualChars = (value) => Array.from(cleanForScreen(value).replace(/\./g, "")).length;

const containsCjk = (value) => /[\u3400-\u9fff]/u.test(String(value || ""));

const acceptedStatus = (acceptedMap, template) => {
  const accepted = acceptedMap.get(template.id);
  if (accepted) return accepted.status || "accepted";
  if (template.auto_use_level === "safe_text_audio_candidate") return "file_safe_unopened";
  if (template.auto_use_level === "requires_jianying_open_test") return "requires_jianying_open_test";
  return template.auto_use_level || "unknown";
};

const nonEnglishSlots = (template) => (template.text_slots || []).filter((slot) => slot.slot_kind !== "english_or_code");

const slotMax = (slot) => Number(slot.replacement_policy?.safe_max_chars || slot.visual_chars || 0);

const slotRole = ({ templateId, category, slot, index }) => {
  if (category === "number_emphasis") {
    if (templateId === "mb1" && slot.slot_id.endsWith("text_1_0")) return "number_label";
    if (templateId === "mb1" && slot.slot_id.endsWith("text_2_0")) return "number_value";
    if (templateId === "mb1" && slot.slot_id.endsWith("text_3_0")) return "number_unit";
    if (index === 0) return "number_value";
    return "number_context";
  }
  if (slot.slot_kind === "english_or_code") return "ignore_or_auto_transliteration";
  if (category === "multi_keyword" || category === "single_char_split") return "keyword_item";
  if (index === 0) return "main_bigtext";
  if (index === 1) return "support_text";
  return "decor_or_optional_text";
};

const contractSafeMaxChars = ({ templateId, role, slot }) => {
  const max = slotMax(slot);
  if (templateId === "mb36" && role === "number_value") return max;
  if (role === "number_value") return Math.max(max, 6);
  if (role === "number_unit" || role === "number_context") return Math.max(max, 4);
  if (role === "number_label") return Math.max(max, 4);
  return max;
};

const allowCjkReplacement = ({ role, slot }) => {
  if (role.startsWith("number_")) return true;
  return slot.slot_kind !== "english_or_code";
};

const manualOverrides = {
  mb1: {
    category: "number_emphasis",
    max_main_chars: 6,
    min_main_chars: 1,
    message_shape: "number_value_with_unit",
    allowed_visual_intents: ["data_emphasis"],
    forbidden_use: ["pure_sentence", "long_title", "non_numeric_main"],
    notes: "适合数字、价格、人数、次数。不要拿它显示普通标题。",
  },
  mb2: {
    category: "standard_title",
    max_main_chars: 6,
    min_main_chars: 2,
    message_shape: "main_title_with_short_support",
    allowed_visual_intents: ["single_title", "explanation", "question"],
    forbidden_use: ["data_emphasis_without_number_slot", "long_title"],
    notes: "左侧标题型，主大字控制在4字以内，长句必须先提炼。",
  },
  mb4: {
    category: "single_char_split",
    max_main_chars: 4,
    min_main_chars: 4,
    message_shape: "four_single_chars",
    allowed_visual_intents: ["single_title", "question"],
    forbidden_use: ["sentence", "data_emphasis", "variable_length_title"],
    notes: "适合严格四字拆字效果，不适合普通句子。",
  },
  mb5: {
    category: "number_emphasis",
    max_main_chars: 6,
    min_main_chars: 1,
    message_shape: "number_or_short_label_with_two_tags",
    allowed_visual_intents: ["data_emphasis", "explanation"],
    forbidden_use: ["long_title"],
    notes: "可做数字或短标签解释，但主大字必须短。",
  },
  mb6: {
    category: "short_impact",
    max_main_chars: 2,
    min_main_chars: 2,
    message_shape: "two_char_impact",
    allowed_visual_intents: ["single_title", "question"],
    forbidden_use: ["long_title", "data_emphasis"],
    notes: "翻转/拆字效果，主大字按2字处理。",
  },
  mb7: {
    category: "multi_keyword",
    max_main_chars: 4,
    min_main_chars: 2,
    message_shape: "keyword_group",
    allowed_visual_intents: ["explanation"],
    forbidden_use: ["single_long_title", "data_emphasis"],
    notes: "多信息模板，只适合关键词组，不适合一句话标题。",
  },
  mb10: {
    category: "long_title",
    max_main_chars: 6,
    min_main_chars: 3,
    message_shape: "main_title_with_optional_support",
    allowed_visual_intents: ["single_title", "explanation", "question"],
    forbidden_use: ["data_emphasis"],
    notes: "可承载6字左右主标题，英文槽默认不塞中文。",
  },
  mb11: {
    category: "short_title_with_motion",
    max_main_chars: 3,
    min_main_chars: 2,
    message_shape: "short_keyword_plus_motion_text",
    allowed_visual_intents: ["single_title", "question"],
    forbidden_use: ["long_title", "data_emphasis", "sentence"],
    notes: "主视觉是短关键词，不要塞长标题。",
  },
  mb14: {
    category: "standard_title_effect",
    max_main_chars: 4,
    min_main_chars: 2,
    message_shape: "main_title_with_effect_layers",
    allowed_visual_intents: ["single_title", "question", "explanation"],
    forbidden_use: ["long_title", "data_emphasis_without_number_slot"],
    notes: "分裂字体效果按4字以内使用；5字以上容易破坏原样式。",
  },
  mb15: {
    category: "short_impact",
    max_main_chars: 2,
    min_main_chars: 2,
    message_shape: "two_short_keywords",
    allowed_visual_intents: ["single_title"],
    forbidden_use: ["sentence", "long_title", "data_emphasis"],
    notes: "两个短词槽，不能放长词。",
  },
  mb16: {
    category: "question_title",
    max_main_chars: 5,
    min_main_chars: 2,
    message_shape: "question_mark_with_short_question",
    allowed_visual_intents: ["question"],
    forbidden_use: ["statement", "data_emphasis"],
    notes: "提问模板，只用于问题句或疑问钩子。",
  },
  mb17: {
    category: "caption_title",
    max_main_chars: 6,
    min_main_chars: 2,
    message_shape: "short_caption",
    allowed_visual_intents: ["single_title", "explanation", "question"],
    forbidden_use: ["data_emphasis", "long_title"],
    notes: "底层字幕感较强，不作为数字冲击模板。",
  },
  mb18: {
    category: "caption_title",
    max_main_chars: 5,
    min_main_chars: 2,
    message_shape: "short_caption_with_prefix",
    allowed_visual_intents: ["single_title", "explanation", "question"],
    forbidden_use: ["data_emphasis", "long_title"],
    notes: "右侧字幕型，数据和价格不应优先用它。",
  },
  mb20: {
    category: "standard_title",
    max_main_chars: 4,
    min_main_chars: 2,
    message_shape: "two_line_short_title",
    allowed_visual_intents: ["single_title", "explanation"],
    forbidden_use: ["long_title", "data_emphasis"],
    notes: "两排短字模板，适合2-4字。",
  },
  mb24: {
    category: "standard_title_effect",
    max_main_chars: 4,
    min_main_chars: 2,
    message_shape: "effect_title_with_support",
    allowed_visual_intents: ["single_title", "explanation", "question"],
    forbidden_use: ["long_title", "data_emphasis"],
    notes: "文字切割效果，主标题按4字以内处理。",
  },
  mb25: {
    category: "long_title",
    max_main_chars: 6,
    min_main_chars: 3,
    message_shape: "main_title_with_optional_support",
    allowed_visual_intents: ["single_title", "explanation", "question"],
    forbidden_use: ["data_emphasis"],
    notes: "可放6字左右长标题，超过后需要换模板或改文案大字。",
  },
  mb26: {
    category: "standard_title_effect",
    max_main_chars: 5,
    min_main_chars: 2,
    message_shape: "main_title_with_short_effect_word",
    allowed_visual_intents: ["single_title", "explanation"],
    forbidden_use: ["long_title_over_5", "data_emphasis"],
    notes: "重点字放大，适合短标题或短动作词。",
  },
  mb29: {
    category: "long_title",
    max_main_chars: 6,
    min_main_chars: 3,
    message_shape: "main_title_with_optional_support",
    allowed_visual_intents: ["single_title", "explanation", "question"],
    forbidden_use: ["data_emphasis"],
    notes: "透明文字效果，按6字主标题上限使用。",
  },
  mb30: {
    category: "standard_title_effect",
    max_main_chars: 5,
    min_main_chars: 2,
    message_shape: "main_title_with_short_effect_word",
    allowed_visual_intents: ["single_title", "explanation"],
    forbidden_use: ["long_title_over_5", "data_emphasis"],
    notes: "放大重点字，适合短关键词。",
  },
  mb31: {
    category: "standard_title",
    max_main_chars: 3,
    min_main_chars: 2,
    message_shape: "three_char_title",
    allowed_visual_intents: ["single_title"],
    forbidden_use: ["long_title", "data_emphasis"],
    notes: "田字格背景，按3字以内处理。",
  },
  mb32: {
    category: "single_char_split",
    max_main_chars: 4,
    min_main_chars: 4,
    message_shape: "four_single_chars",
    allowed_visual_intents: ["single_title"],
    forbidden_use: ["sentence", "data_emphasis", "variable_length_title"],
    notes: "彩色四字，每字一个槽，必须是四字词。",
  },
  mb33: {
    category: "short_pair",
    max_main_chars: 4,
    min_main_chars: 2,
    message_shape: "two_short_words",
    allowed_visual_intents: ["single_title", "question"],
    forbidden_use: ["long_title", "data_emphasis"],
    notes: "顶部两组短词，适合2+2结构。",
  },
  mb34: {
    category: "number_emphasis",
    max_main_chars: 5,
    min_main_chars: 1,
    message_shape: "price_or_decimal_number",
    allowed_visual_intents: ["data_emphasis"],
    forbidden_use: ["sentence", "long_title", "non_numeric_main"],
    notes: "数字价格模板，适合 19.9、19.9元、0.2 这类小数或价格主视觉。",
  },
  mb36: {
    category: "number_emphasis",
    max_main_chars: 2,
    min_main_chars: 1,
    message_shape: "short_count_number",
    allowed_visual_intents: ["data_emphasis"],
    forbidden_use: ["sentence", "long_title", "decimal_over_2_chars", "non_numeric_main"],
    notes: "短数字模板，适合 6万、2万 这类两字符数量主视觉，不适合 19.9 这类小数。",
  },
};

const deriveBaseContract = (template) => {
  const slots = nonEnglishSlots(template);
  const max = Math.max(0, ...slots.map(slotMax));
  const tinyCount = slots.filter((slot) => slotMax(slot) <= 2).length;
  const roles = new Set(template.roles || []);
  let category = "standard_title";
  let messageShape = "main_title";
  let allowedIntents = ["single_title", "explanation", "question"];
  let maxMainChars = Math.min(max || 6, 6);
  const forbiddenUse = ["long_sentence"];

  if (roles.has("multi_text")) {
    category = "multi_keyword";
    messageShape = "keyword_group";
    allowedIntents = ["explanation"];
    maxMainChars = Math.min(max || 4, 4);
    forbiddenUse.push("single_long_title", "data_emphasis");
  } else if (roles.has("emphasis_keyword") || tinyCount >= 4) {
    category = tinyCount >= 4 ? "single_char_split" : "short_impact";
    messageShape = tinyCount >= 4 ? "split_chars" : "short_keyword";
    allowedIntents = ["single_title", "question"];
    maxMainChars = tinyCount >= 4 ? 4 : Math.min(max || 2, 3);
    forbiddenUse.push("sentence", "long_title", "data_emphasis");
  } else if (roles.has("caption")) {
    category = "caption_title";
    messageShape = "short_caption";
    maxMainChars = Math.min(max || 5, 5);
    forbiddenUse.push("data_emphasis");
  } else if (roles.has("text_effect")) {
    category = "standard_title_effect";
    messageShape = "effect_title";
    maxMainChars = Math.min(max || 4, 5);
    forbiddenUse.push("data_emphasis");
  } else if (roles.has("title")) {
    category = "long_title";
    messageShape = "main_title_with_optional_support";
    maxMainChars = Math.min(max || 6, 6);
  }

  return {
    category,
    max_main_chars: Math.max(1, maxMainChars),
    min_main_chars: 1,
    message_shape: messageShape,
    allowed_visual_intents: allowedIntents,
    forbidden_use: forbiddenUse,
    notes: "自动推断合同，后续可按剪映实测继续收紧。",
  };
};

const buildContract = (template, acceptedMap) => {
  const base = deriveBaseContract(template);
  const override = manualOverrides[template.id] || {};
  const policy = { ...base, ...override };
  const slots = template.text_slots || [];
  return {
    template_id: template.id,
    template_name: template.name,
    source_duration_seconds: Number(template.duration_seconds || 0),
    acceptance_status: acceptedStatus(acceptedMap, template),
    category: policy.category,
    message_shape: policy.message_shape,
    large_text_policy: {
      min_main_chars: policy.min_main_chars,
      max_main_chars: policy.max_main_chars,
      allowed_visual_intents: policy.allowed_visual_intents,
      forbidden_use: policy.forbidden_use,
      data_emphasis_allowed: policy.allowed_visual_intents.includes("data_emphasis"),
    },
    slot_contracts: slots.map((slot, index) => {
      const role = slotRole({ templateId: template.id, category: policy.category, slot, index });
      return {
        slot_id: slot.slot_id,
        original_text: slot.original_text,
        slot_kind: slot.slot_kind,
        contract_role: role,
        safe_max_chars: contractSafeMaxChars({ templateId: template.id, role, slot }),
        original_visual_chars: slot.visual_chars,
        allow_cjk_replacement: allowCjkReplacement({ role, slot }),
        preserve_line_breaks: Boolean(slot.replacement_policy?.preserve_line_breaks),
        preserve_style_ranges: Boolean(slot.replacement_policy?.preserve_style_ranges),
      };
    }),
    timing_policy: {
      source_duration_seconds: Number(template.duration_seconds || 0),
      max_extend_without_manual_review_seconds: Number((Math.max(2.5, Number(template.duration_seconds || 0) * 1.6)).toFixed(3)),
      long_hold_risk: Number(template.duration_seconds || 0) < 2,
    },
    asset_contract: {
      current_asset_slots: 0,
      future_image_ready: true,
      notes: "当前合同只管大字。后续单图/多图模板接入时，补 image_slots 和遮挡关系。",
    },
    notes: policy.notes,
  };
};

const reportFor = ({ contracts, outputPath }) => {
  const lines = [
    "# 模板大字合同表",
    "",
    "目的：在生成剪映草稿前，先判断每个模板到底适合显示什么样的大字，避免把文案断句直接塞进模板。",
    "",
    `生成文件：\`${outputPath}\``,
    "",
    "| 模板 | 类型 | 主大字上限 | 允许意图 | 禁用情况 | 备注 |",
    "| --- | --- | ---: | --- | --- | --- |",
  ];
  for (const item of contracts) {
    lines.push(
      `| \`${item.template_id}\` ${item.template_name} | ${item.category} | ${item.large_text_policy.max_main_chars} | ${item.large_text_policy.allowed_visual_intents.join(", ")} | ${item.large_text_policy.forbidden_use.join(", ")} | ${item.notes} |`,
    );
  }
  lines.push(
    "",
    "使用规则：",
    "",
    "- 大字不是字幕，不能直接用原文断句。",
    "- `data_emphasis` 必须优先进入数字型模板，否则会让数字信息变成普通字幕。",
    "- 短字、拆字、四字效果模板必须严格按字数使用。",
    "- 英文或拼音槽默认不塞中文，除非后续人工确认这个槽就是中文显示槽。",
    "- 单图、多图模板后续加入时，仍沿用本表的主大字判断，再额外补图片槽合同。",
    "",
  );
  return `${lines.join("\n")}\n`;
};

const main = async () => {
  const catalogPath = resolve(readOption("catalog", DEFAULT_CATALOG));
  const acceptancePath = resolve(readOption("acceptance", DEFAULT_ACCEPTANCE));
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT));
  const catalog = await readJson(catalogPath);
  const acceptance = await readJson(acceptancePath);
  const acceptedMap = new Map((acceptance.accepted_templates || []).map((item) => [item.id, item]));
  const contracts = (catalog.templates || [])
    .filter((template) => template.readable)
    .map((template) => buildContract(template, acceptedMap))
    .sort((a, b) => Number(a.template_id.replace(/^mb/, "")) - Number(b.template_id.replace(/^mb/, "")));

  const payload = {
    ok: true,
    generated_at: new Date().toISOString(),
    catalog_path: catalogPath,
    acceptance_path: acceptancePath,
    template_count: contracts.length,
    categories: contracts.reduce((acc, item) => {
      acc[item.category] = (acc[item.category] || 0) + 1;
      return acc;
    }, {}),
    contracts,
  };

  await writeJson(outputPath, payload);
  await writeText(reportPath, reportFor({ contracts, outputPath }));
  console.log(
    JSON.stringify(
      {
        ok: true,
        templates: contracts.length,
        output: outputPath,
        report: reportPath,
      },
      null,
      2,
    ),
  );
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
