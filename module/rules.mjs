/**
 * Tri-Stat rules: every calculated value, as pure functions.
 *
 * Nothing here touches Foundry, so the whole file can be tested with plain Node
 * (tests/rules.test.mjs). Data models call these from prepareDerivedData().
 *
 * Source: the CSB sheet formulas (CSB content = Tri-Stat dX), with the known CSB
 * bugs fixed. Rule: each skill's numbers use only its own row.
 */
import {
  SKILLS, COMBAT_SKILLS, PROGRESSION_CHARTS, PMV_KEYS, PMV_SCALES, PMV_MAX,
  SA_ABILITIES, SA_DISABILITIES, SA_DAMAGE_PER_SLOT, DAMAGE_BANDS, ATTACK_CHECK_OPTIONS,
  EFFECT_TARGETS, SETTING_EFFECTS, OPTION_EFFECTS, OPTION_CATALOGUES, CHART_SUFFIXES, NESTING_KINDS, MAX_NESTING_DEPTH,
  CONTAINER_KINDS, LINKED_KINDS, LACKEY_BUDGETS, SERVANT_SKILL_POINTS_PER_LEVEL,
  DUPLICATE_POINTS_PER_LEVEL, COSMETIC_FORM_COST, WOUND_TIERS, LIMITED_SHOTS, DEFENCE_PENALTY_STEP, FORCE_FIELD_PER_LEVEL,
  BOOST_KINDS, UNKNOWN_POWER_BONUS, FEATURES, LINKED_DEFECTS, OBM_SPEEDS, DAMAGE_PER_CONVERSION_POINT, MUSCLE_SKILLS, GRANT_KINDS,
  CALLED_SHOTS, AIM_OPTIONS, TWO_WEAPON_OPTIONS, TRICK_SHOTS, STRIKE_OPTIONS, SITUATION_OPTIONS, DAMAGE_RANKS, formatDistance, formatMass, LEVEL_CHARTS
} from "./config.mjs";
import { multiplierText as sizeMultiplierText } from "./size.mjs";

const n = v => (Number.isFinite(Number(v)) ? Number(v) : 0);

/**
 * What a stat at 0 or lower means (book, Drain Body / Mind / Soul, p. 33). A 0 stat is allowed
 * for rare cases such as a bodiless machine mind (the book's creation minimum is 1).
 */
const STAT_AT_ZERO = {
  body: "At 0 or lower: unable to move (book p. 33)",
  mind: "At 0 or lower: mindless; acts in an illogical, animalistic way (book p. 33)",
  soul: "At 0 or lower: broken; lacks all drive or volition (book p. 33)"
};
const STATS = ["body", "mind", "soul"];

/**
 * What current health means (book p. 69): below 0 unconscious; at minus the maximum or lower,
 * a mortal wound. Null while health is 0 or more.
 */
export function healthState(current, max) {
  if (current === undefined || current === null || n(current) >= 0) return null;
  if (n(max) > 0 && n(current) <= -n(max)) return "At −maximum or lower: mortal wound; dies (or falls into a coma) without immediate medical attention (book p. 69)";
  return "Below 0: unconscious (book p. 69)";
}

/* -------------------------------------------- */
/*  Character                                   */
/* -------------------------------------------- */

/**
 * A progression value as a number: 250 → 250, "10 K" → 10000, "1 Quint" → 1e18.
 * Values that aren't a plain amount ("1 round", "Out of range", null) → null.
 */
export function progressionNumber(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const m = /^\s*([\d.,]+)\s*([A-Za-z]*)\s*$/.exec(String(value ?? ""));
  if (!m) return null;
  const base = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(base)) return null;
  if (!m[2]) return base;
  return CHART_SUFFIXES[m[2]] ? base * CHART_SUFFIXES[m[2]] : null;
}

/**
 * One effect's amount on its attribute, and the breakdown label for it.
 * - scale "level": amount × level
 * - scale "progression": progression value × amount (0 when the progression isn't a number)
 * Rounded toward zero.
 * @param {{scale?:string, amount:number}} effect
 * @param {{name:string, level:number, progression?:string|number|null}} attribute
 * @returns {{amount:number, label:string, usable:boolean}}
 */
export function effectAmount(effect, attribute, ctx = {}) {
  // Formulas: an effect's value is its formula; effects from before keep their
  // amount and scale, read as the same formula (`legacyFormula`).
  const formula = effectFormula(effect, attribute.kind ?? (attribute.levelLabel ? "defect" : attribute.tag ? "equipment" : "attribute"));
  const own = !!String(effect?.formula ?? "").trim();
  const unit = attribute.tag ? attribute.tag : attribute.levelLabel ? `${n(attribute.level)} ${attribute.levelLabel}` : `level ${n(attribute.level)}`;
  if (/@progression\b/.test(formula) && progressionNumber(attribute.progression) === null)
    return { amount: 0, label: `${attribute.name} (progression isn't a number)`, usable: false };
  const value = evalFormula(formula, formulaData(attribute, ctx));
  if (value === null) return { amount: 0, label: `${attribute.name} (formula ${formula} can't be worked out)`, usable: false, error: true };
  // The hover label: as before for an effect still on its amount and scale; with its own formula, the formula.
  const label = own && formula.trim() !== "@level" ? `${attribute.name} (${unit}: ${formula})`
    : effect?.scale === "progression" && !FLAT_EFFECTS.has(effect?.target) ? `${attribute.name} (progression ${attribute.progression} × ${n(effect.amount)})`
    : `${attribute.name} (${unit})`;
  return { amount: Math.trunc(value), raw: value, label, usable: true };
}

/* -------------------------------------------- */
/*  Effect formulas         */
/* -------------------------------------------- */

/** Effects whose value is a setting rather than an amount added to the character: kept flat when converted. */
const FLAT_EFFECTS = new Set(["energyCost", "mindCombat", "healTransfer"]);

/** The formula an effect from before formulas means: "+10 per level" → "@level * 10". Pure. */
export function legacyFormula(effect, kind = "attribute") {
  const a = n(effect?.amount);
  if (FLAT_EFFECTS.has(effect?.target) || kind === "equipment") return String(a);
  if (kind === "defect") return `@points * ${a}`;
  return effect?.scale === "progression" ? `@progression * ${a}` : `@level * ${a}`;
}

/** An effect's formula: its own, or what its amount and scale meant. Pure. */
export function effectFormula(effect, kind = "attribute") {
  const f = String(effect?.formula ?? "").trim();
  return f || legacyFormula(effect, kind);
}

/**
 * What a formula can refer to ("any value on the sheet"). The attribute's own values first:
 * @level, @progression, @inUse, @area / @duration / @range / @targets (PMV levels), @points (a defect's BP);
 * then the character: @body / @mind / @soul (Stat totals), @acv, @dcv, @health, @shock, @speed, @energy, @armour,
 * and any field by its path: @system.<path> (the character), @item.<path> (this attribute or item). Pure.
 */
export function formulaData(attribute, ctx = {}) {
  const pm = attribute.pmvs ?? attribute.item?.pmvs ?? {};
  return {
    ...ctx,
    level: n(attribute.level), points: n(attribute.level),
    progression: progressionNumber(attribute.progression) ?? 0,
    inUse: n(attribute.inUse ?? attribute.item?.inUse),
    area: n(pm.area), duration: n(pm.duration), range: n(pm.range), targets: n(pm.targets),
    item: attribute.item ?? {}
  };
}

const FORMULA_FUNCTIONS = ["floor", "ceil", "round", "trunc", "min", "max", "abs", "sign", "sqrt", "pow"];

/**
 * Work out a formula: @references replaced by numbers (a missing one is 0; true / false are 1 / 0), then plain
 * arithmetic only (+ − * / %, brackets, and floor ceil round trunc min max abs sign sqrt pow). Anything else is
 * refused (null), so a formula can't run code. Pure.
 */
export function evalFormula(formula, data = {}) {
  let text = String(formula ?? "").trim();
  if (!text) return 0;
  text = text.replace(/@([A-Za-z_][\w.]*)/g, (m, path) => {
    let v = path.split(".").reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), data);
    if (typeof v === "boolean") v = v ? 1 : 0;
    v = Number(v);
    return Number.isFinite(v) ? `(${v})` : "(0)";
  });
  text = text.replace(/×/g, "*").replace(/÷/g, "/").replace(/−/g, "-");
  const words = text.match(/[A-Za-z_]+/g) ?? [];
  if (words.some(w => !FORMULA_FUNCTIONS.includes(w))) return null;
  if (!/^[\d\s+\-*/%().,A-Za-z_]*$/.test(text)) return null;
  try {
    const expr = text.replace(/\b(floor|ceil|round|trunc|min|max|abs|sign|sqrt|pow)\s*\(/g, "Math.$1(");
    const v = Function(`"use strict"; return (${expr});`)();
    return Number.isFinite(v) ? v : null;
  } catch { return null; }
}

/** An effect's raw value (not rounded), for effects that are settings: Energy cost, level needed, share. Pure. */
export function effectValue(effect, attribute = {}, ctx = {}) {
  const v = evalFormula(effectFormula(effect), formulaData(attribute, ctx));
  return v === null ? 0 : v;
}

/** An attribute ({name, system} item, nested entry, or its system) as a formula source. Pure. */
export function effectSource(attr) {
  const sys = attr?.system ?? attr ?? {};
  const level = n(sys.level);
  const progression = sys.progressionValue ?? (sys.progression && typeof sys.progression === "object"
    ? progressionValue(sys.progression.type, level, sys.progression.offset) : sys.progression);
  return { name: attr?.name ?? sys.name ?? "", level, progression, pmvs: sys.pmvs, inUse: sys.inUseLevel ?? sys.inUse, item: sys };
}

/** Whether an attribute carries an effect on this target. Pure. */
export function hasEffect(attr, target) {
  return ((attr?.system ?? attr)?.effects ?? []).some(e => e?.target === target);
}

/** The total of an attribute's own effects on one target (raw, not rounded), with the character's formula context. Pure. */
export function ownEffectTotal(attr, target, ctx = {}) {
  const src = effectSource(attr);
  return ((attr?.system ?? attr)?.effects ?? []).filter(e => e?.target === target).reduce((t, e) => t + effectValue(e, src, ctx), 0);
}

/**
 * Everything the character's attributes add, from their Effects lists (scaled by level or
 * progression) and their Combat Techniques (× the technique's level).
 * @param {{name:string, level:number, progression?:string|number|null, effects?:{target:string, scale?:string, amount:number}[], options?:{group:string,key:string,level:number}[]}[]} attributes
 * @returns {{bonus:Object<string,number>, sources:Object<string,{label:string, amount:number}[]>}}
 */
export function collectEffects(attributes, ctx = {}) {
  const bonus = {}, sources = {}, settings = {};
  const add = (target, amount, label) => {
    // Settings (Energy cost, "Enables mind combat", restrictions...) aren't added to anything.
    if (!EFFECT_TARGETS[target] || SETTING_EFFECTS.has(target) || !amount) return;
    bonus[target] = (bonus[target] ?? 0) + amount;
    (sources[target] ??= []).push({ label, amount });
  };
  for (const a of attributes ?? []) {
    const inside = a.container ? `, in ${a.container}` : "";
    for (const e of a.effects ?? []) {
      if (SETTING_EFFECTS.has(e?.target)) {
        // Per attribute: which attributes carry it, and its value on each (Massive Damage, Combination Attack...).
        (settings[e.target] ??= []).push({ id: a.path ?? a.id ?? "", name: a.name, value: effectValue(e, a, ctx), ...(e.key ? { key: e.key } : {}) });
        continue;
      }
      const r = effectAmount(e, a, ctx);
      add(e.target, r.amount, inside ? r.label.replace(/\)$/, `${inside})`) : r.label);
    }
    for (const o of a.options ?? []) {
      const fx = OPTION_EFFECTS[o.group]?.[o.key];
      if (fx) add(fx.target, fx.perLevel * n(o.level), `${OPTION_CATALOGUES[o.group][o.key].label} (level ${n(o.level)}, ${a.name}${inside})`);
    }
  }
  return { bonus, sources, settings };
}

/**
 * The Add / Set effects on Stats and Skills, from collectEffects' settings: each Stat's highest set value, and each
 * Skill's highest set level and summed additions, with where they come from. Pure.
 * @returns {{stats:Object<string,{value:number, from:string}>, skills:Object<string,{set:{value:number, from:string}|null, add:number, sources:string[]}>}}
 */
export function setAndAddSettings(settings = {}) {
  const stats = {};
  for (const s of STATS) {
    for (const r of settings[`${s}Set`] ?? []) {
      const v = Math.trunc(n(r.value));
      if (!stats[s] || v > stats[s].value) stats[s] = { value: v, from: r.name };
    }
  }
  const skills = {};
  const skill = k => (skills[k] ??= { set: null, add: 0, check: 0, sources: [] });
  for (const r of settings.skillSet ?? []) {
    if (!r.key) continue;
    const v = Math.max(0, Math.trunc(n(r.value))), k = skill(r.key);
    if (!k.set || v > k.set.value) k.set = { value: v, from: r.name };
  }
  for (const r of settings.skillAdd ?? []) {
    if (!r.key) continue;
    const v = Math.trunc(n(r.value)), k = skill(r.key);
    if (!v) continue;
    k.add += v;
    k.sources.push(`${r.name} ${v > 0 ? "+" : ""}${v}`);
  }
  // Check modifiers (Unappealing on Seduction): on the Skill's checks, not its level, so they can go below 0.
  for (const r of settings.skillCheck ?? []) {
    if (!r.key) continue;
    const v = Math.trunc(n(r.value)), k = skill(r.key);
    if (!v) continue;
    k.check += v;
    k.sources.push(`${r.name} ${v > 0 ? "+" : ""}${v} on checks`);
  }
  return { stats, skills };
}

/** The hover note for a Skill changed by Add / Set effects. Pure. */
export function skillAdjustText(rank, adj) {
  const parts = [adj.set ? `set to level ${adj.set.value} by ${adj.set.from}` : "", ...adj.sources].filter(Boolean);
  return `Level ${adjustedRank(rank, adj)} (own ${n(rank)}): ${parts.join(", ")}`;
}

/** A Skill's level with its Add / Set effects: the highest set replaces the rank, then additions (never below 0). Pure. */
export function adjustedRank(rank, adj) {
  if (!adj) return n(rank);
  return Math.max(0, (adj.set ? adj.set.value : n(rank)) + n(adj.add));
}

/** kph to metres a 5-second round, ÷ 6 (Speed's own factor): × the pace gives a round's movement. */
export const FLIGHT_PER_PACE = 0.2315;

/**
 * An attribute counted in levels (`LEVEL_CHARTS`): the book chart's value at the total level from every source,
 * as a number in the chart's unit (0 with no levels). Past the chart's end, its last value. Pure.
 */
export function levelChartValue(target, levels) {
  const c = LEVEL_CHARTS[target];
  const total = Math.trunc(n(levels));
  if (!c || total <= 0) return 0;
  return progressionNumber(progressionValue(c.chart, total, c.offset)) ?? 0;
}

/** Ways of moving a character can switch between: always the ground, the air with Flight, water with Water Speed. */
export const MOVEMENT_MODES = {
  ground: { label: "On the ground", verb: "walk", icon: "fa-solid fa-shoe-prints" },
  air: { label: "Flying", verb: "fly", icon: "" },
  water: { label: "In water", verb: "swim", icon: "fa-solid fa-water" }
};

/**
 * What the character can lift and throw (p. 64: up to 10% of the lifting limit), for the Throw panel and its card.
 * Whether an object is within it is the GM's call: nothing is checked. Pure.
 */
export function liftText(system) {
  const lift = system?.lift ?? {};
  const from = (n(lift.superstrength) > 0 ? `Superstrength level ${n(lift.superstrength)}` : `30 kg × Body ${n(system?.totals?.body)}`)
    + (n(lift.sizeLift) && lift.sizeLift !== 1 ? `, size ${sizeMultiplierText(lift.sizeLift)}` : "");
  return `Can lift ${formatMass(lift.kg)} (${from}), so throw up to ${formatMass(lift.throwKg)}`;
}

/** What Telekinesis moves and throws (p. 39: a tenth of what it moves, thrown hard enough to hurt). Pure. */
export function tkLiftText(system) {
  const tk = system?.telekinesis ?? {};
  return `Telekinesis level ${n(tk.levels)} moves ${formatMass(tk.kg)}, so throws up to ${formatMass(tk.throwKg)}`;
}

/**
 * The hover on a Teleport attribute's row: how far the character can teleport (every Teleport level added
 * up), and what its Targets PMV lets it take along. "" for other attributes. Pure.
 */
export function teleportNote(sys, character) {
  const metres = n(character?.teleportMetres);
  if (!hasEffect(sys, "teleport") || metres <= 0) return "";
  const levels = n(character?.teleportLevels);
  const targets = n(sys?.pmvs?.targets);
  return `Teleports up to ${formatDistance(metres)}${levels ? ` (Teleport level ${levels} in all)` : ""}`
    + (targets > 0 && PMV_SCALES.targets[targets] ? `. Can take up to ${PMV_SCALES.targets[targets]} (Targets)` : "");
}

/**
 * The button beside Speed: shown when there's more than one way to move; a click moves to the next one.
 * @returns {{show:boolean, mode:string, next:string, icon:string, wings:boolean, title:string, label:string}} Pure.
 */
export function movementToggle(core) {
  const modes = core?.modes?.length ? core.modes : ["ground"];
  const mode = modes.includes(core?.movement) ? core.movement : "ground";
  const next = modes[(modes.indexOf(mode) + 1) % modes.length];
  const kph = m => (m === "air" ? core.flightKph : m === "water" ? core.waterKph : 0);
  const now = `${MOVEMENT_MODES[mode].label}${kph(mode) ? ` (${kph(mode)} kph)` : ""}`;
  const then = next === "ground" ? "land" : `${MOVEMENT_MODES[next].verb} (${kph(next)} kph)`;
  return { show: modes.length > 1, mode, next, icon: MOVEMENT_MODES[mode].icon, wings: mode === "air",
    title: `${now}: click to ${next === "ground" && mode === "water" ? "leave the water" : then}`, label: next === "ground" ? (mode === "water" ? "Leave the water" : "Land") : `${MOVEMENT_MODES[next].verb[0].toUpperCase()}${MOVEMENT_MODES[next].verb.slice(1)}` };
}

