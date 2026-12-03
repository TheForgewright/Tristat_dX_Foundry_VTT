import {
  ATTRIBUTE_KINDS, ATTRIBUTE_STATS, PMV_KEYS, PMV_MAX,
  PROGRESSIONS, ATTRIBUTE_OPTION_GROUPS, ENERGY_COST_PER, EFFECT_TARGETS, EFFECT_SCALES, NESTING_KINDS, ATTRIBUTE_BUILDERS, ARMOR_KINDS,
  POWER_FLUX_BANNED, DYNAMIC_POWERS_BANNED, DAMAGE_CONVERSION_BANNED, BUFF_DURATIONS, GADGET_VERSIONS, GADGET_KINDS
} from "../config.mjs";
import {
  attributeCost, pmvDescriptions, progressionValue, specialAttack, combatTechniques,
  isContainer, deriveNested, containerPool, contentsApply, isLinked, linkedBudget, specialMovement, naturalWeapons, limitedShots,
  hasBoosts, boostPool, containerEntries, containerPoolFor, inUseLevel, attributeByKey, ownEffectTotal, progressionDisplay, maxLevelOf } from "../rules.mjs";

const { SchemaField, NumberField, StringField, BooleanField, HTMLField, ArrayField, ObjectField } = foundry.data.fields;

const int = (initial = 0, { min, max } = {}) =>
  new NumberField({ required: true, nullable: false, integer: true, initial, min, max });
const text = (initial = "") => new StringField({ required: true, blank: true, initial });
const choice = (choices, initial) => new StringField({ required: true, blank: false, initial, choices });
const flags = keys => new SchemaField(Object.fromEntries(keys.map(k => [k, new BooleanField({ required: true, initial: false })])));

/** An effect on the character: what it adds to, what it scales with, and the amount (decimals allowed). */
const effectsField = () => new ArrayField(new SchemaField({
  target: choice(Object.keys(EFFECT_TARGETS), "body"),
  scale: choice(Object.keys(EFFECT_SCALES), "level"),
  amount: new NumberField({ required: true, nullable: false, initial: 1 }),
  // Formula: what the effect adds, e.g. "@level * 10". Blank: its amount and scale, as before.
  formula: new StringField({ required: true, blank: true, initial: "" }),
  // "Energy cost" effects only: per use, or per second / round / minute / hour / day.
  per: choice(Object.keys(ENERGY_COST_PER), "use"),
  // "Feature" effects: which feature it turns on (FEATURES).
  feature: new StringField({ required: true, blank: true, initial: "" }),
  // Add / Set a Skill or attribute: which one (a Skill key, or an attribute's rulebook name).
  key: new StringField({ required: true, blank: true, initial: "" })
}));

/**
 * A piece of equipment as a Gadget (with its Gadget or Vehicle gadget effect): whether it counts
 * against the Gadgets attribute, minor or major, how many slots, and gadgets attached to it (each counted on its own).
 */
const gadgetField = () => new SchemaField({
  counted: new BooleanField({ required: true, initial: true }),
  kind: choice(Object.keys(GADGET_KINDS), "minor"),
  slots: int(1, { min: 1 }),
  attached: new ArrayField(new ObjectField())
});

/** Hit points of an object: current and maximum (book p. 82). */
const hpField = () => new SchemaField({ value: int(0, { min: 0 }), max: int(0, { min: 0 }) });
/** Before v0.0.48 a weapon's HP was one number (its maximum): keep it as both. */
const migrateHp = source => {
  if (typeof source.hp === "number") source.hp = { value: source.hp, max: source.hp };
};

/**
 * What blocking has done to an object (book p. 82: a static object stops up to its Armour; roughly 5-10 such
 * hits break it, GM's call; 5 × its Armour in one hit destroys it).
 */
const blockDamageField = () => new SchemaField({ hits: int(0, { min: 0 }), destroyed: new BooleanField({ required: true, initial: false }) });

/** Fields every Tri-Stat item has. */
class TriStatItemData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      description: new HTMLField({ required: true, blank: true }),
      book: text(),   // the source book's title, beside its page
      page: text()
    };
  }
}

/**
 * Attribute. One type for all three CSB attribute templates. Instead of fixed
 * Mundane / Ware / Item tabs, the player sorts attributes into groups they name
 * on the character (`system.attributeGroups`); `group` holds that group's id.
 * Stored fields only; the point total is calculated in phase 4.
 */
