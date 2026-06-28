const cleanForScreen = (value) =>
  String(value || "")
    .replace(/(\d)\.(\d)/g, "$1DECIMALPOINT$2")
    .replace(/[^\p{L}\p{N}]+/gu, "")
    .replaceAll("DECIMALPOINT", ".")
    .trim();

const visualChars = (value) => Array.from(cleanForScreen(value).replace(/\./g, "")).length;

const hasContext = (context, pattern) => pattern.test(cleanForScreen(context));

const fits = (value, maxChars) => {
  const max = Math.max(1, Number(maxChars) || 0);
  return visualChars(value) <= max;
};

const firstFit = (values, maxChars) => values.find((value) => value && fits(value, maxChars)) || "";

export const repairBigTextPhrase = (text, { sourceText = "", voiceText = "", maxChars = 8 } = {}) => {
  const shown = cleanForScreen(text);
  const context = cleanForScreen(`${sourceText}${voiceText}`);
  const max = Math.max(1, Number(maxChars) || 8);

  const rules = [
    {
      when: () => /愿意咨$/u.test(shown) || (hasContext(context, /更愿意咨询/u) && shown.includes("愿意")),
      candidates: ["更愿意咨询", "愿意咨询"],
    },
    {
      when: () => hasContext(context, /是否开会员|开会员/u) && shown.includes("开会员"),
      candidates: ["是否开会员", "开会员"],
    },
    {
      when: () => /客户是否$/u.test(shown) || (hasContext(context, /客户是否注册/u) && shown === "客户是否"),
      candidates: ["客户注册", "是否注册"],
    },
    {
      when: () => /是否注$/u.test(shown) || (hasContext(context, /客户是否注册|是否注册/u) && shown.includes("注册")),
      candidates: ["是否注册", "客户注册"],
    },
    {
      when: () => hasContext(context, /数据恢复这类品/u) && shown === "数据恢复",
      candidates: ["恢复类目", "恢复品类"],
    },
    {
      when: () => /发布出$/u.test(shown) || (shown.includes("发布") && hasContext(context, /发布出去/u)),
      candidates: ["发布出去", "发布产品", "产品上架"],
    },
    {
      when: () => /少很$/u.test(shown) || (shown.includes("售后") && hasContext(context, /售后会少很多/u)),
      candidates: ["售后更少", "售后少"],
    },
    {
      when: () => {
        const latinSuffix = shown.match(/[A-Za-z]+$/u)?.[0] || "";
        return /发货SO$/iu.test(shown) || (latinSuffix.length > 0 && latinSuffix.length < 3 && hasContext(context, /SOP/u));
      },
      candidates: ["发货工具", "自动交付", "资料SOP"],
    },
    {
      when: () => hasContext(context, /计算器结果26.9|结果26.9/u) && /果?26$/u.test(shown),
      candidates: ["计算结果", "26.9结果"],
    },
    {
      when: () => hasContext(context, /19.9加上?网盘拉新7块|一单19.9.*7块/u) && /19加7块/u.test(shown),
      candidates: ["19.9加7块", "19.9+7"],
    },
    {
      when: () => hasContext(context, /圣矾工作室/u) && shown === "圣矾",
      candidates: ["工作室", "圣矾"],
    },
    {
      when: () => hasContext(context, /不是修手机/u) && shown === "不是修",
      candidates: ["修手机", "不是修"],
    },
    {
      when: () => hasContext(context, /只要是不违规/u) && shown === "只要是",
      candidates: ["不违规"],
    },
    {
      when: () => hasContext(context, /比如客户下单后/u) && shown === "比如客",
      candidates: ["下单后", "客户下单"],
    },
    {
      when: () => hasContext(context, /虚拟资料的优势/u) && shown === "虚拟资",
      candidates: ["资料", "优势"],
    },
    {
      when: () => hasContext(context, /虚拟产品/u) && shown === "虚拟",
      candidates: ["产品", "虚拟"],
    },
    {
      when: () => hasContext(context, /不是你能控制的/u) && shown === "不是你",
      candidates: ["不受控", "不能控"],
    },
    {
      when: () => hasContext(context, /重点看想要人数/u) && shown === "重点看",
      candidates: ["想要数", "浏览量"],
    },
    {
      when: () => hasContext(context, /把产品发布出去/u) && shown === "把产品",
      candidates: ["发布", "发产品"],
    },
    {
      when: () => hasContext(context, /我都整理好了/u) && shown === "我都整",
      candidates: ["整理好", "整理"],
    },
    {
      when: () => hasContext(context, /第一天/u) && shown === "一天",
      candidates: ["第一天", "第1天"],
    },
    {
      when: () => hasContext(context, /第二天/u) && shown === "二天",
      candidates: ["第二天", "第2天"],
    },
    {
      when: () => hasContext(context, /第三天/u) && shown === "三天",
      candidates: ["第三天", "第3天"],
    },
  ];

  for (const rule of rules) {
    if (!rule.when()) continue;
    const replacement = firstFit(rule.candidates, max);
    if (replacement && cleanForScreen(replacement) !== shown) return replacement;
  }
  return shown;
};

export const checkBigTextQuality = (text, { sourceText = "", voiceText = "", maxChars = 8 } = {}) => {
  const shown = cleanForScreen(text);
  const context = cleanForScreen(`${sourceText}${voiceText}`);
  const issues = [];
  const suggestion = repairBigTextPhrase(shown, { sourceText, voiceText, maxChars });

  if (suggestion && cleanForScreen(suggestion) !== shown) {
    issues.push({
      rule: "bad_bigtext_incomplete_phrase",
      severity: "fail",
      message: `Big text '${shown}' looks incomplete; use '${suggestion}'.`,
      suggestion,
    });
  }

  const latinSuffix = shown.match(/[A-Za-z]+$/u)?.[0] || "";
  if (latinSuffix && latinSuffix.length < 3) {
    const contextTokens = Array.from(new Set(context.match(/[A-Za-z]{3,}/gu) || []));
    const partialToken = contextTokens.find((token) => token.startsWith(latinSuffix) && !shown.endsWith(token));
    if (partialToken) {
      issues.push({
        rule: "bad_bigtext_partial_latin_token",
        severity: "fail",
        message: `Big text '${shown}' ends with a partial Latin token.`,
        suggestion: suggestion !== shown ? suggestion : "",
      });
    }
  }

  for (const decimal of context.matchAll(/\d+\.\d+/gu)) {
    const value = decimal[0];
    const integerPart = value.split(".")[0];
    if (integerPart && shown.includes(integerPart) && !shown.includes(value)) {
      issues.push({
        rule: "bad_bigtext_decimal_loss",
        severity: "fail",
        message: `Big text '${shown}' loses decimal number '${value}'.`,
        suggestion: suggestion !== shown ? suggestion : "",
      });
    }
  }

  return issues;
};