/**
 * Stat totals, Health, ACV, DCV, Shock, speed and the initiative bonus.
 * @param {object} system
 * @param {Object<string,number>} [bonus]  attribute effects by target, from collectEffects
 */
export function deriveCore(system, bonus = {}, { statMax = Infinity, equippedArmour = 0, statSet = {}, size = null, impaired = null } = {}) {
  // Enhanced [Stat] works like raising the stat itself (book p. 18), so it can't take the stat past
  // the die's maximum (when the book is silent, err towards no). Mods are added after.
  const capped = {};
  const totals = Object.fromEntries(STATS.map(s => {
    // A Set effect (Mimic, a potion...) replaces the Stat's value; the highest set counts.
    const value = statSet[s] ? n(statSet[s].value) : n(system.stats?.[s]?.value), extra = n(bonus[s]);
    let stat = value + extra;
    if (extra > 0 && stat > Math.max(statMax, value)) { capped[s] = stat - Math.max(statMax, value); stat = Math.max(statMax, value); }
    // Mod: the player's mod, less any points lost to Drain [Stat] attacks (book p. 33).
    return [s, stat + n(system.stats?.[s]?.mod) - n(system.stats?.[s]?.drained)];
  }));
  // Drained Body and Soul lower everything else, but not Health (book p. 33: "Health Points will not be affected").
  const undrained = s => totals[s] + n(system.stats?.[s]?.drained);
  const healthMax = (undrained("body") + undrained("soul")) * 5 + n(system.mods?.health) + n(bonus.health);
  // Combat value from the stats. ACV and DCV each start from it; DCV is not built from ACV,
  // so ACV mods never change DCV (CSB used ACV − 2).
  const combatValue = Math.floor((totals.body + totals.mind + totals.soul) / 3);
  const acv = combatValue + n(system.mods?.acv) + n(bonus.acv);
  const dcv = combatValue - 2 + n(system.mods?.dcv) + n(bonus.dcv);
  const shock = Math.floor(healthMax / 5) + n(system.mods?.shock) + n(bonus.shock);
  const initiative = n(system.initiativeMod) + n(bonus.initiative);
  // Speed uses Body total (value + mod). CSB used raw Body.
  // Speed effects add to the Body total used for movement, so the metres multiplier
  // (jog / run / sprint) applies to them too. The Body stat is unchanged.
  // Speed: its top speed (kph, from the chart at its total level) as metres a round ÷ 6, added to the Body total like
  // the other Speed effects.
  const speedKph = levelChartValue("speedLevel", bonus.speedLevel);
  const speedBonus = Math.trunc(speedKph * FLIGHT_PER_PACE);
  // Size (Grow, Shrink, Diminutive) and Physical Impairment's movement multiply running speed.
  const sizeSpeed = (n(size?.speed) > 0 ? n(size.speed) : 1) * (impaired && Number.isFinite(Number(impaired.speed)) ? Math.max(0, Number(impaired.speed)) : 1);
  const groundSpeed = Math.round((totals.body + n(bonus.speed) + speedBonus) * n(system.speedMeters) * sizeSpeed);
  // Flight and Water Speed: not from Body. Their top speed (kph, from the chart at their total level) the way
  // Speed works: ÷ 6 × the pace (jog 4, run 5, sprint 6), as metres a 5-second round (× 0.2315), so sprinting is
  // the full speed. Used while the character is flying or in water.
  const flightKph = Math.max(0, levelChartValue("flight", bonus.flight) + n(bonus.flightSpeed));
  const flightSpeed = Math.round(flightKph * FLIGHT_PER_PACE * n(system.speedMeters));
  const waterKph = Math.max(0, levelChartValue("waterSpeed", bonus.waterSpeed));
  const waterSpeed = Math.round(waterKph * FLIGHT_PER_PACE * n(system.speedMeters));
  const modes = ["ground", ...(flightKph > 0 ? ["air"] : []), ...(waterKph > 0 ? ["water"] : [])];
  const movement = modes.includes(system.movement) ? system.movement : "ground";
  const flying = movement === "air";
  const speed = movement === "air" ? flightSpeed : movement === "water" ? waterSpeed : groundSpeed;
  // Jumping: a multiple of normal jumps. Teleport: a distance in metres. Extra Arms: hands beyond two.
  const jumpMultiple = levelChartValue("jumping", bonus.jumping);
  const teleportMetres = levelChartValue("teleport", bonus.teleport);
  // Physical Impairment: a missing or useless hand or arm each.
  const hands = Math.max(0, 2 + levelChartValue("extraArms", bonus.extraArms) - n(impaired?.hands));
  // Lifting: Superstrength's tonnes at its total level, or 30 kg × Body total without it; throwing up to 10% of that.
  const strongLevels = Math.trunc(n(bonus.superstrength));
  // Shrink and Diminutive multiply it.
  const sizeLift = n(size?.lift) > 0 ? n(size.lift) : 1;
  const liftKg = (strongLevels > 0 ? levelChartValue("superstrength", strongLevels) * 1000 : Math.max(0, 30 * totals.body)) * sizeLift;
  // Telekinesis: kg moved at its total level; throwing hard enough to hurt, a tenth of that (p. 39).
  const tkKg = levelChartValue("telekinesis", bonus.telekinesis);
  // Energy Points (optional rule, book p. 57): (Mind + Soul) × 5, + Energy Bonus and mod.
  // Recovery (p. 71): the average of Mind and Soul, rounded up, every hour.
  const energyMax = (totals.mind + totals.soul) * 5 + n(system.mods?.energy) + n(bonus.energy);
  const energyRecovery = Math.ceil((totals.mind + totals.soul) / 2);
  // Armour: the character's own entry + the Armour attribute + equipped armour (not shields).
  const armour = n(system.armor) + n(bonus.armour) + n(equippedArmour);
  // Actions per round: 1 + Extra Attacks; defences before the −4 multiple-defence penalty: 1 + Extra Defences.
  const attacks = 1 + n(bonus.attacks);
  const defences = 1 + n(bonus.defences);
  // Superstrength / Grow: added to Muscle-Powered attacks' damage (p. 37).
  const muscleDamage = n(bonus.muscleDamage);
  // Shrink: attacks against the character do this much more (p. 31).
  const incomingDamage = n(bonus.incomingDamage);
  return { sizeSpeed, sizeLift, totals, statSet, healthMax, acv, dcv, shock, speed, groundSpeed, speedKph, speedBonus, flightKph, flightSpeed, flying, waterKph, waterSpeed, movement, modes,
    jumpMultiple, teleportMetres, hands, liftKg, throwKg: liftKg / 10, tkKg, initiative, capped, energyMax, energyRecovery, armour, equippedArmour: n(equippedArmour), attacks, defences, muscleDamage, incomingDamage };
}

/**
 * Hover text for each calculated number: one line per part, e.g.
 * "Body 7 / Value 4 / Mod 1 / Enhanced Body (level 2) +2" (joined with line breaks).
 * @param {object} system  stored data
 * @param {object} core    deriveCore result
 * @param {Object<string,{label:string,amount:number}[]>} [sources]  from collectEffects
 * @returns {Object<string,string>} keyed body, mind, soul, health, acv, dcv, shock, initiative
 */
export function coreBreakdown(system, core, sources = {}) {
  const sign = v => (v < 0 ? `${v}` : `+${v}`);
  const lines = (title, parts, key) => [title, ...parts.filter(Boolean),
    ...(sources[key] ?? []).map(s => `${s.label} ${sign(s.amount)}`)].join("\n");
  const mod = (label, v) => (n(v) ? `${label} ${sign(n(v))}` : null);
  const t = core.totals;
  const cv = Math.floor((t.body + t.mind + t.soul) / 3);
  const out = {};
  for (const s of STATS) {
    const label = s[0].toUpperCase() + s.slice(1);
    const cap = core.capped?.[s] ? `Capped at the die's maximum (−${core.capped[s]})` : null;
    const zero = t[s] <= 0 ? STAT_AT_ZERO[s] : null;
    const set = core.statSet?.[s];
    out[s] = lines(`${label} ${t[s]}`, [set ? `Value set to ${n(set.value)} by ${set.from} (own ${n(system.stats?.[s]?.value)})` : `Value ${n(system.stats?.[s]?.value)}`, mod("Mod", system.stats?.[s]?.mod),
      n(system.stats?.[s]?.drained) ? `Drained −${n(system.stats[s].drained)}` : null], s)
      + (cap ? `\n${cap}` : "") + (zero ? `\n${zero}` : "");
  }
  const dr = s => n(system.stats?.[s]?.drained);
  const hb = n(t.body) + dr("body"), hs = n(t.soul) + dr("soul");
  out.health = lines(`Health ${core.healthMax}`, [`(Body ${hb} + Soul ${hs}) × 5 = ${(hb + hs) * 5}${dr("body") || dr("soul") ? " (drained points don't lower Health, p. 33)" : ""}`, mod("Mod", system.mods?.health)], "health");
  const hp = system.health?.value;
  const state = healthState(hp, core.healthMax);
  if (state) out.health += `\n${state}`;
  if (core.wound?.penalty) out.health += `\nWounded (${core.wound.label}): ${core.wound.penalty} to all Stat, Skill and combat checks (book p. 69)`;
  else if (core.wound?.secondWind) out.health += "\nSecond wind: no wound penalty";
  const count = key => (sources[key] ?? []).map(s => `${s.label} +${s.amount}`).join(", ");
  out.acv = lines(`ACV ${core.acv}`, [`(Body + Mind + Soul) ÷ 3 = ${cv}`, mod("Mod", system.mods?.acv)], "acv")
    + (n(core.attacks) > 1 ? `\nAttacks per round: ${core.attacks} (1 + ${count("attacks")})` : "");
  out.dcv = lines(`DCV ${core.dcv}`, [`(Body + Mind + Soul) ÷ 3 − 2 = ${cv - 2}`, mod("Mod", system.mods?.dcv)], "dcv")
    + (n(core.defences) > 1 ? `\nDefences before the −4 penalty: ${core.defences} (1 + ${count("defences")})` : "")
    // Size (Grow, Shrink): what attackers get against this character. Applied by the attacker, so shown here.
    + (sources.attackersAll ?? []).map(s => `\nAttackers ${sign(s.amount)} to hit (${s.label})`).join("")
    + (sources.attackersRanged ?? []).map(s => `\nRanged attackers ${sign(s.amount)} to hit (${s.label})`).join("")
    + (sources.incomingDamage ?? []).map(s => `\nTakes ${sign(s.amount)} damage from attacks (${s.label})`).join("");
  out.energy = lines(`Energy ${core.energyMax}`, [`(Mind ${t.mind} + Soul ${t.soul}) × 5 = ${(t.mind + t.soul) * 5}`, mod("Mod", system.mods?.energy)], "energy")
    + `\nRecovers ${core.energyRecovery} per hour, resting or not (book p. 71). At 0: unconscious from exhaustion (p. 57).`;
  out.armour = lines(`Armour ${core.armour}`, [mod("Entered", system.armor), mod("Equipped armour", core.equippedArmour)], "armour");
  out.shock = lines(`Shock ${core.shock}`, [`Health ${core.healthMax} ÷ 5 = ${Math.floor(core.healthMax / 5)}`, mod("Mod", system.mods?.shock)], "shock");
  const moveBase = t.body + n(sources.speed?.reduce((sum, s) => sum + s.amount, 0)) + n(core.speedBonus);
  // The way the character is moving now, then what the other ways would give, then Jumping.
  const pace = n(system.speedMeters);
  const mode = core.movement ?? (core.flying ? "air" : "ground");
  const levelLines = key => (sources[key] ?? []).map(s => `${s.label} ${sign(s.amount)}`);
  const speedLines = mode === "air"
    ? [`Flying ${core.flightSpeed} m = Flight ${core.flightKph} kph ÷ 6 × pace ${pace} (${FLIGHT_PER_PACE} m per kph a round)`, ...levelLines("flight"), ...levelLines("flightSpeed")]
    : mode === "water"
      ? [`In water ${core.waterSpeed} m = Water Speed ${core.waterKph} kph ÷ 6 × pace ${pace} (${FLIGHT_PER_PACE} m per kph a round)`, ...levelLines("waterSpeed")]
      : [`Speed ${core.groundSpeed} m = (Body total ${t.body}${moveBase !== t.body ? ` + Speed ${moveBase - t.body}` : ""}) × ${pace} m`,
        ...(core.speedKph ? [`Speed attribute: ${core.speedKph} kph ÷ 6 = +${core.speedBonus}`] : []), ...levelLines("speedLevel"), ...levelLines("speed"),
        ...(n(core.sizeSpeed) && core.sizeSpeed !== 1 ? [`Size and impairments ${sizeMultiplierText(core.sizeSpeed)}`] : core.sizeSpeed === 0 ? ["Can't run (Physical Impairment)"] : [])];
  if (mode !== "ground") speedLines.push(`On the ground it would be ${core.groundSpeed} m`);
  if (mode !== "air" && core.flightKph) speedLines.push(`Flying it would be ${core.flightSpeed} m (Flight ${core.flightKph} kph ÷ 6 × pace)`);
  if (mode !== "water" && core.waterKph) speedLines.push(`In water it would be ${core.waterSpeed} m (Water Speed ${core.waterKph} kph ÷ 6 × pace)`);
  if (core.jumpMultiple) {
    const x = core.jumpMultiple;
    speedLines.push(`Jumping ×${x.toLocaleString("en")}: about ${formatDistance(2 * x)} forward or ${formatDistance(x)} up or back, ${formatDistance(4 * x)} / ${formatDistance(2 * x)} with a short run-up`,
      ...levelLines("jumping"), "A jump is no faster than running: one longer than a round's sprint takes more than one round");
  }
  out.speed = speedLines.join("\n");
  out.initiative = lines(`Initiative: 2 dice + ACV ${core.acv} ${sign(core.initiative)}`, [mod("Initiative mod", system.initiativeMod)], "initiative");
  return out;
}

/**
 * Wound penalty (optional rule, book p. 69): the tier health is in and its penalty.
 * Second wind (p. 69): taken at a tier, it removes the penalty until health falls into a lower tier.
 * @param {number} current  current health
 * @param {number} max      maximum health
 * @param {number} [secondWindTier]  tier the second wind was taken at (0 = none)
 * @returns {{tier:number, penalty:number, label:string, secondWind:boolean}}
 */
export function woundPenalty(current, max, secondWindTier = 0) {
  const none = { tier: 0, penalty: 0, label: "", secondWind: false };
  if (n(max) <= 0) return none;
  const share = n(current) / n(max);
  const hit = WOUND_TIERS.find(w => share <= w.share);
  if (!hit) return none;
  const label = `health at ${Math.round(hit.share * 100)}% or less`;
  if (n(secondWindTier) >= hit.tier) return { tier: hit.tier, penalty: 0, label, secondWind: true };
  return { tier: hit.tier, penalty: hit.penalty, label, secondWind: false };
}

/** Attacks a weapon can make before reloading, from its Limited Shots disability (book p. 35); 0 = no limit. */
export function limitedShots(options) {
  const o = (options ?? []).find(x => x.group === "saDisability" && x.key === "limitedShots");
  if (!o) return 0;
  return LIMITED_SHOTS[Math.min(3, Math.max(1, o.hasValue ? n(o.level) : 1))];
}

/**
 * The stat part of a skill's target.
 * @param {string} rule   "body" | "mind" | "soul" | "average" | "choice"
 * @param {string} choice the picked stat, for "choice" ("" = none picked yet)
 * @param {object} totals stat totals
 * @param {string[]} [averages]  for "average": which stats (default all three); rounds up (book p. 60)
 */
export function statBase(rule, choice, totals, averages = STATS) {
  switch (rule) {
    case "body":
    case "mind":
    case "soul":
      return totals[rule];
    case "average":
      return Math.ceil(averages.reduce((sum, s) => sum + n(totals[s]), 0) / averages.length);
    case "choice":
      return STATS.includes(choice) ? totals[choice] : 0;
    default:
      return 0;
  }
}

/**
 * Whether a skill still needs its Stat picked before it can roll: its rule is "choice" and nothing is picked.
 * Returns the Stats it can use, or null when it's ready. Pure.
 */
export function needsStatChoice(rule, choice, choices = STATS) {
  if (rule !== "choice" || STATS.includes(choice)) return null;
  const list = (choices?.length ? choices : STATS).filter(s => STATS.includes(s));
  return list.length ? list : null;
}

/** Points spent on one skill row: cost × rank + extra. */
export function skillSpent(cost, row) {
  return n(cost) * n(row?.rank) + n(row?.extra);
}

/**
 * Spent points and roll targets for every skill.
 * @param {object} system  character system data
 * @param {object} totals  stat totals from deriveCore
 * @param {object} core    { acv, dcv } from deriveCore
 * @param {(group:string, key:string) => number} costOf  per-rank cost in this world
 * @returns {{skills:object, combat:object, custom:object[], used:number}}
 */
/**
 * A check's modifier from "<stat>-related checks" effects (armour weight and the like): the stat
 * it uses, or every stat an averaged skill uses.
 */
export function checkModFor(rule, choice, checkMods = {}, averages = STATS) {
  const stats = ["body", "mind", "soul"].includes(rule) ? [rule] : rule === "choice" ? (STATS.includes(choice) ? [choice] : []) : rule === "average" ? averages : [];
  return stats.reduce((sum, s) => sum + n(checkMods[s]), 0);
}

