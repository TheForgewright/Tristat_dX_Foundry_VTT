/**
 * Behaviour that hung on attribute names becomes effects. Characters made before keep
 * working: when the world loads, the GM's client adds the missing effect to each such attribute (by its
 * rulebook attribute, or its name when that's blank), on characters, tokens and world items, and inside
 * containers. Runs once per world per version (setting `effectsMigration`).
 */
import { SYSTEM_ID } from "./settings.mjs";
import { featureMigration, featureEffect, hasFeature } from "./rules.mjs";

export const EFFECTS_MIGRATION = 26;

const effect = (target, formula) => ({ target, scale: "level", amount: 1, formula, per: "use" });

/**
 * Which attributes get which effect. The value is the attribute's Linear progression ("just
 * @progression", so changing the per-level amount on the Progression tab changes the effect). An attribute whose
 * progression isn't Linear with an amount keeps the book's amount per level instead. Combination Attack's
 * progression counts characters, so its effect is the level.
 */
export const NAMED_EFFECTS = [
  { re: /^\s*regeneration\b/i, target: "regenPerRound", per: 5 },
  { re: /^\s*heightened awareness\b/i, target: "noticeBonus", per: 2 },
  { re: /^\s*healing\b/i, target: "healPerDay", per: 20 },
  { re: /^\s*immovable\b/i, target: "knockbackResist", per: 20 },
  { re: /^\s*highly skilled\b/i, target: "skillPoints", per: 10, anyProgression: true },
  { re: /^\s*massive damage\b/i, target: "massiveDamage", per: 10, anyProgression: true },
  { re: /^\s*combination attack\b/i, target: "combination", level: true },
  { re: /^\s*divine relationship\b/i, target: "rerolls", per: 1 },
  // Counted in levels: every source's levels add up, then the book chart is read at the total (`LEVEL_CHARTS`).
  { re: /^\s*speed\b/i, target: "speedLevel", level: true },
  { re: /^\s*flight\b/i, target: "flight", level: true },
  { re: /^\s*water speed\b/i, target: "waterSpeed", level: true },
  { re: /^\s*jumping\b/i, target: "jumping", level: true },
  { re: /^\s*teleport\b/i, target: "teleport", level: true },
  { re: /^\s*extra arms\b/i, target: "extraArms", level: true },
  { re: /^\s*superstrength\b/i, target: "superstrength", level: true },
  { re: /^\s*telekinesis\b/i, target: "telekinesis", level: true }
];

/** Whether an attribute already has its named effect. A Speed with its own movement effect (a homemade formula)
 *  doesn't get Speed levels as well. Pure. */
const hasNamed = (effects, rule) => effects.some(e => e?.target === rule.target || (rule.target === "speedLevel" && e?.target === "speed"));

/** Named effects added after the first world migrations: also added to copies made later (`lateFeatures`). */
const LEVEL_TARGETS = new Set(["telekinesis", "speedLevel", "flight", "waterSpeed", "jumping", "teleport", "extraArms", "superstrength"]);

/**
 * Effects that read a chart progression become levels, read on the chart at the total: Flight's top speed (its
 * progression in kph, v0.1.14) and Speed's movement (its progression in kph × 0.2315). Pure.
 */
export function levelEffects(effects) {
  let changed = false;
  const out = (effects ?? []).map(e => {
    const f = String(e?.formula ?? "").trim().replace(/\s+/g, " ");
    const fromProgression = amount => (f ? f === (amount === 1 ? "@progression" : `@progression * ${amount}`) : e?.scale === "progression" && Number(e?.amount) === amount);
    const target = e?.target === "flightSpeed" && fromProgression(1) ? "flight" : e?.target === "speed" && fromProgression(0.2315) ? "speedLevel" : null;
    if (!target) return e;
    changed = true;
    return { ...e, target, scale: "level", amount: 1, formula: "@level" };
  });
  return changed ? out : null;
}

/** Whether the attribute has a Linear progression with a per-level amount. Pure. */
const linearAmount = sys => (sys?.progression?.type || "none") === "linear" && Number(sys?.progression?.offset) > 0;

/** The formula an attribute's effect gets. Pure. */
export function namedFormula(rule, sys = {}) {
  if (rule.level) return "@level";
  const type = sys.progression?.type || "none";
  if (linearAmount(sys) || (rule.anyProgression && !["none", "linear", "descriptive"].includes(type))) return "@progression";
  return `@level * ${rule.per}`;
}

/**
 * Effects that only repeat their attribute's Linear progression ("move as much as we can into
 * the effects tab"): switched to "@progression" on existing characters, never added. Mind Shield's Mind Armour
 * (10 a level) isn't its progression, so it stays.
 */
