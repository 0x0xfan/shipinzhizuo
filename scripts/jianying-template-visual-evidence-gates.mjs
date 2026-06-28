export const VISUAL_EVIDENCE_BLOCKED_USES = [
  "strict_number_main",
  "production_number_template",
  "number_value",
  "number_main_conversion",
  "replacement_stress_visual_pass",
];

export const readVisualEvidenceGateRows = (payload = {}) =>
  Array.isArray(payload.templates) ? payload.templates : Array.isArray(payload) ? payload : [];

export const visualEvidenceGateBlocksUse = (gate = null, use = "") => {
  if (!gate || !use) return false;
  const blockedUses = gate.planner_policy?.blocked_uses || gate.blocked_uses || [];
  return blockedUses.includes(use);
};

export const visualEvidenceGateBlocksAnyUse = (gate = null, uses = []) =>
  uses.some((use) => visualEvidenceGateBlocksUse(gate, use));

export const visualEvidenceGateReasonsForUse = (gate = null, use = "") => {
  if (!visualEvidenceGateBlocksUse(gate, use)) return [];
  const reasons = gate.planner_policy?.block_reasons || gate.block_reasons || [];
  return reasons.length ? reasons : [`visual_evidence_gate_blocks_${use}`];
};

export const visualEvidenceGateSummary = (gate = null) => {
  if (!gate) return null;
  return {
    template_id: gate.template_id || "",
    gate_status: gate.gate_status || "",
    gate_scope: gate.gate_scope || "",
    blocked_uses: gate.planner_policy?.blocked_uses || [],
    block_reasons: gate.planner_policy?.block_reasons || [],
    requires_external_state_change: Boolean(gate.planner_policy?.requires_external_state_change),
    source_report: gate.source_blocker_report || "",
  };
};