export function deriveSkills(system, totals, core, costOf) {
  const out = { skills: {}, combat: {}, custom: [], used: 0 };
  const cm = core.checkMods ?? {};

  for (const [key, cfg] of Object.entries(SKILLS)) {
    const row = system.skills?.[key] ?? {};
    if (cfg.lines) {
      // Taken once per area / Attribute: each line is its own skill. The first line costs the
      // skill's cost; further lines cost `extraCost` when the book sets one (Power Usage: 8).
      const lines = (row.lines ?? []).map((line, i) => {
        const cost = i > 0 && cfg.lines.extraCost ? cfg.lines.extraCost : costOf("skills", key);
        const lineSpent = skillSpent(cost, line);
        const lineTarget = statBase(cfg.stat, line.choice, totals, cfg.averages) + n(line.rank) + (line.bonus && !cfg.noBonus ? 1 : 0) + checkModFor(cfg.stat, line.choice, cm, cfg.averages);
        return { cost, spent: lineSpent, target: lineTarget };
      });
      const spent = lines.reduce((sum, l) => sum + l.spent, 0);
      out.skills[key] = { spent, target: null, lines };
      out.used += spent;
      continue;
    }
    const spent = skillSpent(costOf("skills", key), row);
    const adj = core.skillAdjust?.[key];
    const target = statBase(cfg.stat, row.choice, totals, cfg.averages) + adjustedRank(row.rank, adj) + (row.bonus && !cfg.noBonus ? 1 : 0) + checkModFor(cfg.stat, row.choice, cm, cfg.averages) + n(adj?.check);
    out.skills[key] = { spent, target, ...(adj ? { adjusted: skillAdjustText(row.rank, adj) } : {}) };
    out.used += spent;
  }

  for (const [key, cfg] of Object.entries(COMBAT_SKILLS)) {
    const row = system.combat?.[key] ?? {};
    const spent = skillSpent(costOf("combat", key), row);
    const bonus = row.bonus ? 1 : 0;
    const adj = core.skillAdjust?.[key];
    const rank = adjustedRank(row.rank, adj);
    const result = cfg.kind === "attack"
      ? { spent, target: core.acv + rank + bonus + n(cm.combat) + n(adj?.check), damage: core.acv + n(row.mod) + (MUSCLE_SKILLS.includes(key) ? n(core.muscleDamage) : 0) }
      : { spent, target: core.dcv + rank + bonus + n(row.mod) + n(cm.combat) + n(adj?.check), damage: null };
    if (adj) result.adjusted = skillAdjustText(row.rank, adj);
    out.combat[key] = result;
    out.used += spent;
  }

  for (const row of system.customSkills ?? []) {
    const spent = skillSpent(row.cost, row);
    const target = statBase(row.stat, row.choice, totals) + n(row.rank) + (row.bonus ? 1 : 0) + checkModFor(row.stat, row.choice, cm);
    out.custom.push({ spent, target });
    out.used += spent;
  }

  return out;
}

/**
 * Character Point totals.
 * @param {object} system        character system data
 * @param {object} opts
 * @param {number} opts.skillsUsed      from deriveSkills
 * @param {number} opts.defectPoints    sum of the character's defects' points
 * @param {number} opts.attributeCost   sum of attribute totals that count toward points
 */
/**
 * An attribute's effects as they apply to its character. Armour bought at 1 point a level is a
 * Shield (p. 13): it stops 20 a level only on a successful Block, so it adds no worn Armour.
 */
export function attributeEffects(name, system) {
  const effects = system?.effects ?? [];
  const isArmour = /^\s*armou?r\s*$/i.test(system?.baseName || name || "");
  return isArmour && n(system?.costPerLevel) === 1 ? effects.filter(e => e.target !== "armour") : effects;
}

/**
 * What a Stat value costs. Standard (p. 8): 2 Character Points a value. Variable Stat Costs (optional,
 * Table 2-2): each value costs 1-5 by band for the game dice; values above the table cost 5.
 * @param {number} value
 * @param {number[]|null} bands  highest value at cost 1..5 (DIE_SIZES[die].variableCosts), null = standard
 */
export function statValueCost(value, bands = null) {
  const v = Math.max(0, Math.floor(n(value)));
  if (!bands) return v * 2;
  let cost = 0;
  for (let i = 1; i <= v; i++) {
    const band = bands.findIndex(top => i <= top);
    cost += band === -1 ? 5 : band + 1;
  }
  return cost;
}

export function derivePoints(system, { skillsUsed, defectPoints, attributeCost, budget = null, highlySkilled = null, skillEffects = 0, statBands = null }) {
  // A linked character (Servant, partial-powered form, lackey template) gets its budget from its attribute.
  const p = { ...(system.points ?? {}) };
  if (budget) {
    p.character = budget.characterPoints;
    if (budget.skillPoints !== null && budget.skillPoints !== undefined) p.skill = budget.skillPoints;
  }
  // Kept from CSB: stats cost raw value × 2, so stat mods are free.
  const statCost = STATS.reduce((sum, s) => sum + statValueCost(system.stats?.[s]?.value, statBands), 0);
  // Character Points = starting + advancement + background (p. 58). Defects count as negative spending.
  const available = n(p.character) + n(p.advancedEarned) + n(p.background);
  const spent = statCost + n(attributeCost) - n(defectPoints);
  // Skill Points = at creation + earned in play (p. 73) + Highly Skilled (from the attribute when given).
  const fromHighlySkilled = highlySkilled === null ? n(p.highlySkilled) : n(highlySkilled);
  // Effects on Skill Points (Unskilled: −10 per BP, p. 57); the total can't go below 0.
  const skillsAvailable = Math.max(0, n(p.skill) + n(p.advancedSkill) + fromHighlySkilled + n(skillEffects));
  return {
    starting: n(p.character),
    statCost,
    variableStatCosts: !!statBands,
    attributeCost: n(attributeCost),
    defectPoints: n(defectPoints),
    available,
    spent,
    remaining: available - spent,
    skillsStarting: n(p.skill),
    skillsHighlySkilled: fromHighlySkilled,
    skillsEffects: n(skillEffects),
    skillsUsed: n(skillsUsed),
    skillsAvailable,
    skillsRemaining: skillsAvailable - n(skillsUsed)
  };
}

/**
 * Sum of attribute totals that count toward Character Points.
 * An attribute counts if it is ungrouped, its group no longer exists, or its group counts.
 * @param {{group:string,total:number}[]} attributes
 * @param {{id:string,countsTowardPoints:boolean}[]} groups
 */
export function attributeCostTotal(attributes, groups) {
  const excluded = new Set((groups ?? []).filter(g => g.countsTowardPoints === false).map(g => g.id));
  return (attributes ?? []).reduce((sum, a) => sum + (excluded.has(a.group) ? 0 : n(a.total)), 0);
}

/* -------------------------------------------- */
/*  Attribute                                   */
/* -------------------------------------------- */

/**
 * Points for an attribute: level × (cost − reductions) − restrictions + PMV levels,
 * plus Agents' extra points (each +2 gives every Agent +X Character Points; book p. 10).
 */
export function attributeCost(system) {
  // A buff someone received: costs nothing.
  if (system?.nesting === "buff") return { pmvSpent: 0, levelSpent: 0, extraPoints: 0, cosmetic: 0, total: 0 };
  // Unknown Superhuman Power: the Character Points the player puts in, nothing else (no level bought).
  if (system?.nesting === "unknownPower") {
    const put = n(system.investedPoints);
    return { pmvSpent: 0, levelSpent: put, extraPoints: 0, cosmetic: 0, total: put };
  }
  // Special Attack has no PMVs (book): any ranks left on one cost nothing.
  const pmvSpent = system?.builder === "specialAttack" ? 0 : PMV_KEYS.reduce((sum, k) => sum + n(system.pmvs?.[k]), 0);
  const levelSpent = n(system.level) * (n(system.costPerLevel) - n(system.reductions?.points)) - n(system.restrictions?.points);
  const extra = n(system.extraPoints);
  // Alternate Form at level 0, cosmetic changes only: a flat 2 points (book p. 11).
  const cosmetic = isCosmeticForm(system) ? COSMETIC_FORM_COST : 0;
  // Own a Big Mecha (p. 28): its attributes and defects cost half, on top of its levels.
  const mecha = system?.nesting === "mecha" ? mechaCost(system.contents).cost : 0;
  return { pmvSpent, levelSpent, extraPoints: extra, cosmetic, ...(system?.nesting === "mecha" ? { mecha } : {}), total: levelSpent + pmvSpent + extra + cosmetic + mecha };
}

/** Whether a piece of equipment is a Gadget (its Gadget or Vehicle gadget effect). Pure. */
export function isGadget(item) {
  return ["weapon", "gear", "armor"].includes(item?.type) && (item.system?.effects ?? []).some(e => ["gadget", "vehicleGadget"].includes(e?.target));
}

/**
 * What the gadgets attached to a piece of equipment add to it on one target (itemAttack, itemDamage, itemArmour):
 * one row per attached gadget with a non-zero amount, [{ id, label, amount }]. Flat, like other equipment effects. Pure.
 * @param {object} system  the item's system data (its gadget.attached list)
 */
export function attachedBonuses(system, target, ctx = {}) {
  const out = [];
  for (const a of system?.gadget?.attached ?? []) {
    const amount = (a?.system?.effects ?? []).filter(e => e?.target === target)
      .reduce((t, e) => t + effectAmount(e, { name: a.name, level: 1, tag: "attached", kind: "equipment", item: a.system ?? {} }, ctx).amount, 0);
    if (amount) out.push({ id: a._id ?? "", label: a.name, amount });
  }
  return out;
}

/** The sum of attachedBonuses. Pure. */
export function attachedTotal(system, target, ctx = {}) {
  return attachedBonuses(system, target, ctx).reduce((t, b) => t + b.amount, 0);
}

/**
 * Attached gadgets' attack check bonuses for one attack: those not switched off for it (the Attack window's
 * Weapon section; on by default). { mod, parts: ["Laser Sight +1"] }. Pure.
 */
export function attachedAttack(system, off = []) {
  const skip = new Set(off ?? []);
  const on = attachedBonuses(system, "itemAttack").filter(b => !skip.has(b.id));
  return { mod: on.reduce((t, b) => t + b.amount, 0), parts: on.map(b => `${b.label} ${b.amount > 0 ? "+" : ""}${b.amount}`) };
}

/** What an attached gadget does, for a hover: "Attack checks +1; Body-related checks −1". Pure. */
export function attachedEffectText(entry) {
  const short = { itemAttack: "Attack checks", itemDamage: "Damage", itemArmour: "Armour" };
  return (entry?.system?.effects ?? []).filter(e => EFFECT_TARGETS[e?.target] && !["gadget", "vehicleGadget", "vehicle", "usable", "feature"].includes(e.target))
    .map(e => {
      const v = effectAmount(e, { name: entry.name, level: 1, tag: "attached", kind: "equipment", item: entry.system ?? {} }).amount;
      return `${short[e.target] ?? EFFECT_TARGETS[e.target]} ${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)}`;
    }).join("; ");
}

/** Whether a weapon was made from a Special Attack with Add to Weapons (it follows that attack). Pure. */
export function isSpecialAttackWeapon(item) {
  return item?.type === "weapon" && !!(item.flags?.["tristat-dx"]?.specialAttack ?? item.getFlag?.("tristat-dx", "specialAttack"));
}

/**
 * Whether equipment can carry attached gadgets: a Gadget, gear with the plain Vehicle effect (a
 * vehicle that isn't a Gadget itself can still have gadgets put into it), or a weapon made from a
 * Special Attack (a scope on an experimental laser, whether or not the laser itself counts). Pure.
 */
export function carriesGadgets(item) {
  return isGadget(item) || isSpecialAttackWeapon(item) || (item?.type === "gear" && (item.system?.effects ?? []).some(e => e?.target === "vehicle"));
}

/**
 * The gadgets a character's equipment uses, by kind: each Gadget that counts takes its slots, and
 * each gadget attached to one (or to a plain Vehicle) takes its own, whether or not the one it's on counts. Pure.
 * @returns {{minor:number, major:number, rows:{name:string, kind:string, slots:number, on?:string}[]}}
 */
export function gadgetUsage(items = []) {
  const out = { minor: 0, major: 0, rows: [] };
  const add = (name, g, on) => {
    const kind = g?.kind === "major" ? "major" : "minor", slots = Math.max(1, Math.trunc(n(g?.slots) || 1));
    out[kind] += slots;
    out.rows.push({ name, kind, slots, ...(on ? { on } : {}) });
  };
  for (const i of items ?? []) {
    if (!carriesGadgets(i)) continue;
    const g = i.system?.gadget ?? {};
    if (isGadget(i) && g.counted !== false) add(i.name, g);
    for (const a of g.attached ?? []) if (a?.counted !== false) add(a.name, a, i.name);
  }
  return out;
}

/** What a character's Gadgets attributes allow, by version and level. Pure. */
export function gadgetAllowance(attributes = []) {
  const lv = { full: 0, major: 0, minor: 0 };
  for (const a of attributes ?? []) {
    if (!hasFeature(a?.system, "gadgets")) continue;
    const v = ["full", "major", "minor"].includes(a.system.gadgetVersion) ? a.system.gadgetVersion : "full";
    lv[v] += Math.max(0, Math.trunc(n(a.system.level)));
  }
  return { levels: lv, major: lv.full + lv.major, minor: 4 * (lv.full + lv.minor) };
}

/**
 * Used against allowed: Full Gadgets' slots can swap 1 major for 4 minor or back (Reduced ones
 * can't). Informs, doesn't block. Pure.
 * @returns {{major:{used,max}, minor:{used,max}, swaps:string, over:boolean, text:string}}
 */
export function gadgetStatus(usage, allowance) {
  const F = allowance?.levels?.full ?? 0, A = allowance?.levels?.major ?? 0, B = allowance?.levels?.minor ?? 0;
  const M = usage?.major ?? 0, m = usage?.minor ?? 0;
  const extraMajor = Math.max(0, M - (F + A)), extraMinor = Math.max(0, m - 4 * (F + B));
  // Swaps come only out of Full Gadgets' unused slots.
  const freeFullMinor = Math.max(0, 4 * F - Math.max(0, m - 4 * B));
  const freeFullMajor = Math.max(0, F - Math.max(0, M - A));
  let over = false, swaps = "";
  if (extraMajor) { if (freeFullMinor >= 4 * extraMajor) swaps = `${extraMajor} major from ${4 * extraMajor} minor (swapped)`; else over = true; }
  if (extraMinor) { if (4 * freeFullMajor >= extraMinor) swaps = `${extraMinor} minor from ${Math.ceil(extraMinor / 4)} major (swapped)`; else over = true; }
  const major = { used: M, max: F + A }, minor = { used: m, max: 4 * (F + B) };
  return { major, minor, swaps, over, text: `Major ${M} of ${major.max}, minor ${m} of ${minor.max}${swaps ? `; ${swaps}` : ""}${over ? " (over)" : ""}` };
}

/** A character's Wealth: the highest-level attribute with the Wealth Feature that counts, or null. Pure. */
export function wealthOf(items = []) {
  let best = null;
  const off = switchedOffKeys(items);
  for (const a of countingAttributes(items)) {
    if (off.has(a.key) || !hasFeature(a.system, "wealth")) continue;
    const level = Math.max(0, Math.trunc(n(a.system.level)));
    if (!best || level > best.level) {
      const p = a.system.progression;
      const amount = a.system.progressionText ?? (p && typeof p === "object" ? progressionDisplay(p.type, level, p.offset) : "");
      best = { level, name: a.name, amount: amount ? String(amount) : "" };
    }
  }
  return best;
}

/** What the sheet says about it: the GM's description for that level when the house rule is on and one is set, else the level. Pure. */
export function wealthText(wealth, descriptions = null) {
  if (!wealth) return "";
  const d = descriptions?.enabled ? String(descriptions.levels?.[wealth.level] ?? "").trim() : "";
  return d || `Level ${wealth.level}`;
}

/** A character's buffs: attribute items holding temporary attributes. Pure. */
export function buffItems(actor) {
  return [...(actor?.items ?? [])].filter(i => i?.type === "attribute" && i.system?.nesting === "buff");
}

/** A buff's record: source, same-buff key, duration, what a Transfer replaces, who gave it. Pure. */
export function buffInfo(item) {
  return item?.flags?.["tristat-dx"]?.buff ?? {};
}

/**
 * Attributes that don't count right now, by key: the target's own sources of an attribute a
 * Transfer replaces, and a giver's attributes lent away by a Transfer with "loses it while transferred" (only while that
 * buff still exists). Pure but for looking the buff up.
 */
export function suppressedKeys(actor) {
  const out = switchedOffKeys(actor?.items);
  for (const b of buffItems(actor)) if (b.system?.buffActive !== false && !out.has(b.id)) for (const k of buffInfo(b).replaces ?? []) out.add(k);
  for (const l of Object.values(actor?.flags?.["tristat-dx"]?.lent ?? {})) {
    let alive = true;
    if (l?.buffUuid && typeof globalThis.fromUuidSync === "function") { try { alive = !!globalThis.fromUuidSync(l.buffUuid); } catch { alive = true; } }
    if (alive) for (const k of l?.keys ?? []) out.add(k);
  }
  return out;
}

/**
 * Attributes switched off by hand (`system.switchedOff`), with everything inside them, by key. Still bought, but they
 * count for nothing, so the GM can rule out sources that shouldn't stack. Pure.
 */
export function switchedOffKeys(items) {
  const out = new Set();
  for (const a of countingAttributes([...(items ?? [])])) {
    const parent = a.path.length ? [a.root.id ?? a.root._id, ...a.path.slice(0, -1)].join("/") : null;
    if (a.system?.switchedOff || (parent && out.has(parent))) out.add(a.key);
  }
  return out;
}

