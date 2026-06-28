import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";

const segmentText = (segment = {}) =>
  String(segment.text || segment.content || segment.sentence || segment.voice_text || "").trim();

export const normalizeContractText = (value) =>
  String(value || "")
    .replace(/\[[^\]]{0,320}\]/g, "")
    .replace(/[“”"'‘’\s，,。！？?!；;：:、（）()《》【】\[\]{}<>.·…—\-_/\\|~`+=*#@$%^&]/g, "")
    .trim();

const commonPrefixLength = (a, b) => {
  const left = Array.from(a);
  const right = Array.from(b);
  let index = 0;
  while (index < left.length && index < right.length && left[index] === right[index]) index += 1;
  return index;
};

const lcsRatio = (a, b) => {
  const left = Array.from(a);
  const right = Array.from(b);
  if (!left.length || !right.length) return 0;
  let previous = new Array(right.length + 1).fill(0);
  let current = new Array(right.length + 1).fill(0);
  for (let i = 1; i <= left.length; i += 1) {
    for (let j = 1; j <= right.length; j += 1) {
      current[j] = left[i - 1] === right[j - 1]
        ? previous[j - 1] + 1
        : Math.max(previous[j], current[j - 1]);
    }
    [previous, current] = [current, previous.fill(0)];
  }
  return previous[right.length] / Math.min(left.length, right.length);
};

const compareContractText = ({ referenceText, candidateText, candidateSource }) => {
  const reference = normalizeContractText(referenceText);
  const candidate = normalizeContractText(candidateText);
  const minLength = Math.min(reference.length, candidate.length);
  const maxLength = Math.max(reference.length, candidate.length);
  const prefix = commonPrefixLength(reference, candidate);
  const lengthRatio = maxLength ? minLength / maxLength : 0;
  const sequenceRatio = lcsRatio(reference, candidate);
  const containsOneAnother = Boolean(reference && candidate && (reference.includes(candidate) || candidate.includes(reference)));
  const requiredPrefix = Math.min(18, Math.max(8, Math.floor(minLength * 0.025)));
  const ok = minLength > 0
    && lengthRatio >= 0.75
    && sequenceRatio >= 0.88
    && (containsOneAnother || prefix >= requiredPrefix);

  return {
    ok,
    candidate_source: candidateSource,
    reference_chars: reference.length,
    candidate_chars: candidate.length,
    length_ratio: Number(lengthRatio.toFixed(3)),
    lcs_ratio: Number(sequenceRatio.toFixed(3)),
    common_prefix_chars: prefix,
    required_prefix_chars: requiredPrefix,
    reference_head: Array.from(reference).slice(0, 80).join(""),
    candidate_head: Array.from(candidate).slice(0, 80).join(""),
  };
};

const readExistingText = async (files) => {
  for (const file of files) {
    if (file && existsSync(file)) {
      return {
        path: file,
        text: await readFile(file, "utf8"),
      };
    }
  }
  return { path: "", text: "" };
};

export const ttsSegmentsText = (timeline = {}) =>
  (timeline.segments || []).map(segmentText).filter(Boolean).join("");

export const timelineSourceText = async (timeline = {}) => {
  const source = timeline.source_script;
  if (!source || typeof source !== "string") return "";
  if (existsSync(source)) return readFile(source, "utf8");
  if (/^[a-z]:[\\/]/i.test(source) || source.includes("\\") || source.includes("/")) return "";
  return source;
};

export const resolveTimelineVoiceAudio = ({ timeline = {}, timelinePath = "" } = {}) => {
  const candidate = timeline.voice_audio || timeline.audio_path || timeline.tts?.voice_audio || "";
  if (!candidate) return "";
  return isAbsolute(candidate) ? candidate : resolve(dirname(timelinePath), candidate);
};

export const validateScriptTimelineContract = async ({ rewriteRoot, timeline, timelinePath = "" }) => {
  const reference = await readExistingText([
    resolve(rewriteRoot, "voice_script.txt"),
    resolve(rewriteRoot, "rewritten_script.txt"),
    resolve(rewriteRoot, "source.txt"),
  ]);
  const candidates = [
    {
      source: "tts_segments",
      text: ttsSegmentsText(timeline),
    },
    {
      source: "tts_source_script",
      text: await timelineSourceText(timeline),
    },
  ].filter((item) => normalizeContractText(item.text).length > 0);

  const comparisons = candidates.map((item) =>
    compareContractText({
      referenceText: reference.text,
      candidateText: item.text,
      candidateSource: item.source,
    }),
  );
  const best = comparisons.sort((a, b) => {
    if (Number(b.ok) !== Number(a.ok)) return Number(b.ok) - Number(a.ok);
    return (b.lcs_ratio + b.length_ratio + b.common_prefix_chars / 1000)
      - (a.lcs_ratio + a.length_ratio + a.common_prefix_chars / 1000);
  })[0] || null;

  return {
    ok: Boolean(best?.ok),
    checked_at: new Date().toISOString(),
    rewrite_root: resolve(rewriteRoot),
    reference_script_path: reference.path,
    tts_timeline_path: timelinePath ? resolve(timelinePath) : "",
    voice_audio_path: resolveTimelineVoiceAudio({ timeline, timelinePath }),
    best_match: best,
    comparisons,
  };
};

export const formatScriptTimelineContractError = (contract) => [
  "TTS timeline does not match the current rewrite script.",
  `rewrite_root: ${contract.rewrite_root}`,
  `reference_script: ${contract.reference_script_path}`,
  `tts_timeline: ${contract.tts_timeline_path}`,
  `reference_head: ${contract.best_match?.reference_head || ""}`,
  `tts_head: ${contract.best_match?.candidate_head || ""}`,
  `length_ratio: ${contract.best_match?.length_ratio ?? ""}`,
  `lcs_ratio: ${contract.best_match?.lcs_ratio ?? ""}`,
  `common_prefix_chars: ${contract.best_match?.common_prefix_chars ?? ""}`,
  "Generate or select a TTS timeline/audio from the same voice_script.txt, or pass --allow-tts-script-mismatch only for a deliberate diagnostic run.",
].join("\n");
