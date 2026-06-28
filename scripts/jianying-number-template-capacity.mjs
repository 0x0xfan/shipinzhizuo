import {
  visualEvidenceGateBlocksAnyUse,
  visualEvidenceGateSummary,
} from "./jianying-template-visual-evidence-gates.mjs";

export const NUMBER_TEMPLATE_REQUIREMENT = {
  required_count: 3,
  min_safe_chars: 5,
  min_bbox_width: 0.3,
  min_bbox_height: 0.18,
  min_auto_hold_seconds: 2.4,
  accepted_visual_weights: ["strong", "medium"],
  accepted_use_levels: ["candidate", "limited"],
};

const asNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

const primaryNumberSlotCapacity = (contract = null, template = {}) => {
  const slots = (contract?.slot_contracts || []).filter((slot) => slot.allow_cjk_replacement !== false);
  const numberSlot = slots.find((slot) => slot.contract_role === "number_value");
  const contractCapacity = asNumber(numberSlot?.safe_max_chars || contract?.large_text_policy?.max_main_chars || 0);
  if (contractCapacity) return contractCapacity;
  return Math.max(
    0,
    ...(template?.text_slots || []).map((slot) =>
      asNumber(slot.replacement_policy?.safe_max_chars || slot.visual_chars || 0),
    ),
  );
};

const numberCandidateSlots = (slotAdjustmentRule = null) =>
  Array.isArray(slotAdjustmentRule?.number_candidate_slots) ? slotAdjustmentRule.number_candidate_slots : [];

const hasNumberCategory = (contract = null, atlasRow = null) =>
  contract?.category === "number_emphasis" || atlasRow?.category === "number_emphasis";

const strictFailureReasons = ({
  template = {},
  contract = null,
  atlasRow = null,
  slotAdjustmentRule = null,
  visualEvidenceGate = null,
} = {}) => {
  const reasons = [];
  const policy = atlasRow?.recommended_policy || {};
  const metrics = atlasRow?.metrics || {};
  const bbox = atlasRow?.bbox || {};
  const riskTags = new Set(atlasRow?.risk_tags || []);
  const useLevel = String(policy.use_level || "");
  const visualWeight = String(metrics.visual_weight || "");
  const safeChars = primaryNumberSlotCapacity(contract, template);
  const maxAutoHold = asNumber(policy.max_auto_hold_seconds || 0);
  const slotUseLevel = String(slotAdjustmentRule?.automatic_use_level || "");
  const candidateSlots = numberCandidateSlots(slotAdjustmentRule);

  if (!hasNumberCategory(contract, atlasRow)) reasons.push("not_number_emphasis");
  if (!NUMBER_TEMPLATE_REQUIREMENT.accepted_use_levels.includes(useLevel)) reasons.push("bad_use_level");
  if (!slotAdjustmentRule) reasons.push("slot_adjustment_rule_missing");
  if (slotAdjustmentRule && !NUMBER_TEMPLATE_REQUIREMENT.accepted_use_levels.includes(slotUseLevel)) {
    reasons.push("slot_adjustment_level_not_automatic");
  }
  if (slotAdjustmentRule && candidateSlots.length === 0) reasons.push("no_automatic_number_slot");
  if (!NUMBER_TEMPLATE_REQUIREMENT.accepted_visual_weights.includes(visualWeight)) {
    reasons.push("visual_weight_not_strong_enough");
  }
  if (safeChars < NUMBER_TEMPLATE_REQUIREMENT.min_safe_chars) reasons.push("number_slot_too_short");
  if (maxAutoHold < NUMBER_TEMPLATE_REQUIREMENT.min_auto_hold_seconds) reasons.push("auto_hold_too_short");
  if (asNumber(bbox.width || 0) < NUMBER_TEMPLATE_REQUIREMENT.min_bbox_width) reasons.push("number_bbox_too_narrow");
  if (asNumber(bbox.height || 0) < NUMBER_TEMPLATE_REQUIREMENT.min_bbox_height) reasons.push("number_bbox_too_short");
  if (riskTags.has("margin_risk")) reasons.push("margin_risk");
  if (riskTags.has("weak_visual_weight")) reasons.push("weak_visual_weight");
  if (visualEvidenceGateBlocksAnyUse(visualEvidenceGate, ["strict_number_main", "production_number_template", "number_value"])) {
    reasons.push("visual_evidence_gate_blocks_number_use");
  }
  return reasons;
};

