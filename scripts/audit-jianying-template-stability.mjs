import { existsSync, statSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

const DEFAULT_CATALOG_PATH = resolve("jianying_template_catalog.json");
const DEFAULT_ACCEPTANCE_PATH = resolve("jianying_template_acceptance.json");
const DEFAULT_BIGTEXT_CONTRACTS_PATH = resolve("jianying_bigtext_contracts.json");
const DEFAULT_ANALYSIS_ROOT = resolve("workbench_trials", "video_analysis");
const DEFAULT_OUTPUT_PATH = resolve("jianying_template_stability.json");
const DEFAULT_REPORT_PATH = resolve("..", "docs", "libraries", `模板稳定使用验收_${new Date().toISOString().slice(0, 10)}.md`);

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

const writeText = async (file, text) => {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text, "utf8");
};

const pct = (value) => `${Math.round(Number(value || 0) * 100)}%`;

const safeNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const templateEffectCount = (template = {}) =>
  safeNumber(template.material_counts?.effects) +
  safeNumber(template.material_counts?.video_effects) +
  safeNumber(template.material_counts?.audio_effects);

const compact = (items) => [...new Set(items.filter(Boolean))];

const findLatestAnalysisPath = async (analysisRoot) => {
  if (!existsSync(analysisRoot)) return "";
  const entries = await readdir(analysisRoot, { withFileTypes: true });
  const candidates = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const file = join(analysisRoot, entry.name, "video_analysis.json");
      if (!existsSync(file)) return null;
      return {
        file,
        mtimeMs: statSync(file).mtimeMs,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates[0]?.file || "";
};

const usageLabelForCategory = (category = "") =>
  ({
    number_emphasis: "数字/价格/人数/次数强调",
    long_title: "长标题或主关键词",
    standard_title: "普通短标题",
    standard_title_effect: "效果型短标题",
    caption_title: "字幕式关键词",
    short_impact: "短促强调词",
    multi_keyword: "多关键词并列",
    question_title: "问题句/拆分问题",
    title_stack: "上下层级标题",
  })[category] || "未分类文字模板";

const gradeLabel = (grade) =>
  ({
    stable_core: "A 稳定核心",
    limited_short_only: "B 限制使用",
    manual_only: "C 手动复核",
    blocked_export_unsafe: "D 默认禁用",
  })[grade] || grade;

const buildObservedStats = (analysis = {}) => {
  const byTemplate = new Map();
  for (const scene of analysis.scene_summaries || []) {
    const templateId = scene.template_id || "";
    if (!templateId) continue;
    if (!byTemplate.has(templateId)) {
      byTemplate.set(templateId, {
        scene_count: 0,
        total_duration_seconds: 0,
        max_duration_seconds: 0,
        flags: {},
        sample_scenes: [],
      });
    }
    const item = byTemplate.get(templateId);
    item.scene_count += 1;
    item.total_duration_seconds += safeNumber(scene.duration);
    item.max_duration_seconds = Math.max(item.max_duration_seconds, safeNumber(scene.duration));
    for (const flag of scene.flags || []) item.flags[flag] = (item.flags[flag] || 0) + 1;
    if ((scene.flags || []).length && item.sample_scenes.length < 8) {
      item.sample_scenes.push({
        scene_id: scene.scene_id,
        start: scene.start,
        end: scene.end,
        duration: scene.duration,
        text: scene.text,
        flags: scene.flags,
      });
    }
  }

  for (const item of byTemplate.values()) {
    item.average_duration_seconds = item.scene_count
      ? Number((item.total_duration_seconds / item.scene_count).toFixed(3))
      : 0;
    item.flag_rates = Object.fromEntries(
      Object.entries(item.flags).map(([flag, count]) => [flag, Number((count / Math.max(1, item.scene_count)).toFixed(3))]),
    );
  }
  return byTemplate;
};

const deriveDurationRule = ({ template, contract, observed }) => {
  const sourceDuration = safeNumber(template.duration_seconds || contract?.source_duration_seconds);
  const catalogMax = safeNumber(template.timing?.max_recommended_seconds, sourceDuration ? sourceDuration * 1.8 : 2);
  const contractMax = safeNumber(contract?.timing_policy?.max_extend_without_manual_review_seconds, catalogMax);
  const staticRate = observed?.flag_rates?.static_hold || 0;
  const blankRate = observed?.flag_rates?.blank_or_empty || 0;
  const tooEmptyRate = observed?.flag_rates?.too_empty || 0;
  let maxSeconds = Math.min(catalogMax || 2, contractMax || 2);
  const notes = [];

  if (contract?.timing_policy?.long_hold_risk) {
    maxSeconds = Math.min(maxSeconds, 1.8);
    notes.push("contract_marks_long_hold_risk");
  }
  if (staticRate >= 0.65) {
    maxSeconds = Math.min(maxSeconds, 1.8);
    notes.push("latest_export_static_hold_prone");
  }
  if (blankRate >= 0.4 || tooEmptyRate >= 0.2) {
    maxSeconds = Math.min(maxSeconds, 1.6);
    notes.push("latest_export_sparse_or_blank_prone");
  }
  if (!Number.isFinite(maxSeconds) || maxSeconds <= 0) maxSeconds = sourceDuration || 1.5;

  return {
    source_duration_seconds: Number(sourceDuration.toFixed(3)),
    recommended_min_seconds: Number(safeNumber(template.timing?.min_recommended_seconds, Math.max(0.6, sourceDuration * 0.7)).toFixed(3)),
    recommended_max_seconds: Number(maxSeconds.toFixed(3)),
    stretch_policy: notes.length ? "do_not_extend_beyond_recommended_max" : "scale_within_recommended_window",
    notes,
  };
};

const deriveGrade = ({ template, accepted, contract, observed }) => {
  const blockers = [];
  const warnings = [];
  let score = 100;
  const effectCount = templateEffectCount(template);

  if (!template.readable) blockers.push("template_not_readable");
  if (effectCount > 0) blockers.push("jianying_5_9_export_unsafe_effect_materials");
  if (!contract) blockers.push("missing_bigtext_contract");
  if (!(template.text_slots || []).length) blockers.push("no_replaceable_text_slots");

  if (!accepted) {
    score -= 25;
    warnings.push("not_manually_accepted");
  }
  if (contract?.timing_policy?.long_hold_risk) {
    score -= 12;
    warnings.push("long_hold_risk");
  }
  if (template.visual_structure === "text_only_template") {
    score -= 5;
    warnings.push("text_only_template");
  }

  const rates = observed?.flag_rates || {};
  if (!observed) {
    score -= 10;
    warnings.push("not_observed_in_latest_export");
  } else {
    if ((rates.static_hold || 0) >= 0.8) {
      score -= 18;
      warnings.push("static_hold_prone");
    }
    if ((rates.blank_or_empty || 0) >= 0.4) {
      score -= 22;
      warnings.push("blank_or_empty_prone");
    }
    if ((rates.too_empty || 0) >= 0.2) {
      score -= 28;
      warnings.push("too_empty_prone");
    }
    if ((rates.margin_risk || 0) >= 0.25) {
      score -= 18;
      warnings.push("margin_risk_prone");
    }
  }

  if (blockers.length) {
    return {
      grade: "blocked_export_unsafe",
      score: Math.max(0, score - 100),
      blockers,
      warnings,
    };
  }
  if (score >= 78) return { grade: "stable_core", score, blockers, warnings };
  if (score >= 52) return { grade: "limited_short_only", score, blockers, warnings };
  return { grade: "manual_only", score, blockers, warnings };
};

const derivePlannerPolicy = ({ grade, contract, observed }) => {
  const category = contract?.category || "";
  const flags = observed?.flag_rates || {};
  const policy = {
    automatic_planner_allowed: grade === "stable_core" || grade === "limited_short_only",
    require_manual_review: grade !== "stable_core",
    use_case: usageLabelForCategory(category),
    avoid_when: [],
    required_checks: [],
  };

  if (grade === "blocked_export_unsafe") {
    policy.automatic_planner_allowed = false;
    policy.require_manual_review = true;
    policy.avoid_when.push("default_jianying_5_9_generation");
  }
  if (grade === "manual_only") {
    policy.automatic_planner_allowed = false;
    policy.avoid_when.push("full_auto_storyboard");
  }
  if ((flags.blank_or_empty || 0) >= 0.4 || (flags.too_empty || 0) >= 0.2) {
    policy.avoid_when.push("ordinary_keyword_scene_without_material_or_secondary_text");
    policy.required_checks.push("must_have_richer_text_or_material_layer");
  }
  if ((flags.static_hold || 0) >= 0.65 || contract?.timing_policy?.long_hold_risk) {
    policy.avoid_when.push("scene_duration_exceeds_recommended_max");
    policy.required_checks.push("do_not_extend_hold");
  }
  if ((flags.margin_risk || 0) >= 0.25) {
    policy.avoid_when.push("small_or_edge_positioned_text_scene");
    policy.required_checks.push("margin_visibility_check");
  }

  return policy;
};

const buildTemplateRows = ({ catalog, acceptance, contracts, analysis }) => {
  const acceptedById = new Map((acceptance.accepted_templates || []).map((item) => [item.id, item]));
  const contractById = new Map((contracts.contracts || []).map((item) => [item.template_id, item]));
  const observedById = buildObservedStats(analysis || {});

  return (catalog.templates || [])
    .filter((template) => template.id?.startsWith("mb"))
    .sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }))
    .map((template) => {
      const accepted = acceptedById.get(template.id) || null;
      const contract = contractById.get(template.id) || null;
      const observed = observedById.get(template.id) || null;
      const grade = deriveGrade({ template, accepted, contract, observed });
      const duration_rule = deriveDurationRule({ template, contract, observed });
      const planner_policy = derivePlannerPolicy({ grade: grade.grade, contract, observed });
      const largeTextPolicy = contract?.large_text_policy || {};

      return {
        template_id: template.id,
        template_name: template.name,
        grade: grade.grade,
        grade_label: gradeLabel(grade.grade),
        stability_score: grade.score,
        accepted_status: accepted?.status || "not_accepted",
        readable: Boolean(template.readable),
        jianying_5_9_export_safe: templateEffectCount(template) === 0,
        effect_material_count: templateEffectCount(template),
        visual_structure: template.visual_structure || "",
        category: contract?.category || "unknown",
        use_case: usageLabelForCategory(contract?.category || ""),
        message_shape: contract?.message_shape || "",
        allowed_visual_intents: largeTextPolicy.allowed_visual_intents || [],
        forbidden_use: largeTextPolicy.forbidden_use || [],
        text_capacity: {
          main_min_chars: largeTextPolicy.min_main_chars || 0,
          main_max_chars: largeTextPolicy.max_main_chars || 0,
          slot_count: template.text_slot_count || (template.text_slots || []).length,
          slots: (contract?.slot_contracts || []).map((slot) => ({
            slot_id: slot.slot_id,
            role: slot.contract_role,
            safe_max_chars: slot.safe_max_chars,
            preserve_line_breaks: slot.preserve_line_breaks,
            preserve_style_ranges: slot.preserve_style_ranges,
          })),
        },
        duration_rule,
        observed_in_latest_export: observed || {
          scene_count: 0,
          flags: {},
          flag_rates: {},
          sample_scenes: [],
        },
        blockers: grade.blockers,
        warnings: grade.warnings,
        planner_policy,
      };
    });
};