/** Whether an attribute or defect has a Feature effect. Pure. */
export function hasFeature(system, key) {
  return (system?.effects ?? []).some(e => e?.target === "feature" && e.feature === key);
}

/** The builder and what it holds, from its Feature effects ("none" without). Pure. */
export function featureFields(effects = []) {
  const keys = (effects ?? []).filter(e => e?.target === "feature").map(e => FEATURES[e.feature]).filter(Boolean);
  return { builder: keys.find(f => f.builder)?.builder ?? "none", nesting: keys.find(f => f.nesting)?.nesting ?? "none" };
}

/** Effects with the "holds" Feature set to this kind (or removed for "none"). Pure. */
export function withNestingFeature(effects = [], nesting = "none") {
  const out = (effects ?? []).filter(e => !(e?.target === "feature" && FEATURES[e.feature]?.nesting));
  if (FEATURES[nesting]?.nesting) out.push(featureEffect(nesting));
  return out;
}

/** A Feature effect. Pure. */
export function featureEffect(key) {
  return { target: "feature", feature: key, scale: "level", amount: 1, formula: "", per: "use" };
}

/**
 * An attribute or defect from before Features: its option builder, what it holds, a Force Field,
 * Heightened Senses / Sixth Sense (by rulebook name, or name), uses per day (now an effect) and a Linked to Attribute
 * defect become effects. Returns the changes ({ effects, featuresMigrated }) or null when already done. Pure.
 */
export function featureMigration(type, name, sys = {}) {
  if (!["attribute", "defect"].includes(type) || sys?.featuresMigrated) return null;
  const effects = [...(sys.effects ?? [])];
  const add = key => { if (FEATURES[key] && !effects.some(e => e?.target === "feature" && e.feature === key)) effects.push(featureEffect(key)); };
  const label = String(sys.baseName || name || "");
  if (type === "attribute") {
    if (sys.builder && sys.builder !== "none") add(sys.builder);
    if (sys.nesting && sys.nesting !== "none") add(sys.nesting);
    if (/^\s*force field\b/i.test(label)) add("forceField");
    if (/^\s*heightened senses?\b/i.test(label)) add("heightenedSenses");
    if (/^\s*sixth sense\b/i.test(label)) add("sixthSense");
    if (/^\s*gadgets\b/i.test(label)) add("gadgets");
    if (/^\s*wealth\b/i.test(label)) add("wealth");
    if (/^\s*transfer\b/i.test(label)) add("transfer");
    if (/^\s*own a big mecha\b/i.test(label) && (!sys.nesting || ["none", "mecha"].includes(sys.nesting))) add("mecha");
    if (n(sys.uses?.max) > 0 && !effects.some(e => ["usesMax", "rerolls"].includes(e?.target)))
      effects.push({ target: "usesMax", feature: "", scale: "level", amount: 1, formula: String(Math.trunc(n(sys.uses.max))), per: "use" });
  } else {
    const linked = LINKED_DEFECTS.some(d => d.toLowerCase() === label.trim().toLowerCase()) || /^\s*limited use\b/i.test(label);
    if (linked || sys.attribute) add("linkedToAttribute");
  }
  return { effects, featuresMigrated: true };
}

/** True for an Alternate Form (either kind, or by rulebook name). */
export function isAlternateForm(system) {
  return ["formFullPowered", "formPartialPowered"].includes(system?.nesting) || /^\s*alternate form\b/i.test(system?.baseName ?? "");
}

/** The book's cost a level for each kind of Alternate Form (p. 11). */
export const FORM_KIND_COSTS = { formPartialPowered: 3, formFullPowered: 9 };

/**
 * Alternate Form's cost and kind go together: picking 9 makes it full-powered (its attributes add
 * to the character), 3 partial-powered (a separate character); picking the kind under "Holds attributes" sets the
 * book's cost, unless the cost is the player's own ("Other"). `next`: the submitted { nesting, costPerLevel, costOther }.
 * Returns the extra changes ({ nesting } or { costPerLevel }), or {}. Pure.
 */
export function syncFormKind(src = {}, next = {}) {
  if (!isAlternateForm(src) && !(next.nesting in FORM_KIND_COSTS)) return {};
  const cost = next.costPerLevel === undefined ? undefined : n(next.costPerLevel);
  const other = next.costOther ?? src.costOther;
  const costChanged = cost !== undefined && cost !== n(src.costPerLevel) && !other;
  const kindChanged = next.nesting !== undefined && next.nesting !== src.nesting;
  if (costChanged && !kindChanged) {
    const kind = Object.keys(FORM_KIND_COSTS).find(k => FORM_KIND_COSTS[k] === cost);
    return kind && kind !== src.nesting ? { nesting: kind } : {};
  }
  if (kindChanged && !costChanged && next.nesting in FORM_KIND_COSTS && !other
    && Object.values(FORM_KIND_COSTS).includes(n(cost ?? src.costPerLevel))) {
    const want = FORM_KIND_COSTS[next.nesting];
    return want !== n(cost ?? src.costPerLevel) ? { costPerLevel: want } : {};
  }
  return {};
}

/** Alternate Form's cosmetic "Level 0" option, which only counts while the form is at level 0. */
export function isCosmeticForm(system) {
  return !!system?.cosmetic && n(system?.level) === 0 && isAlternateForm(system);
}

/**
 * What a PMV level means on its scale (0-10).
 * Normal: level L reads entry L. Reversed: level runs 1-10 and reads from the top,
 * so level 1 = entry 10 and level 10 = entry 1; level 0 is not valid and reads "".
 */
export function pmvMeaning(key, level, reversed = false) {
  const scale = PMV_SCALES[key] ?? [];
  const l = n(level);
  if (reversed) return l >= 1 && l <= scale.length - 1 ? scale[scale.length - l] : "";
  return scale[l] ?? "";
}

/** What each PMV level means, e.g. { area: "10 m", ... }. */
export function pmvDescriptions(system) {
  return Object.fromEntries(PMV_KEYS.map(k => [k, pmvMeaning(k, system.pmvs?.[k], system.pmvs?.reversed?.[k])]));
}

/**
 * Split a progression type into its chart and direction: "timeRev" → { chart: "time", reversed: true }.
 */
export function parseProgression(type) {
  const reversed = typeof type === "string" && type.endsWith("Rev");
  return { chart: reversed ? type.slice(0, -3) : type, reversed };
}

/** Linear progression total: level × per-level amount. */
export function linearTotal(level, perLevel) {
  return n(level) * n(perLevel);
}

/**
 * The attribute's progression value at its level. An attribute has one progression.
 * Charts are read as in the book (p. 11): `offset` = starting rank − 1, the same for every chart.
 * - Fast / Medium / Slow / Time: rank = level + offset (Level 1 = the starting rank).
 * - Reversed: Level 1 = the starting rank, and each further level goes one rank *down*
 *   (e.g. Time reversed starting at 6 months = rank 11: offset 10, Level 2 = 1 month).
 * - Linear: level × amount; for Linear, `offset` holds the per-level amount.
 * - Descriptive / None: null (Descriptive's text is the progression description).
 * @returns {string|number|null}
 */
export function progressionValue(type, level, offset) {
  const { chart, reversed } = parseProgression(type);
  if (chart === "linear") return linearTotal(level, offset);
  const table = PROGRESSION_CHARTS[chart];
  if (!table) return null;
  const rank = reversed ? n(offset) + 2 - n(level) : n(level) + n(offset);   // 1-based
  // Off either end of the chart: the end it went past, and that's that.
  return table[Math.min(table.length, Math.max(1, rank)) - 1];
}

/** Whether a chart progression's level is off either end of its table (Linear never is). Pure. */
export function progressionOffChart(type, level, offset) {
  const { chart, reversed } = parseProgression(type);
  const table = PROGRESSION_CHARTS[chart];
  if (chart === "linear" || !table) return false;
  const rank = reversed ? n(offset) + 2 - n(level) : n(level) + n(offset);
  return rank < 1 || rank > table.length;
}

/** The progression value to show: off the chart, its end value with "(out of range)". Pure. */
export function progressionDisplay(type, level, offset) {
  const v = progressionValue(type, level, offset);
  return v !== null && progressionOffChart(type, level, offset) ? `${v} (out of range)` : v;
}

/**
 * An attribute as Power Flux / Damage Conversion raise it (they improve an existing power, so the
 * raise folds into it): its level plus the raised levels (up to its maximum), its PMVs plus the raised ranks (up to
 * 10), and its progression value at the raised level. `baseLevel` keeps the level bought. Pure.
 */
export function raisedSystem(system, boost) {
  if (!boost || (!n(boost.levels) && !PMV_KEYS.some(k => n(boost[k])))) return system;
  const base = n(system?.level);
  const level = base + Math.min(n(boost.levels), levelRoom(system));
  const pmvs = { ...(system?.pmvs ?? {}) };
  if (system?.builder !== "specialAttack") for (const k of PMV_KEYS) if (n(boost[k])) pmvs[k] = Math.min(PMV_MAX, n(pmvs[k]) + n(boost[k]));
  const prog = system?.progression && typeof system.progression === "object" ? system.progression : null;
  return { ...system, level, baseLevel: base, pmvs, raisedBy: boost.sources ?? [],
    ...(prog ? { progressionValue: progressionValue(prog.type, level, prog.offset) } : {}) };
}

/** An attribute's maximum level when the GM set one; with none, nothing stops it (Infinity). Pure. */
export function maxLevelOf(system) {
  const m = Number(system?.maxLevel);
  return system?.maxLevel !== null && system?.maxLevel !== undefined && system?.maxLevel !== "" && Number.isFinite(m) && m > 0 ? m : Infinity;
}

/**
 * Whether an attribute's level is past the game dice (X) with no maximum set by the GM: the book rates most
 * attributes 1 to X, higher with the GM's permission (p. 9). A warning, not a limit. Pure.
 */
export function overDiceLevel(system, die) {
  return !Number.isFinite(maxLevelOf(system)) && n(system?.level) > n(die) && n(die) > 0;
}

/** How many levels can still be added to an attribute (bought, or raised by a pool) before its maximum. Pure. */
export function levelRoom(system, raised = 0) {
  return Math.max(0, maxLevelOf(system) - n(system?.level) - n(raised));
}

/** Linear amount an attribute provides (0 unless its progression is Linear). */
function linearAmount(system) {
  return system.progression?.type === "linear" ? linearTotal(system.level, system.progression.offset) : 0;
}

/** Slots spent in one option group. */
function slots(options, group, catalogue) {
  return (options ?? [])
    .filter(o => o.group === group && catalogue[o.key])
    .reduce((sum, o) => sum + n(o.level), 0);
}

/**
 * Special Attack damage: linear total + (disability slots − ability slots) × 20.
 * The linear total comes from the attribute's Linear progression (level × per level).
 * Fixed from CSB: Inaccurate's slots now count (CSB's disability sum left it out).
 */
export function specialAttack(system) {
  const base = linearAmount(system);
  const abilitySlots = slots(system.options, "saAbility", SA_ABILITIES);
  const disabilitySlots = slots(system.options, "saDisability", SA_DISABILITIES);
  const damage = base + (disabilitySlots - abilitySlots) * SA_DAMAGE_PER_SLOT;
  return {
    base,
    abilitySlots,
    disabilitySlots,
    damage,
    // Abilities and disabilities can't take the attack below 20 damage (book p. 32).
    belowMinimum: base > 0 && damage < SA_DAMAGE_PER_SLOT
  };
}

/**
 * The slot counts an option can have (spent), including 0 = not taken; null = any multiple
 * of its cost (no limit). Book Tables 3-9 / 3-10: e.g. Aura [0, 2], Contagious [0, 2, 4],
 * Accurate [0, 1, 2, 3], Area Effect null (1 each, no limit).
 */
export function slotChoices(entry) {
  if (!entry || entry.slots === "variable") return null;
  const takes = entry.takes === undefined ? 1 : entry.takes;
  if (takes === 1) return [0, ...entry.slots];
  if (takes === null) return null;
  return Array.from({ length: takes + 1 }, (_, i) => i * entry.slots[0]);
}

/** Round an entered slot count to one the option allows: down to the nearest valid count, or up to its smallest. */
export function snapSlots(entry, value) {
  const v = Math.max(0, Math.floor(n(value)));
  if (!entry || v === 0) return 0;
  if (entry.slots === "variable") return v;
  const cost = entry.slots[0];
  const choices = slotChoices(entry);
  if (!choices) return Math.max(cost, Math.floor(v / cost) * cost);
  const valid = choices.filter(c => c > 0);
  const below = valid.filter(c => c <= v);
  return below.length ? Math.max(...below) : Math.min(...valid);
}

/** Special Movement: one type per attribute level (book p. 37); Wall-Crawling and Water-Walking use two. */
export function specialMovement(system) {
  const used = (system.options ?? [])
    .filter(o => o.group === "specialMovement" && OPTION_CATALOGUES.specialMovement[o.key])
    .reduce((sum, o) => sum + n(o.level), 0);
  return { available: n(system.level), used, remaining: n(system.level) - used };
}

/** Natural Weapons (p. 27): one per level. */
export function naturalWeapons(system) {
  const used = (system.options ?? []).filter(o => o.group === "naturalWeapon" && OPTION_CATALOGUES.naturalWeapon[o.key]).reduce((sum, o) => sum + n(o.level), 0);
  return { available: n(system.level), used, remaining: n(system.level) - used };
}

/**
 * Weapon entries for an attribute's Natural Weapons: one per strike type taken (claws, fangs, horns,
 * tail), rolled with Unarmed Attack, Muscle-Powered (Superstrength adds, p. 37) and Melee.
 * @returns {{key, name, damage, skill, options, note}[]}
 */
export function naturalWeaponEntries(system) {
  const out = [];
  for (const o of system.options ?? []) {
    const w = o.group === "naturalWeapon" ? OPTION_CATALOGUES.naturalWeapon[o.key] : null;
    if (!w || w.weapon === false || !(n(o.level) > 0)) continue;
    out.push({ key: o.key, name: w.label, damage: n(w.damage), skill: "combat.unarmedAttack", note: w.note,
      options: [{ group: "saAbility", key: "musclePowered", hasValue: false, max: 1, level: 1 }, { group: "saDisability", key: "melee", hasValue: false, max: 1, level: 1 },
        { group: "saAbility", key: "naturalWeapon", hasValue: false, max: 1, level: 1 }, ...(w.options ?? [])] });
  }
  return out;
}

/** Combat Technique points: linear total available, levels spent, remaining. */
export function combatTechniques(system) {
  const available = linearAmount(system);
  const spent = (system.options ?? [])
    .filter(o => o.group === "combatTechnique" && OPTION_CATALOGUES.combatTechnique[o.key])   // removed techniques don't count
    .reduce((sum, o) => sum + n(o.level), 0);
  return { available, spent, remaining: available - spent };
}

/* -------------------------------------------- */
/*  Weapon                                      */
/* -------------------------------------------- */

/** Weapon attack damage before the damage roll: ACV + the weapon's damage. */
export function weaponDamage(acv, weaponSystem) {
  return n(acv) + n(weaponSystem?.damage);
}

/**
 * Attack check modifier from a weapon's Special Attack options:
 * Accurate +2 per slot, Inaccurate −2 per slot. Other options don't change the check.
 */
export function weaponCheckModifier(options) {
  return (options ?? []).reduce((sum, o) => sum + n(ATTACK_CHECK_OPTIONS[o.group]?.[o.key]) * optionLevel(o), 0);
}

/** A weapon option's level for rules: its value if it has one, otherwise 1. */
export function optionLevel(o) {
  return o?.hasValue ? Math.max(1, n(o.level)) : 1;
}

/** Damage multiplier for a damage roll of two dice of size `die`, from that die's table. */
export function damageMultiplier(die, roll) {
  const bands = DAMAGE_BANDS[n(die)] ?? DAMAGE_BANDS[8];
  let mult = bands[0][1];
  for (const [low, m] of bands) if (n(roll) >= low) mult = m;
  return mult;
}

/**
 * Whether a weapon is a Natural Weapon: the "Natural Weapon" tag on its options,
 * or an entry made by a Natural Weapons attribute before the tag existed (its flag).
 * @param {object} item  the weapon Item (or { system, flags })
 */
export function isNaturalWeapon(item) {
  return (item?.system?.options ?? []).some(o => o.group === "saAbility" && o.key === "naturalWeapon")
    || !!(item?.getFlag?.("tristat-dx", "naturalWeapon") ?? item?.flags?.["tristat-dx"]?.naturalWeapon);
}

/** Whether a weapon is Muscle-Powered (its Special Attack ability; book p. 34). */
export function isMusclePowered(weapon) {
  return (weapon?.options ?? []).some(o => o.group === "saAbility" && o.key === "musclePowered");
}

/**
 * Damage bonuses on a weapon (book p. 68: added to Maximum Damage, before the damage roll):
 * Superstrength / Grow when it's Muscle-Powered, and each Massive Damage the weapon counts.
 * @param {object} weapon   weapon system data
 * @param {object} p
 * @param {number} [p.muscleDamage]  the character's Muscle-Powered bonus
 * @param {{id:string, name:string, amount:number}[]} [p.massiveDamage]  the character's Massive Damage attributes
 * @returns {{label:string, amount:number}[]}
 */
export function weaponBonuses(weapon, { muscleDamage = 0, massiveDamage = [], raised = null } = {}) {
  const out = [];
  // A Special Attack raised by Damage Conversion / Power Flux: its extra levels' damage.
  if (raised?.damage) out.push({ label: `+${raised.levels} level${raised.levels === 1 ? "" : "s"} (${raised.from})`, amount: raised.damage });
  if (n(muscleDamage) && isMusclePowered(weapon)) out.push({ label: "Muscle-Powered", amount: n(muscleDamage) });
  const counted = new Set(weapon?.massiveDamage ?? []);
  for (const md of massiveDamage ?? []) if (counted.has(md.id) && n(md.amount)) out.push({ label: md.name, amount: n(md.amount) });
  // Gadgets attached to the weapon that change its damage.
  for (const b of attachedBonuses(weapon, "itemDamage")) out.push({ label: b.label, amount: b.amount });
  return out;
}

