export type Role = "nurse" | "physician" | "pharmacist" | "billing" | "ward_manager";
export type Action =
  | "read_chart"
  | "record_night"
  | "open_handover"
  | "promote"
  | "read_collective"
  | "reconcile"
  | "read_billing"
  | "why"
  | "ledger"
  | "correction"
  | "benchmark"
  | "timeline"
  | "reset";

export const ROLES: Role[] = ["nurse", "physician", "pharmacist", "billing", "ward_manager"];

export const AGENTS: Record<Role, string> = {
  nurse: "nurse-agent",
  physician: "physician-agent",
  pharmacist: "pharmacist-agent",
  billing: "billing-agent",
  ward_manager: "ward-manager-agent",
};

const ALLOW: Record<Action, Role[]> = {
  read_chart: ["nurse", "physician"],
  record_night: ["nurse"],
  open_handover: ["nurse", "physician"],
  promote: ["physician"],
  read_collective: ["nurse", "physician", "pharmacist"],
  reconcile: ["physician", "pharmacist"],
  read_billing: ["billing"],
  why: ["nurse", "physician", "pharmacist"],
  ledger: ["nurse", "physician", "pharmacist", "billing", "ward_manager"],
  correction: ["nurse"],
  benchmark: ["nurse", "physician", "pharmacist"],
  timeline: ["nurse", "physician", "pharmacist"],
  reset: ["nurse", "physician", "pharmacist", "billing", "ward_manager"],
};

const REASON: Record<Action, string> = {
  read_chart: "Clinical chart is limited to nursing and medicine.",
  record_night: "Only the night nurse records the night-shift learning.",
  open_handover: "Handover recall is limited to nursing and medicine.",
  promote: "Only medicine may approve and promote a learning.",
  read_collective: "Approved collective learning is shared with nursing, medicine and pharmacy. Billing is excluded.",
  reconcile: "Medication reconciliation is limited to pharmacy and medicine.",
  read_billing: "The billing record is limited to billing.",
  why: "Decision reconstruction includes clinical evidence and is closed to billing.",
  ledger: "The access ledger records governance events and does not include clinical note text.",
  correction: "Only nursing records the next-night correction.",
  benchmark: "The benchmark uses handover text and is closed to billing.",
  timeline: "The shift timeline includes clinical learnings and is closed to billing.",
  reset: "Demo reset restores the synthetic case.",
};

export function decide(role: string, action: Action): { allowed: boolean; reason: string } {
  if (!ROLES.includes(role as Role)) return { allowed: false, reason: "Unknown role." };
  const allowed = ALLOW[action].includes(role as Role);
  return {
    allowed,
    reason: allowed ? "Role " + role + " is permitted to " + action + "." : REASON[action],
  };
}

export function datapackFor(action: Action): string {
  if (action === "read_billing") return "billing";
  if (action === "read_collective" || action === "reconcile") return "collective";
  if (action === "ledger") return "clinical";
  return "clinical";
}