export const PROGRESSION_EFFECTS = [
  { re: /^\s*armou?r\s*$/i, target: "armour", per: 10 },
  { re: /^\s*attack combat mastery\b/i, target: "acv", per: 1 },
  { re: /^\s*defen[cs]e combat mastery\b/i, target: "dcv", per: 1 },
  { re: /^\s*energy bonus\b/i, target: "energy", per: 20 },
  { re: /^\s*enhanced body\b/i, target: "body", per: 1 },
  { re: /^\s*enhanced mind\b/i, target: "mind", per: 1 },
  { re: /^\s*enhanced soul\b/i, target: "soul", per: 1 },
  { re: /^\s*extra attacks\b/i, target: "attacks", per: 1 },
  { re: /^\s*extra defen[cs]es\b/i, target: "defences", per: 1 },
  { re: /^\s*mind shield\b/i, target: "mindDefence", per: 1 },
  { re: /^\s*tough\b/i, target: "health", per: 20 }
];

/** Whether an effect is "N a level" as a formula or (before formulas) as an amount and scale. Pure. */
function isPerLevel(e, n) {
  const f = String(e?.formula ?? "").trim().replace(/\s+/g, " ");
  if (f) return f === `@level * ${n}` || f === `${n} * @level` || (n === 1 && f === "@level");
  return (e?.scale ?? "level") === "level" && Number(e?.amount) === n;
}

/** The effects an attribute should have, or null when nothing changes: a missing named effect added, and an
 *  effect that's "N a level" switched to "@progression" when its Linear progression is N a level. Pure. */
export function missingEffects(name, sys) {
  const key = sys?.baseName || name || "";
  const named = NAMED_EFFECTS.find(r => r.re.test(key));
  const converted = levelEffects(sys?.effects);
  let effects = converted ?? sys?.effects ?? [];
  let changed = !!converted;
  if (named && !hasNamed(effects, named)) { effects = [...effects, effect(named.target, namedFormula(named, sys ?? {}))]; changed = true; }
  const offset = Number(sys?.progression?.offset) || 0;
  const rules = [...(named && !named.level ? [named] : []), ...PROGRESSION_EFFECTS.filter(r => r.re.test(key))];
  if (linearAmount(sys) && rules.length) {
    effects = effects.map(e => {
      if (!rules.some(r => r.target === e?.target) || !isPerLevel(e, offset)) return e;
      changed = true;
      return { ...e, formula: "@progression" };
    });
  }
  return changed ? effects : null;
}

/** A container's stored contents with the effects added (recursively), or null when nothing changes. Pure. */
export function migrateContents(contents) {
  let changed = false;
  const out = (contents ?? []).map(entry => {
    const sys = entry?.system ?? {};
    const effects = missingEffects(entry?.name, sys);
    const inner = migrateContents(sys.contents);
    const max = maxLevelMigration(sys);
    const feat = featureMigration(entry?.type ?? "attribute", entry?.name, { ...sys, ...(effects ? { effects } : {}) });
    const banned = conversionBannedMigration(sys);
    if (!effects && !inner && !max && !feat && !banned) return entry;
    changed = true;
    return { ...entry, system: { ...sys, ...(banned ? { banned } : {}), ...(effects ? { effects } : {}), ...(inner ? { contents: inner } : {}), ...(max ? { maxLevel: null } : {}),
      ...(feat ? { ...(feat.effects.length !== (effects ?? sys.effects ?? []).length ? { effects: feat.effects } : {}), featuresMigrated: true } : {}) } };
  });
  return changed ? out : null;
}

/** An Unknown Superhuman Power from before it was a container: its points become the points put in. Pure. */
export function unknownPowerMigration(name, sys) {
  if (!/^\s*unknown superhuman power\b/i.test(sys?.baseName || name || "") || (sys?.nesting && sys.nesting !== "none")) return null;
  const was = Math.max(0, (Number(sys?.level) || 0) * ((Number(sys?.costPerLevel) || 0) - (Number(sys?.reductions?.points) || 0)));
  return { "system.nesting": "unknownPower", "system.investedPoints": was };
}

/** Divine Relationship from before re-rolls: its uses left start full (its level), if none are set. Pure. */
export function rerollUsesMigration(name, sys) {
  if (!/^\s*divine relationship\b/i.test(sys?.baseName || name || "")) return null;
  if ((Number(sys?.uses?.value) || 0) > 0 || (Number(sys?.uses?.max) || 0) > 0) return null;
  const level = Number(sys?.level) || 0;
  return level > 0 ? { "system.uses.value": level } : null;
}

