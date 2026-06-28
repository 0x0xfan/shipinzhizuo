import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const DEFAULT_BASE_STORYBOARD = resolve(
  "workbench_rewrites",
  "rewrite_20260619095658",
  "planner_mvp_slotgate_20260626_3",
  "jianying_storyboard.json",
);
const DEFAULT_CATALOG = resolve("jianying_template_catalog.json");
const DEFAULT_OUTPUT = resolve(
  "workbench_trials",
  "visual_gate_execution_fixture_20260626_1",
  "jianying_storyboard.json",
);
const DEFAULT_EXPECTED = resolve(
  "workbench_trials",
  "visual_gate_execution_fixture_20260626_1",
  "expected_visual_gate_results.json",
);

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

const testCases = [
  {
    template_id: "mb3",
    screen_text: "别踩坑",
    expected_preflight_rule: "template_visual_evidence_gate",
    expected_writer_gate: "automatic_main_screen_blocked",
  },
  {
    template_id: "mb9",
    screen_text: "交付",
    expected_preflight_rule: "template_visual_evidence_gate",
    expected_writer_gate: "automatic_main_screen_blocked",
  },
  {
    template_id: "mb12",
    screen_text: "重点",
    expected_preflight_rule: "template_visual_evidence_gate",
    expected_writer_gate: "limited_auto_requires_phase_aware_allowance",
  },
  {
    template_id: "mb13",
    screen_text: "转化",
    expected_preflight_rule: "template_visual_evidence_gate",
    expected_writer_gate: "automatic_main_screen_blocked",
  },
  {
    template_id: "mb34",
    screen_text: "19.9元",
    expected_preflight_rule: "template_visual_evidence_gate",
    expected_writer_gate: "automatic_main_screen_blocked",
  },
];

const main = async () => {
  const baseStoryboardPath = resolve(readOption("base-storyboard", DEFAULT_BASE_STORYBOARD));
  const catalogPath = resolve(readOption("catalog", DEFAULT_CATALOG));
  const outputPath = resolve(readOption("output", DEFAULT_OUTPUT));
  const expectedPath = resolve(readOption("expected", DEFAULT_EXPECTED));
  const base = await readJson(baseStoryboardPath);
  const catalog = await readJson(catalogPath);
  const catalogById = new Map((catalog.templates || []).map((template) => [template.id, template]));
  const sourceRewriteRoot = base.source_rewrite_root || "";
  const ttsTimelinePath = base.tts_timeline_path || "";
  if (!sourceRewriteRoot || !ttsTimelinePath) {
    throw new Error(`Base storyboard is missing source_rewrite_root or tts_timeline_path: ${baseStoryboardPath}`);
  }

  const scenes = testCases.map((testCase, index) => {
    const template = catalogById.get(testCase.template_id) || {};
    const start = Number((index * 1.4).toFixed(3));
    const duration = 1.2;
    return {
      scene_id: `visual_gate_fixture_${String(index + 1).padStart(2, "0")}_${testCase.template_id}`,
      source_segment_id: `visual_gate_fixture_seg_${String(index + 1).padStart(2, "0")}`,
      source_sentence_ids: [],
      voice_text: testCase.screen_text,
      visual_phrases: [testCase.screen_text],
      start,
      duration,
      end: Number((start + duration).toFixed(3)),
      scene_role: "visual_gate_execution_test",
      visual_goal: "verify_template_visual_evidence_gate_execution",
      visual_structure: "text_only_template_gate_probe",
      template_id: testCase.template_id,
      template_name: template.name || testCase.template_id,
      template_family: template.category || "",
      template_tier: "gate_execution_fixture",
      screen_text: testCase.screen_text,
      message_pack: {
        semantic_beat_mode: true,
        visual_intent: "single_title",
        main_text: testCase.screen_text,
        support_text: "",
        tag_text: "",
        number_value: "",
        source_text: testCase.screen_text,
      },
      text_slot_plan: [],
      placeholder_plan: {
        needed: false,
      },
    };
  });

  const storyboard = {
    ok: true,
    run_id: "visual_gate_execution_fixture_20260626_1",
    planner_mode: "visual_gate_execution_fixture",
    generated_at: new Date().toISOString(),
    source_rewrite_root: sourceRewriteRoot,
    tts_timeline_path: ttsTimelinePath,
    total_duration: scenes.at(-1).end,
    scene_count: scenes.length,
    scenes,
    validation_summary: {
      failed_rules: [],
      warning_rules: [],
    },
  };

  const expected = {
    ok: true,
    generated_at: storyboard.generated_at,
    storyboard_path: outputPath,
    expected_cases: testCases,
  };

  await writeJson(outputPath, storyboard);
  await writeJson(expectedPath, expected);
  console.log(JSON.stringify({
    ok: true,
    output: outputPath,
    expected: expectedPath,
    scene_count: scenes.length,
    templates: scenes.map((scene) => scene.template_id),
  }, null, 2));
};

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