export class AttributeData extends TriStatItemData {
  static defineSchema() {
    // Restrictions may be negative: a negative restriction adds to the cost, e.g. an Item of Power's
    // Restricted Use (+1) or Personal Use (+2) (book p. 22).
    const flaw = ({ negative = false } = {}) => new SchemaField({
      points: int(0, negative ? {} : { min: 0 }),
      summary: text(),     // short line shown in the sheet's attribute list
      details: text()
    });
    return {
      ...super.defineSchema(),
      baseName: text(),                                   // rulebook attribute, e.g. "Flight"
      group: text(),                                      // id of an attribute group on the owning character; blank = ungrouped
      kind: choice(ATTRIBUTE_KINDS, "special"),
      level: int(0, { min: 0 }),
      // The highest level it can reach, bought or raised, when the GM sets one. Blank: the game dice (X), shown as a
      // warning only (book p. 9: higher levels need the GM's permission).
      maxLevel: new NumberField({ required: false, nullable: true, integer: true, min: 1, initial: null }),
      costPerLevel: int(0, { min: 0 }),
      // The book's costs for this attribute (Flight 2 / 3 / 4…), each with what it covers; the sheet offers
      // them in a list with "Other" for a cost of the player's own. Empty = a plain box.
      costOptions: new ArrayField(new SchemaField({ cost: int(0, { min: 0 }), label: text() })),
      costOther: new BooleanField({ required: true, initial: false }),
      stat: choice(ATTRIBUTE_STATS, "none"),
      pmvs: new SchemaField({
        relevant: flags(PMV_KEYS),
        optional: flags(PMV_KEYS),
        // Reversed: the level runs 1-10 and reads the scale from the top (0 is not valid).
        reversed: flags(PMV_KEYS),
        ...Object.fromEntries(PMV_KEYS.map(k => [k, int(0, { min: 0, max: PMV_MAX })]))
      }),
      // One progression per attribute. For Linear, `offset` is the per-level amount.
      progression: new SchemaField({
        type: choice(PROGRESSIONS, "none"),
        offset: int(0, { min: 0 }),
        description: text()
      }),
      reductions: flaw(),
      restrictions: flaw({ negative: true }),
      // Which option builder this attribute uses (Special Attack, Combat Techniques, Special Movement).
      builder: choice(Object.keys(ATTRIBUTE_BUILDERS), "none"),
      // Chosen Combat Techniques, Special Attack abilities/disabilities and Special Movement types.
      options: new ArrayField(new SchemaField({
        group: choice(ATTRIBUTE_OPTION_GROUPS, "saAbility"),
        key: text(),
        level: int(1, { min: 0 })
      })),
      // Using the attribute against a target (book p. 71): a Stat check the target resists; Special Attack
      // abilities / disabilities say what it does (Drain Body, No Damage...). Rolled from the Attributes tab.
      attack: new SchemaField({
        enabled: new BooleanField({ required: true, initial: false }),
        stat: choice(["linked", "body", "mind", "soul"], "linked"),
        resistStat: choice(["soul", "body", "mind"], "soul"),
        damage: int(0, { min: 0 }),
        options: new ArrayField(new SchemaField({
          group: choice(["saAbility", "saDisability"], "saAbility"),
          key: text(),
          hasValue: new BooleanField({ required: true, initial: false }),
          max: int(1, { min: 1 }),
          level: int(1, { min: 1 })
        }), { initial: [{ group: "saDisability", key: "noDamage", hasValue: false, max: 1, level: 1 }] })
      }),
      // What the attribute changes on its character (Phase 7). Scale "level": amount × level
      // (Enhanced Body: body, 1). Scale "progression": progression value × amount (Speed: speed, 0.2315 = kph ÷ 4.32).
      effects: effectsField(),
      // Features carried as effects; false until an older attribute has been converted.
      featuresMigrated: new BooleanField({ required: true, initial: false }),
      // A buff: false while a stronger copy of the same buff counts instead.
      buffActive: new BooleanField({ required: true, initial: true }),
      // Gadgets (with the "Gadgets allowance" Feature): which version.
      gadgetVersion: choice(Object.keys(GADGET_VERSIONS), "full"),
      // Nested attributes (phase 8). An Item of Power holds full attributes inside itself (option A),
      // bought from a pool of pointsPerLevel × level; its own costPerLevel is what the character pays.
      nesting: choice(Object.keys(NESTING_KINDS), "none"),
      pointsPerLevel: int(0, { min: 0 }),
      contents: new ArrayField(new ObjectField()),         // attribute data: { _id, name, type, img, system }
      banned: new ArrayField(new StringField({ required: true, blank: false })),   // attribute names it can't hold
      // Full-powered Alternate Form (8b): contents apply only while transformed; optional images while transformed.
      transformed: new BooleanField({ required: true, initial: false }),
      formToken: text(),
      formPortrait: text(),
      // Linked characters (8c): the character made for a partial-powered Alternate Form, Servant or lackeys.
      linkedActor: text(),
      // Agents only: extra Character Points spent; each 2 gives every Agent +X (game die) CP.
      extraPoints: int(0, { min: 0 }),
      // Power Flux / Damage Conversion (8d): the character's own attributes raised for a while, paid from the pool.
      boosts: new ArrayField(new SchemaField({
        target: text(),                                   // the boosted attribute's item id
        levels: int(0, { min: 0 }),
        ...Object.fromEntries(PMV_KEYS.map(k => [k, int(0, { min: 0 })]))
      })),
      // Alternate Form only: the cosmetic "Level 0" option (2 points, book p. 11); ignored once it has a level.
      cosmetic: new BooleanField({ required: true, initial: false }),
      // Grow / Mass Increase (grants that scale with level): the level in use, 0 (not in use) up to the level.
      inUse: int(0, { min: 0 }),
      // Damage Conversion only, before v0.0.176: damage received this fight (now added to convertedPoints as points).
      damageTaken: int(0, { min: 0 }),
      // What fuels it: damage received (the book), or something else (a siphoned Stat...), when
      // the player enters the points themselves.
      // Any damage (fed automatically), a specific damage (a button on each hit card), a Drain from one of the
      // character's Special Attacks, or something else; the last two take the points as entered.
      conversionSource: choice(["damage", "specific", "dealt", "dealtSpecific", "drain", "uses", "other"], "damage"),
      conversionDamage: text(),        // specific (taken or dealt): what kind (fire, cold...)
      // Damage types it takes: Damage Absorption (blank: any), Damage Conversion's specific damage.
      damageTypes: new ArrayField(new StringField({ required: true, blank: false })),
      conversionDrain: text(),         // drain: body / mind / soul / energy
      conversionUses: text(),          // uses: the attribute (item id) whose uses fuel it
      convertedPoints: int(0, { min: 0 }),
      // Auto-spend: in priority order, a share of the free points into an attribute's levels or one PMV.
      autoSpend: new ArrayField(new SchemaField({ target: text(), what: text(), percent: int(0, { min: 0, max: 100 }) })),
      // Unknown Superhuman Power (book): the Character Points the player puts in; the whole
      // group revealed (an ordinary container from then on, still marked as one). Each attribute inside has its own
      // `revealed` (in its stored system data).
      investedPoints: int(0, { min: 0 }),
      unknownRevealed: new BooleanField({ required: true, initial: false }),
      revealed: new BooleanField({ required: true, initial: false }),
      // Pushing Attributes (optional, p. 72): Character Points put toward the next level.
      pushed: int(0, { min: 0 }),
      // Heightened Senses (p. 22): one row per pick { kind, name, level }: a sense (level 2 = taken twice), a
      // Sixth Sense category it enhances (name), or a technique (name). Sixth Sense (p. 31): one row per
      // category it detects { kind: "category", name }.
      senses: new ArrayField(new SchemaField({
        kind: choice(["sight", "hearing", "smell", "taste", "touch", "sixth", "technique", "category"], "sight"),
        name: text(),
        level: int(1, { min: 1, max: 2 })
      })),
      // Force Field only (book p. 19): switched up or down, and levels lost to attacks that got through.
      // projected: not skin-tight, so it also covers a vehicle its character drives.
      forceField: new SchemaField({ up: new BooleanField({ required: true, initial: true }), lost: int(0, { min: 0 }),
        projected: new BooleanField({ required: true, initial: false }) }),
      // An attribute that costs Energy over time: switched on for this round (the round-start
      // window). While the world uses Energy, its effects only count while on. Force Fields use Up instead.
      energyActive: new BooleanField({ required: true, initial: false }),
      // Insubstantial (p. 24): switched on (the row's switch or the round-start window).
      insubstantialOn: new BooleanField({ required: true, initial: false }),
      // Shared costs (link.mjs): the user's Stat, the target's, a bonus formula, a Power Usage line (its id).
      link: new SchemaField({ userStat: text("soul"), resistStat: text("soul"), bonus: text(), powerUsageLine: text() }),
      // Switched off by hand on the Attributes tab: still bought, but counts for nothing (it and its contents).
      switchedOff: new BooleanField({ required: true, initial: false }),
      // Special Defence (p. 36): what each pick resists (a name, e.g. Flare) and its slots (1: +3, 2: +6 to the check).
      specialDefences: new ArrayField(new SchemaField({ name: text(), slots: int(1, { min: 1, max: 2 }) })),
      // Uses left / uses per period (Limited Use, Divine Relationship re-rolls). Shown on the character when max > 0; not automated.
      uses: new SchemaField({ value: int(0, { min: 0 }), max: int(0, { min: 0 }) })
    };
  }

