/**
 * Senses helpers shared by the Notice window and Flare: a character's attributes
 * (with contents-apply containers) and their Sixth Sense categories. No Foundry UI, so cards and tests can use it.
 */
import { applicableNested, isSixthSense } from "./rules.mjs";
import { FLARE_SENSES } from "./config.mjs";

/** A character's attributes, with the contents of containers whose contents count as theirs. */
export function attributesOf(actor) {
  const items = (actor.items ?? []).filter(i => i.type === "attribute");
  const row = (name, s) => ({ name: name ?? "", baseName: s?.baseName ?? "", level: Number(s?.level) || 0, notes: s?.notes ?? "", senses: s?.senses ?? [],
    effects: s?.effects ?? [], featuresMigrated: !!s?.featuresMigrated });
  return [
    ...items.map(i => row(i.name, i.system)),
    ...items.filter(i => i.system?.contentsApply).flatMap(i => applicableNested(i.system.nested, i.name, i.id).map(e => row(e.name, e)))
  ];
}

export const key6 = name => `sixth:${String(name ?? "").trim().toLowerCase()}`;

/** A character's Sixth Sense categories ({ key, label }): picks, or failing those "Sixth Sense (Magic)". */
export function sixthSenseCategories(attrs) {
  const out = [];
  for (const a of attrs.filter(x => isSixthSense(x.name, x))) {
    const rows = a.senses.filter(r => r.kind === "category" && r.name?.trim());
    const names = rows.length ? rows.map(r => r.name.trim()) : (a.name.match(/\(([^)]+)\)/)?.[1] ?? "").split(",").map(t => t.trim()).filter(Boolean);
    for (const nm of names) if (!out.some(o => o.key === key6(nm))) out.push({ key: key6(nm), label: nm });
  }
  return out;
}


/** "Deafened", "Sixth Sense (Magic) overwhelmed" for a Flare-lost sense key. */
export function senseLostLabel(key) {
  if (key.startsWith("sixth:")) { const nm = key.slice(6); return nm && nm !== "*" ? `Sixth Sense (${nm}) overwhelmed` : FLARE_SENSES.sixth.lost; }
  return FLARE_SENSES[key]?.lost ?? key;
}
