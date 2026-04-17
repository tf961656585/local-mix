export const SLOT_NAMES = ["opus", "sonnet", "haiku"] as const;

export type SlotName = (typeof SLOT_NAMES)[number];