/** Damage Conversion before v0.0.176 kept damage received; now the pool is points: 1 per 20 × its level. Pure. */
export function conversionMigration(sys) {
  if (sys?.nesting !== "damageConversion" || !(Number(sys.damageTaken) > 0)) return null;
  const points = Math.floor(Number(sys.damageTaken) / 20) * (Number(sys.level) || 0);
  return { "system.convertedPoints": (Number(sys.convertedPoints) || 0) + points, "system.damageTaken": 0 };
}

/**
 * Maximum level: the old default of 10 is cleared, so the attribute follows the game dice (a warning only). A
 * maximum the GM set to anything else stays. Pure.
 */
export function maxLevelMigration(sys) {
  return Number(sys?.maxLevel) === 10;
}

/** Damage Conversion: Tough is banned by default; a blank banned list gets it. Pure. */
export function conversionBannedMigration(sys) {
  return sys?.nesting === "damageConversion" && !(sys.banned ?? []).length ? ["Tough"] : null;
}

/** Own a Big Mecha: becomes a container for the mecha's attributes and defects (its Feature). Pure. */
export function mechaMigration(name, sys) {
  if (!/^\s*own a big mecha\b/i.test(sys?.baseName || name || "") || hasFeature(sys, "mecha")) return null;
  if (sys?.nesting && !["none", "mecha"].includes(sys.nesting)) return null;
  return { "system.nesting": "mecha", "system.effects": [...(sys?.effects ?? []), featureEffect("mecha")] };
}

/** Gadgets, Wealth, Transfer, Mimic Powers, Nullify and Sensory Block: get their Features (their buttons). Pure. */
export function gadgetsMigration(name, sys) {
  const label = sys?.baseName || name || "";
  const add = [["gadgets", /^\s*gadgets\b/i], ["wealth", /^\s*wealth\b/i], ["transfer", /^\s*transfer\b/i], ["mimic", /^\s*mimic powers?\b/i], ["nullify", /^\s*nullify\b/i], ["sensoryBlock", /^\s*sensory block\b/i],
    ["insubstantial", /^\s*insubstantial\b/i], ["damageAbsorption", /^\s*damage absorption\b/i], ["specialDefence", /^\s*special defen[cs]e\b/i]].filter(([k, re]) => re.test(label) && !hasFeature(sys, k)).map(([k]) => featureEffect(k));
  return add.length ? { "system.effects": [...(sys?.effects ?? []), ...add] } : null;
}

