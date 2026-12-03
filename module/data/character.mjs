import { sustainedIds } from "../energy.mjs";
import {
  SKILLS, COMBAT_SKILLS, STAT_RULES, SKILL_TABS, ABSOLUTE_STAT_MAX, ABSOLUTE_SKILL_MAX
} from "../config.mjs";
import { clampToLimits } from "../limits.mjs";
import { currentLimits, skillCost, setting, startingPoints } from "../settings.mjs";
import {
  deriveCore, movementToggle, deriveSkills, derivePoints, attributeCostTotal, collectEffects, coreBreakdown, applicableNested,
  entryAtPath, isLinked, linkedBudget, woundPenalty, isForceField, forceFieldState, collectBoosts, secretConversions, suppressedKeys, switchedOffKeys, gadgetUsage, gadgetAllowance, gadgetStatus, progressionValue,
  progressionNumber, energyNeededBy, energyEffectFrom, attributeEffects, countingAttributes, levelRoom, raisedSystem, mindCombatAverage,
  objectArmour, setAndAddSettings, buffInfo, hasFeature
} from "../rules.mjs";
import { attributeAdjustments, exposedVulnerability } from "../adjust.mjs";
import { characterSize, sizeFieldFromText } from "../size.mjs";
import { physicalImpairment } from "../defect-states.mjs";

const {
  SchemaField, NumberField, StringField, BooleanField, HTMLField, ArrayField, ObjectField
} = foundry.data.fields;

/** Whole-number field. */
const int = (initial = 0, { min, max } = {}) =>
  new NumberField({ required: true, nullable: false, integer: true, initial, min, max });

const text = () => new StringField({ required: true, blank: true, initial: "" });
const flag = () => new BooleanField({ required: true, initial: false });
/** Which one stat a "choice" skill uses; blank until the player picks (radio buttons on the sheet). */
const statChoice = stats => new StringField({ required: true, blank: true, initial: "", choices: stats });

/**
 * Fields every skill row has. The schema allows ranks up to the largest die (d20);
 * the world's die size narrows that when data is saved (see _preUpdate).
 */
function skillRow(extra = {}) {
  return new SchemaField({
    rank: int(0, { min: 0, max: ABSOLUTE_SKILL_MAX }),
    extra: int(0, { min: 0 }),
    bonus: flag(),          // the +1 checkbox
    specialties: text(),
    ...extra
  });
}

/**
 * Player character.
 *
 * Holds only what a player types in. Calculated values (totals, Health, ACV, DCV,
 * Shock, skill targets, points spent) are added in phase 4.
 */
