/**
 * Defects that describe the character's state (book pp. 50-57):
 *
 * - Sensory Impairment: each sense diminished (−4 on Notice checks with it) or lost (it can't be used).
 * - Physical Impairment: picks: a missing or useless hand or arm (one fewer hand each), impaired movement (running
 *   speed to a percentage the GM sets), or a note.
 * - Confined Movement: the radius the character can't leave (100 km, 1 km, 100 m). Shown only.
 * - Bane: 20 Health a round per BP while exposed, straight off Health at the start of the character's turn; half
 *   when it doesn't touch the skin, double when ingested; ×2 for a less common Bane, ×3 or ×4 for a rare one.
 * - Phobia, Blind Fury, Easily Distracted, Involuntary Change, Recurring Nightmares: the book gives no numbers, so
 *   each stores a GM-set check (a Soul check at −2 per BP by default), a penalty and a duration (a scene by
 *   default). The GM's trigger rolls it; on a failure the character gets a timed condition carrying the penalty,
 *   and Involuntary Change switches its Alternate Form.
 */
import { hasFeature } from "./rules.mjs";

const n = v => Number(v) || 0;
const STAT_LABEL = { body: "Body", mind: "Mind", soul: "Soul" };

export const IMPAIRED_SENSES = { sight: "Sight", hearing: "Hearing", smell: "Smell", taste: "Taste", touch: "Touch" };
export const IMPAIRMENT_LEVELS = { "": "Fine", diminished: "Diminished (−4)", lost: "Lost" };
export const LOST_SENSE_LABEL = { sight: "Blind", hearing: "Deaf", smell: "No sense of smell", taste: "No sense of taste", touch: "No sense of touch" };
export const DIMINISHED_PENALTY = -4;
export const PHYSICAL_KINDS = { hand: "Missing or useless hand or arm", movement: "Impaired movement (running speed %)", other: "Something else (a note)" };
export const BANE_CONTACT = { touch: "Touching the skin (×1)", near: "Without contact: nearby, seen, heard (×½)", ingested: "Ingested (×2)" };
export const BANE_RARITY = { 1: "Common (×1)", 2: "Less common (×2)", 3: "Rare (×3)", 4: "One of a kind (×4)" };
const CONTACT_FACTOR = { touch: 1, near: 0.5, ingested: 2 };

const withFeature = (items, key) => [...(items ?? [])].filter(i => i?.type === "defect" && hasFeature(i.system, key));

/** The senses a character's Sensory Impairments lose or diminish: { lost: {sense: label}, diminished: {sense: −4} }. Pure. */
export function impairedSenses(items) {
  const lost = {}, diminished = {};
  for (const d of withFeature(items, "sensoryImpairment")) for (const [k, v] of Object.entries(d.system?.senseImpairments ?? {})) {
    if (!IMPAIRED_SENSES[k]) continue;
    if (v === "lost") lost[k] = LOST_SENSE_LABEL[k];
    else if (v === "diminished" && !lost[k]) diminished[k] = DIMINISHED_PENALTY;
  }
  for (const k of Object.keys(lost)) delete diminished[k];
  return { lost, diminished };
}

/**
 * The BP the book gives for these picks (p. 55): 1 for a diminished primary sense (sight, hearing) or a lost
 * secondary one; 2 for a lost primary, two diminished primaries or several lost secondaries; 3 for a lost primary
 * and several lost secondaries. 0 with nothing picked. Pure.
 */
export function sensoryImpairmentPoints(picks = {}) {
  const primary = ["sight", "hearing"], secondary = ["smell", "taste", "touch"];
  const lostP = primary.filter(k => picks[k] === "lost").length, dimP = primary.filter(k => picks[k] === "diminished").length;
  const lostS = secondary.filter(k => picks[k] === "lost").length, dimS = secondary.filter(k => picks[k] === "diminished").length;
  if (lostP && lostS >= 2) return 3;
  if (lostP || dimP >= 2 || lostS >= 2) return 2;
  if (dimP || lostS || dimS) return 1;
  return 0;
}