  /** v0.0.32 stored effects as { target, perLevel }. */
  static migrateData(source) {
    // v0.0.38-v0.0.41 had Alternate Form's partial / full the wrong way round (book p. 11):
    // the attributes-added kind was "altFormPartial" and the new-body kind "altFormFull".
    const RENAMED = { altFormPartial: "formFullPowered", altFormFull: "formPartialPowered" };
    const rename = sys => {
      if (!sys) return;
      if (RENAMED[sys.nesting]) sys.nesting = RENAMED[sys.nesting];
      for (const entry of sys.contents ?? []) rename(entry?.system);
    };
    rename(source);
    // Before v0.0.43 every attribute showed every option group; pick the builder from what it uses.
    if (source.builder === undefined && Array.isArray(source.options) && source.options.length) {
      const g = source.options[0]?.group;
      source.builder = g === "saAbility" || g === "saDisability" ? "specialAttack" : g === "combatTechnique" ? "combatTechnique" : g === "specialMovement" ? "specialMovement" : g === "naturalWeapon" ? "naturalWeapons" : "none";
    }
    // Renamed Combat Techniques (book spelling)
    for (const o of source.options ?? []) {
      if (o?.key === "judgeOpponents") o.key = "judgeOpponent";
      if (o?.key === "portableArmory") o.key = "portableArmoury";
    }
    for (const e of source.effects ?? []) {
      if (e && "perLevel" in e && !("amount" in e)) { e.amount = e.perLevel; e.scale ??= "level"; delete e.perLevel; }
    }
    return super.migrateData(source);
  }