/**
 * A Special Attack weapon whose attribute is raised by Damage Conversion or Power Flux: the extra
 * levels' damage and the raised PMVs. Its abilities and disabilities stay as they are; PMVs only go up. Null when
 * it isn't raised. Pure but for reading the actor.
 * @returns {{levels:number, damage:number, pmvs:{key:string, from:number, to:number, text:string}[], from:string}|null}
 */
/** Whether a weapon has the Linked (Attack) ability (p. 34). Pure. */
export function hasLinkedAbility(options) {
  return (options ?? []).some(o => o.group === "saAbility" && o.key === "linked");
}

/**
 * Linked (Attack) bought as four Abilities (p. 34): Combat Value, Massive Damage and Superstrength go on this attack
 * too. Bought as two (or added by hand without slots), they go on the master attack only. Pure.
 */
export function linkedBonusesToo(options) {
  const o = (options ?? []).find(x => x.group === "saAbility" && x.key === "linked");
  return !!o && !!o.hasValue && n(o.level) >= 4;
}

/**
 * The weapons that follow a master attack (Linked (Attack), p. 34): each names its master in `system.follows`
 * (a weapon id, or "combat.unarmedAttack"). Pure.
 */
export function linkedFollowers(items, masterKey) {
  if (!masterKey) return [];
  return [...(items ?? [])].filter(i => i?.type === "weapon" && i.id !== masterKey && i.system?.follows === masterKey && hasLinkedAbility(i.system?.options));
}

/**
 * A weapon made from a Special Attack (the weapon follows its attack): the attack, its level with
 * any raise (Power Flux, Damage Conversion) folded in, and the raise's levels and damage. The raise is read here, never
 * written to the weapon. Null when the weapon isn't linked or its attack is gone. Pure.
 */
export function linkedAttack(actor, weapon) {
  const key = weapon?.getFlag?.("tristat-dx", "specialAttack") ?? weapon?.flags?.["tristat-dx"]?.specialAttack;
  if (!key) return null;
  const attr = attributeByKey(actor?.items, key);
  if (!attr) return null;
  const sys = attr.system ?? {};
  const b = actor?.system?.boosts?.[key];
  const raisedLevels = b ? Math.max(0, Math.min(n(b.levels), levelRoom(sys))) : 0;
  const raisedDamage = raisedLevels ? specialAttack({ ...sys, level: n(sys.level) + raisedLevels }).damage - specialAttack(sys).damage : 0;
  return { key, name: attr.name, system: sys, baseLevel: n(sys.level), raisedLevels, level: n(sys.level) + raisedLevels, raisedDamage };
}

export function specialAttackBoost(actor, weapon) {
  const key = weapon?.getFlag?.("tristat-dx", "specialAttack") ?? weapon?.flags?.["tristat-dx"]?.specialAttack;
  const b = key ? actor?.system?.boosts?.[key] : null;
  if (!b) return null;
  const attr = attributeByKey(actor.items, key);
  if (!attr) return null;
  const sys = attr.system ?? {};
  const levels = Math.min(n(b.levels), levelRoom(sys));
  const damage = levels ? specialAttack({ ...sys, level: n(sys.level) + levels }).damage - specialAttack(sys).damage : 0;
  const pmvs = PMV_KEYS.filter(k => n(b[k]) && sys.builder !== "specialAttack").map(k => {
    const from = n(sys.pmvs?.[k]), to = from + n(b[k]);
    return { key: k, from, to, text: pmvMeaning(k, to, !!sys.pmvs?.reversed?.[k]) };
  });
  if (!damage && !pmvs.length) return null;
  const from = (b.sources ?? []).map(s => s.replace(/^.* from /, "")).join(", ") || "raised";
  return { levels, damage, pmvs, from };
}

/**
 * Everything a weapon attack needs except the dice.
 * @param {object} p
 * @param {number} p.skillTarget   the chosen skill's Total
 * @param {number} p.acv
 * @param {object} p.weapon        weapon system data
 * @param {{label:string, amount:number}[]} [p.bonuses]  damage bonuses (weaponBonuses)
 */
export function weaponAttack({ skillTarget, acv, weapon, bonuses = [] }) {
  const checkModifier = weaponCheckModifier(weapon?.options);
  const damage = n(weapon?.damage) + bonuses.reduce((sum, b) => sum + n(b.amount), 0);
  return {
    target: n(skillTarget) + checkModifier,
    checkModifier,
    damage,                                    // the part the damage roll applies to (weapon + bonuses)
    bonuses,
    maxDamage: n(acv) + damage                 // ACV + damage: the most it can do
  };
}

/**
 * Damage as the book works it out (p. 68): the damage roll's percentage applies to the
 * attack's damage (weapon, Special Attack or bonus damage), rounded up, and then the full
 * ACV is added. With no damage beyond ACV there's no damage roll: the attack does ACV.
 * @param {object} p
 * @param {number} p.damage   damage before ACV
 * @param {number} p.acv
 * @param {number} p.die      the game die (for the percentage bands)
 * @param {number} [p.roll]   the damage roll's total (ignored when damage is 0)
 * @returns {{rolled:boolean, multiplier:number|null, part:number, total:number}}
 */
export function resolveDamage({ damage, acv, die, roll, critical = false, full = false, ranksDown = 0, fixed = false }) {
  // Critical hit (natural 2, p. 69): double Maximum Damage plus ACV, no damage roll.
  if (critical) return { rolled: false, multiplier: 2, part: 2 * Math.max(0, n(damage)), total: 2 * Math.max(0, n(damage)) + n(acv), critical: true };
  if (n(damage) <= 0) return { rolled: false, multiplier: null, part: 0, total: n(acv) };
  // Vital spot (p. 64): full damage, no roll.
  if (full) return { rolled: false, multiplier: 1, part: n(damage), total: n(damage) + n(acv), full: true };
  // Fixed damage (optional, p. 69): always the maximum, no roll; extra targets still drop two ranks.
  let multiplier = fixed ? 1 : damageMultiplier(die, roll);
  // Extra targets (p. 63): two ranks lower, to 0% at worst.
  if (n(ranksDown)) multiplier = DAMAGE_RANKS[Math.min(DAMAGE_RANKS.length - 1, DAMAGE_RANKS.indexOf(multiplier) + n(ranksDown))];
  const part = Math.ceil(n(damage) * multiplier);
  return fixed ? { rolled: false, fixed: true, multiplier, part, total: part + n(acv) } : { rolled: true, multiplier, part, total: part + n(acv) };
}

/**
 * What the Attack window's choices add up to (book pp. 63-66, Table 8-3). Pure.
 * @param {object} o  the window's choices
 * @param {"melee"|"ranged"} kind
 * @returns {{mod:number, parts:string[], ranksDown:number, full:boolean, ignoreArmour:boolean, unaware:boolean,
 *            trickShot:number, incapacitate:boolean, woundCap:number|null, disarm:string, totalAttack:boolean, notes:string[]}}
 */
export function attackPlan(o = {}, kind = "melee") {
  const parts = [], notes = [];
  let mod = 0;
  const add = (amount, label) => { if (n(amount)) { mod += n(amount); parts.push(`${label} ${n(amount) > 0 ? "+" : ""}${n(amount)}`); } };
  const shot = CALLED_SHOTS[o.calledShot] ?? CALLED_SHOTS.none;
  add(shot.mod, "called shot");
  if (o.totalAttack) { add(2, "Total Attack"); notes.push("Total Attack: one fewer defence this round (p. 66)."); }
  if (kind === "ranged") {
    const aim = AIM_OPTIONS[o.aim] ?? AIM_OPTIONS.none;
    add(aim.mod, "Extra Aim");
    if (aim.mod) notes.push("Extra Aim: lost if the attacker defended or took damage while aiming (p. 65).");
  }
  const extra = n(o.extraTargets), weaker = n(o.weakerTargets), muchWeaker = n(o.muchWeakerTargets);
  add(-4 * extra - 2 * weaker, "extra targets");
  const ranksDown = extra + weaker + muchWeaker > 0 ? 2 : 0;
  if (ranksDown) notes.push(`${extra + weaker + muchWeaker} extra target${extra + weaker + muchWeaker === 1 ? "" : "s"}: one attack roll, each target defends; damage two ranks lower (p. 63).`);
  add((TWO_WEAPON_OPTIONS[o.twoWeapons] ?? TWO_WEAPON_OPTIONS.none).mod, "two weapons");
  const trick = (TRICK_SHOTS[o.trickShot] ?? TRICK_SHOTS.none).mod;
  add(trick, "trick shot");
  if (trick) notes.push(`Trick shot: the defender takes ${trick} too (p. 65).`);
  if (o.touch) add(6, "touch only");
  const strike = STRIKE_OPTIONS[o.strike] ? o.strike : "normal";
  add(STRIKE_OPTIONS[strike].mod, "strike to incapacitate");
  for (const [key, cfg] of Object.entries(SITUATION_OPTIONS)) {
    const c = cfg.choices[o[key]];
    if (c) add(c[1], cfg.label.toLowerCase());
  }
  if (o.awkward) add(-4, "awkward position");
  add(o.situational, "situational");
  if (o.unaware) notes.push("Target unaware or unable to move: no defence (p. 67).");
  if (o.calledShot === "disarmMelee") notes.push("Disarm: if it hits and the defence fails, the target makes a Body check to keep the weapon; on a success they're −4 with it next action (p. 63).");
  if (o.calledShot === "disarmRanged") notes.push("Disarm: if it hits and the defence fails, the weapon is knocked away (p. 63).");
  return {
    mod, parts, ranksDown, notes, totalAttack: !!o.totalAttack,
    full: o.calledShot === "vital", ignoreArmour: o.calledShot === "partialArmour", unaware: !!o.unaware,
    trickShot: trick, incapacitate: strike === "incapacitate",
    woundCap: strike === "wound" ? Math.max(1, n(o.woundCap) || 1) : null,
    disarm: o.calledShot?.startsWith("disarm") ? o.calledShot : ""
  };
}

/* -------------------------------------------- */
/*  Checks                                      */
/* -------------------------------------------- */

/** Roll-under check: success when the roll is at or below the target. Margin is the distance either way. */
/**
 * Margin-based defence (optional, p. 69): a successful defence whose margin is less than the attack's
 * only halves the damage. Pure. Returns "full" (avoided), "half" or "none" (failed).
 */
export function marginDefence({ success, margin, attackMargin }) {
  if (!success) return "none";
  return n(margin) >= n(attackMargin) ? "full" : "half";
}

/**
 * A check's result (p. 60): at or under the target succeeds. With the die size given, a natural 2 always
 * succeeds and a natural 2X always fails, whatever the target; when that goes against
 * the target, it's a marginal result (margin 0). Pure.
 */
export function checkOutcome(roll, target, die = null) {
  const r = n(roll), t = n(target);
  const success = r <= t;
  if (die && r === 2 && !success) return { success: true, margin: 0, natural: true };
  if (die && r === 2 * n(die) && success) return { success: false, margin: 0, natural: true };
  return { success, margin: Math.abs(t - r) };
}

/** Shock: rolled against Soul total; stunned for as many rounds as the roll is over it (CSB). */
export function stunRounds(roll, soulTotal) {
  return Math.max(0, n(roll) - n(soulTotal));
}

/** Initiative total: the d20 + ACV + initiative (mod + attribute effects; never contains ACV, CSB bug 1). */
/**
 * Table 8-7 (p. 69): crashing damage by speed (kph) and falling damage by height (metres). Always the
 * full amount, no damage roll (p. 69). A speed between two rows uses the greater; every 2,500 kph past
 * 2,500 adds 30. Falls under 5 m do nothing.
 */
export function crashDamage(kph) {
  const v = n(kph);
  if (v <= 0) return 0;
  const rows = [[30, 20], [50, 30], [100, 50], [150, 70], [200, 90], [500, 120], [1000, 150], [2500, 180]];
  for (const [speed, dmg] of rows) if (v <= speed) return dmg;
  return 180 + 30 * Math.ceil((v - 2500) / 2500);
}

export function fallDamage(metres) {
  const m = n(metres);
  const rows = [[500, 120], [150, 90], [60, 70], [30, 50], [10, 30], [5, 20]];
  for (const [height, dmg] of rows) if (m >= height) return dmg;
  return 0;
}

export function initiativeTotal(diceTotal, acv, initiative, manoeuvre = 0) {
  return n(diceTotal) + n(acv) + n(initiative) + n(manoeuvre);
}

/* -------------------------------------------- */
/*  Nested attributes (phase 8)                 */
/* -------------------------------------------- */

/** True for an attribute that holds other attributes (Item of Power, ...). */
export function isContainer(system) {
  return CONTAINER_KINDS.includes(system?.nesting);
}

/** True for an attribute with a pool that can raise the character's own attributes (Power Flux, Damage Conversion). */
export function hasBoosts(system) {
  return BOOST_KINDS.includes(system?.nesting);
}

/**
 * What a boost costs from the pool: extra levels at the attribute's cost per level (less
 * reductions), and 1 point per extra PMV rank (book p. 29: a Flux Point is a Character Point,
 * spent on the attribute's cost or on raising a PMV rank).
 * @param {object} target  the boosted attribute's system data (null when it's gone)
 * @param {{levels:number, area?:number, duration?:number, range?:number, targets?:number}} boost
 */
export function boostCost(target, boost) {
  if (!target) return 0;
  const perLevel = Math.max(0, n(target.costPerLevel) - n(target.reductions?.points));
  const pmv = target.builder === "specialAttack" ? 0 : PMV_KEYS.reduce((sum, k) => sum + n(boost[k]), 0);   // no PMVs on a Special Attack
  return n(boost.levels) * perLevel + pmv;
}

/**
 * A Power Flux or Damage Conversion pool.
 * - Power Flux (p. 29): level × points per level (the book's +5 Flux Points a level), spent on
 *   fluxed attributes held inside it and on boosts to the character's own attributes.
 * - Damage Conversion (p. 16): "Points converted", which its fuel adds to (conversion.mjs: 1 per 20 damage, per
 *   point drained, per use... × its progression at its level); spent on boosts only (attributes the character
 *   already has at level 1 or more).
 * @param {object} system  the pool attribute's system data
 * @param {(id:string) => ({name:string, system:object}|null)} find  the character's attribute by id
 * @returns {{granted:number, spent:number, remaining:number, contentsSpent:number, boosts:object[]}}
 */
export function boostPool(system, find = () => null) {
  const granted = system.nesting === "damageConversion"
    ? n(system.convertedPoints)   // what its fuel has added (conversion.mjs), or the player entered
    : n(system.level) * n(system.pointsPerLevel);
  const contentsSpent = system.nesting === "powerFlux"
    ? (system.contents ?? []).reduce((sum, e) => sum + attributeCost(e?.system ?? {}).total, 0) : 0;
  const boosts = (system.boosts ?? []).map((b, index) => {
    const target = find(b.target);
    return { index, ...b, name: target?.name ?? "", missing: !target, cost: boostCost(target?.system, b) };
  });
  const spent = contentsSpent + boosts.reduce((sum, b) => sum + b.cost, 0);
  return { granted, spent, remaining: granted - spent, contentsSpent, boosts };
}

/**
 * Damage Conversion's auto-spend: rows in priority order, each an attribute (levels, or one PMV)
 * and a percentage of the points converted so far. Whenever points come in, each row is brought up towards its
 * share: share = floor(points converted × percentage); what the row already has (levels × cost per level less
 * reductions, or PMV ranks × 1, whether bought by hand or automatically) is taken off, and whole levels or ranks
 * (up to rank 10) are bought with what's free, in order, until the row reaches its share. So a row that fell behind
 * (because points were spent by hand on something else) catches up first. What isn't spent stays free. Only
 * attributes at level 1 or more. Pure.
 * @param {object} system  the conversion's system data, with the new points
 * @param {(key:string) => ({name:string, system:object}|null)} find
 * @returns {{boosts:object[], lines:string[]}|null}  the new boosts, or null when nothing's bought
 */
export function autoSpend(system, find = () => null) {
  const rows = (system?.autoSpend ?? []).filter(r => r?.target && n(r.percent) > 0);
  if (!rows.length) return null;
  const boosts = (system.boosts ?? []).map(b => ({ ...b }));
  let free = boostPool({ ...system, boosts }, find).remaining;
  const total = boostPool({ ...system, boosts: [] }, find).granted;
  if (free <= 0) return null;
  const lines = [];
  for (const r of rows) {
    const t = find(r.target);
    if (!t || n(t.system?.level) < 1 || isBanned(system.banned, t)) continue;   // banned (Tough, by default): nothing bought
    const what = PMV_KEYS.includes(r.what) ? r.what : "levels";
    if (what !== "levels" && t.system?.builder === "specialAttack") continue;   // no PMVs on a Special Attack
    const unit = what === "levels" ? Math.max(0, n(t.system.costPerLevel) - n(t.system.reductions?.points)) : 1;
    if (unit <= 0) continue;
    let b = boosts.find(x => x.target === r.target);
    const has = n(b?.[what]) * unit;
    const want = Math.floor(total * Math.min(100, n(r.percent)) / 100);
    let units = Math.floor(Math.min(want - has, free) / unit);
    if (what !== "levels") units = Math.min(units, PMV_MAX - n(t.system.pmvs?.[what]) - n(b?.[what]));
    else units = Math.min(units, levelRoom(t.system, b?.levels));   // never past its maximum level
    if (units <= 0) continue;
    if (!b) boosts.push(b = { target: r.target, levels: 0, ...Object.fromEntries(PMV_KEYS.map(k => [k, 0])) });
    b[what] = n(b[what]) + units;
    free -= units * unit;
    lines.push(`${t.name} +${units} ${what === "levels" ? `level${units === 1 ? "" : "s"}` : `${what} rank${units === 1 ? "" : "s"}`} (${units * unit} point${units * unit === 1 ? "" : "s"})`);
    if (free <= 0) break;
  }
  return lines.length ? { boosts, lines } : null;
}