const buildSummary = (rows) => {
  const grades = {};
  const exportSafe = rows.filter((row) => row.jianying_5_9_export_safe).length;
  const accepted = rows.filter((row) => row.accepted_status === "accepted").length;
  for (const row of rows) grades[row.grade] = (grades[row.grade] || 0) + 1;
  return {
    template_count: rows.length,
    accepted_templates: accepted,
    jianying_5_9_export_safe_templates: exportSafe,
    grade_counts: grades,
    automatic_planner_allowed: rows.filter((row) => row.planner_policy.automatic_planner_allowed).length,
    manual_or_blocked: rows.filter((row) => !row.planner_policy.automatic_planner_allowed).length,
  };
};

const buildReport = ({ audit }) => {
  const rows = audit.templates;
  const byGrade = (grade) => rows.filter((row) => row.grade === grade);
  const tableRows = rows
    .map((row) =>
      [
        row.template_id,
        row.grade_label,
        row.use_case,
        row.text_capacity.main_max_chars,
        row.duration_rule.recommended_max_seconds,
        row.observed_in_latest_export.scene_count || 0,
        Object.entries(row.observed_in_latest_export.flags || {}).map(([flag, count]) => `${flag}:${count}`).join("<br>") || "-",
        row.planner_policy.automatic_planner_allowed ? "yes" : "no",
        compact([...row.blockers, ...row.warnings]).join("<br>") || "-",
      ].join(" | "),
    )
    .join("\n");

  const topProblems = rows
    .filter((row) => row.observed_in_latest_export.scene_count)
    .sort((a, b) => {
      const aFlags = Object.values(a.observed_in_latest_export.flags || {}).reduce((sum, value) => sum + value, 0);
      const bFlags = Object.values(b.observed_in_latest_export.flags || {}).reduce((sum, value) => sum + value, 0);
      return bFlags - aFlags;
    })
    .slice(0, 10)
    .map((row) => `- ${row.template_id} ${row.template_name}: ${Object.entries(row.observed_in_latest_export.flags || {}).map(([flag, count]) => `${flag}=${count}`).join(", ")}`)
    .join("\n");

  return `# 模板稳定使用验收

- Generated at: ${audit.generated_at}
- Catalog: \`${audit.inputs.catalog_path}\`
- Acceptance: \`${audit.inputs.acceptance_path}\`
- Big-text contracts: \`${audit.inputs.bigtext_contracts_path}\`
- Latest MP4 analysis: \`${audit.inputs.analysis_path || "not found"}\`

## Summary

- Templates: ${audit.summary.template_count}
- Accepted: ${audit.summary.accepted_templates}
- Jianying 5.9 export-safe: ${audit.summary.jianying_5_9_export_safe_templates}
- A stable core: ${byGrade("stable_core").length}
- B limited short-only: ${byGrade("limited_short_only").length}
- C manual-only: ${byGrade("manual_only").length}
- D blocked/export-unsafe: ${byGrade("blocked_export_unsafe").length}
- Auto planner allowed: ${audit.summary.automatic_planner_allowed}

## Current Conclusion

This table is the boundary source for the planner. A template is not considered stable just because JSON text replacement works. It must also be export-safe, match the text shape, stay inside duration limits, and avoid repeated sparse/static output in exported MP4 evidence.

## Top Observed Problems

${topProblems || "- No latest-export evidence."}

## Template Table

| Template | Grade | Use Case | Main Max Chars | Max Seconds | Seen | Latest Flags | Auto Planner | Notes |
| --- | --- | --- | ---: | ---: | ---: | --- | --- | --- |
${tableRows}

## Planner Rules

- Do not use D templates in the default Jianying 5.9 path.
- C templates require manual validation before planner use.
- B templates can be used only inside their recommended max seconds and text-capacity contract.
- Templates with \`too_empty\` or high \`blank_or_empty\` rates should not be used for ordinary keyword scenes without material, secondary text, or a richer layout.
- Templates with high \`static_hold\` rates must not be stretched. Split the copy or choose a richer template instead.
- Numeric scenes currently bottleneck on the export-safe number-template pool; do not solve this by repeatedly using the same number template in adjacent scenes.
`;
};