  /**
   * A Force Field knocked to 0 levels switches itself off to regenerate (book p. 19).
   * Becoming Power Flux fills in the book's +5 Flux Points a level and its banned list, when blank.
   */
  async _preUpdate(changes, options, user) {
    if ((await super._preUpdate?.(changes, options, user)) === false) return false;
    if (changes.system?.nesting === "dynamicPowers" && this.nesting !== "dynamicPowers" && !this.banned?.length && changes.system.banned === undefined) {
      changes.system.banned = [...DYNAMIC_POWERS_BANNED];
    }
    if (changes.system?.nesting === "damageConversion" && this.nesting !== "damageConversion" && !this.banned?.length && changes.system.banned === undefined) {
      changes.system.banned = [...DAMAGE_CONVERSION_BANNED];
    }
    if (changes.system?.nesting === "powerFlux" && this.nesting !== "powerFlux") {
      if (!this.pointsPerLevel && changes.system.pointsPerLevel === undefined) changes.system.pointsPerLevel = 5;
      if (!this.banned?.length && changes.system.banned === undefined) changes.system.banned = [...POWER_FLUX_BANNED];
    }
    // Pushed points (p. 72): at the cost of a level (cost per level less reductions), they become a level.
    if (changes.system?.pushed !== undefined) {
      const per = Number(changes.system.costPerLevel ?? this.costPerLevel) - Number(changes.system.reductions?.points ?? this.reductions?.points ?? 0);
      let pushed = Math.max(0, Number(changes.system.pushed) || 0), level = Number(changes.system.level ?? this.level) || 0;
      const max = maxLevelOf({ maxLevel: "maxLevel" in changes.system ? changes.system.maxLevel : this.maxLevel });
      if (per > 0) while (pushed >= per && level < max) { pushed -= per; level += 1; }
      changes.system.pushed = pushed;
      if (level !== (Number(changes.system.level ?? this.level) || 0)) changes.system.level = level;
    }
    // No higher than a maximum level the GM set; pushed points wait there.
    if (changes.system?.level !== undefined) {
      const max = maxLevelOf({ maxLevel: "maxLevel" in changes.system ? changes.system.maxLevel : this.maxLevel });
      if (Number(changes.system.level) > max) changes.system.level = max;
    }
    const field = changes.system?.forceField;
    if (field?.lost === undefined) return;
    const level = changes.system?.level ?? this.level;
    if (Number(field.lost) >= Number(level)) field.up = false;
  }

