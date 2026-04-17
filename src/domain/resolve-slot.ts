import type { SlotName } from "./slot.js";

export function resolveSlot(model: unknown): SlotName | null {
  if (typeof model !== "string") {
    return null;
  }

  const normalized = model.trim().toLowerCase();
  if (!normalized) {
    return null;
  }

  if (normalized === "opus" || normalized.includes("opus")) {
    return "opus";
  }
  if (normalized === "sonnet" || normalized.includes("sonnet")) {
    return "sonnet";
  }
  if (normalized === "haiku" || normalized.includes("haiku")) {
    return "haiku";
  }

  return null;
}