const main = async () => {
  const catalogPath = resolve(readOption("catalog", DEFAULT_CATALOG_PATH));
  const acceptancePath = resolve(readOption("acceptance", DEFAULT_ACCEPTANCE_PATH));
  const bigtextContractsPath = resolve(readOption("bigtext-contracts", DEFAULT_BIGTEXT_CONTRACTS_PATH));
  const analysisRoot = resolve(readOption("analysis-root", DEFAULT_ANALYSIS_ROOT));
  const analysisPath = readOption("analysis", "") ? resolve(readOption("analysis", "")) : await findLatestAnalysisPath(analysisRoot);
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT_PATH));
  const reportPath = resolve(readOption("report", DEFAULT_REPORT_PATH));

  const catalog = await readJson(catalogPath);
  const acceptance = await readJson(acceptancePath);
  const contracts = await readJson(bigtextContractsPath);
  const analysis = analysisPath ? await readJson(analysisPath, null) : null;
  if (!catalog?.templates?.length) throw new Error(`Invalid template catalog: ${catalogPath}`);
  if (!acceptance?.accepted_templates) throw new Error(`Invalid template acceptance: ${acceptancePath}`);
  if (!contracts?.contracts?.length) throw new Error(`Invalid big-text contracts: ${bigtextContractsPath}`);

  const templates = buildTemplateRows({ catalog, acceptance, contracts, analysis });
  const audit = {
    ok: true,
    generated_at: new Date().toISOString(),
    inputs: {
      catalog_path: catalogPath,
      acceptance_path: acceptancePath,
      bigtext_contracts_path: bigtextContractsPath,
      analysis_path: analysisPath,
    },
    summary: buildSummary(templates),
    templates,
    report_path: reportPath,
  };

  await writeJson(outputPath, audit);
  await writeText(reportPath, buildReport({ audit }));
  console.log(JSON.stringify({
    ok: true,
    output: outputPath,
    report: reportPath,
    summary: audit.summary,
  }, null, 2));
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