  /** Calculated values: point total, PMV meanings, progression value, Special Attack and Combat Technique totals. */
  prepareDerivedData() {
    const cost = attributeCost(this);
    this.pmvSpent = cost.pmvSpent;
    this.levelSpent = cost.levelSpent;
    // Pushed points (optional rule, p. 72) count against the character's points while the rule is on.
    let pushingOn = false;
    try { pushingOn = globalThis.game?.settings?.get?.("tristat-dx", "pushingAttributes") === true; } catch { pushingOn = false; }
    this.pushedSpent = pushingOn ? Math.max(0, Number(this.pushed) || 0) : 0;
    this.total = cost.total + this.pushedSpent;
    this.cosmeticCost = cost.cosmetic;   // 2 for a cosmetic level-0 Alternate Form, else 0
    this.pmvText = pmvDescriptions(this);
    this.progressionValue = progressionValue(this.progression.type, this.level, this.progression.offset);
    this.progressionText = progressionDisplay(this.progression.type, this.level, this.progression.offset);   // "(out of range)" off a chart
    this.specialAttack = specialAttack(this);
    this.combatTechniques = combatTechniques(this);
    this.specialMovement = specialMovement(this);
    this.naturalWeapons = naturalWeapons(this);
    if (isContainer(this)) {
      this.nested = containerEntries(this);
      this.pool = containerPoolFor(this, this.nested);
      this.contentsApply = contentsApply(this);
      this.inUseLevel = inUseLevel(this);
    } else {
      this.nested = [];
      this.pool = null;
      this.contentsApply = false;
    }
    // Power Flux / Damage Conversion: the pool also pays for boosts to the character's attributes.
    if (hasBoosts(this)) {
      // Inside a container (a temporary item): the character the container is on.
      let holder = this.parent;
      while (holder && !holder.actor && holder.tristatContainer) holder = holder.tristatContainer;
      const items = holder?.actor?.items;
      this.pool = boostPool(this, key => attributeByKey(items, key));
    }
    // Re-rolls per session (Divine Relationship): the uses per session come from the effect.
    if ((this.effects ?? []).some(e => e?.target === "rerolls")) {
      this.uses.max = Math.max(0, Math.trunc(ownEffectTotal({ name: this.parent?.name, system: this }, "rerolls")));
    } else {
      // Uses per day or per session as an effect.
      const t = ["usesPerDay", "usesMax"].find(k => (this.effects ?? []).some(e => e?.target === k));
      if (t) this.uses.max = Math.max(0, Math.trunc(ownEffectTotal({ name: this.parent?.name, system: this }, t)));
    }
    // Linked kinds: the budget the linked character gets from this attribute.
    this.budget = isLinked(this) ? linkedBudget(this, Number(globalThis.game?.settings?.get("tristat-dx", "dieSize") ?? 8)) : null;
  }
}