/** What Physical Impairments take away: hands lost, the running speed factor, and their notes. Pure. */
export function physicalImpairment(items) {
  let hands = 0, speed = 1;
  const notes = [];
  for (const d of withFeature(items, "physicalImpairment")) for (const r of d.system?.impairments ?? []) {
    if (r.kind === "hand") hands += Math.max(0, Math.trunc(n(r.amount)) || 1);
    else if (r.kind === "movement") speed *= Math.max(0, Math.min(100, n(r.amount))) / 100;
    else if (String(r.text ?? "").trim()) notes.push(String(r.text).trim());
  }
  return { hands, speed, notes };
}

/** Confined Movement: the radius it keeps the character in (p. 51). Pure. */
export function confinedRadius(points) {
  const p = Math.trunc(n(points));
  return p >= 3 ? "100 m" : p === 2 ? "1 km" : "100 km";
}

/** A Bane's damage a round: 20 per BP, by contact and rarity (p. 51). Pure. */
export function baneDamage(points, contact = "touch", rarity = 1) {
  const base = 20 * Math.max(0, Math.trunc(n(points)));
  return Math.floor(base * (CONTACT_FACTOR[contact] ?? 1) * Math.max(1, Math.min(4, Math.trunc(n(rarity)) || 1)));
}

/** The Banes a character is exposed to now, with their damage and damage types. Pure. */
export function exposedBanes(items) {
  return withFeature(items, "bane").filter(d => d.system?.exposed)
    .map(d => ({ id: d.id, name: d.name, damage: baneDamage(d.system.points, d.system.bane?.contact, d.system.bane?.rarity),
      contact: d.system.bane?.contact ?? "touch", tags: [...(d.system.damageTypes ?? [])] }));
}

/** A Bane's row and round-start text: "20 a round, touching". Pure. */
export function baneText(system) {
  const contact = { touch: "touching", near: "without contact", ingested: "ingested" }[system?.bane?.contact ?? "touch"] ?? "touching";
  return `${baneDamage(system?.points, system?.bane?.contact, system?.bane?.rarity)} Health a round (${contact}), straight off Health`;
}

/** A triggered defect's check, penalty and duration: the GM's values, or the defaults (Soul, −2 per BP, a scene). Pure. */
export function triggerValues(system) {
  const t = system?.trigger ?? {};
  const mod = t.mod === null || t.mod === undefined || t.mod === "" ? -2 * Math.max(0, Math.trunc(n(system?.points))) : Math.trunc(n(t.mod));
  return { stat: STAT_LABEL[t.stat] ? t.stat : "soul", mod, penalty: Math.min(0, Math.trunc(n(t.penalty))),
    duration: { kind: t.duration || "scene", rounds: Math.max(1, Math.trunc(n(t.rounds)) || 1) } };
}

/** The timed condition a failed trigger check gives: a buff carrying the penalty on every check. Pure. */
export function triggerOffer(defect, values) {
  const pen = Math.min(0, Math.trunc(n(values.penalty)));
  const fx = target => ({ target, scale: "level", amount: 1, formula: String(pen), per: "use" });
  return { name: `${defect.name}${pen ? ` (${pen})` : ""}`, kind: "triggered", source: defect.name, sameKey: `triggered:${defect.id}`,
    img: "icons/svg/terror.svg", duration: values.duration,
    effects: pen ? ["bodyChecks", "mindChecks", "soulChecks", "combatChecks"].map(fx) : [] };
}

/** Card notes for a trigger check. Pure. */
export function triggerNotes(defect, values, outcome) {
  if (outcome?.success) return [`${defect.name} doesn't take hold.`];
  const what = values.penalty ? `${values.penalty} on every check` : "no penalty set";
  const how = values.duration.kind === "rounds" ? `${values.duration.rounds} round${values.duration.rounds === 1 ? "" : "s"}` : { scene: "until Scene over", rest: "until a rest", session: "until Session reset", manual: "until removed" }[values.duration.kind] ?? "until Scene over";
  return [`${defect.name} takes hold: ${what}, ${how}.`];
}
