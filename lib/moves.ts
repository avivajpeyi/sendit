import type { Hold, LimbContact, Limb, Move } from "./types";

const LIMB_LABEL: Record<Limb, string> = {
  leftHand: "Left Hand",
  rightHand: "Right Hand",
  leftFoot: "Left Foot",
  rightFoot: "Right Foot",
};

function holdLabel(hold: Hold | undefined, index: number): string {
  if (!hold) return "unknown hold";
  if (hold.label) return hold.label;
  if (hold.type === "start") return "Start hold";
  if (hold.type === "top") return "Top hold";
  return `Hold ${index + 1}`;
}

/**
 * Turns raw limb-hold contact spans into a chronological move-by-move
 * narrative. Each contact where a limb lands on a (new) hold becomes one
 * Move, carrying the hold that same limb was on immediately before it, so
 * the description reads as "A -> B" rather than just "landed on B".
 */
export function buildMoveTimeline(contacts: LimbContact[], holds: Hold[]): Move[] {
  const holdIndex = new Map(holds.map((h, i) => [h.id, i]));
  const holdById = new Map(holds.map((h) => [h.id, h]));
  const lastHoldByLimb = new Map<Limb, string>();

  const sorted = [...contacts].sort((a, b) => a.startMs - b.startMs);

  return sorted.map((contact, i) => {
    const fromHoldId = lastHoldByLimb.get(contact.limb) ?? null;
    lastHoldByLimb.set(contact.limb, contact.holdId);

    const toLabel = holdLabel(holdById.get(contact.holdId), holdIndex.get(contact.holdId) ?? -1);
    const fromLabel = fromHoldId
      ? holdLabel(holdById.get(fromHoldId), holdIndex.get(fromHoldId) ?? -1)
      : null;

    return {
      index: i,
      limb: contact.limb,
      fromHoldId,
      toHoldId: contact.holdId,
      startMs: contact.startMs,
      endMs: contact.endMs ?? contact.startMs,
      description: fromLabel
        ? `${LIMB_LABEL[contact.limb]}: ${fromLabel} → ${toLabel}`
        : `${LIMB_LABEL[contact.limb]}: ${toLabel} (first contact)`,
    };
  });
}