/** Defect. */
export class DefectData extends TriStatItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      baseName: text(),                  // rulebook defect, e.g. "Phobia"
      points: int(0, { min: 0 }),        // rank / BP
      // The book's Bonus Point values with what each means; the sheet lists them with "Other".
      pointOptions: new ArrayField(new SchemaField({ points: int(0, { min: 0 }), label: text() })),
      pointsOther: new BooleanField({ required: true, initial: false }),
      notes: text(),
      // "Linked to Attribute" defects (Burns Energy, Limited Use, Activation Time...): the attribute's item id.
      attribute: text(),
      // Burns Energy only: the attribute is used over time, so it costs the per-time amount
      // while on (asked each round), not the per-use amount.
      sustained: new BooleanField({ required: true, initial: false }),
      // Features carried as effects: "Limits an attribute" shows the attribute choice.
      featuresMigrated: new BooleanField({ required: true, initial: false }),
      // Achilles Heel: the attack forms (damage types) that do double damage.
      damageTypes: new ArrayField(new StringField({ required: true, blank: false })),
      // Vulnerability: exposed to it now (attribute levels drop while on).
      exposed: new BooleanField({ required: true, initial: false }),
      // Sensory Impairment: each sense "", "diminished" or "lost".
      senseImpairments: new SchemaField(Object.fromEntries(["sight", "hearing", "smell", "taste", "touch"].map(k =>
        [k, new StringField({ required: true, blank: true, initial: "", choices: ["", "diminished", "lost"] })]))),
      // Physical Impairment: picks (a hand or arm, impaired movement as a running speed %, a note).
      impairments: new ArrayField(new SchemaField({
        kind: new StringField({ required: true, blank: false, initial: "hand", choices: ["hand", "movement", "other"] }),
        amount: int(1, { min: 0 }),
        text: text()
      })),
      // Bane: how it reaches the character and how rare it is (the damage multipliers).
      bane: new SchemaField({
        contact: new StringField({ required: true, blank: false, initial: "touch", choices: ["touch", "near", "ingested"] }),
        rarity: int(1, { min: 1, max: 4 })
      }),
      // Triggered conditions (Phobia, Blind Fury...): the GM's check, penalty and duration. A blank modifier is −2 per BP.
      trigger: new SchemaField({
        stat: new StringField({ required: true, blank: false, initial: "soul", choices: ["body", "mind", "soul"] }),
        mod: new NumberField({ required: false, nullable: true, integer: true, initial: null }),
        penalty: int(0, { max: 0 }),
        duration: new StringField({ required: true, blank: false, initial: "scene", choices: ["rounds", "scene", "rest", "session", "manual"] }),
        rounds: int(1, { min: 1 })
      }),
      // Backlash: the agreed effects when it hits (Health damage, a Stat drop for a while, Energy lost, a note).
      backlash: new ArrayField(new SchemaField({
        kind: new StringField({ required: true, blank: false, initial: "damage", choices: ["damage", "stat", "energy", "note"] }),
        amount: int(0, { min: 0 }),
        stat: new StringField({ required: true, blank: false, initial: "body", choices: ["body", "mind", "soul"] }),
        duration: new StringField({ required: true, blank: false, initial: "scene", choices: ["rounds", "scene", "rest", "session", "manual"] }),
        rounds: int(1, { min: 1 }),
        text: text()
      })),
      // What the defect changes on the character, scaled by its points (Not So Tough: health −10 per BP).
      effects: effectsField()
    };
  }
}

/** Weapon (CSB Weapons table). Rolled with the chosen attack skill; attack damage = ACV + damage. */
export class WeaponData extends TriStatItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      // Attack skill used to roll: "combat.<key>" or "custom.<custom skill id>"; blank = not set.
      skill: text(),
      damage: int(0),                    // attack damage = ACV + this
      armor: int(0, { min: 0 }),
      hp: hpField(),
      shots: int(0, { min: 0 }),         // attacks left with Limited Shots; the most is set by the disability
      // The character's Massive Damage attributes this weapon counts (ids, or "itemId/entry" inside a container).
      massiveDamage: new ArrayField(new StringField({ required: true, blank: false })),
      // What kind of damage it does (fire, silver...), read on Apply hit.
      damageTypes: new ArrayField(new StringField({ required: true, blank: false })),
      blockDamage: blockDamageField(),
      // The character's Item of Power this weapon is (an attribute id): +5 Armour per level against breaking (p. 83).
      itemOfPower: text(),
      // Linked (Attack) (p. 34): the master attack it follows (a weapon id, or "combat.unarmedAttack"); blank = none.
      follows: text(),
      // Incapacitating (p. 35): the Stat its target checks with, set when the attack is designed.
      incapacitateStat: choice(["body", "mind", "soul"], "body"),
      // Flare (p. 33): the sense it overloads, and for Sixth Sense the category.
      flareSense: choice(["sight", "hearing", "smell", "taste", "touch", "sixth"], "sight"),
      flareSixth: text(),
      // Special Attack abilities and disabilities from the book. Set on the weapon (GM); they don't change damage.
      // Copied from the Special Attack Option when it's dropped on: hasValue / max say whether
      // `level` (the intensity, 1 to max) applies.
      options: new ArrayField(new SchemaField({
        group: choice(["saAbility", "saDisability"], "saAbility"),
        key: text(),
        hasValue: new BooleanField({ required: true, initial: false }),
        max: int(1, { min: 1 }),
        level: int(1, { min: 1 })
      })),
      // What it changes on the character carrying it, flat amounts.
      gadget: gadgetField(),          // as a Gadget
      effects: effectsField()
    };
  }

  static migrateData(source) {
    migrateHp(source);
    return super.migrateData(source);
  }

  /** Most shots before reloading, from the Limited Shots disability (0 = no limit). */
  prepareDerivedData() {
    this.shotsMax = limitedShots(this.options);
  }
}