export class CharacterData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    const stat = () => new SchemaField({
      value: int(0, { min: 0, max: ABSOLUTE_STAT_MAX }),
      mod: int(0),
      drained: int(0, { min: 0 })   // lost to Drain [Stat] attacks; taken off the total (book p. 33)
    });

    // Built-in skills. Cost per rank is a world setting, so it isn't stored here.
    const skills = {};
    for (const [key, cfg] of Object.entries(SKILLS)) {
      const choice = cfg.stat === "choice" ? { choice: statChoice(cfg.choices) } : {};
      // Skills taken once per area / Attribute keep one line per instance (Area Knowledge, Power Usage).
      const lines = cfg.lines ? { lines: new ArrayField(skillRow({ id: text(), name: text(), ...(cfg.stat === "choice" ? { choice: statChoice(cfg.choices) } : {}) })) } : {};
      skills[key] = skillRow({ ...choice, ...lines });
    }

    const combat = {};
    for (const key of Object.keys(COMBAT_SKILLS)) {
      combat[key] = skillRow({ mod: int(0) });
    }

    // Custom skills the GM adds for a game: the player fills in the whole row.
    const customSkill = skillRow({
      id: new StringField({ required: true, blank: true, initial: "" }),   // set when the row is added; weapons refer to it
      name: text(),
      tab: new StringField({ required: true, initial: "soulVariable", choices: SKILL_TABS }),
      stat: new StringField({ required: true, initial: "choice", choices: STAT_RULES }),
      choice: statChoice(["body", "mind", "soul"]),   // used when stat = "choice"
      cost: int(1, { min: 0 })
    });

    return {
      stats: new SchemaField({ body: stat(), mind: stat(), soul: stat() }),

      // value may go negative: below 0 unconscious (p. 69). The rest: damage from No Healing
      // (p. 36: rest and repairs only) and Incurable (p. 34: only its cure) attacks, which lower how far the
      // character can heal; Health above maximum (Vampiric, p. 36); Healing received today (p. 21's daily cap).
      health: new SchemaField({ value: int(0), noHealing: int(0, { min: 0 }), incurable: int(0, { min: 0 }), above: int(0, { min: 0 }), healedToday: int(0, { min: 0 }), healCap: int(0, { min: 0 }) }),
      // Energy Points (optional rule, p. 57). `enabled`: this character uses them (ignored when the
      // GM turns them on for every character). Maximum is calculated.
      energy: new SchemaField({ enabled: flag(), value: int(0) }),
      // Tier (1-3) the character took a second wind at; 0 = none (wound penalties, p. 69).
      secondWind: int(0, { min: 0, max: 3 }),
      // Rounds left stunned after a failed Shock check (p. 70); counts down at the start of the character's turn.
      stunned: int(0, { min: 0 }),
      // Defences made this round (p. 67); back to 0 at the top of each round. Sets the next defence's penalty.
      defencesTaken: int(0, { min: 0 }),
      // Critical injuries (optional rule, p. 70): untreated ones cost 1 Health a round; treated ones 1 per 10 minutes.
      criticalInjuries: new SchemaField({ untreated: int(0, { min: 0 }), treated: int(0, { min: 0 }) }),
      armor: int(0, { min: 0 }),
      initiativeMod: int(0, { min: 0 }),
      // On the ground, in the air (Flight) or in water (Water Speed).
      movement: new StringField({ required: true, blank: false, initial: "ground", choices: ["ground", "air", "water"] }),
      speedMeters: int(4, { min: 1 }),   // pace (Table 8-2): 1 swim / crawl, 4 jog, 5 run, 6 sprint; new characters start jogging

      mods: new SchemaField({
        health: int(0, { min: -30 }),
        acv: int(0, { min: 0 }),
        dcv: int(0, { min: 0 }),
        shock: int(0, { min: 0 }),
        energy: int(0)
      }),

      // Point budgets are set by the GM per game and entered on each character.
      points: new SchemaField({
        character: int(0, { min: 0 }),
        skill: int(0, { min: 0 }),
        advancedEarned: int(0, { min: 0 }),   // advancement Character Points (p. 73)
        background: int(0, { min: 0 }),       // Background Points the GM awards for backstory (p. 58)
        advancedSkill: int(0, { min: 0 }),    // advancement Skill Points (p. 73)
        highlySkilled: int(0, { min: 0 })
      }),

      skills: new SchemaField(skills),
      combat: new SchemaField(combat),
      customSkills: new ArrayField(customSkill),

      // Player-named groups for sorting attributes on the sheet (replaces CSB's fixed
      // Mundane / Ware / Item tabs). A group can be left out of the Character Point total,
      // as CSB's Item tab was.
      attributeGroups: new ArrayField(new SchemaField({
        id: new StringField({ required: true, blank: false, initial: () => foundry.utils.randomID() }),
        name: text(),
        countsTowardPoints: new BooleanField({ required: true, initial: true })
      })),

      // Player-named groups for sorting gear (replaces CSB's fixed General Items / Cyberware tables).
      gearGroups: new ArrayField(new SchemaField({
        id: new StringField({ required: true, blank: false, initial: () => foundry.utils.randomID() }),
        name: text()
      })),

      details: new SchemaField({
        age: text(),
        gender: text(),
        // Centimetres and kilograms; blank: an average human (Size).
        height: new NumberField({ required: false, nullable: true, integer: true, min: 0, initial: null }),
        weight: new NumberField({ required: false, nullable: true, integer: true, min: 0, initial: null }),
        occupation: text(),
        affiliation: text()
      }),
      // Plain text path, not FilePathField: V14's FilePathField rejects an empty value,
      // and most characters have no second image. The sheet sets it with the file picker.
      artAlt: text(),
      // Set on a character made by a partial-powered Alternate Form, Servant, Agents or Henchmen attribute (8c):
      // the owning character's uuid and the attribute's path ("itemId" or "itemId/entry/...").
      link: new SchemaField({ owner: text(), path: text() }),
      biography: new HTMLField({ required: true, blank: true }),
      notes: new HTMLField({ required: true, blank: true }),
      // Homebrew currency: amount held of each of the world's units, by unit id.
      currency: new ObjectField()
    };
  }

  /** Fix stored data from older versions when a character loads. */
  static migrateData(source) {
    // Before v0.1.24 Height and Weight were text: a plain number, or one in cm / kg, carries over.
    if (source.details) for (const [key, unit] of [["height", "cm"], ["weight", "kg"]]) {
      if (typeof source.details[key] === "string") source.details[key] = sizeFieldFromText(source.details[key], unit);
    }
    // Before v0.1.17 flying was a yes / no.
    if (source.flying === true && source.movement === undefined) source.movement = "air";
    // v0.0.8-v0.0.10 could save a button's HTML into artAlt; a file path never contains "<".
    if (typeof source.artAlt === "string" && source.artAlt.includes("<")) source.artAlt = "";
    // Before v0.0.44, Area Knowledge and Power Usage were single rows: move what was there onto a first line.
    for (const [key, cfg] of Object.entries(SKILLS)) {
      const row = source.skills?.[key];
      if (!cfg.lines || !row || Array.isArray(row.lines)) continue;
      const used = Number(row.rank) > 0 || Number(row.extra) > 0 || row.bonus || row.specialties;
      row.lines = used ? [{ id: globalThis.foundry?.utils?.randomID?.() ?? "line1", name: "", rank: row.rank ?? 0, extra: row.extra ?? 0,
        bonus: !!row.bonus, specialties: row.specialties ?? "", ...(row.choice !== undefined ? { choice: row.choice } : {}) }] : [];
      Object.assign(row, { rank: 0, extra: 0, bonus: false, specialties: "" });
    }
    return super.migrateData(source);
  }

  /**
   * Calculated values. Foundry runs this after the character's items are prepared,
   * so each attribute's `total` is already known.
   */
  /**
   * The vehicle this character is driving (its sheet names them as driver), from the world's actors
   * or the tokens on the current scene. Null when not driving.
   */
  get drivenVehicle() {
    const uuid = this.parent?.uuid;
    if (!uuid) return null;
    const pool = [...(globalThis.game?.actors ?? []), ...(globalThis.canvas?.tokens?.placeables ?? []).map(t => t.actor).filter(Boolean)];
    return pool.find(a => a?.type === "vehicle" && a.system?.driver === uuid) ?? null;
  }

  /** Driving: the vehicle's Manoeuvre Bonus, added to Initiative (+ or −, p. 78). Used by the initiative formula. */
  get manoeuvre() {
    return Number(this.drivenVehicle?.system?.manoeuvre) || 0;
  }

  prepareDerivedData() {
    const items = this.parent?.items ?? [];
    const attributeItems = items.filter(i => i.type === "attribute");

    // Attribute effects (Enhanced Body, Combat Mastery, Combat Techniques, ...) feed the totals.
    // An Item of Power's contents count as the character's own while it carries it;
    // a full-powered Alternate Form's only while transformed.
    // Defects with effects (Not So Tough, Inept Attack, ...) scale with their points.
    const defectItems = items.filter(i => i.type === "defect");
    // Power Flux and Damage Conversion raise other attributes' levels for a while (8d): effects use the raised level.
    // Pools inside containers that count raise attributes too.
    // A Damage Conversion hidden in an Unknown Superhuman Power raises in secret: unnamed here.
    // Switched off by hand: nothing of it counts (raises, Energy, Gadgets, Force Fields, effects).
    const handOff = switchedOffKeys(attributeItems);
    this.boosts = collectBoosts([...countingAttributes(attributeItems).filter(a => !handOff.has(a.key)).map(a => ({ name: a.name, system: a.system })),
      ...secretConversions(attributeItems).map(a => ({ name: "an unknown power", system: a.system }))]);
    const levelOf = i => {
      // Raised levels stop at the attribute's maximum.
      const extra = Math.min(this.boosts[i.id]?.levels ?? 0, levelRoom(i.system));
      // Grow / Mass Increase count at the level in use (their own effects too, e.g. Grow's damage).
      const scaled = i.system.nesting === "grantsScaled";
      if (!extra && !scaled) return { level: i.system.level, progression: i.system.progressionValue };
      const level = (scaled ? (i.system.inUseLevel ?? 0) : (i.system.level ?? 0)) + extra;
      return { level, progression: progressionValue(i.system.progression?.type, level, i.system.progression?.offset) };
    };
    // Attributes that cost Energy over time count only while on this round.
    const energyOn = !!setting("energyForAll", false) || !!energyNeededBy(items);
    // Inside containers too: their keys are paths.
    const counting = countingAttributes(attributeItems).filter(a => !handOff.has(a.key)).map(a => ({ id: a.key, type: "attribute", name: a.name, system: a.system }));
    this.inactive = [...sustainedIds(counting, { energyOn, items })].filter(id => !counting.find(a => a.id === id)?.system?.energyActive);
    // Gadgets: what the equipment uses against what the Gadgets attributes allow.
    const gUsed = gadgetUsage(items);
    this.gadgets = { ...gadgetStatus(gUsed, gadgetAllowance(counting)), rows: gUsed.rows };
    // Replaced by a Transfer or lent away by one: off while it lasts.
    this.suppressed = [...suppressedKeys(this.parent)];
    let off = new Set([...this.inactive, ...this.suppressed]);
    const buildSources = () => [
      ...attributeItems.filter(i => !off.has(i.id)).flatMap(i => [
        { id: i.id, name: i.name, ...levelOf(i), effects: attributeEffects(i.name, i.system), options: i.system.options, pmvs: raisedSystem(i.system, this.boosts[i.id]).pmvs, inUse: i.system.inUseLevel, item: i.system },
        ...(i.system.contentsApply ? applicableNested(i.system.nested, i.name, i.id).filter(e => !off.has(e.path)).map(e => {
          const extra = Math.min(this.boosts[e.path]?.levels ?? 0, levelRoom(e));
          if (!extra) return e;
          return { ...e, level: e.level + extra, progression: progressionValue(e.progressionType, e.level + extra, e.progressionOffset) };
        }) : [])
      ]),
      ...defectItems.map(i => ({ name: i.name, level: i.system.points, levelLabel: "BP", effects: i.system.effects, item: i.system })),
      // Equipment effects: flat, on the character carrying it; armour only while worn.
      ...items.filter(i => ["weapon", "gear"].includes(i.type) || (i.type === "armor" && i.system.equipped))
        .filter(i => (i.system.effects ?? []).length)
        .map(i => ({ name: i.name, level: 1, tag: i.type === "armor" ? "worn" : "carried", effects: i.system.effects, item: i.system })),
      // Gadgets attached to equipment the character carries (armour: worn) count like it, apart from what they give
      // the item itself. Not on a vehicle item: those are installed on the vehicle.
      ...items.filter(i => (["weapon", "gear"].includes(i.type) || (i.type === "armor" && i.system.equipped))
        && !(i.system.effects ?? []).some(e => ["vehicle", "vehicleGadget"].includes(e?.target)))
        .flatMap(i => (i.system.gadget?.attached ?? []).filter(a => (a?.system?.effects ?? []).length)
          .map(a => ({ name: a.name, level: 1, tag: `on ${i.name}`, effects: a.system.effects, item: a.system })))
    ];
    // Formulas can use anything on the sheet. Two passes: first with the Stats before effects
    // (and the character's stored fields), then again with the totals, ACV, Health... the first pass worked out.
    const statBase = s => (Number(this.stats?.[s]?.value) || 0) + (Number(this.stats?.[s]?.mod) || 0) - (Number(this.stats?.[s]?.drained) || 0);
    const ctx1 = { body: statBase("body"), mind: statBase("mind"), soul: statBase("soul"), system: this };
    // Attribute levels changed by buffs and Add / Set effects (Nullify, the newest Transfer, the highest set, then
    // additions): switched-off sources join the suppressed ones; level changes ride on the boosts.
    const rootOf = key => items.get?.(String(key).split("/")[0]) ?? items.find?.(i => i.id === String(key).split("/")[0]);
    const handles = counting.map(a => {
      const root = String(a.id).includes("/") ? rootOf(a.id) : null;
      const info = root?.system?.nesting === "buff" ? buffInfo(root) : null;
      return { ...a, buff: info ? { kind: info.kind ?? "", createdAt: info.createdAt ?? 0 } : null };
    });
    const nullify = attributeItems.filter(i => i.system.nesting === "buff" && i.system.buffActive !== false && !off.has(i.id)).map(i => buffInfo(i)).filter(b => b.nullifies?.length);
    const adjusted = attributeAdjustments(handles, nullify, collectEffects(buildSources(), ctx1).settings, off, exposedVulnerability(defectItems));
    if (adjusted.suppress.length) { this.suppressed = [...new Set([...this.suppressed, ...adjusted.suppress])]; off = new Set([...off, ...adjusted.suppress]); }
    for (const [key, r] of Object.entries(adjusted.raise)) {
      const b = (this.boosts[key] ??= { levels: 0, area: 0, duration: 0, range: 0, targets: 0, sources: [] });
      b.levels += r.levels;
      b.sources = [...(b.sources ?? []), ...r.sources];
    }
    this.adjustNotes = adjusted.notes;
    const effectSources = buildSources();
    // Defences read when a hit or a check lands: Insubstantial while switched on (its levels added up), each Damage
    // Absorption (10 a level; 10 Points/Level can go above maximum), and Special Defence picks (+3 a slot, at most 2).
    const live = counting.filter(a => !off.has(a.id));
    const levelNow = a => Math.max(0, (Number(a.system.level) || 0) + (Number(this.boosts[a.id]?.levels) || 0));
    const phased = live.filter(a => hasFeature(a.system, "insubstantial") && a.system.insubstantialOn);
    this.insubstantial = { level: phased.reduce((t, a) => t + levelNow(a), 0), names: phased.map(a => a.name) };
    this.absorption = live.filter(a => hasFeature(a.system, "damageAbsorption") && levelNow(a) > 0)
      .map(a => ({ id: a.id, name: a.name, level: levelNow(a), cap: 10 * levelNow(a), overMax: (Number(a.system.costPerLevel) || 0) >= 10,
        tags: [...(a.system.damageTypes ?? [])] }));
    this.specialDefences = {};
    for (const a of live.filter(x => hasFeature(x.system, "specialDefence"))) for (const d of a.system.specialDefences ?? []) {
      const k = String(d.name ?? "").trim().toLowerCase();
      if (k) this.specialDefences[k] = Math.min(2, (this.specialDefences[k] ?? 0) + Math.max(1, Number(d.slots) || 1));
    }
    let effects = collectEffects(effectSources, ctx1);

    // Only armour that's worn counts; shields protect on a Block Defence instead (book p. 67).
    const worn = items.filter(i => i.type === "armor" && i.system.equipped);
    const equippedArmour = worn.filter(i => i.system.kind === "armour").reduce((sum, i) => sum + objectArmour(i), 0);
    this.shields = worn.filter(i => i.system.kind === "shield").map(i => ({ name: i.name, value: objectArmour(i) }));

    let adjust = setAndAddSettings(effects.settings);
    // Size (Grow, Shrink, Mass Increase, Awkward Size, Diminutive): height and mass, running speed, lifting.
    this.size = characterSize(this.details, effects.settings.size);
    // Physical Impairment: hands and running speed.
    this.impaired = physicalImpairment(defectItems);
    let core = deriveCore(this, effects.bonus, { statMax: currentLimits().statMax, equippedArmour, statSet: adjust.stats, size: this.size, impaired: this.impaired });
    const ctx2 = { ...ctx1, ...core.totals, acv: core.acv, dcv: core.dcv, health: core.healthMax, shock: core.shock, speed: core.speed,
      energy: core.energyMax, armour: core.armour, initiative: core.initiative, totals: core.totals };
    effects = collectEffects(effectSources, ctx2);
    adjust = setAndAddSettings(effects.settings);
    this.size = characterSize(this.details, effects.settings.size);
    core = deriveCore(this, effects.bonus, { statMax: currentLimits().statMax, equippedArmour, statSet: adjust.stats, size: this.size, impaired: this.impaired });
    core.skillAdjust = adjust.skills;
    this.formulaContext = ctx2;
    this.effectBonus = effects.bonus;
    this.armour = core.armour;
    this.equippedArmour = core.equippedArmour;
    this.attacks = core.attacks;
    this.defences = core.defences;
    // Energy: on for every character when the GM says so; otherwise only when something on the character
    // uses it (Burns Energy defect, Uses Energy disability). No per-character switch (
    // the old `enabled` field is kept but ignored).
    this.energy ??= { enabled: false, value: 0 };   // (older plain-object test data)
    this.energy.forced = !!setting("energyForAll", false);
    this.energy.neededBy = energyNeededBy(items);
    this.energy.givenBy = energyEffectFrom(items);   // an Energy effect switches Energy on: the Stats' amount plus it
    this.energy.active = this.energy.forced || !!this.energy.neededBy;
    this.energy.max = core.energyMax;
    this.energy.recovery = core.energyRecovery;
    // Wound penalties only when the GM turns the optional rule on.
    this.wound = setting("woundPenalties", false)
      ? woundPenalty(this.health.value, core.healthMax, this.secondWind)
      : { tier: 0, penalty: 0, label: "", secondWind: false };
    core.wound = this.wound;
    // Optional rules the GM turns on per game.
    this.rules = {
      shock: !!setting("shockRule", false),
      critical: !!setting("shockRule", false) && !!setting("criticalInjuries", false),
      knockback: !!setting("knockbackRule", false),
      wounds: !!setting("woundPenalties", false)
    };
    // Force Fields on the character (top-level attributes): level left, up or down, damage stopped.
    // Outermost first: the Attributes tab's order (its groups in order, then Ungrouped; within each, the
    // drag order). Layered when several are up.
    const groupIndex = new Map((this.attributeGroups ?? []).map((g, idx) => [g.id, idx]));
    const tabOrder = i => [groupIndex.has(i.system.group) ? groupIndex.get(i.system.group) : Infinity, Number(i.sort) || 0];
    // Force Fields inside containers that count work too, just inside their container's place.
    const rootOrder = attributeItems.slice().sort((a, b) => { const x = tabOrder(a), y = tabOrder(b); return x[0] - y[0] || x[1] - y[1]; }).map(i => i.id);
    this.forceFields = counting.filter(a => !this.suppressed.includes(a.id)).map(a => ({ ...a, system: raisedSystem(a.system, this.boosts[a.id]) })).filter(a => isForceField(a.name, a.system))
      .sort((a, b) => rootOrder.indexOf(a.id.split("/")[0]) - rootOrder.indexOf(b.id.split("/")[0]) || a.id.split("/").length - b.id.split("/").length)
      .map(a => ({ id: a.id, name: a.name, projected: !!a.system.forceField?.projected, ...forceFieldState(a.system.level, a.system.forceField, a.system.options) }));
    this.forceFieldStops = this.forceFields.reduce((sum, f) => sum + f.stops, 0);
    // Damage bonuses (p. 68): Superstrength / Grow on Muscle-Powered attacks; Massive Damage on the weapons that count it.
    // Massive Damage's amount is its Linear progression (+10 a level in the book).
    this.muscleDamage = core.muscleDamage;
    this.incomingDamage = core.incomingDamage;
    // Massive Damage: its "Massive Damage" effect (the book's +10 a level is its progression).
    this.effectSettings = effects.settings ?? {};
    this.massiveDamage = (this.effectSettings.massiveDamage ?? []).map(a => ({ id: a.id, name: a.name, amount: Math.trunc(a.value) }));
    // ACV Knockback technique: ACV adds to knockback distance.
    this.acvKnockback = attributeItems.some(i => (i.system.options ?? []).some(o => o.group === "combatTechnique" && o.key === "acvKnockback" && o.level > 0));
    this.totals = core.totals;
    // Mind combat (p. 71): the average of Mind and Soul, rounded down like ACV and DCV, is the
    // attack's check value and its damage; the defence is that −2, plus Mind Shield's defence; Mind Armour stops damage.
    const mindAverage = mindCombatAverage(core.totals);
    this.mindCombat = { average: mindAverage, attack: mindAverage, damage: mindAverage,
      defence: mindAverage - 2 + (Number(effects.bonus.mindDefence) || 0), armour: Math.max(0, Number(effects.bonus.mindArmour) || 0) };
    this.health.max = core.healthMax;
    // How far healing can bring Health back: Healing and Regeneration up to max − No Healing − Incurable;
    // rest up to max − Incurable.
    this.health.healLimit = Math.max(0, core.healthMax - (Number(this.health.noHealing) || 0) - (Number(this.health.incurable) || 0));
    this.health.restLimit = Math.max(0, core.healthMax - (Number(this.health.incurable) || 0));
    this.acv = core.acv;
    this.dcv = core.dcv;
    this.shock = core.shock;
    this.speed = core.speed;
    // Flight and Water Speed: their speeds, and how the character is moving.
    this.flight = { kph: core.flightKph, speed: core.flightSpeed, ground: core.groundSpeed, flying: core.flying };
    this.water = { kph: core.waterKph, speed: core.waterSpeed };
    this.moving = movementToggle(core);
    // Jumping's multiple, Teleport's distance (metres), hands (2 + Extra Arms), and what the character can lift and throw (kg).
    this.jumpMultiple = core.jumpMultiple;
    this.teleportMetres = core.teleportMetres;
    this.teleportLevels = Math.trunc(Number(effects.bonus.teleport) || 0);
    this.hands = core.hands;
    this.lift = { kg: core.liftKg, throwKg: core.throwKg, superstrength: Math.trunc(Number(effects.bonus.superstrength) || 0), sizeLift: core.sizeLift };
    this.telekinesis = { kg: core.tkKg, throwKg: core.tkKg / 10, levels: Math.trunc(Number(effects.bonus.telekinesis) || 0) };
    this.initiative = core.initiative;              // initiative mod + effects; rolled as 2 game dice + ACV + this
    this.die = Number(globalThis.game?.settings?.get("tristat-dx", "dieSize") ?? 8);   // for the tracker's 2d@die
    this.breakdown = coreBreakdown(this, core, effects.sources);   // hover text on the sheet

    // "Body-related checks" and the like (armour weight): stat checks and the skills using that stat.
    this.checkMods = { body: effects.bonus.bodyChecks ?? 0, mind: effects.bonus.mindChecks ?? 0, soul: effects.bonus.soulChecks ?? 0, combat: effects.bonus.combatChecks ?? 0 };
    this.checkModSources = { body: effects.sources.bodyChecks ?? [], mind: effects.sources.mindChecks ?? [], soul: effects.sources.soulChecks ?? [], combat: effects.sources.combatChecks ?? [] };
    core.checkMods = this.checkMods;
    const skills = deriveSkills(this, core.totals, core, skillCost);
    for (const [key, v] of Object.entries(skills.skills)) {
      const { lines, ...rest } = v;
      Object.assign(this.skills[key], rest);
      if (lines) (this.skills[key].lines ?? []).forEach((line, i) => Object.assign(line, lines[i]));
    }
    for (const [key, v] of Object.entries(skills.combat)) Object.assign(this.combat[key], v);
    this.customSkills.forEach((row, i) => Object.assign(row, skills.custom[i]));

    const attributes = attributeItems.map(i => ({ group: i.system.group, total: i.system.total }));
    const defectPoints = items.filter(i => i.type === "defect").reduce((sum, i) => sum + (i.system.points ?? 0), 0);
    this.linkInfo = resolveLink(this.link);
    // Highly Skilled is a Skill Points effect now, with Unskilled and the rest.
    this.skillPointSources = effects.sources.skillPoints ?? [];
    this.pointTotals = derivePoints(this, {
      highlySkilled: 0,
      skillEffects: effects.bonus.skillPoints ?? 0,
      // Variable Stat Costs (optional rule, Table 2-2): the GM's setting; only the spent total changes.
      statBands: setting("variableStatCosts", false) === true ? (currentLimits().variableCosts ?? null) : null,
      skillsUsed: skills.used,
      defectPoints,
      attributeCost: attributeCostTotal(attributes, this.attributeGroups),
      budget: this.linkInfo?.budget ?? null
    });
  }

  /** Keep new characters within the world's die limits. */
  async _preCreate(data, options, user) {
    if ((await super._preCreate(data, options, user)) === false) return false;
    const system = foundry.utils.deepClone(data.system ?? {});
    let changed = clampToLimits(system, currentLimits()).length > 0;
    // New characters start with the world's starting Character Points and Skill Points (Tables 2-1, 4-1)
    // unless they come with their own (copies, imports).
    const start = startingPoints();
    for (const [key, value] of [["character", start.characterPoints], ["skill", start.skillPoints]]) {
      if (value > 0 && !(Number(system.points?.[key]) > 0)) { foundry.utils.setProperty(system, `points.${key}`, value); changed = true; }
    }
    if (changed) this.parent.updateSource({ system });
  }

  /** Lower any stat or skill rank above the world's die limits, and say so. */
  async _preUpdate(changes, options, user) {
    if ((await super._preUpdate(changes, options, user)) === false) return false;
    if (!changes.system) return;
    const limits = currentLimits();
    const clamped = clampToLimits(changes.system, limits);
    if (clamped.length) {
      ui.notifications.warn(game.i18n.format("TRISTAT.Warn.clamped", {
        stat: limits.statMax, skill: limits.skillMax, fields: clamped.join(", ")
      }));
    }
  }
}

/**
 * For a linked character: its owner, the attribute that made it, and the budget that attribute
 * gives. `broken` when the owner or the attribute is gone (the character keeps its own points).
 * @param {{owner:string, path:string}} link
 */
export function resolveLink(link) {
  if (!link?.owner) return null;
  const owner = globalThis.fromUuidSync?.(link.owner) ?? null;
  const [rootId, ...rest] = String(link.path ?? "").split("/");
  const item = owner?.items?.get?.(rootId) ?? null;
  const entry = item ? entryAtPath(item._source?.system ?? item.system, rest.join("/")) : null;
  if (!entry || !isLinked(entry.system)) return { broken: true, ownerName: owner?.name ?? "", ownerUuid: link.owner };
  const die = Number(globalThis.game?.settings?.get("tristat-dx", "dieSize") ?? 8);
  return {
    broken: false,
    ownerName: owner.name,
    ownerUuid: link.owner,
    attributeName: entry.name ?? item.name,
    level: Number(entry.system.level) || 0,
    kind: entry.system.nesting,
    banned: entry.system.banned ?? [],
    budget: linkedBudget(entry.system, die)
  };
}