/** Achilles Heel, Vulnerability, Weak Point, Unreliable Power, Backlash, Maximum Force and Permanent: get their Features. Pure. */
export function defectFeatures(name, sys = {}) {
  const label = sys?.baseName || name || "";
  const add = [["achillesHeel", /^\s*achilles(?:'s)? heel\b/i], ["vulnerability", /^\s*vulnerability\b/i], ["weakPoint", /^\s*weak point\b/i],
    ["unreliablePower", /^\s*unreliable power\b/i], ["backlash", /^\s*backlash\b/i], ["maximumForce", /^\s*maximum force\b/i], ["permanent", /^\s*permanent\b/i],
    ["sensoryImpairment", /^\s*sensory impairment\b/i], ["physicalImpairment", /^\s*physical impairment\b/i], ["confinedMovement", /^\s*confined movement\b/i],
    ["bane", /^\s*bane\b/i], ["triggered", /^\s*(?:phobia|blind fury|easily distracted|involuntary change|recurring nightmares?)\b/i],
    ["involuntaryChange", /^\s*involuntary change\b/i]]
    .filter(([k, re]) => re.test(label) && !hasFeature(sys, k)).map(([k]) => featureEffect(k));
  return add.length ? { "system.effects": [...(sys?.effects ?? []), ...add] } : null;
}

/**
 * Size and the other effects added in v0.1.24: Grow, Shrink and Mass Increase (at the level in use), Awkward Size and
 * Diminutive (their BP) get a Size effect on their chart; Diminutive also its damage and attackers' penalty (Shrink
 * at its BP + 2, p. 52); Unappealing −2 per BP on Seduction checks (p. 56). Skipped when the item already has one.
 * The effects, or null. Pure.
 */
const keyed = (target, key, formula) => ({ target, key, scale: "level", amount: 1, formula, per: "use" });
const SIZE_RULES = [
  { type: "attribute", re: /^\s*grow\b/i, has: "size", add: () => [keyed("size", "grow", "@level")] },
  { type: "attribute", re: /^\s*shrink\b/i, has: "size", add: () => [keyed("size", "shrink", "@level")] },
  { type: "attribute", re: /^\s*mass increase\b/i, has: "size", add: () => [keyed("size", "massIncrease", "@level")] },
  { type: "defect", re: /^\s*awkward size\b/i, has: "size", add: () => [keyed("size", "awkwardSize", "@points")] },
  { type: "defect", re: /^\s*diminutive\b/i, has: "size", add: () => [keyed("size", "diminutive", "@points"),
    effect("muscleDamage", "(@points + 2) * -2.5"), effect("incomingDamage", "(@points + 2) * 2.5"), effect("attackersRanged", "(@points + 2) * -1")] },
  { type: "defect", re: /^\s*unappealing\b/i, has: "skillCheck", add: () => [keyed("skillCheck", "seduction", "@points * -2")] }
];
export function sizeMigration(type, name, sys = {}) {
  const rule = SIZE_RULES.find(r => r.type === type && r.re.test(sys?.baseName || name || ""));
  const effects = sys?.effects ?? [];
  if (!rule || effects.some(e => e?.target === rule.has)) return null;
  return [...effects, ...rule.add()];
}

/**
 * Features added after an attribute was already converted: Own a Big Mecha, Gadgets, Wealth, Transfer.
 * Checked when a copy is made (dragged from the compendium or a sheet) and when its sheet opens, not only by the
 * world migration. The changes, or null. Pure.
 */
export function lateFeatures(type, name, sys = {}) {
  if (type === "defect") {
    const feat = defectFeatures(name, sys);
    const size = sizeMigration("defect", name, feat ? { ...sys, effects: feat["system.effects"] } : sys);
    return size ? { "system.effects": size } : feat;
  }
  if (type !== "attribute") return null;
  const mecha = mechaMigration(name, sys);
  const gadgets = gadgetsMigration(name, mecha ? { ...sys, effects: mecha["system.effects"] } : sys);
  // Named effects added since: the attributes counted in levels (Speed, Flight, Water Speed, Jumping, Teleport,
  // Extra Arms, Superstrength); an old Speed or Flight effect becomes its levels.
  const before = gadgets?.["system.effects"] ?? mecha?.["system.effects"] ?? sys.effects ?? [];
  const converted = levelEffects(before);
  const soFar = converted ?? before;
  const named = NAMED_EFFECTS.find(r => LEVEL_TARGETS.has(r.target) && r.re.test(sys?.baseName || name || ""));
  const added = named && !hasNamed(soFar, named) ? [...soFar, effect(named.target, namedFormula(named, sys))] : null;
  const levels = added ?? converted;
  const size = sizeMigration("attribute", name, { ...sys, effects: levels ?? soFar });
  if (!mecha && !gadgets && !levels && !size) return null;
  return { ...(mecha ?? {}), ...(gadgets ?? {}), ...(levels || size ? { "system.effects": size ?? levels } : {}) };
}

/**
 * Retired effects: Transfer's "loses an attribute while it's transferred" becomes its Feature; a
 * usable item's Feature becomes the "Can be used on someone" effect, and its "When used" restores move to the panel's
 * fields (a plain number; a formula stays as it is). The changes, or null. Pure.
 */
export function tidyEffects(type, sys = {}) {
  const effects = sys.effects ?? [];
  let changed = false;
  const out = {};
  const next = [];
  for (const e of effects) {
    if (type === "attribute" && e?.target === "transferLoses") { next.push(featureEffect("transferLoses")); changed = true; continue; }
    if (type === "gear" && e?.target === "feature" && e.feature === "usable") { next.push({ ...e, target: "usable", feature: "" }); changed = true; continue; }
    const field = type === "gear" ? { onUseHeal: "useHeal", onUseEnergy: "useEnergy", onUseDrain: "useRestoreDrain" }[e?.target] : null;
    const value = field ? Number(String(e.formula ?? "").trim() || e.amount) : NaN;
    if (field && Number.isFinite(value)) {
      out[`system.${field}`] = (Number(out[`system.${field}`] ?? sys[field]) || 0) + Math.max(0, Math.trunc(value));
      changed = true;
      continue;
    }
    next.push(e);
  }
  return changed ? { ...out, "system.effects": next } : null;
}

/** The update for one attribute item's source, or null. Pure. */
export function itemMigration(item) {
  if (item?.type === "gear") {
    const src = item._source?.system ?? item.system ?? {};
    const tidy = tidyEffects("gear", src);
    // A compendium vehicle's gear entry: the plain Vehicle effect, for its attach panel.
    const effects = tidy?.["system.effects"] ?? src.effects ?? [];
    const isVehicle = !!(item.flags?.["tristat-dx"]?.vehicleSource) && !effects.some(e => ["vehicle", "vehicleGadget"].includes(e?.target));
    if (!tidy && !isVehicle) return null;
    return { _id: item.id ?? item._id, ...(tidy ?? {}), ...(isVehicle ? { "system.effects": [...effects, { target: "vehicle", feature: "", scale: "level", amount: 1, formula: "", per: "use" }] } : {}) };
  }
  if (item?.type === "defect") {
    const src = item._source?.system ?? item.system ?? {};
    const feat = featureMigration("defect", item.name, src);
    const lateFx = defectFeatures(item.name, feat ? { ...src, effects: feat.effects } : src)?.["system.effects"] ?? feat?.effects ?? null;
    const size = sizeMigration("defect", item.name, { ...src, effects: lateFx ?? src.effects ?? [] });
    if (!feat && !lateFx && !size) return null;
    const effects = size ?? lateFx;
    return { _id: item.id ?? item._id, ...(effects.length !== (src.effects ?? []).length ? { "system.effects": effects } : {}), ...(feat ? { "system.featuresMigrated": true } : {}) };
  }
  if (item?.type !== "attribute") return null;
  const src = item._source?.system ?? item.system ?? {};
  const effects = missingEffects(item.name, src);
  const contents = migrateContents(src.contents);
  const unknown = unknownPowerMigration(item.name, src);
  const conversion = conversionMigration(src);
  const rerolls = rerollUsesMigration(item.name, src);
  const max = maxLevelMigration(src);
  // Features: builder, what it holds, Force Field, senses, uses per day as effects.
  const feat = featureMigration("attribute", item.name, { ...src, ...(effects ? { effects } : {}), ...(unknown ? { nesting: unknown["system.nesting"] } : {}) });
  const banned = conversionBannedMigration(src);
  const mecha = mechaMigration(item.name, feat ? { ...src, effects: feat.effects } : (effects ? { ...src, effects } : src));
  const gadgets = gadgetsMigration(item.name, { ...src, effects: mecha?.["system.effects"] ?? feat?.effects ?? effects ?? src.effects });
  const tidy = tidyEffects("attribute", { ...src, effects: gadgets?.["system.effects"] ?? mecha?.["system.effects"] ?? feat?.effects ?? effects ?? src.effects });
  const sized = sizeMigration("attribute", item.name, { ...src, effects: tidy?.["system.effects"] ?? gadgets?.["system.effects"] ?? mecha?.["system.effects"] ?? feat?.effects ?? effects ?? src.effects });
  if (!effects && !contents && !unknown && !conversion && !rerolls && !max && !feat && !banned && !mecha && !gadgets && !tidy && !sized) return null;
  return { _id: item.id ?? item._id, ...(effects ? { "system.effects": effects } : {}),
    ...(feat ? { ...(feat.effects.length !== (effects ?? src.effects ?? []).length ? { "system.effects": feat.effects } : {}), "system.featuresMigrated": true } : {}),
    ...(banned ? { "system.banned": banned } : {}),
    ...(mecha ?? {}), ...(gadgets ?? {}),
    ...(tidy ?? {}), ...(sized ? { "system.effects": sized } : {}), ...(contents ? { "system.contents": contents } : {}), ...(unknown ?? {}), ...(conversion ?? {}), ...(rerolls ?? {}), ...(max ? { "system.maxLevel": null } : {}) };
}

async function migrateActor(actor) {
  const updates = (actor?.items ?? []).map(itemMigration).filter(Boolean);
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  return updates.length;
}

/** The GM's client, once per world: characters, unlinked tokens and world items. */
export async function migrateNamedEffects() {
  if (!game.user?.isGM || game.users.activeGM?.id !== game.user.id) return;
  let done = 0;
  try { done = Number(game.settings.get(SYSTEM_ID, "effectsMigration")) || 0; } catch { return; }
  if (done >= EFFECTS_MIGRATION) return;
  let count = 0;
  for (const a of game.actors) count += await migrateActor(a);
  for (const scene of game.scenes) for (const t of scene.tokens) if (!t.actorLink && t.actor) count += await migrateActor(t.actor);
  const items = game.items.map(itemMigration).filter(Boolean);
  if (items.length) await Item.implementation.updateDocuments(items);
  count += items.length;
  await game.settings.set(SYSTEM_ID, "effectsMigration", EFFECTS_MIGRATION);
  if (count) ui.notifications.info(`Tri-Stat: ${count} attribute${count === 1 ? "" : "s"} (Regeneration, Healing, Highly Skilled…) now carry their behaviour as effects.`);
}