/**
 * Gear (CSB General Items and Cyberware tables). The player sorts gear into groups
 * they name on the character (`system.gearGroups`); `group` holds that group's id.
 */
export class GearData extends TriStatItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      group: text(),                     // id of a gear group on the owning character; blank = ungrouped
      cost: text(),                      // free text, e.g. "50 gp"; no rule uses it
      carried: new BooleanField({ required: true, initial: false }),   // on the character: listed on the Weapons tab
      hp: hpField(),
      // Can be used to Block like a shield (set on the item sheet only); its Armour for that.
      canBlock: new BooleanField({ required: true, initial: false }),
      blockArmour: int(0, { min: 0 }),
      blockDamage: blockDamageField(),
      // What it changes on the character carrying it, flat amounts.
      gadget: gadgetField(),          // as a Gadget
      effects: effectsField(),
      // Usable on someone (with the "Can be used on someone" Feature): its check value (0 = it just
      // works, otherwise rolled against like a Stat, so it can always critically fail), how many are left (a consumable
      // counts down), the attributes it grants for a while, and how long they last.
      useCheck: int(0, { min: 0 }),
      quantity: int(1, { min: 0 }),
      consumable: new BooleanField({ required: true, initial: true }),
      grants: new ArrayField(new ObjectField()),
      grantDuration: new SchemaField({ kind: choice(Object.keys(BUFF_DURATIONS), "rounds"), rounds: int(10, { min: 1 }) }),
      // Special Attacks it applies to whoever takes it: they land automatically, at full damage.
      useAttacks: new ArrayField(new ObjectField()),
      // What it restores at once (on the panel, like later stages): Health, Energy, drained points.
      useHeal: int(0, { min: 0 }), useEnergy: int(0, { min: 0 }), useRestoreDrain: int(0, { min: 0 }),
      // Later stages (a combat stim's backlash): each runs after some rounds, or when the stage
      // before wears off, with its own restores, granted attributes (and how long) and Special Attacks.
      laterStages: new ArrayField(new SchemaField({
        when: choice(["onEnd", "afterRounds"], "onEnd"), rounds: int(10, { min: 1 }),
        heal: int(0, { min: 0 }), energy: int(0, { min: 0 }), restoreDrain: int(0, { min: 0 }),
        grants: new ArrayField(new ObjectField()), attacks: new ArrayField(new ObjectField()),
        grantDuration: new SchemaField({ kind: choice(Object.keys(BUFF_DURATIONS), "rounds"), rounds: int(10, { min: 1 }) })
      }))
    };
  }
}

/**
 * Body armour or a shield (book p. 81). Worn armour adds its value to the character's Armour;
 * a shield's value stops damage on a Block Defence (p. 67) and isn't added.
 */
export class ArmorData extends TriStatItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      kind: choice(Object.keys(ARMOR_KINDS), "armour"),
      value: int(0, { min: 0 }),
      penalty: text(),                   // e.g. "−2 on Body-related checks"; not applied automatically
      equipped: new BooleanField({ required: true, initial: false }),
      hp: hpField(),
      blockDamage: blockDamageField(),
      // What it changes on the character wearing it (while worn), flat amounts.
      gadget: gadgetField(),          // as a Gadget
      effects: effectsField()
    };
  }
}

/**
 * Special Attack Option: one ability or disability from the book's Special Attack lists.
 * Lives in a compendium; dragging it onto a weapon adds it to the weapon's options.
 */
export class AttackOptionData extends TriStatItemData {
  static defineSchema() {
    return {
      ...super.defineSchema(),
      group: choice(["saAbility", "saDisability"], "saAbility"),
      key: text(),                       // key in SA_ABILITIES / SA_DISABILITIES
      // Whether this option has a value (its intensity), and the highest that value can go.
      hasValue: new BooleanField({ required: true, initial: false }),
      max: int(1, { min: 1 })
    };
  }
}