const classifyNumberProfile = ({
  contract = null,
  atlasRow = null,
  slotAdjustmentRule = null,
  visualEvidenceGate = null,
  strictReasons = [],
} = {}) => {
  if (strictReasons.includes("visual_evidence_gate_blocks_number_use")) {
    return {
      profile: "visual_evidence_blocked",
      planner_use: "blocked_until_visual_evidence_complete",
      profile_reasons: visualEvidenceGateSummary(visualEvidenceGate)?.block_reasons || ["visual_evidence_gate_blocks_number_use"],
    };
  }
  if (strictReasons.length === 0) {
    return {
      profile: "strict_number_main",
      planner_use: "automatic_main_number",
      profile_reasons: [],
    };
  }
  if (strictReasons.includes("not_number_emphasis")) {
    return {
      profile: "not_number_template",
      planner_use: "ignore_for_number",
      profile_reasons: ["not_number_emphasis"],
    };
  }

  const policy = atlasRow?.recommended_policy || {};
  const metrics = atlasRow?.metrics || {};
  const bbox = atlasRow?.bbox || {};
  const riskTags = new Set([...(atlasRow?.risk_tags || []), ...(slotAdjustmentRule?.risk_tags || [])]);
  const visualWeight = String(metrics.visual_weight || "");
  const hasStrongVisual = ["strong", "medium"].includes(visualWeight);
  const isLargeEnough =
    asNumber(bbox.width || 0) >= NUMBER_TEMPLATE_REQUIREMENT.min_bbox_width &&
    asNumber(bbox.height || 0) >= NUMBER_TEMPLATE_REQUIREMENT.min_bbox_height;
  const hasAutoNumberSlot = numberCandidateSlots(slotAdjustmentRule).length > 0;
  const slotUseLevel = String(slotAdjustmentRule?.automatic_use_level || "");

  if (hasStrongVisual && isLargeEnough && (riskTags.has("margin_risk") || slotUseLevel === "manual_review")) {
    return {
      profile: "manual_short_flash_number",
      planner_use: "manual_review_short_flash_only",
      profile_reasons: [
        ...(riskTags.has("margin_risk") ? ["margin_sensitive_flash_visual"] : []),
        ...(slotUseLevel === "manual_review" ? ["slot_mapping_requires_manual_review"] : []),
      ],
    };
  }

  if (hasAutoNumberSlot && ["light", "weak"].includes(visualWeight)) {
    return {
      profile: "support_number_badge",
      planner_use: "support_only_not_main_number",
      profile_reasons: ["visual_weight_too_low_for_main_number"],
    };
  }

  if (!atlasRow || !slotAdjustmentRule || !contract) {
    return {
      profile: "unverified_number_candidate",
      planner_use: "do_not_use_until_evidence_complete",
      profile_reasons: [
        ...(!contract ? ["missing_bigtext_contract"] : []),
        ...(!atlasRow ? ["missing_replacement_visual_atlas"] : []),
        ...(!slotAdjustmentRule ? ["missing_slot_adjustment_rule"] : []),
      ],
    };
  }

  if (String(policy.use_level || "") === "support_only" || ["light", "weak"].includes(visualWeight)) {
    return {
      profile: "support_number_badge",
      planner_use: "support_only_not_main_number",
      profile_reasons: ["not_enough_visual_weight_or_hold_for_main_number"],
    };
  }

  return {
    profile: "rejected_number_template",
    planner_use: "do_not_use_for_number",
    profile_reasons: strictReasons,
  };
};

export const numberTemplateRequirementStatus = ({
  template = {},
  contract = null,
  atlasRow = null,
  slotAdjustmentRule = null,
  visualEvidenceGate = null,
} = {}) => {
  const policy = atlasRow?.recommended_policy || {};
  const metrics = atlasRow?.metrics || {};
  const bbox = atlasRow?.bbox || {};
  const strictReasons = strictFailureReasons({ template, contract, atlasRow, slotAdjustmentRule, visualEvidenceGate });
  const profile = classifyNumberProfile({ contract, atlasRow, slotAdjustmentRule, visualEvidenceGate, strictReasons });
  return {
    template_id: template.id || contract?.template_id || atlasRow?.template_id || slotAdjustmentRule?.template_id || "",
    qualified: strictReasons.length === 0,
    reasons: strictReasons,
    capability_profile: profile.profile,
    planner_use: profile.planner_use,
    profile_reasons: profile.profile_reasons,
    safe_max_chars: primaryNumberSlotCapacity(contract, template),
    use_level: String(policy.use_level || ""),
    slot_adjustment_use_level: String(slotAdjustmentRule?.automatic_use_level || ""),
    number_candidate_slots: numberCandidateSlots(slotAdjustmentRule),
    visual_weight: String(metrics.visual_weight || ""),
    max_auto_hold_seconds: asNumber(policy.max_auto_hold_seconds || 0),
    bbox: {
      width: asNumber(bbox.width || 0),
      height: asNumber(bbox.height || 0),
    },
    visual_evidence_gate: visualEvidenceGateSummary(visualEvidenceGate),
  };
};

export const summarizeNumberTemplateRequirement = ({
  templateIds = [],
  templatesById = new Map(),
  contractsById = new Map(),
  replacementAtlasById = new Map(),
  slotAdjustmentRulesById = new Map(),
  visualEvidenceGatesById = new Map(),
} = {}) => {
  const ids = new Set([
    ...templateIds,
    ...templatesById.keys(),
    ...contractsById.keys(),
    ...replacementAtlasById.keys(),
    ...slotAdjustmentRulesById.keys(),
  ]);
  const candidates = [...ids]
    .map((templateId) =>
      numberTemplateRequirementStatus({
        template: templatesById.get(templateId) || { id: templateId },
        contract: contractsById.get(templateId),
        atlasRow: replacementAtlasById.get(templateId),
        slotAdjustmentRule: slotAdjustmentRulesById.get(templateId),
        visualEvidenceGate: visualEvidenceGatesById.get(templateId),
      }),
    )
    .filter((item) => item.template_id && !item.reasons.includes("not_number_emphasis"));
  const qualified = candidates.filter((item) => item.qualified);
  return {
    ok: qualified.length >= NUMBER_TEMPLATE_REQUIREMENT.required_count,
    required: NUMBER_TEMPLATE_REQUIREMENT,
    qualified_count: qualified.length,
    candidate_count: candidates.length,
    profile_counts: candidates.reduce((acc, item) => {
      acc[item.capability_profile] = (acc[item.capability_profile] || 0) + 1;
      return acc;
    }, {}),
    qualified_templates: qualified.map((item) => item.template_id),
    candidates,
  };
};