/**
 * Every attribute that counts on the character: its own, and those inside containers whose contents count right
 * now (an Unknown Superhuman Power's only once revealed). Nested ones are their stored data. Pure.
 * @returns {{key:string, name:string, system:object, root:object, path:string[]}[]}
 */
export function countingAttributes(items) {
  const out = [];
  const walk = (sys, root, path, name) => {
    if (!contentsApply(sys)) return;
    const hidden = sys.nesting === "unknownPower" && !sys.unknownRevealed;
    for (const e of sys.contents ?? []) {
      if (hidden && !e?.system?.revealed) continue;
      const p = [...path, e._id];
      out.push({ key: [root.id, ...p].join("/"), name: e.name ?? "", system: e.system ?? {}, root, path: p });
      walk(e.system ?? {}, root, p, e.name);
    }
  };
  for (const i of items ?? []) {
    if (i.type !== "attribute") continue;
    out.push({ key: i.id, name: i.name, system: i.system, root: i, path: [] });
    walk(i._source?.system ?? i.system ?? {}, i, [], i.name);
  }
  return out;
}

/**
 * Damage Conversions hidden in an Unknown Superhuman Power (they work in secret): not revealed,
 * so they count for nothing else, but they're fed, auto-spend and raise attributes; only the GM hears about it.
 * Same shape as countingAttributes, with `secret: true`. Pure.
 */
export function secretConversions(items) {
  const out = [];
  const walk = (sys, root, path, secret) => {
    if (!contentsApply(sys)) return;
    const hidden = sys.nesting === "unknownPower" && !sys.unknownRevealed;
    for (const e of sys.contents ?? []) {
      const p = [...path, e._id];
      const isSecret = secret || (hidden && !e?.system?.revealed);
      if (isSecret && e?.system?.nesting === "damageConversion") out.push({ key: [root.id, ...p].join("/"), name: e.name ?? "", system: e.system ?? {}, root, path: p, secret: true });
      walk(e.system ?? {}, root, p, isSecret);
    }
  };
  for (const i of items ?? []) if (i.type === "attribute") walk(i._source?.system ?? i.system ?? {}, i, [], false);
  return out;
}

/**
 * Every boost on the character, by the attribute it raises.
 * @param {{name:string, system:object}[]} pools  the character's Power Flux / Damage Conversion attributes
 * @returns {Object<string, {levels:number, area:number, duration:number, range:number, targets:number, sources:string[]}>}
 */
export function collectBoosts(pools) {
  const out = {};
  for (const p of pools ?? []) {
    if (!hasBoosts(p.system)) continue;
    for (const b of p.system.boosts ?? []) {
      if (!b.target) continue;
      const t = (out[b.target] ??= { levels: 0, area: 0, duration: 0, range: 0, targets: 0, sources: [] });
      t.levels += n(b.levels);
      for (const k of PMV_KEYS) t[k] += n(b[k]);
      const parts = [n(b.levels) ? `+${n(b.levels)} level${n(b.levels) === 1 ? "" : "s"}` : "",
        ...PMV_KEYS.filter(k => n(b[k])).map(k => `+${n(b[k])} ${k}`)].filter(Boolean);
      if (parts.length) t.sources.push(`${parts.join(", ")} from ${p.name}`);
    }
  }
  return out;
}

/** True for an attribute that links to a separate character (partial-powered Alternate Form, Servant, Agents, Henchmen). */
export function isLinked(system) {
  return LINKED_KINDS.includes(system?.nesting);
}

/**
 * What a linked character gets from its attribute. Pure.
 * - Partial-powered Alternate Form: level × points per level Character Points (skills are the form's own).
 * - Servant: level × game die Character Points and level × 10 Skill Points.
 * - Agents / Henchmen: a fixed budget per lackey (30 / 20 CP, 10 SP); the rank sets how many
 *   there are, from the Slow chart.
 * @returns {{kind:string, label:string, characterPoints:number, skillPoints:number|null, count:number|null}|null}
 */
export function linkedBudget(system, die) {
  if (!isLinked(system)) return null;
  const level = n(system.level);
  const kind = system.nesting;
  const out = { kind, label: NESTING_KINDS[kind], characterPoints: 0, skillPoints: null, count: null };
  if (kind === "formPartialPowered") out.characterPoints = level * n(system.pointsPerLevel);
  if (kind === "servant") { out.characterPoints = level * n(die); out.skillPoints = level * SERVANT_SKILL_POINTS_PER_LEVEL; }
  if (kind === "duplicate") out.characterPoints = level * DUPLICATE_POINTS_PER_LEVEL;
  if (LACKEY_BUDGETS[kind]) {
    Object.assign(out, LACKEY_BUDGETS[kind]);
    if (kind === "agents") out.characterPoints += Math.floor(n(system.extraPoints) / 2) * n(die);
    out.count = level >= 1 ? progressionNumber(PROGRESSION_CHARTS.slow[Math.min(level, PROGRESSION_CHARTS.slow.length) - 1]) : 0;
  }
  return out;
}

/** An attribute's data at a path inside an item ("" = the item itself; "suit/armour" = inside). */
export function entryAtPath(itemSystem, path) {
  let sys = itemSystem, name = null;
  for (const id of String(path ?? "").split("/").filter(Boolean)) {
    const entry = (sys?.contents ?? []).find(e => e._id === id);
    if (!entry) return null;
    sys = entry.system; name = entry.name;
  }
  return { system: sys, name };
}

/**
 * Updates that change fields on attributes at any layer: a top-level attribute updates itself;
 * one inside a container is changed in a copy of its top-level item's contents. Pure.
 * @param {{id:string, _source?:{system:object}, system?:object}[]} items
 * @param {{path:string, changes:Object<string,*>}[]} edits  path "itemId" or "itemId/entry/...";
 *   changes use field names inside `system` (e.g. { transformed: true })
 */
export function fieldUpdatesAt(items, edits) {
  const byItem = new Map();
  for (const { path, changes } of edits) {
    const [rootId, ...rest] = String(path).split("/");
    const item = items.find(i => i.id === rootId);
    if (!item) continue;
    const update = byItem.get(rootId) ?? { _id: rootId };
    if (!rest.length) for (const [k, v] of Object.entries(changes)) update[`system.${k}`] = v;
    else {
      update["system.contents"] ??= structuredClone((item._source?.system ?? item.system).contents ?? []);
      let entries = update["system.contents"], entry = null;
      for (const id of rest) {
        entry = entries.find(e => e._id === id);
        if (!entry) break;
        entries = entry.system.contents ?? [];
      }
      if (entry) Object.assign(entry.system, changes);
    }
    byItem.set(rootId, update);
  }
  return [...byItem.values()];
}

/**
 * A nested attribute's calculated values, from its stored data alone (it isn't a real item,
 * so nothing else prepares it). Same rules as a top-level attribute.
 * @param {{_id:string, name:string, img?:string, system:object}} entry
 */
export function deriveNested(entry) {
  const sys = entry?.system ?? {};
  const container = isContainer(sys);
  const children = container ? containerEntries(sys) : [];
  return {
    id: entry?._id ?? "",
    name: entry?.name ?? "",
    baseName: sys.baseName ?? "",
    img: entry?.img ?? "",
    level: n(sys.level),
    maxLevel: sys.maxLevel ?? null,
    switchedOff: !!sys.switchedOff,
    total: attributeCost(sys).total,
    progression: progressionValue(sys.progression?.type, sys.level, sys.progression?.offset),
    progressionType: sys.progression?.type ?? "none",
    progressionOffset: n(sys.progression?.offset),
    effects: sys.effects ?? [],
    options: sys.options ?? [],
    // A container inside a container (8a+): its own contents, pool and on / off state.
    nesting: sys.nesting && NESTING_KINDS[sys.nesting] ? sys.nesting : "none",
    pointsPerLevel: n(sys.pointsPerLevel),
    linkedActor: sys.linkedActor ?? "",
    transformed: !!sys.transformed,
    contentsApply: contentsApply(sys),
    nested: children,
    inUse: inUseLevel(sys),
    pool: container ? containerPoolFor(sys, children) : null
  };
}

/** How many layers an attribute takes up: 1, plus its deepest contents. */
export function nestingHeight(entry) {
  const sys = entry?.system ?? {};
  if (!isContainer(sys)) return 1;
  return 1 + Math.max(0, ...(sys.contents ?? []).map(nestingHeight));
}

/**
 * Every nested attribute whose effects count on the character right now: a layer counts only
 * while every container above it applies its contents. Labels name the chain, innermost first
 * ("Armoured Suit, in Scooter").
 * @param {object[]} nested   deriveNested results (a container's `nested`)
 * @param {string} chain      the containers above, e.g. "Scooter"
 * @returns {object[]} collectEffects inputs
 */
export function applicableNested(nested, chain, prefix = "") {
  const out = [];
  for (const e of nested ?? []) {
    if (e.unrevealed) continue;   // an Unknown Superhuman Power attribute the GM hasn't revealed counts for nothing
    const path = prefix ? `${prefix}/${e.id}` : e.id;   // "itemId/entryId/..." when a prefix is given
    out.push({ ...e, container: chain, path });
    if (e.contentsApply) out.push(...applicableNested(e.nested, `${e.name}, in ${chain}`, path));
  }
  return out;
}

/**
 * An attribute on a character by key: an item id, or "itemId/entryId/..." for one inside a container.
 * @param {{get:(id:string)=>object}} items  the character's items
 * @returns {{name:string, system:object}|null}
 */
export function attributeByKey(items, key) {
  const [rootId, ...rest] = String(key ?? "").split("/");
  const root = rootId ? items?.get?.(rootId) : null;
  if (!root || root.type !== "attribute") return null;
  if (!rest.length) return { name: root.name, system: root.system };
  const found = entryAtPath(root._source?.system ?? root.system, rest.join("/"));
  return found?.system ? { name: found.name, system: found.system } : null;
}

/**
 * The attributes a Power Flux or Damage Conversion can raise: the character's own attributes and
 * those inside containers that count right now, except other flux / conversion attributes.
 * Damage Conversion: only ones at level 1 or more (book p. 16).
 * @param {object[]} attributeItems  the character's attribute items (prepared)
 * @param {object} [p]
 * @param {string} [p.exclude]      the pool attribute's own id
 * @param {boolean} [p.minLevelOne]
 * @returns {{key:string, name:string, label:string, level:number}[]}
 */
export function boostTargets(attributeItems, { exclude = "", minLevelOne = false, banned = [] } = {}) {
  const out = [];
  // Its banned list (Damage Conversion bans Tough by default): not offered.
  const ok = (name, baseName) => !isBanned(banned, { name, system: { baseName } });
  for (const i of attributeItems ?? []) {
    if (i.id === exclude) continue;
    if (!hasBoosts(i.system) && ok(i.name, i.system.baseName)) out.push({ key: i.id, name: i.name, label: i.name, level: n(i.system.level) });
    if (i.system.contentsApply) {
      for (const e of applicableNested(i.system.nested, i.name, i.id)) {
        if (!BOOST_KINDS.includes(e.nesting) && ok(e.name, e.baseName)) out.push({ key: e.path, name: e.name, label: `${e.name} (in ${e.container})`, level: n(e.level) });
      }
    }
  }
  return minLevelOne ? out.filter(t => t.level >= 1) : out;
}

/**
 * A container's point pool: it grants `pointsPerLevel` × level to spend on its contents,
 * which cost their normal totals. (Its own cost per level is charged to the character as usual.)
 */
export function containerPool(level, pointsPerLevel, contentTotals) {
  const granted = n(level) * n(pointsPerLevel);
  const spent = (contentTotals ?? []).reduce((sum, t) => sum + n(t), 0);
  return { granted, spent, remaining: granted - spent };
}

/** Whether an attribute is on a banned list (matched on its name or rulebook name, ignoring case). */
export function isBanned(banned, attribute) {
  const names = [attribute?.name, attribute?.system?.baseName].filter(Boolean).map(s => s.trim().toLowerCase());
  return (banned ?? []).some(b => names.includes(String(b).trim().toLowerCase()));
}

/**
 * What happens when an item is dropped on a container's Contents tab. Pure, so it can be tested.
 * @param {object} container  the container item (or {name, system})
 * @param {object} dropped    the dropped Item's data ({type, name, img, system}, e.g. from toObject())
 * @param {() => string} newId
 * @param {number} [depth]  the container's layer (1 = on the character)
 * @returns {{contents?:object[], warn?:string}}
 */
export function addNestedAttribute(container, dropped, newId, depth = 1) {
  const mecha = container?.system?.nesting === "mecha";
  if (dropped?.type !== "attribute" && !(mecha && dropped?.type === "defect")) return { warn: mecha ? "Only attributes and defects can go in a mecha." : "Only attributes can go inside an attribute." };
  if (dropped.uuid && dropped.uuid === container.uuid) return { warn: `${dropped.name} can't go inside itself.` };
  if (depth + nestingHeight(dropped) > MAX_NESTING_DEPTH) {
    return { warn: `That would nest attributes more than ${MAX_NESTING_DEPTH} layers deep.` };
  }
  if (isBanned(container.system?.banned, dropped)) return { warn: `${dropped.name} is banned from ${container.name}.` };
  const entry = { _id: newId(), name: dropped.name, type: dropped.type === "defect" ? "defect" : "attribute", img: dropped.img, system: structuredClone(dropped.system ?? {}) };
  entry.system.group = "";
  return { contents: [...structuredClone(container.system?.contents ?? []), entry] };
}

/**
 * What happens when an item is dropped on a banned list. Stores the attribute's rulebook name
 * (or its name if it has none), so every attribute of that kind is banned. Pure, so it can be tested.
 * @returns {{banned?:string[], warn?:string, info?:string}}
 */
export function addBanned(banned, dropped) {
  if (dropped?.type !== "attribute") return { warn: "Only attributes can be banned." };
  const name = (dropped.system?.baseName || dropped.name || "").trim();
  if (!name) return { warn: "That attribute has no name to ban." };
  if ((banned ?? []).some(b => b.trim().toLowerCase() === name.toLowerCase())) return { info: `${name} is already banned.` };
  return { banned: [...(banned ?? []), name] };
}

/**
 * Whether a container's contents count on its character right now: an Item of Power always
 * (while carried), a full-powered Alternate Form only while transformed.
 */
export function contentsApply(system) {
  if (!isContainer(system)) return false;
  if (system.nesting === "formFullPowered") return !!system.transformed;
  if (system.nesting === "grantsScaled") return inUseLevel(system) > 0;
  if (system.nesting === "buff") return system.buffActive !== false;   // a stronger copy of the same buff counts instead
  if (system.nesting === "mecha") return false;   // the mecha's, on its vehicle: not the pilot's
  return true;
}

/** Own a Big Mecha's baseline for its level (Table 3-7, p. 28): Health 20, Armour and unarmed damage 10, Superstrength 1 a level. Pure. */
export function obmBaseline(level) {
  const L = Math.max(0, Math.trunc(n(level)));
  const speed = L <= 0 ? 0 : L <= OBM_SPEEDS.length ? OBM_SPEEDS[L - 1] : OBM_SPEEDS.at(-1) * 2 ** (L - OBM_SPEEDS.length);
  return { level: L, health: 20 * L, armour: 10 * L, unarmed: 10 * L, speed, superstrength: L };
}

/** What a mecha's contents cost the character (p. 28): attributes' points and defects' Bonus Points halved. Pure. */
export function mechaCost(contents = []) {
  let attributes = 0, defects = 0;
  for (const e of contents ?? []) {
    if (e?.type === "defect") defects += Math.max(0, n(e.system?.points));
    else attributes += n(attributeCost(e?.system ?? {}).total);
  }
  return { attributes, defects, cost: Math.ceil(attributes / 2) - Math.floor(defects / 2) };
}

/** True for a container whose contents come free with it (Grow / Mass Increase, Dynamic Powers). */
export function isGrant(system) {
  return GRANT_KINDS.includes(system?.nesting);
}

/** Grow / Mass Increase: the level in use, 0 up to the attribute's level (book p. 21: the "current Grow Level"). */
export function inUseLevel(system) {
  return Math.max(0, Math.min(n(system?.inUse), n(system?.level)));
}

/**
 * A container's contents as deriveNested entries. Granted contents cost nothing (their parent's cost
 * covers them); with "scale with level" they're at the level in use.
 */
export function containerEntries(system) {
  const contents = system?.contents ?? [];
  if (system?.nesting === "grantsScaled") {
    const level = inUseLevel(system);
    return contents.map(e => ({ ...deriveNested({ ...e, system: { ...(e?.system ?? {}), level } }), total: 0, granted: true }));
  }
  if (system?.nesting === "dynamicPowers") return contents.map(e => ({ ...deriveNested(e), total: 0, granted: true }));
  // A buff: free. A mecha: defects are listed with their Bonus Points.
  if (system?.nesting === "buff") return contents.map(e => ({ ...deriveNested(e), total: 0, granted: true }));
  if (system?.nesting === "mecha") return contents.map(e => (e?.type === "defect"
    ? { id: e._id, name: e.name ?? "", img: e.img ?? "", level: n(e.system?.points), total: -n(e.system?.points), isDefect: true, effects: [], options: [], nested: [] }
    : deriveNested(e)));
  // Unknown Superhuman Power: an attribute the GM hasn't revealed doesn't count anywhere.
  if (system?.nesting === "unknownPower") return contents.map(e => ({ ...deriveNested(e), unrevealed: !system.unknownRevealed && !e?.system?.revealed }));
  return contents.map(deriveNested);
}

