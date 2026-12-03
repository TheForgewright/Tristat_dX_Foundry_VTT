/**
 * Defences asked about when a hit is applied (Apply hit): Insubstantial while switched on (p. 24: does the attack's
 * matter pass through?) and Damage Absorption (p. 16: does this attack count, e.g. only fire?). Pure helpers; the
 * window itself is in rolls.applyHit.
 */
import { INSUBSTANTIAL_MATERIALS, ABSORPTION_EXCLUDED, CALLED_SHOTS } from "./config.mjs";
import { absorbsTags, heelMode } from "./damage-types.mjs";
import { hasFeature } from "./rules.mjs";

/** Whether an attack of this material passes through a character Insubstantial at this level. Pure. */
export function passesThrough(level, material) {
  const m = INSUBSTANTIAL_MATERIALS[material];
  return !!m && (Number(level) || 0) >= m.level;
}

/** The abilities of an attack that Damage Absorption can't take (p. 16). Pure. */
export function excludedAbilities(abilities = []) {
  return abilities.filter(k => ABSORPTION_EXCLUDED.includes(k));
}

/**
 * What to ask for this character and this hit: Insubstantial (unless the attack hits insubstantial targets anyway:
 * Affects Incorporeal, a Mind or Soul Attack), the Damage Absorptions that could count (not against the complex
 * abilities; ticked when the hit's damage types fit), and Achilles Heels (`heels`: double damage when the hit's types
 * name the attack form; asked when the hit has none), and whether a weak-point called shot hit the weak point
 * (`weakPoint`: the target has one the shot could find; asked, unticked). `null` when there's nothing to ask. Pure.
 */
export function hitQuestions(system, { abilities = [], affectsIncorporeal = false, mindAttack = false, damageTypes = [], heels = [], weakPoint = false } = {}) {
  const level = Number(system?.insubstantial?.level) || 0;
  const solidAnyway = affectsIncorporeal || mindAttack || abilities.includes("affectsIncorporeal") || abilities.includes("mindOrSoulAttack");
  const insubstantial = level > 0 && !solidAnyway ? { level, names: system.insubstantial.names ?? [] } : null;
  const blocked = excludedAbilities(abilities);
  const has = (system?.absorption ?? []).length > 0;
  const absorption = (has && !blocked.length && !mindAttack ? system.absorption : []).map(a => ({ ...a, checked: absorbsTags(a.tags, damageTypes) }));
  const blockedNote = has && (blocked.length || mindAttack) ? "Damage Absorption doesn't take this attack (p. 16)." : "";
  const doubled = heels.filter(h => heelMode(h, damageTypes) === "auto");
  const heelsAsk = heels.filter(h => heelMode(h, damageTypes) === "ask");
  if (!insubstantial && !absorption.length && !blockedNote && !doubled.length && !heelsAsk.length && !weakPoint) return null;
  return { insubstantial, absorption, blockedNote, doubled, heelsAsk, weakPoint: !!weakPoint, ask: !!insubstantial || absorption.length > 0 || heelsAsk.length > 0 || !!weakPoint };
}

/** The absorption picked in the window: the damage it can take, and whether Health can go above maximum. Pure. */
export function absorbFrom(absorption = [], ids = []) {
  const picked = absorption.filter(a => ids.includes(a.id));
  return picked.length ? { cap: picked.reduce((t, a) => t + a.cap, 0), overMax: picked.some(a => a.overMax), names: picked.map(a => a.name) } : null;
}

/**
 * Weak Point (p. 57): whether a weak-point called shot could find the target's weak point: aimed at a spot at least
 * as small as it is (−6 tiny for 1 BP, −4 small for 2, −2 large for 3). The target's side then says whether it did, on
 * Apply hit. The attacker needn't know it's there. Pure.
 * @param {string} calledShot  the Attack window's called shot (weakTiny / weakSmall / weakLarge)
 * @param {object[]} items  the target's items
 */
export function findsWeakPoint(calledShot, items = []) {
  const shot = CALLED_SHOTS[calledShot];
  if (!shot || !String(calledShot).startsWith("weak")) return false;
  const sizes = { 1: -6, 2: -4, 3: -2 };
  return [...items].some(i => i?.type === "defect" && hasFeature(i.system, "weakPoint")
    && shot.mod <= (sizes[Math.min(3, Math.max(1, Number(i.system.points) || 1))]));
}