/** A container's pool for its kind: points for Item of Power / forms / Power Flux, levels for Dynamic Powers, none for scaled grants. */
export function containerPoolFor(system, entries) {
  if (system?.nesting === "grantsScaled" || system?.nesting === "buff") return null;
  if (system?.nesting === "mecha") return { ...mechaCost(system.contents), granted: 0, spent: 0, remaining: 0 };
  if (system?.nesting === "dynamicPowers") return dynamicPowersPool(system, entries);
  if (system?.nesting === "unknownPower") return unknownPowerPool(system, entries);
  return containerPool(system?.level, system?.pointsPerLevel, (entries ?? []).map(e => e.total));
}

/**
 * Unknown Superhuman Power (book): the GM's points are what the player put in plus 50%
 * (rounded up); `revealedSpent` is what the revealed attributes cost, which the player may see.
 */
export function unknownPowerPool(system, entries) {
  const granted = Math.ceil(n(system?.investedPoints) * UNKNOWN_POWER_BONUS);
  const spent = (entries ?? []).reduce((t, e) => t + n(e.total), 0);
  const revealedSpent = (entries ?? []).filter(e => !e.unrevealed).reduce((t, e) => t + n(e.total), 0);
  const count = (entries ?? []).length, revealed = (entries ?? []).filter(e => !e.unrevealed).length;
  return { granted, spent, remaining: granted - spent, revealedSpent, count, revealed, allRevealed: !!system?.unknownRevealed };
}

/** Whether every attribute inside an Unknown Superhuman Power is revealed (and there's at least one). Pure. */
export function allContentsRevealed(system) {
  const c = system?.contents ?? [];
  return c.length > 0 && c.every(e => !!e?.system?.revealed);
}

/**
 * Dynamic Powers (book p. 17): effects worth 2 × its level in attribute levels at once; no single
 * effect above its level; each effect within its PMV ranks. Flags rather than blocks.
 * @returns {{granted:number, spent:number, remaining:number, unit:string, tooHigh:string[], pmvOver:string[]}}
 */
export function dynamicPowersPool(system, entries) {
  const level = n(system?.level);
  const contents = system?.contents ?? [];
  const tooHigh = [], pmvOver = [];
  for (const e of contents) {
    if (n(e?.system?.level) > level) tooHigh.push(e._id);
    if (PMV_KEYS.some(k => n(e?.system?.pmvs?.[k]) > n(system?.pmvs?.[k]))) pmvOver.push(e._id);
  }
  const spent = contents.reduce((sum, e) => sum + n(e?.system?.level), 0);
  return { granted: 2 * level, spent, remaining: 2 * level - spent, unit: "levels", tooHigh, pmvOver };
}

/**
 * A weapon entry for a Special Attack attribute (the "Add to Weapons" button).
 * Damage is the Special Attack's damage; the skill is Special Ranged Attack, or Melee Attack
 * when the attack has the Melee disability (book p. 32). The attribute stores slots spent per
 * option; a weapon stores assignments (`level`) for options that can be taken more than once
 * (Accurate, Inaccurate, Area Effect...), so slots are divided by the per-assignment cost.
 * @param {object} system  the attribute's system data (with options and derived specialAttack)
 * @returns {{damage:number, skill:string, options:object[]}}
 */
export function specialAttackWeapon(system) {
  const catalogues = { saAbility: SA_ABILITIES, saDisability: SA_DISABILITIES };
  const options = [];
  for (const o of system.options ?? []) {
    const entry = catalogues[o.group]?.[o.key];
    const spent = n(o.level);
    if (!entry || spent <= 0) continue;
    const takes = entry.takes === undefined ? 1 : entry.takes;
    const repeatable = takes !== 1 && entry.slots !== "variable";
    // One assignment at one of several slot costs (Limited Shots 1-3, Homing 1 or 2): keep the slots spent.
    const sized = takes === 1 && Array.isArray(entry.slots) && entry.slots.length > 1;
    if (sized) {
      options.push({ group: o.group, key: o.key, hasValue: true, max: Math.max(...entry.slots), level: spent });
      continue;
    }
    const level = repeatable ? Math.max(1, Math.floor(spent / entry.slots[0])) : 1;
    options.push({
      group: o.group, key: o.key, hasValue: repeatable,
      max: repeatable ? (takes ?? Math.max(level, 10)) : 1,
      level
    });
  }
  const melee = options.some(o => o.group === "saDisability" && o.key === "melee");
  const damage = system.specialAttack?.damage ?? specialAttack(system).damage;
  return { damage: n(damage), skill: melee ? "combat.meleeAttack" : "combat.specialRangedAttack", options };
}

/**
 * A weapon option picked from the book catalogue (the weapon Options tab's Add list): repeatable
 * ones (Accurate, Area Effect...) get a value up to how often they can be taken; one-of-several
 * slot costs (Limited Shots 1-3, Homing 1 or 2) keep the slot count as the value.
 * @returns {{group, key, hasValue, max, level}|null}
 */
export function catalogueOption(group, key) {
  const entry = (group === "saDisability" ? SA_DISABILITIES : group === "saAbility" ? SA_ABILITIES : {})[key];
  if (!entry) return null;
  const takes = entry.takes === undefined ? 1 : entry.takes;
  const sized = takes === 1 && Array.isArray(entry.slots) && entry.slots.length > 1;
  if (sized) return { group, key, hasValue: true, max: Math.max(...entry.slots), level: Math.min(...entry.slots) };
  const repeatable = takes !== 1;
  return { group, key, hasValue: repeatable, max: repeatable ? (takes ?? 10) : 1, level: 1 };
}

/**
 * An attribute used against a target (book p. 71) as something the attack code can roll like a
 * weapon: a Stat check (its linked Stat, the first of a pair; Mind when none or variable, unless
 * chosen), resisted with Soul (or what's chosen). No uuid, so it never snaps or takes wear.
 */
export function attributeAttackWeapon(name, img, system) {
  const a = system?.attack ?? {};
  const linked = String(system?.stat ?? "").toLowerCase();
  const stat = ["body", "mind", "soul"].includes(a.stat) ? a.stat : (["body", "mind", "soul"].find(s => linked.startsWith(s)) ?? "mind");
  return { name, img, uuid: null, attribute: true,
    system: { skill: `stat.${stat}`, damage: n(a.damage), options: a.options ?? [], resistStat: a.resistStat || "soul", massiveDamage: [] } };
}

/* -------------------------------------------- */
/*  Combination Attack (attribute, p. 15)       */
/* -------------------------------------------- */

/**
 * Why a character can't join a Combination Attack (empty = can). Book p. 15: up to 2 others per
 * level, 2 Energy Points per person involved (each pays); joiners must be below
 * the initiator in initiative, and everyone already in must still qualify at the new size.
 * @param {{name, level, initiative, energyActive, energyValue, weapons, member}} joiner
 * @param {{name, level, energyActive, energyValue}[]} members  current members (the initiator first)
 * @param {number|null} initiatorInitiative
 * @returns {string[]}
 */
export function combinationReasons(joiner, members, initiatorInitiative = null) {
  const out = [];
  const size = members.length + 1;
  const energy = 2 * size;
  if (joiner.member) return ["Already in this Combination Attack."];
  if (!(n(joiner.level) > 0)) out.push("Doesn't have the Combination Attack attribute.");
  if (!joiner.weapons) out.push("Has no Special Attack on the Weapons tab (use Add to Weapons on the Special Attack).");
  if (joiner.initiative !== null && joiner.initiative !== undefined && initiatorInitiative !== null && initiatorInitiative !== undefined
    && !(n(joiner.initiative) < n(initiatorInitiative))) out.push(`Initiative ${joiner.initiative} isn't below the initiator's ${initiatorInitiative}.`);
  if (n(joiner.level) > 0 && 2 * n(joiner.level) < size - 1) out.push(`Combination Attack ${joiner.level} combines with up to ${2 * n(joiner.level)} others; this would be ${size - 1}.`);
  if (joiner.energyActive && n(joiner.energyValue) < energy) out.push(`Needs ${energy} Energy Points (has ${n(joiner.energyValue)}).`);
  for (const m of members) {
    if (2 * n(m.level) < size - 1) out.push(`${m.name}'s Combination Attack ${n(m.level)} combines with up to ${2 * n(m.level)} others; this would be ${size - 1}.`);
    if (m.energyActive && n(m.energyValue) < energy) out.push(`${m.name} would need ${energy} Energy Points (has ${n(m.energyValue)}).`);
  }
  return out;
}

/**
 * The fired attack (p. 15): the lowest-ACV member rolls (ties broken at random)
 * against ACV alone; damage = 2 × (the members' Special Attack damages + the roller's own damage
 * bonuses), then the damage roll and the roller's ACV as for any attack. No abilities' riders.
 * The target defends at −1 per member. Fires on the lowest initiative among them.
 * @param {{name, acv, damage, initiative}[]} members
 * @param {number} [random]  0-1, for the tie break
 */
export function combinationAttack(members, random = 0) {
  const list = members ?? [];
  const low = Math.min(...list.map(m => n(m.acv)));
  const tied = list.filter(m => n(m.acv) === low);
  const firing = tied[Math.min(tied.length - 1, Math.floor(n(random) * tied.length))] ?? null;
  const inits = list.map(m => m.initiative).filter(i => i !== null && i !== undefined);
  return {
    firing, size: list.length,
    sum: list.reduce((t, m) => t + n(m.damage), 0),
    defencePenalty: -list.length,
    energyEach: 2 * list.length,
    initiative: inits.length ? Math.min(...inits.map(n)) : null
  };
}

/* -------------------------------------------- */
/*  Combat conditions                           */
/* -------------------------------------------- */

/**
 * Penalty on the next defence this round (book p. 67): −4 for each defence beyond the first,
 * cumulative; Extra Defences move where it starts.
 * @param {number} taken    defences already made this round
 * @param {number} allowed  defences before the penalty (1 + Extra Defences)
 */
export function defencePenalty(taken, allowed = 1) {
  const over = Math.max(0, n(taken) + 1 - Math.max(1, n(allowed)));
  return over ? DEFENCE_PENALTY_STEP * over : 0;
}

/**
 * Knockback distance before the target's side (book p. 70): the damage after the damage roll
 * (not ACV), doubled for each Knockback assignment past the first, then + ACV with the
 * ACV Knockback technique. The target subtracts its Body, Immovable × 20 and Force Field × 20.
 */
export function knockbackDistance({ part, acv = 0, acvKnockback = false, assignments = 1 }) {
  const doubled = n(part) * 2 ** Math.max(0, n(assignments) - 1);
  return doubled + (acvKnockback ? n(acv) : 0);
}

/** Whether an attribute is a Force Field (by its rulebook attribute, or its name when that's blank). */
/** Heightened Senses (p. 22) and Sixth Sense (p. 31), by rulebook name or name. */
export function isHeightenedSenses(name, system) {
  if (system?.featuresMigrated) return hasFeature(system, "heightenedSenses");   // a Feature effect
  return /^\s*heightened senses?\b/i.test(system?.baseName || name || "");
}
export function isSixthSense(name, system) {
  if (system?.featuresMigrated) return hasFeature(system, "sixthSense");
  return /^\s*sixth sense\b/i.test(system?.baseName || name || "");
}

/**
 * Levels a Heightened Senses or Sixth Sense attribute's picks use, against its level. Pure.
 * Heightened Senses: a sense counts its level (2 = taken twice); a technique or Sixth Sense pick 1 or 2.
 * Sixth Sense: one category per level.
 */
export function senseLevels(system) {
  const rows = system?.senses ?? [];
  const used = rows.reduce((t, r) => t + (r.kind === "category" ? 1 : Math.max(1, Math.min(2, n(r.level)))), 0);
  return { used, level: n(system?.level), over: used > n(system?.level), short: used < n(system?.level) };
}

export function isForceField(name, system) {
  if (system?.featuresMigrated) return hasFeature(system, "forceField");   // a Feature effect
  return /^\s*force field\b/i.test(system?.baseName || name || "");
}

/**
 * A Force Field's Abilities and Disabilities (book pp. 19-20), from the attribute's options:
 * how many of each (Limited 1 or 2, Shield Only 3) and which ones it has.
 */
export function forceFieldMods(options = []) {
  const out = { abilities: 0, disabilities: 0, has: {} };
  for (const o of options ?? []) {
    if (o?.group !== "ffAbility" && o?.group !== "ffDisability") continue;
    const cfg = OPTION_CATALOGUES[o.group]?.[o.key];
    const level = n(o.level);
    if (!cfg || level <= 0) continue;
    if (o.group === "ffAbility") out.abilities += level; else out.disabilities += level;
    out.has[o.key] = level;
  }
  return out;
}

/**
 * A Force Field's state (book p. 19): each attack that gets through costs a level; while down it
 * regains one level a round; at 0 levels it's down. While up it stops 20 per remaining level, −20 per
 * Ability and +20 per Disability (flat), never below 0. `rating` is what it would
 * stop if up. A Shield Only field stops nothing on its own (it's used to Block).
 */
export function forceFieldState(level, field = {}, options = []) {
  const max = n(level);
  const current = Math.max(0, max - n(field.lost));
  const up = !!field.up && current > 0;
  const mods = forceFieldMods(options);
  const rating = current > 0 ? Math.max(0, current * FORCE_FIELD_PER_LEVEL + FORCE_FIELD_PER_LEVEL * (mods.disabilities - mods.abilities)) : 0;
  const shieldOnly = !!mods.has.shieldOnly;
  return {
    max, current, lost: max - current, up, rating, shieldOnly,
    stops: up && !shieldOnly ? rating : 0,
    abilities: mods.abilities, disabilities: mods.disabilities, has: mods.has
  };
}

/** "Stops 60 (3 levels × 20, −20 Offensive, +20 Static)": a Force Field's protection, for its sheets. */
export function forceFieldSummary(state) {
  const parts = [`${state.current} level${state.current === 1 ? "" : "s"} × ${FORCE_FIELD_PER_LEVEL}`];
  for (const [group, sign] of [["ffAbility", "−"], ["ffDisability", "+"]]) {
    for (const [key, level] of Object.entries(state.has ?? {})) {
      const cfg = OPTION_CATALOGUES[group]?.[key];
      if (cfg) parts.push(`${sign}${FORCE_FIELD_PER_LEVEL * level} ${cfg.label.replace(/ \(.*\)$/, "")}`);
    }
  }
  return `${state.shieldOnly ? "Blocks" : "Stops"} ${state.rating} (${parts.join(", ")})`;
}

/**
 * Book combinations a Force Field must keep (pp. 19-20), as warnings: Shield Only needs Area 1-2 and
 * can't go with Blocks Teleport or Both Directions; Full Impact needs the Knockback rule.
 */
export function forceFieldWarnings(system, { knockback = true } = {}) {
  const { has } = forceFieldMods(system?.options);
  const out = [];
  if (has.shieldOnly) {
    const area = n(system?.pmvs?.area);
    if (area < 1 || area > 2) out.push("Shield Only needs Area 1 or 2.");
    if (has.blocksTeleport) out.push("Shield Only can't be taken with Blocks Teleport.");
    if (has.bothDirections) out.push("Shield Only can't be taken with Both Directions.");
  }
  if (has.fullImpact && !knockback) out.push("Full Impact only applies when the Knockback rule is on.");
  return out;
}

/**
 * An attack through a character's layered Force Fields: up fields, outermost first
 * (the Attributes tab's order). Each stops what it can of the damage reaching it, and loses a level only
 * if that damage is more than it stops (book p. 19). Shield Only fields aren't layers (they Block).
 * Penetrating (Force Field) / Low Penetration change what each stops (pp. 34, 36).
 * @param {number} damage
 * @param {object[]} fields   forceFieldState()s with id and name, outermost first
 * @param {object} [p]
 * @param {object} [p.penetration]  { forceField, low }
 * @param {object} [p.skip]         field id → why it gives no protection (Field-Penetrating, a limitation)
 * @returns {{left:number, layers:{id,name,stops,stopped,loses,lostAfter,max,skipped?:string}[]}}
 */
export function forceFieldLayers(damage, fields, { penetration = {}, skip = {} } = {}) {
  let left = Math.max(0, n(damage));
  const layers = [];
  for (const f of fields ?? []) {
    if (!f?.up || f.shieldOnly) continue;
    if (skip[f.id]) { layers.push({ id: f.id, name: f.name, stops: 0, stopped: 0, loses: false, max: f.max, skipped: skip[f.id] }); continue; }
    const stops = penetratedProtection(f.stops, { penetrating: penetration.forceField, low: penetration.low });
    const reaching = left;
    const stopped = Math.min(left, stops);
    left -= stopped;
    const loses = reaching > stops;
    layers.push({ id: f.id, name: f.name, stops, base: f.stops, stopped, loses, lostAfter: f.lost + (loses ? 1 : 0), max: f.max });
  }
  return { left, layers };
}

/**
 * Field-Penetrating (book p. 19): only in melee, with both sides' fields up. The
 * attacker's outermost up field, if it has the Ability and can attack out (not Both Directions), passes
 * through each of the defender's layers, outside in, while it stops more than that layer.
 * @returns {object} field id → reason, for forceFieldLayers' `skip`
 */
export function fieldPenetration(attackerFields, defenderFields) {
  const mine = (attackerFields ?? []).find(f => f?.up && !f.shieldOnly);
  if (!mine?.has?.fieldPenetrating || mine.has.bothDirections) return {};
  const out = {};
  for (const f of defenderFields ?? []) {
    if (!f?.up || f.shieldOnly) continue;
    if (mine.stops > f.stops) out[f.id] = `${mine.name} (Field-Penetrating, stops ${mine.stops}) passes through it`;
    else break;
  }
  return out;
}

/** Offensive Force Field (book p. 19): 10 damage for every 20 the field currently stops. */
export function offensiveShock(stops) {
  return 10 * Math.floor(n(stops) / FORCE_FIELD_PER_LEVEL);
}

/* -------------------------------------------- */
/*  Mind combat (book p. 71)                    */
/* -------------------------------------------- */

/** The average of Mind and Soul totals, rounded down like ACV and DCV. */
export function mindCombatAverage(totals) {
  return Math.floor((n(totals?.mind) + n(totals?.soul)) / 2);
}

/**
 * An attribute's "Enables mind combat" effect: null when it has none; otherwise the
 * attribute level it needs (0 = any) and whether this attribute's level meets it.
 */
export function mindCombatEnabler(system) {
  const e = (system?.effects ?? []).find(x => x?.target === "mindCombat");
  if (!e) return null;
  const needed = Math.max(0, Math.round(effectValue(e, { level: system?.level, progression: system?.progressionValue, pmvs: system?.pmvs, item: system })));
  return { needed, ok: n(system.level) >= needed };
}

/** Mind combat damage taken: the attacker's damage less the target's Mind Armour, never below 0. */
export function mindDamage(damage, armour = 0) {
  return Math.max(0, n(damage) - Math.max(0, n(armour)));
}

/* -------------------------------------------- */
/*  Grappling                                   */
/* -------------------------------------------- */

/**
 * The free-hands penalty in a grapple (p. 64): −2 for each free hand the grabber uses beyond the
 * other side's free hands, at most −8. Hands are whatever the players enter.
 */
export function handsPenalty(attackerHands, defenderHands) {
  const over = Math.max(0, n(attackerHands) - n(defenderHands));
  return over ? -2 * Math.min(4, over) : 0;
}

/**
 * A held character's penalty (p. 65): −4 on melee attacks and defences (−8 on other tasks needing
 * free movement); halved when much stronger than the holder.
 */
export function heldPenalty({ muchStronger = false } = {}) {
  return muchStronger ? -2 : -4;
}

/**
 * Escape (p. 65): both roll Body checks with their grappling skill; the higher margin of success (or
 * lesser failure) wins; a tie lets the held character go but costs the action. Margins: + success, − failure.
 * @returns {"escape"|"tie"|"held"}
 */
export function escapeOutcome(heldMargin, holderMargin) {
  if (n(heldMargin) > n(holderMargin)) return "escape";
  if (n(heldMargin) === n(holderMargin)) return "tie";
  return "held";
}

/**
 * A block's effect on the object used (book pp. 67, 82-83): it stops up to its Armour (the rest goes
 * through to the character) and takes a hit; damage of 5 × its Armour or more in one hit destroys it,
 * each Penetrating (Armour) on the attack lowering the 5 by one (minimum 1).
 */
export function blockResult(damage, armour, penetrating = 0) {
  const a = Math.max(0, n(armour)), d = Math.max(0, n(damage));
  const multiplier = Math.max(1, 5 - n(penetrating));
  return { through: Math.max(0, d - a), destroyed: a > 0 && d >= multiplier * a, multiplier };
}

/**
 * An item's Armour for blocking and breaking (book p. 83): what's entered, or for a
 * weapon with none entered, its own damage value ("its maximum damage value"; not ACV or bonuses).
 */
/**
 * Homebrew weapon hit points: a weapon with no Armour and no HP gets Armour = its
 * damage value (its maximum damage, before ACV and bonuses; the same value the book uses for a weapon's
 * Armour, p. 83) and HP = 5 × that. Null when the weapon already has either, or has no damage. Pure.
 */
export function weaponDurabilityDefaults(system) {
  if (n(system?.armor) > 0 || n(system?.hp?.max) > 0) return null;
  const armor = Math.max(0, n(system?.damage));
  if (!armor) return null;
  return { armor, hp: { value: 5 * armor, max: 5 * armor } };
}

export function objectArmour(item) {
  const s = item?.system ?? {};
  // Plus what gadgets attached to it add (reinforcing plates on a shield).
  const attached = attachedTotal(s, "itemArmour");
  if (item?.type === "armor") return Math.max(0, n(s.value) + attached);
  if (item?.type === "gear") return Math.max(0, n(s.blockArmour) + attached);
  return Math.max(0, (n(s.armor) > 0 ? n(s.armor) : Math.max(0, n(s.damage))) + attached);
}

/**
 * What a held block does to the item (pp. 82-83). With HP (max above 0) it's an operational object: the
 * damage over its Armour comes off its HP; at 0 it stops working until repaired. Without HP it's a static
 * object: it records a hit (roughly 5-10 break it, GM's call). Either way, 5 × Armour (less Penetrating) destroys it.
 * @returns {{changes:object, note:string}}
 */
export function blockWear(item, damage, penetrating = 0) {
  const armour = objectArmour(item);
  const r = blockResult(damage, armour, penetrating);
  const s = item?.system ?? {};
  const name = item?.name ?? "The object";
  if (r.destroyed) {
    return { changes: { "system.blockDamage.destroyed": true, ...(item?.type === "armor" ? { "system.equipped": false } : {}), ...(n(s.hp?.max) > 0 ? { "system.hp.value": 0 } : {}) },
      note: `${name} is destroyed (the damage is at least ${r.multiplier} × its Armour ${armour}, p. 82).` };
  }
  if (n(s.hp?.max) > 0) {
    const hp = Math.max(0, n(s.hp?.value) - r.through);
    return { changes: { "system.hp.value": hp },
      note: r.through ? `${name} takes ${r.through} damage: HP ${n(s.hp?.value)} → ${hp}${hp === 0 ? "; it stops working until repaired (p. 82)" : ""}.` : `${name} takes no damage.` };
  }
  const hits = n(s.blockDamage?.hits) + 1;
  return { changes: { "system.blockDamage.hits": hits }, note: `${name} is damaged: ${hits} hit${hits === 1 ? "" : "s"} taken (roughly 5-10 break it, GM's call; p. 82).` };
}

/**
 * Damage to weapons (book p. 83): a melee weapon snaps when the target's Armour stops 5 × the weapon's
 * Armour or more in one blow; never on a critical hit. An Item of Power counts +5 Armour per level.
 * @param {object} p
 * @param {number} p.stopped        damage the target's Armour stopped
 * @param {number} p.weaponArmour   objectArmour of the weapon
 * @param {number} [p.itemOfPowerLevel]
 * @param {boolean} [p.critical]
 */
export function weaponBreaks({ stopped, weaponArmour, itemOfPowerLevel = 0, critical = false }) {
  if (critical) return false;
  const armour = n(weaponArmour) + 5 * n(itemOfPowerLevel);
  return armour > 0 && n(stopped) >= 5 * armour;
}

/**
 * Armour or a Force Field against an attack's penetration (book pp. 34-36): each Penetrating (Armour) or
 * Penetrating (Force Field) makes it stop 20 less; each Low Penetration makes either stop 20 more. Never below 0.
 */
/**
 * What makes a character need Energy Points: a Special Attack or weapon with the
 * Uses Energy Disability (p. 36), or the Burns Energy Defect (p. 51), anywhere on the character,
 * including inside Items of Power and other containers. Returns the first item's name, or "".
 */
export function energyNeededBy(items) {
  const gives = energyEffectFrom(items);
  if (gives) return gives;
  const uses = s => (s?.options ?? []).some(o => o?.group === "saDisability" && o?.key === "usesEnergy");
  const burns = (name, s) => /^\s*burns energy\b/i.test(s?.baseName || name || "");
  const walk = list => {
    for (const i of list ?? []) {
      const s = i?.system;
      if (uses(s) || ((i?.type === "defect" || !i?.type) && burns(i?.name, s))) return i?.name || "an attribute";
      // An attribute's own Energy cost effect.
      if ((s?.effects ?? []).some(e => e?.target === "energyCost" && effectValue(e, { level: s?.level, pmvs: s?.pmvs, item: s }) > 0)) return i?.name || "an attribute";
      const inner = walk(s?.contents);
      if (inner) return inner;
    }
    return "";
  };
  return walk(items);
}

/**
 * The first thing with a positive Energy effect, at any depth (an attribute, a defect at its BP, gear, worn armour),
 * or "". Having one gives Energy: a character's Stats give theirs first, a vehicle gets just the effects. Pure.
 */
export function energyEffectFrom(items) {
  const walk = list => {
    for (const i of list ?? []) {
      const s = i?.system ?? {};
      if (s.switchedOff || (i?.type === "armor" && !s.equipped)) continue;
      const level = i?.type === "defect" ? n(s.points) : ["gear", "weapon", "armor"].includes(i?.type) ? 1 : n(s.level);
      if ((s.effects ?? []).some(e => e?.target === "energy" && effectValue(e, { ...effectSource(i), level }) > 0)) return i?.name || "an Energy effect";
      const inner = walk(s.contents);
      if (inner) return inner;
    }
    return "";
  };
  return walk([...(items ?? [])]);
}

/** Energy from equipment's Energy effects (each at level 1), as on a vehicle. Pure. */
export function itemsEnergy(items) {
  let total = 0;
  for (const i of items ?? []) for (const e of i?.system?.effects ?? []) if (e?.target === "energy") total += effectValue(e, { ...effectSource(i), level: 1 });
  return Math.trunc(total);
}

/**
 * How much a Drain Body / Mind / Soul attack drains (book pp. 33-35): 1 per effective Special Attack
 * level (its damage ÷ 20: level + disability slots − ability slots), or, with the GM's "effects
 * based on damage" setting, 1 per 10 damage the attack inflicts (or would have, with No Damage)
 * after the damage roll, before ACV.
 */
export function drainAmount({ damage = 0, part = 0, random = false } = {}) {
  return Math.max(0, random ? Math.floor(n(part) / 10) : Math.floor(n(damage) / 20));
}

/**
 * Throwing heavy things (book p. 64): damage to the target and the object is the thrower's ACV plus
 * Superstrength and Massive Damage, plus 10 per BP of the object's Awkward Size; defences take −1 per BP.
 * Returns the part before ACV (the attack card adds ACV). Pure.
 */
export function throwDamage({ muscle = 0, massive = 0, size = 0 } = {}) {
  const bp = Math.max(0, Math.min(10, Math.floor(n(size))));
  return { amount: n(muscle) + n(massive) + 10 * bp, defence: -bp, size: bp };
}

/**
 * What a character's Health means now (p. 69). Current Health already has every hit taken
 * off (No Healing / Incurable only record what can't heal back), so: Health plus any above maximum at 0 is
 * still conscious; below 0, unconscious (a severe wound); at −maximum or lower (not counting above maximum),
 * a mortal wound. Pure. Returns null when Health is above 0.
 */
export function healthCondition({ value = 0, max = 0, above = 0 } = {}) {
  const v = n(value), m = n(max), eff = v + n(above);
  if (m > 0 && v <= -m) return { key: "mortal", label: "Mortally wounded", text: "A mortal wound: dies, or falls into a coma (the GM's call for the game's tone), unless medical help arrives immediately. The GM may allow last words or one final heroic act (p. 69)." };
  if (eff > 0) return null;
  if (eff < 0) return { key: "unconscious", label: "Unconscious", text: "A severe wound: unconscious (p. 69). The GM may require a Medical (Emergency Response) check to keep them alive until proper care, and Medical (Surgery) for full recovery at double the healing rate (optional, p. 70)." };
  return { key: "zero", label: "At 0 Health", text: "Still conscious at exactly 0; any more damage knocks them out (p. 69)." };
}

/** Energy at 0 or below, when the character uses Energy: unconscious from exhaustion (p. 57), or null. Pure. */
export function exhaustion(energy = {}) {
  if (!energy?.active || n(energy.value) > 0) return null;
  return { key: "unconscious", label: "Unconscious from exhaustion", text: `At 0 Energy (p. 57). Wakes when Energy comes back${energy.recovery ? `: ${energy.recovery} an hour` : ""} (p. 71).` };
}

/** The card line when a payment takes a character to 0 Energy, or "". Pure. */
export function exhaustionNote(name, before, after) {
  return n(before) > 0 && n(after) <= 0 ? `${name} is at 0 Energy: unconscious from exhaustion (p. 57).` : "";
}

/** Recovery care (p. 71): ×2 in the care of someone with Medical Skill, ×½ when not resting. */
export const RECOVERY_CARE = {
  rest: { label: "Resting", factor: 1, rests: true },
  restMedical: { label: "Resting, cared for by someone with Medical Skill (×2)", factor: 2, rests: true },
  active: { label: "Not resting (×½)", factor: 0.5, rests: false },
  activeMedical: { label: "Not resting, with Medical care (×1)", factor: 1, rests: false }
};

/**
 * Recovery over time (book p. 71). Health: the Body Stat per day of rest (per hour with the GM's setting),
 * ×2 with Medical care, ×½ without rest, rounded down. Energy: the average of Mind and Soul, rounded up,
 * every hour, rested or not. Drain (p. 33): 1 point of each drained Stat per hour of rest. Pure.
 */
export function recoveryAmounts({ body = 0, mind = 0, soul = 0, days = 0, hours = 0, care = "rest", perHour = false } = {}) {
  const c = RECOVERY_CARE[care] ?? RECOVERY_CARE.rest;
  const totalHours = Math.max(0, n(days)) * 24 + Math.max(0, n(hours));
  const healthRate = Math.max(0, n(body));
  const units = perHour ? totalHours : Math.max(0, n(days));
  const energyRate = Math.ceil((n(mind) + n(soul)) / 2);
  return { healthRate, energyRate, totalHours, units, factor: c.factor, rests: c.rests,
    health: Math.floor(healthRate * units * c.factor), energy: Math.max(0, energyRate * totalHours), drain: c.rests ? totalHours : 0 };
}

/** Object sizes for a throw, as Awkward Size BP (p. 51, Slow Magnitude Chart heights; masses as the book gives them). */
export const THROW_SIZES = {
  0: "Human-sized or smaller (0 BP)",
  1: "1 BP: 2.5 to 4 m, about 0.8 tonnes",
  2: "2 BP: ×4 human height (an elephant)",
  3: "3 BP: ×8 human height",
  4: "4 BP: ×15 human height",
  5: "5 BP: ×30 human height, about 27,000 tonnes",
  6: "6 BP: ×60 human height",
  7: "7 BP: ×125 human height",
  8: "8 BP: ×250 human height",
  9: "9 BP: ×500 human height",
  10: "10 BP: about 2 km, about a billion tonnes"
};

/** The Special Attack abilities whose effects scale with its level (book p. 33), besides Drain. */
export const SCALED_KEYS = ["areaEffect", "spreading", "flare", "irritant", "incapacitating", "tangle"];

/**
 * What a hit's level-scaled abilities do (book pp. 33-35). `level` is the effect level: the Special
 * Attack level (damage ÷ 20), or with "Effects based on damage inflicted" 1 per 10 damage (drainAmount).
 * `counts` is how many times each ability is assigned. Pure.
 * @returns {{key:string, label:string, text:string, check?:{stat:string, mod:number}, hp?:number, radius?:number, extra?:number}[]}
 */
export function scaledEffects(level, counts = {}, { incapacitateStat = "body", flare = null } = {}) {
  const L = Math.max(0, n(level));
  const c = k => Math.max(0, n(counts[k]));
  const sign = v => (v >= 0 ? `+${v}` : `−${-v}`);
  const out = [];
  if (c("areaEffect")) {
    const radius = L * 2 ** (c("areaEffect") - 1);
    out.push({ key: "areaEffect", label: "Area Effect", radius, text: `Area Effect: radius ${formatDistance(radius)}. Everyone in it may defend; the main target drops the damage roll one rank on a success, others two ranks.` });
  }
  if (c("spreading")) {
    const extra = L * 2 ** (c("spreading") - 1);
    out.push({ key: "spreading", label: "Spreading", extra, text: `Spreading: up to ${extra} more target${extra === 1 ? "" : "s"} if lined up or bunched; defence at −${c("spreading")}.` });
  }
  if (c("flare")) {
    const mod = -L - 2 * (c("flare") - 1);
    // Which sense it overloads: Sight unless the weapon says otherwise.
    const sense = ["sight", "hearing", "smell", "taste", "touch", "sixth"].includes(flare?.sense) ? flare.sense : "sight";
    const what = { sight: "anyone looking", hearing: "anyone in earshot", smell: "anyone who can smell it", taste: "anyone who tastes it", touch: "anyone it touches",
      sixth: `anyone with Sixth Sense${flare?.name ? ` (${flare.name})` : ""}` }[sense];
    const lost = { sight: "blinds", hearing: "deafens", smell: "takes away smell", taste: "takes away taste", touch: "numbs", sixth: "overwhelms that sense" }[sense];
    const name = sense === "sight" ? "Flare" : `Flare (${sense === "sixth" ? `Sixth Sense${flare?.name ? `: ${flare.name}` : ""}` : sense[0].toUpperCase() + sense.slice(1)})`;
    out.push({ key: "flare", label: name, sense, senseName: sense === "sixth" ? (flare?.name ?? "") : "", check: { stat: "body", mod },
      text: `${name}: ${what} makes a Body check at ${sign(mod)} (Armour doesn't help); a failure ${lost} for as many rounds as it missed by.` });
  }
  if (c("irritant")) {
    const mod = -L;
    out.push({ key: "irritant", label: "Irritant", check: { stat: "body", mod }, text: `Irritant: Body check at ${sign(mod)}, whether or not damage got through; a failure gives −2 to all checks for as many rounds as it missed by.` });
  }
  if (c("incapacitating")) {
    const stat = ["body", "mind", "soul"].includes(incapacitateStat) ? incapacitateStat : "body";
    const mod = 4 - L;
    out.push({ key: "incapacitating", label: "Incapacitating", check: { stat, mod }, text: `Incapacitating: ${stat[0].toUpperCase()}${stat.slice(1)} check at ${sign(mod)}; a failure takes the target out for several minutes.` });
  }
  if (c("tangle")) {
    const hp = 10 * L;
    out.push({ key: "tangle", label: "Tangle", hp, text: `Tangle: the trap has ${hp} Health. Trapped: attacks at −4, can't defend or make complex gestures.` });
  }
  return out;
}

export function penetratedProtection(value, { penetrating = 0, low = 0 } = {}) {
  return Math.max(0, n(value) - 20 * n(penetrating) + 20 * n(low));
}

