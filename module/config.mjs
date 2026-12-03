/**
 * Tri-Stat configuration: fixed rules data that is not stored on actors.
 *
 * Every entry records the key it had in the Custom System Builder (CSB) template
 * under `csb`, for reference when re-entering characters. Nothing reads those keys
 * at runtime.
 */

/**
 * Game dice (Tri-Stat dX). The GM picks one die size per world; checks roll two of
 * that die. The die sets the highest a stat or skill rank can go.
 */
export const DIE_SIZES = {
  // talent: Talent Threshold (Table 2-4, GM approval above it). power / characterPoints: Table 2-1;
  // skillPoints: Table 4-1. variableCosts: Table 2-2, the highest Stat value at each cost 1-5 (optional rule).
  4: { label: "2d4", statMax: 8, skillMax: 2, talent: 6, power: "Subhuman", characterPoints: "25-50", skillPoints: 10, variableCosts: [1, 3, 5, 7, 8] },
  6: { label: "2d6", statMax: 12, skillMax: 3, talent: 8, power: "Human", characterPoints: "50-75", skillPoints: 20, variableCosts: [1, 4, 7, 10, 12] },
  8: { label: "2d8", statMax: 16, skillMax: 4, talent: 10, power: "Posthuman", characterPoints: "75-125", skillPoints: 30, variableCosts: [2, 6, 10, 14, 16] },
  10: { label: "2d10", statMax: 20, skillMax: 5, talent: 12, power: "Superhuman", characterPoints: "125-200", skillPoints: 40, variableCosts: [3, 6, 11, 15, 18] },    // stats: twice the game die (book p. 7)
  12: { label: "2d12", statMax: 24, skillMax: 6, talent: 14, power: "Inhuman", characterPoints: "200-300", skillPoints: 50, variableCosts: [3, 8, 13, 17, 20] },
  20: { label: "2d20", statMax: 40, skillMax: 10, talent: 18, power: "Godlike", characterPoints: "300+", skillPoints: 60, variableCosts: [5, 11, 18, 30, 40] }
};
export const DEFAULT_DIE = 8;

/**
 * Table 7-1 (p. 60): Check Value modifiers by how hard the action is, per game die
 * (columns d4, d6, d8, d10, d12, d20).
 */
export const DIFFICULTY = {
  guaranteed: { label: "Practically guaranteed", mods: [4, 6, 8, 10, 12, 20] },
  extremelyEasy: { label: "Extremely easy", mods: [3, 4, 6, 7, 9, 15] },
  easy: { label: "Easy", mods: [2, 2, 4, 4, 6, 10] },
  belowAverage: { label: "Below average", mods: [1, 1, 2, 2, 3, 5] },
  average: { label: "Average", mods: [0, 0, 0, 0, 0, 0] },
  aboveAverage: { label: "Above average", mods: [-1, -1, -2, -2, -3, -5] },
  difficult: { label: "Difficult", mods: [-2, -2, -4, -4, -6, -10] },
  extremelyDifficult: { label: "Extremely difficult", mods: [-3, -4, -6, -7, -9, -15] },
  impossible: { label: "Practically impossible", mods: [-4, -6, -8, -10, -12, -20] }
};
export const DIFFICULTY_DICE = [4, 6, 8, 10, 12, 20];

/** Initiative: two game dice + ACV + initiative mod and bonuses (book p. 61, replacing 1d20). */
/** The combat tracker's formula; @ values come from the character's system data. */
export const INITIATIVE_FORMULA = "2d@die + @acv + @initiative + @manoeuvre";   // @die = game die; @initiative = initiative mod + attribute effects; @manoeuvre = driven vehicle's MB (p. 78)

/**
 * What an attribute's effects can change (Phase 7). Each effect is "target + amount per level"
 * and is stored on the attribute item, so new ones need no code. Stat targets add to the
 * stat's total (an augmented stat), never to its base Value or its point cost.
 */
export const EFFECT_TARGETS = {
  body: "Body", mind: "Mind", soul: "Soul",
  // Set a Stat's value, or a Skill's or attribute's level (the highest set counts); add to a Skill's or attribute's
  // level (negatives allowed, never below 0). Which Skill or attribute: the effect's key.
  bodySet: "Set Body (its value)", mindSet: "Set Mind (its value)", soulSet: "Set Soul (its value)",
  skillAdd: "Add to a Skill's level", skillSet: "Set a Skill's level",
  skillCheck: "A Skill's checks (not its level)",   // Unappealing: Seduction −2 per BP (p. 56)
  size: "Size (which chart: Grow, Shrink, Mass Increase, Awkward Size, Diminutive)",   // height, mass, speed, lifting
  attributeAdd: "Add to an attribute's level", attributeSet: "Set an attribute's level",
  acv: "ACV", dcv: "DCV", health: "Health", shock: "Shock", initiative: "Initiative",
  speed: "Speed (added to Body total for movement)",
  speedLevel: "Speed levels (top running speed in kph from the chart)",
  flight: "Flight levels (flying top speed in kph from the chart)",
  flightSpeed: "Flying top speed (kph, added to Flight's)",
  waterSpeed: "Water Speed levels (top speed in water, kph, from the chart)",
  jumping: "Jumping levels (multiple of normal jumps, from the chart)",
  teleport: "Teleport levels (distance from the chart)",
  extraArms: "Extra Arms levels (extra arms from the chart)",
  superstrength: "Superstrength levels (mass lifted, from the chart)",
  telekinesis: "Telekinesis levels (mass moved, from the chart)",
  energy: "Energy Points",                       // Energy Bonus: +20 per level (p. 18)
  armour: "Armour",                              // Armour attribute: 10 per level, Shield 20 (p. 13)
  attacks: "Extra attacks per round",            // Extra Attacks: +1 per level (p. 19)
  defences: "Extra defences before the penalty",  // Extra Defences: +1 per level (p. 19)
  muscleDamage: "Muscle-Powered damage",         // Superstrength +10, Grow +5, Shrink −2.5 per level (pp. 21, 31, 37)
  incomingDamage: "Damage taken from attacks",   // Shrink: enemies' damage +2.5 per level (p. 31)
  attackersAll: "Attackers' checks (all attacks)",       // Grow: opponents +1 per level to hit (p. 21)
  attackersRanged: "Attackers' checks (ranged attacks)",  // Shrink: enemies' ranged attacks −1 per level (p. 31)
  skillPoints: "Skill Points",                   // Unskilled: −10 per BP (p. 57)
  // Check penalties / bonuses (armour weight, p. 81): stat checks and skills using that stat.
  bodyChecks: "Body-related checks",
  mindChecks: "Mind-related checks",
  soulChecks: "Soul-related checks",
  combatChecks: "Combat checks (attacks and defences)",
  // Vehicle customisations (Table 9-4), on the vehicle they're fitted to.
  vehicleSpeed: "Vehicle: top speed (kph)",
  vehicleArmour: "Vehicle: Armour",
  vehicleInitiative: "Vehicle: Initiative",
  // A gadget attached to a weapon, armour or gear (a sight on a rifle): changes the item it's attached to.
  itemAttack: "Attached: attack checks with the item it's on",
  itemDamage: "Attached: damage of the item it's on",
  itemArmour: "Attached: Armour of the item it's on",
  // Energy Points the attribute costs: per use, or over time while it's on. Only while
  // the world uses Energy. Not added to anything.
  energyCost: "Energy cost",
  // Mind combat (book p. 71). "Enables mind combat": the attribute can be used for it; its
  // amount is the attribute level needed (0 = any; Telepathy 8). Mind Shield (p. 26): defence and Mind Armour.
  mindCombat: "Enables mind combat (amount: level needed, 0 = any)",
  healTransfer: "Healing others costs the healer Health (amount: share of what's healed, 1 = all)",
  mindDefence: "Mind combat defence",
  mindArmour: "Mind Armour",
  // Behaviour that used to hang on an attribute's name ("anything behaviourally scripted
  // goes in the Effects tab"). Summed like the others:
  regenPerRound: "Health regained each round",          // Regeneration: 5 per level (p. 30)
  noticeBonus: "Notice checks",                         // Heightened Awareness: +2 per level (p. 22)
  knockbackResist: "Knockback resisted (metres)",       // Immovable: 20 per level
  // Per attribute, not summed:
  healPerDay: "Heals others: Health per target a day",  // Healing: 20 per level (p. 21); adds the Heal button
  massiveDamage: "Massive Damage (on the weapons that count it)",   // its progression
  combination: "Combination Attack level",              // p. 15
  rerolls: "Re-rolls per session",                      // Divine Relationship: 1 a level (its progression); the Re-roll button
  // Restrictions: what using the attribute costs or needs. Not added to anything.
  useHealthCost: "Restriction: using it costs Health (per use)",
  durationRounds: "Restriction: lasts this many rounds once switched on or used",
  useCheck: "Restriction: needs a Stat check when used (amount: the check's modifier)",
  useInitiative: "Restriction: initiative penalty in a round it's used",
  // Fields and tabs an attribute or defect needs: present only with the effect.
  feature: "Feature (turns on fields and tabs)",
  usesMax: "Uses per session",                          // the uses box on the character; Session reset fills it
  usesPerDay: "Uses per day",                           // the same, filled by a day's rest too
  // Transfer (book p. 40): the Restriction "Character loses Attribute while it is transferred".
  transferLoses: "Restriction: loses an attribute while it's transferred",   // now a Feature; converted, not offered
  // Gear that can be used on someone (its own effect, not a one-entry Feature list).
  usable: "Can be used on someone (potion, stim, scroll...)",
  // Gadgets: equipment counted against the Gadgets attribute (minor / major, slots, attached gadgets).
  gadget: "Gadget (counted against the Gadgets attribute)",
  vehicleGadget: "Vehicle gadget (its attached gadgets are installed on its vehicle)",
  vehicle: "Vehicle, not a gadget (links a vehicle sheet; gadgets attached to it still count and are installed)",
  // Older usable-item effects, converted to the panel's fields; not offered for new rows.
  onUseHeal: "When used: heals the target (Health)",
  onUseEnergy: "When used: restores the target's Energy",
  onUseDrain: "When used: restores drained Stat points (each Stat)"
};

/**
 * Features: what a "Feature" effect turns on. Fields and tabs not needed by an attribute or defect
 * stay hidden until one of these is on its Effects tab. `builder` / `nesting`: the attribute's option builder or what
 * it holds (one of each at most). `for`: which item type can have it.
 */
export const FEATURES = {
  specialAttack: { label: "Special Attack builder", builder: "specialAttack", for: "attribute" },
  combatTechnique: { label: "Combat Techniques", builder: "combatTechnique", for: "attribute" },
  specialMovement: { label: "Special Movement", builder: "specialMovement", for: "attribute" },
  naturalWeapons: { label: "Natural Weapons", builder: "naturalWeapons", for: "attribute" },
  itemOfPower: { label: "Holds attributes: Item of Power", nesting: "itemOfPower", for: "attribute" },
  formFullPowered: { label: "Holds attributes: Alternate Form (full-powered)", nesting: "formFullPowered", for: "attribute" },
  formPartialPowered: { label: "Linked character: Alternate Form (partial-powered)", nesting: "formPartialPowered", for: "attribute" },
  servant: { label: "Linked character: Servant", nesting: "servant", for: "attribute" },
  agents: { label: "Linked characters: Agents", nesting: "agents", for: "attribute" },
  henchmen: { label: "Linked characters: Henchmen", nesting: "henchmen", for: "attribute" },
  duplicate: { label: "Linked character: Duplicate", nesting: "duplicate", for: "attribute" },
  powerFlux: { label: "Power Flux", nesting: "powerFlux", for: "attribute" },
  damageConversion: { label: "Damage Conversion", nesting: "damageConversion", for: "attribute" },
  grantsScaled: { label: "Size: works at the level in use (Grow, Shrink, Mass Increase)", nesting: "grantsScaled", for: "attribute" },
  dynamicPowers: { label: "Dynamic Powers (level pool)", nesting: "dynamicPowers", for: "attribute" },
  unknownPower: { label: "Unknown Superhuman Power", nesting: "unknownPower", for: "attribute" },
  heightenedSenses: { label: "Sense picks (Heightened Senses)", for: "attribute" },
  sixthSense: { label: "Sense categories (Sixth Sense)", for: "attribute" },
  forceField: { label: "Force Field", for: "attribute" },
  transfer: { label: "Transfer (gives attributes to someone)", for: "attribute" },
  mimic: { label: "Mimic Powers (copies a target's attributes, Skills, Stats)", for: "attribute" },
  nullify: { label: "Nullify (switches a target's attributes off)", for: "attribute" },
  sensoryBlock: { label: "Sensory Block (blocks senses in an area)", for: "attribute" },
  insubstantial: { label: "Insubstantial (a switch; attacks of less dense matter pass through)", for: "attribute" },
  damageAbsorption: { label: "Damage Absorption (turns damage into Health)", for: "attribute" },
  specialDefence: { label: "Special Defence (bonus against chosen effects)", for: "attribute" },
  sharedCosts: { label: "Shared costs (links to a target; Energy and Health costs split)", for: "attribute" },
  transferLoses: { label: "Transfer restriction: loses an attribute while it's transferred", for: "attribute" },
  buff: { label: "Temporary attributes (a buff someone received)", nesting: "buff", for: "attribute" },
  mecha: { label: "Own a Big Mecha: holds the mecha's attributes and defects (half cost)", nesting: "mecha", for: "attribute" },
  gadgets: { label: "Gadgets allowance (counts the character's gadgets)", for: "attribute" },
  wealth: { label: "Wealth (shown with the character's money)", for: "attribute" },
  linkedToAttribute: { label: "Limits an attribute (Linked to Attribute)", for: "defect" },
  achillesHeel: { label: "Achilles Heel (double damage from an attack form)", for: "defect" },
  vulnerability: { label: "Vulnerability (attributes weaken while exposed)", for: "defect" },
  weakPoint: { label: "Weak Point (a called shot on it is a critical hit)", for: "defect" },
  unreliablePower: { label: "Unreliable Power (a Stat check before the attribute works)", for: "defect" },
  backlash: { label: "Backlash (side effects when a check to use the attribute fails)", for: "defect" },
  maximumForce: { label: "Maximum Force (the attribute can't be used at low levels)", for: "defect" },
  permanent: { label: "Permanent (the attribute can't be switched off)", for: "defect" },
  sensoryImpairment: { label: "Sensory Impairment (senses diminished or lost)", for: "defect" },
  physicalImpairment: { label: "Physical Impairment (hands, movement)", for: "defect" },
  confinedMovement: { label: "Confined Movement (the area it can't leave)", for: "defect" },
  bane: { label: "Bane (damage each round while exposed)", for: "defect" },
  triggered: { label: "Triggered condition (a GM-set check, penalty and duration)", for: "defect" },
  involuntaryChange: { label: "Involuntary Change (switches its Alternate Form)", for: "defect" }
};

/**
 * Gadgets' versions (book p. 21). Full: 1 major and 4 minor a level, swapping 1 major for 4 minor or
 * back; the Reduction "Only major or minor Gadgets" (cost 1 a level): major only, 1 a level; minor only, 4 a level.
 */
export const GADGET_VERSIONS = { full: "Full: 1 major and 4 minor a level", major: "Reduced: major only (1 a level)", minor: "Reduced: minor only (4 a level)" };
export const GADGET_COSTS = { full: 2, major: 1, minor: 1 };
export const GADGET_KINDS = { minor: "Minor", major: "Major" };

/** Effect targets kept only so older data still loads; converted when found and never offered. */
export const RETIRED_EFFECTS = ["transferLoses", "onUseHeal", "onUseEnergy", "onUseDrain"];

/**
 * How long a buff lasts, shortest first: each end also ends the shorter ones (Scene over ends
 * round counts and scene buffs; a rest ends those and rest buffs; Session reset ends all but "until removed").
 */
export const BUFF_DURATIONS = { rounds: "Rounds", scene: "Until Scene over", rest: "Until a rest", session: "Until Session reset", manual: "Until removed" };
export const BUFF_RANK = { rounds: 0, scene: 1, rest: 2, session: 3, manual: 9 };

/** Own a Big Mecha, Table 3-7 (book p. 28) top speeds by level; past 10, ×2 a level. */
export const OBM_SPEEDS = [30, 60, 125, 250, 500, 1000, 2000, 4000, 8000, 15000];

/** Book defects marked "Linked to Attribute" (and Limited Use, Ongoing, which works the same way). */
export const LINKED_DEFECTS = ["Activation Time", "Backlash", "Burns Energy", "Concentration", "Dependent", "Detectable",
  "Limited Use, Instantaneous", "Limited Use, Ongoing", "Maximum Force", "One-Way Transformation", "Part of Body", "Permanent", "Unreliable Power"];

/** Effects that are a setting on their attribute rather than an amount added to the character. */
/** Effects an attached gadget gives the item it's attached to (not the character). */
export const ATTACHED_EFFECTS = ["itemAttack", "itemDamage", "itemArmour"];

export const SETTING_EFFECTS = new Set(["bodySet", "mindSet", "soulSet", "skillAdd", "skillSet", "skillCheck", "size", "attributeAdd", "attributeSet", "itemAttack", "itemDamage", "itemArmour", "feature", "usable", "gadget", "vehicleGadget", "vehicle", "usesMax", "usesPerDay", "transferLoses", "onUseHeal", "onUseEnergy", "onUseDrain", "energyCost", "mindCombat", "healTransfer", "healPerDay", "massiveDamage", "combination", "rerolls",
  "useHealthCost", "durationRounds", "useCheck", "useInitiative"]);

/** Insubstantial (p. 24, Table 3-5): what an attack is made of, and the level that passes through it. A body (a punch)
 *  is between wood and concrete: level 6. */
export const INSUBSTANTIAL_MATERIALS = {
  paper: { label: "Paper or cloth", level: 2 }, wood: { label: "Wood", level: 4 }, flesh: { label: "Flesh and bone (a punch, a kick, a bite)", level: 6 },
  earth: { label: "Concrete, earth or stone", level: 6 }, steel: { label: "Iron or steel", level: 8 }, lead: { label: "Lead or gold", level: 10 },
  energy: { label: "Energy", level: 12 }
};

/** Special Attack abilities Damage Absorption doesn't take (p. 16): non-physical or complex attacks. */
export const ABSORPTION_EXCLUDED = ["burning", "drainBody", "drainEnergy", "drainMind", "drainSoul", "flare", "incapacitating", "irritant", "mindOrSoulAttack", "stun", "tangle"];

/** Telekinesis throws (p. 39): damage by the object's mass. The book's first two are ranges (their top is the start,
 *  editable); past a tonne its "etc." goes on at +15 for each ten times the mass. */
export const TK_MASS_BANDS = [
  { kg: 1, label: "Up to 1 kg", damage: 15, range: "5–15" }, { kg: 10, label: "Up to 10 kg", damage: 30, range: "15–30" },
  { kg: 100, label: "Up to 100 kg", damage: 45 }, { kg: 1000, label: "Up to 1 tonne", damage: 60 }, { kg: 1e4, label: "Up to 10 tonnes", damage: 75 },
  { kg: 1e5, label: "Up to 100 tonnes", damage: 90 }, { kg: 1e6, label: "Up to 1,000 tonnes", damage: 105 }, { kg: 1e7, label: "Up to 10,000 tonnes", damage: 120 }
];

/** Suggestions for Special Defence picks (p. 36); any name can be typed. The first five are read by checks. */
export const SPECIAL_DEFENCE_PICKS = ["Flare", "Irritant", "Incapacitating", "Stun", "Drain", "Sleep", "Pain", "Ageing", "Air/Oxygen to Breathe", "Hunger", "One Type of Magic"];

/** Effects that name what they change in their key: a Skill, or an attribute (its rulebook name). */
export const KEYED_EFFECTS = { skillAdd: "skill", skillSet: "skill", skillCheck: "skill", size: "size", attributeAdd: "attribute", attributeSet: "attribute" };

/** What an Energy cost is per (Burns Energy's book rates, p. 51). */
export const ENERGY_COST_PER = { use: "per use", second: "per second", round: "per round", minute: "per minute", hour: "per hour", day: "per day" };

/** Burns Energy (book p. 51), by BP: Energy per use, and per time for an attribute used over time. */
export const BURNS_ENERGY = {
  use: [0, 1, 2, 5, 10, 15, 20, 30, 50, 80, 100],
  sustained: [null, [10, "day"], [1, "hour"], [5, "hour"], [10, "hour"], [1, "minute"], [5, "minute"], [10, "minute"], [5, "round"], [10, "round"], [5, "second"]]
};

/**
 * Combat skills whose attacks are Muscle-Powered (punches, kicks, melee): they add Superstrength
 * and Grow damage (book p. 37). Weapons are Muscle-Powered when they have that ability.
 */
export const MUSCLE_SKILLS = ["unarmedAttack", "meleeAttack"];

/**
 * What an effect scales with. "level": amount × the attribute's level (linear growth).
 * "progression": the attribute's progression value at its level × amount (a unit multiplier,
 * e.g. Speed: kph × 0.2315 = Body points for movement). Results are rounded toward zero.
 */
export const EFFECT_SCALES = { level: "Level", progression: "Progression" };

/**
 * Nested attributes (phase 8): what an attribute holds besides its own effects.
 * Built so far: Item of Power (8a). Alternate Form, Servant, Agents / Henchmen and Power Flux follow.
 */
export const NESTING_KINDS = {
  none: "Nothing", itemOfPower: "Item of Power", formFullPowered: "Alternate Form (full-powered)",
  formPartialPowered: "Alternate Form (partial-powered)", servant: "Servant", agents: "Agents", henchmen: "Henchmen",
  duplicate: "Duplicate",
  powerFlux: "Power Flux", damageConversion: "Damage Conversion",
  grantsScaled: "Size: works at the level in use (Grow, Shrink, Mass Increase)", dynamicPowers: "Dynamic Powers (level pool)",
  unknownPower: "Unknown Superhuman Power",
  buff: "Temporary attributes (a buff)",
  mecha: "Own a Big Mecha (the mecha's attributes and defects)"
};
/** Kinds that hold attributes inside themselves (8a, 8b). */
export const CONTAINER_KINDS = ["itemOfPower", "formFullPowered", "powerFlux", "grantsScaled", "dynamicPowers", "unknownPower", "buff", "mecha"];
/** Unknown Superhuman Power (book): the GM gets the points put in plus 50%, rounded up. */
export const UNKNOWN_POWER_BONUS = 1.5;
/**
 * Containers whose contents come free with the attribute (no pool of points):
 * - grantsScaled (Grow p. 21, Mass Increase p. 25): each granted attribute is at the level in use
 *   (0 up to the attribute's level; 0 = not in use);
 * - dynamicPowers (p. 17): effects worth 2 × its level in attribute levels at once, none above its level,
 *   none with a PMV rank above its own.
 */
export const GRANT_KINDS = ["grantsScaled", "dynamicPowers", "buff"];
/** Attributes Dynamic Powers can't imitate (book p. 17); the GM may add Agents, Henchmen, Organisational Ties, Servant, Wealth. */
export const DYNAMIC_POWERS_BANNED = ["Transfer"];
/**
 * Kinds with a pool that can also raise the character's own attributes for a while ("boosts":
 * extra levels and PMV ranks, paid at normal cost). Power Flux: Flux Points (p. 29).
 * Damage Conversion: 1 Character Point per 20 damage received, per level (p. 16).
 */
export const BOOST_KINDS = ["powerFlux", "damageConversion"];
/** Alternate Form's cosmetic "Level 0" option: a flat cost (book p. 11). */
export const COSMETIC_FORM_COST = 2;

/** Damage Conversion: damage received per Character Point, per level (book p. 16). */
export const DAMAGE_PER_CONVERSION_POINT = 20;
/** Attributes Power Flux can't imitate (book p. 29); filled in when an attribute becomes Power Flux with an empty banned list. */
export const POWER_FLUX_BANNED = ["Transfer", "Dynamic Powers"];
/** Damage Conversion's banned list when it starts blank: Tough isn't raised by it. */
export const DAMAGE_CONVERSION_BANNED = ["Tough"];
/** Kinds that link to a separate character (8c). */
export const LINKED_KINDS = ["formPartialPowered", "servant", "agents", "henchmen", "duplicate"];
/** Duplicate: each level gives the duplicates' template 10 Character Points (book p. 17). */
export const DUPLICATE_POINTS_PER_LEVEL = 10;
/**
 * Budget each lackey's template gets. The number of lackeys follows the
 * Slow progression chart by rank (rank 10 = 500). Skill points are listed, not tracked per lackey.
 */
export const LACKEY_BUDGETS = { agents: { characterPoints: 30, skillPoints: 10 }, henchmen: { characterPoints: 20, skillPoints: 10 } };
/** Servant: each level gives up to (game die) Character Points and this many Skill Points. */
export const SERVANT_SKILL_POINTS_PER_LEVEL = 10;

/** Deepest nesting: the attribute on the character is layer 1; contents can go down to layer 5. */
export const MAX_NESTING_DEPTH = 5;

/** Suffixes on progression chart values ("10 K" = 10,000). */
export const CHART_SUFFIXES = { K: 1e3, M: 1e6, B: 1e9, T: 1e12, Q: 1e15, Quint: 1e18 };

/**
 * Effects of Combat Techniques, which are options inside an attribute rather than items.
 * Per technique level. Matches the notes in OPTION_NOTES.
 */
export const OPTION_EFFECTS = {
  combatTechnique: {
    lightningReflexes: { target: "initiative", perLevel: 5 }
  }
};

/** Highest values across all die sizes: the schema allows up to these, and limits() narrows them per world. */
export const ABSOLUTE_STAT_MAX = Math.max(...Object.values(DIE_SIZES).map(d => d.statMax));
export const ABSOLUTE_SKILL_MAX = Math.max(...Object.values(DIE_SIZES).map(d => d.skillMax));

/** Ways a skill can pick its stat. "choice" = sum of whichever stat boxes are ticked. */
export const STAT_RULES = ["body", "mind", "soul", "average", "choice"];

/** Sheet tabs a custom skill can sit on. */
export const SKILL_TABS = ["body", "mind", "soulVariable"];

/**
 * Build the CSB key record for a skill. Most skills follow the pattern
 * `<prefix>_Rank`, `<prefix>_Extra`, and so on; `overrides` covers the exceptions.
 */
function csbKeys(prefix, choices = [], overrides = {}) {
  const keys = {
    rank: `${prefix}_Rank`,
    cost: `${prefix}_Cost`,
    extra: `${prefix}_Extra`,
    specialties: `${prefix}_Specials`,
    bonus: `${prefix}_Add`
  };
  if (choices.length) {
    keys.choices = Object.fromEntries(choices.map(s => [s, `${prefix}${s}_Add`]));
  }
  // Plain spread (not foundry.utils) so this file also loads in Node for tests.
  return { ...keys, ...overrides };
}

/**
 * Define a non-combat skill.
 * @param {string} label   Display name
 * @param {string} tab     Sheet tab it appears on: "body", "mind" or "soulVariable"
 * @param {string} stat    "body", "mind", "soul", "average" (see SKILL_AVERAGES) or "choice"
 * @param {number} cost    Default Character Points per rank (from the CSB game; the GM can change it per world)
 * @param {string} prefix  CSB key prefix
 * @param {string[]} [choices]  For stat "choice": which stat checkboxes the row has
 * @param {object} [overrides]  CSB keys that don't follow the pattern
 */
function skill(label, tab, stat, cost, prefix, choices = [], overrides = {}) {
  return { label, tab, stat, cost, choices, csb: csbKeys(prefix, choices, overrides) };
}

/**
 * Non-combat skills, in CSB sheet order. Default costs per rank are the book's
 * "Multi-Genre, All Campaigns" column (Table 4-3a, p. 42); the GM can change them.
 */
export const SKILLS = {
  // Body tab
  acrobatics: skill("Acrobatics", "body", "body", 5, "acrobatics", [], { rank: "acrobatic_Rank", specialties: "acrobatic_Specials" }),
  climbing: skill("Climbing", "body", "body", 2, "climbing"),
  powerlifting: skill("Powerlifting", "body", "body", 5, "powerlifting"),
  sleightOfHand: skill("Sleight of Hand", "body", "body", 3, "sleight"),
  swimming: skill("Swimming", "body", "body", 1, "swimming"),

  // Mind tab
  architecture: skill("Architecture", "mind", "mind", 1, "architecture"),
  // Skills taken once per area / Attribute: each line is its own skill (book pp. 42, 48).
  areaKnowledge: { ...skill("Area Knowledge", "mind", "mind", 3, "area"), lines: { label: "Area", placeholder: "e.g. Tokyo", extraCost: null } },
  biologicalSciences: skill("Biological Sciences", "mind", "mind", 3, "biological"),
  computers: skill("Computers", "mind", "mind", 4, "computers"),
  culturalArts: skill("Cultural Arts", "mind", "mind", 2, "cultural"),
  electronics: skill("Electronics", "mind", "mind", 3, "electronics", [], { specialties: "electronic_Specials" }),
  etiquette: skill("Etiquette", "mind", "mind", 2, "etiquette"),
  foreignCulture: skill("Foreign Culture", "mind", "mind", 2, "foreign"),
  forgery: skill("Forgery", "mind", "mind", 2, "forgery"),
  languages: skill("Languages", "mind", "mind", 2, "languages"),
  law: skill("Law", "mind", "mind", 2, "law"),
  management: skill("Management & Administration", "mind", "mind", 2, "admin"),
  militarySciences: skill("Military Sciences", "mind", "mind", 3, "military"),
  navigation: skill("Navigation", "mind", "mind", 3, "navigation"),
  occult: skill("Occult", "mind", "mind", 2, "occult"),
  physicalSciences: skill("Physical Sciences", "mind", "mind", 3, "physical"),
  poisons: skill("Poisons", "mind", "mind", 2, "poisons"),
  policeSciences: skill("Police Sciences", "mind", "mind", 3, "police"),
  socialSciences: skill("Social Sciences", "mind", "mind", 3, "social"),
  urbanTracking: skill("Urban Tracking", "mind", "mind", 4, "urban"),

  // Soul and Variable tab
  animalTraining: skill("Animal Training", "soulVariable", "soul", 1, "animal"),
  artisan: skill("Artisan", "soulVariable", "average", 1, "artisan"),
  boating: skill("Boating", "soulVariable", "average", 2, "boating"),
  burglary: skill("Burglary", "soulVariable", "choice", 3, "burglary", ["body", "mind"]),
  controlledBreathing: skill("Controlled Breathing", "soulVariable", "choice", 1, "controlled", ["body", "soul"]),
  demolitions: skill("Demolitions", "soulVariable", "choice", 3, "demolitions", ["body", "mind"]),
  disguise: skill("Disguise", "soulVariable", "choice", 3, "disguise", ["body", "mind", "soul"]),  // CSB hid the Soul box; its formula (disguisesoul_Add) shows it belongs
  domesticArts: skill("Domestic Arts", "soulVariable", "choice", 2, "domestic", ["mind", "soul"]),
  driving: skill("Driving", "soulVariable", "choice", 3, "driving", ["body", "mind"]),
  gaming: skill("Gaming", "soulVariable", "choice", 1, "gaming", ["body", "mind", "soul"]),
  interrogation: skill("Interrogation", "soulVariable", "choice", 3, "interrogation", ["mind", "soul"]),
  intimidation: skill("Intimidation", "soulVariable", "choice", 3, "intimidation", ["body", "mind", "soul"]),
  mechanics: skill("Mechanics", "soulVariable", "choice", 2, "mechanics", ["body", "mind"]),
  medical: skill("Medical", "soulVariable", "choice", 3, "medical", ["body", "mind"]),
  performingArts: skill("Performing Arts", "soulVariable", "average", 1, "performing"),
  piloting: skill("Piloting", "soulVariable", "average", 2, "piloting", [], { bonus: "piloting" }),
  powerUsage: { ...skill("Power Usage", "soulVariable", "choice", 6, "power", ["body", "mind", "soul"]), noBonus: true,   // no +1 for Specialisations (book p. 49)
    lines: { label: "Attribute", placeholder: "e.g. Telepathy", extraCost: 8 } },   // each further Attribute: 8 points per level
  riding: skill("Riding", "soulVariable", "choice", 2, "riding", ["body", "mind", "soul"]),
  seduction: skill("Seduction", "soulVariable", "choice", 2, "seduction", ["body", "soul"]),
  sports: skill("Sports", "soulVariable", "choice", 1, "sport", ["body", "mind", "soul"], { specialties: "sports_Specials", extra: "sports_Extra" }),
  stealth: skill("Stealth", "soulVariable", "choice", 3, "stealth", ["body", "mind"]),
  streetSense: skill("Street Sense", "soulVariable", "choice", 2, "street", ["mind", "soul"]),
  visualArts: skill("Visual Arts", "soulVariable", "choice", 2, "visual", ["body", "mind", "soul"], { specialties: "visuals_Specials" }),
  wildernessSurvival: skill("Wilderness Survival", "soulVariable", "choice", 3, "survival", ["body", "mind"]),
  wildernessTracking: skill("Wilderness Tracking", "soulVariable", "choice", 3, "tracking", ["mind", "soul"]),
  writing: skill("Writing", "soulVariable", "average", 1, "writing")
};

/**
 * Define a combat skill.
 * @param {string} label
 * @param {string} kind   "attack" (rolls vs ACV, mod adds to damage) or "defense" (rolls vs DCV, mod adds to target)
 * @param {number} cost   Default Character Points per rank (GM can change it per world)
 * @param {object} csb    CSB keys: cost, rank, extra, specialties, bonus, mod
 */
function combat(label, kind, cost, csb) {
  return { label, kind, cost, csb };
}

/**
 * Which stats an "average" skill averages (book pp. 42-49); averages round up (p. 60).
 * Custom skills set to "average" use all three.
 */
export const SKILL_AVERAGES = {
  artisan: ["body", "soul"],
  boating: ["body", "mind"],
  piloting: ["body", "mind"],
  writing: ["mind", "soul"],
  performingArts: ["body", "mind", "soul"]
};
for (const [key, stats] of Object.entries(SKILL_AVERAGES)) SKILLS[key].averages = stats;

/** Combat skills, in CSB sheet order. */
export const COMBAT_SKILLS = {
  archery: combat("Archery", "attack", 2, { cost: "archery_Cost", rank: "archery_Rank", extra: "archery_Extra", specialties: "archery_Specials", bonus: "archery_Add", mod: "archery_Mod" }),
  gunCombat: combat("Gun Combat", "attack", 6, { cost: "gun_Cost", rank: "guncombat_Rank", extra: "guncombat_Extra", specialties: "guncombat_Specials", bonus: "gun_Add", mod: "gun_Mod" }),
  heavyWeapons: combat("Heavy Weapons", "attack", 4, { cost: "heavy_Cost", rank: "heavyweapons_Rank", extra: "heavyweapons_Extra", specialties: "heavyweapons_Specials", bonus: "heavy_Add", mod: "heavyweapons_Mod" }),
  meleeAttack: combat("Melee Attack", "attack", 5, { cost: "meleeattack_Cost", rank: "meleeattack_Rank", extra: "meleeattack_Extra", specialties: "meleeattack_Specials", bonus: "meleeA_Add", mod: "meleeattack_Mod" }),
  meleeDefense: combat("Melee Defence", "defense", 5, { cost: "meleedefence_Cost", rank: "meleedefense_Rank", extra: "meleedefence_Extra", specialties: "meleedefence_Specials", bonus: "meleeD_Add", mod: "meleedefence_Mod" }),
  rangedDefense: combat("Ranged Defence", "defense", 6, { cost: "ranged_Cost", rank: "rangeddefence_Rank", extra: "ranageddefence_Extra", specialties: "ranageddefence_Specials", bonus: "ranged_Add", mod: "ranged_Mod" }),
  specialRangedAttack: combat("Special Ranged Attack", "attack", 6, { cost: "special_Cost", rank: "specialrangedattack_Rank", extra: "specialranged_Extra", specialties: "specialranged_Specials", bonus: "special_Add", mod: "special_Mod" }),
  thrownWeapons: combat("Thrown Weapons", "attack", 4, { cost: "thrown_Cost", rank: "thrownweapons_Rank", extra: "thrownweapons_Extra", specialties: "thrownweapons_Specials", bonus: "thrown_Add", mod: "thrown_Mod" }),
  unarmedAttack: combat("Unarmed Attack", "attack", 6, { cost: "unarmedattack_Cost", rank: "unarmedattack_Rank", extra: "unarmedattack_Extra", specialties: "unarmedattack_Specials", bonus: "unarmedA_Add", mod: "unarmedattack_Mod" }),
  unarmedDefense: combat("Unarmed Defence", "defense", 6, { cost: "unarmeddefence_Cost", rank: "unarmeddefence_Rank", extra: "unarmeddefence_Extra", specialties: "unarmeddefence_Specials", bonus: "unarmedD_Add", mod: "unarmeddefence_Mod" })
};

/**
 * CSB keys for the character's other stored fields, as "new path": "CSB key".
 * Paths are relative to `actor.system` unless they start with "actor.".
 */
export const CHARACTER_CSB_KEYS = {
  "actor.name": "character_name",
  "actor.img": "character_Portrait",
  "stats.body.value": "body",
  "stats.mind.value": "mind",
  "stats.soul.value": "soul",
  "stats.body.mod": "body_Mod",
  "stats.mind.mod": "mind_Mod",
  "stats.soul.mod": "soul_Mod",
  "health.value": "currenthealth_Field",
  "armor": "armor_Field",
  "initiativeMod": "initiative_Mod",
  "speedMeters": "speed_Meters",
  "mods.health": "mod_Health",
  "mods.acv": "acv_Mod",
  "mods.dcv": "dcv_Mod",
  "mods.shock": "shock_Mod",
  "points.character": "character_Points",
  "points.skill": "skill_Points",
  "points.advancedEarned": "advancedearned_Points",
  "points.highlySkilled": "highlyskilled_Points",
  "details.age": "character_Age",
  "details.gender": "character_Gender",
  "details.height": "character_Height",
  "details.weight": "character_Weight",
  "details.occupation": "character_Occupation",
  "details.affiliation": "character_Affiliation",
  "artAlt": "characterart_Two",
  "biography": "bio_Textbox",
  "notes": "notes_Textbox"
};

/* -------------------------------------------- */
/*  Items                                       */
/* -------------------------------------------- */

/** CSB "Type" select on an attribute. */
export const ATTRIBUTE_KINDS = ["special", "mundane"];

/** CSB "Stat" select on an attribute. */
export const ATTRIBUTE_STATS = ["none", "body", "mind", "soul", "variable", "bodyMind", "bodySoul", "mindSoul"];

/** Power Modifier Values. */
export const PMV_KEYS = ["area", "duration", "range", "targets"];
export const PMV_MAX = 10;

/** Progression charts (CSB "Progression" select). */
export const PROGRESSIONS = [
  "none", "fast", "medium", "slow", "time", "descriptive",
  "timeRev", "slowRev", "mediumRev", "fastRev", "linear"
];

/** Groups of options an attribute can take, each with a level. The option catalogue comes in phase 4. */
export const ATTRIBUTE_OPTION_GROUPS = ["combatTechnique", "saAbility", "saDisability", "specialMovement", "naturalWeapon", "ffAbility", "ffDisability"];


/** CSB keys for item fields, as "new path": "CSB key". "item." = the Item document itself. */
export const ITEM_CSB_KEYS = {
  attribute: {
    "item.name": "attribute_Given",
    "baseName": "attribute_Names",
    "page": "attribute_Pg",
    "level": "subattribute_Level",
    "kind": "attribute_Type",
    "costPerLevel": "subattribute_Cost",
    "stat": "subattribute_Stat",
    "pmvs.relevant": "subattribute_RPMV (its Variable / Special options were dropped by the owner)",
    "pmvs.optional": "subattribute_OPMV (its Variable / Special options were dropped by the owner)",
    "pmvs.reversed": "(new; no CSB field)",
    "progression.type": "subattribute_Progs",
    "reductions.points": "subattribute_Reduc",
    "restrictions.points": "subattribute_Restr",
    "reductions.details": "reduction_Text",
    "restrictions.details": "restrtiction_Text",
    "reductions.summary": "flaw_Reductions",
    "restrictions.summary": "flaw_Restrictions",
    "pmvs.area": "pmv_Area",
    "pmvs.duration": "pmv_Duration",
    "pmvs.range": "pmv_Ranged",
    "pmvs.targets": "pmv_Target",
    "progression.offset": "fast_ / medium_ / slow_ / time_Offset for the chosen chart; linear_Per when Linear",
    "progression.description": "the chosen chart's _Description, or descriptive_Entry when Descriptive",
    "options": "Combat Technique, Special Attack and Special Movement checkboxes + their _Level / _Spent fields",
    "group": "which CSB attribute template (ATTRIBUTE / _WARE / _ITEM) becomes a player-named attribute group on the character"
  },
  defect: {
    "baseName": "defect_Label",
    "points": "bp_Label",
    "page": "page_Label",
    "notes": "notes_Labek"
  },
  weapon: {
    "item.name": "equipname_Label",
    "damage": "equip_Damage (weapon damage; attack damage = ACV + this)",
    "skill": "(new) attack skill used to roll this weapon",
    "options": "equipabilities_Label / equipdisablities_Label (were free text; now Special Attack abilities / disabilities)",
    "armor": "equiparmor_Label",
    "hp.max": "equiphp_Label (now max HP; hp.value is current)",
    "page": "equippg_Label"
  },

  gear: {
    "item.name": "itemg_DTname / ware_DTname",
    "cost": "itemg_DTconcost / ware_DTconcost",
    "group": "which CSB table (General Items / Cyberware) becomes a player-named gear group on the character"
  }
};

/* -------------------------------------------- */
/*  Attribute tables (extracted from the CSB    */
/*  attribute template; CSB content = dX)       */
/* -------------------------------------------- */

/**
 * Progression charts, levels 1-20, in the normal (ascending) direction.
 * A chart's value is chart[level + offset] (1-based). The Time chart uses
 * level + offset - 1, as CSB did. A "Rev" progression reads the list backwards.
 */
export const PROGRESSION_CHARTS = {
  fast: ["1", "10", "100", "1 K", "10 K", "100 K", "1 M", "10 M", "100 M", "1 B", "10 B", "100 B", "1 T", "10 T", "100 T", "1 Q", "10 Q", "100 Q", "1 Quint", "10 Quint"],
  medium: ["1", "5", "10", "50", "100", "500", "1 K", "5 K", "10 K", "50 K", "100 K", "500 K", "1 M", "5 M", "10 M", "50 M", "100 M", "500 M", "1 B", "5 B"],
  slow: ["1", "2", "4", "8", "15", "30", "60", "125", "250", "500", "1 K", "2 K", "4 K", "8 K", "15 K", "30 K", "60 K", "125 K", "250 K", "500 K"],
  time: ["10 initiative", "1 round", "5 rounds", "1 min", "10 min", "1 hr", "12 hr", "1 day", "1 week", "1 month", "6 months", "1 year", "10 years", "100 years", "1 K years", "10 K years", "100 K years", "1 M years", "10 M years", "100 M years"],
};

/**
 * Attributes counted in levels: every counting source's levels add up, then the book's chart is read once at the
 * total (Flight 2 + Flight 1 = Flight 3). The chart value is in the unit given. Attributes on a Linear chart don't need
 * this: adding their values is the same as adding their levels.
 */
export const LEVEL_CHARTS = {
  speedLevel: { chart: "medium", offset: 4, unit: "kph" },      // from 100 kph (p. 37)
  flight: { chart: "medium", offset: 2, unit: "kph" },          // from 10 kph (p. 19)
  waterSpeed: { chart: "medium", offset: 1, unit: "kph" },      // from 5 kph (p. 40)
  jumping: { chart: "medium", offset: 1, unit: "times" },       // from 5 × normal distance (p. 24)
  teleport: { chart: "fast", offset: 1, unit: "m" },            // from 10 m (p. 39)
  extraArms: { chart: "slow", offset: 0, unit: "arms" },        // from 1 extra arm (p. 18)
  superstrength: { chart: "medium", offset: 0, unit: "tonnes" }, // from 1 tonne (p. 37)
  telekinesis: { chart: "fast", offset: 0, unit: "kg" }         // from 1 kg (p. 39)
};

/** A mass in kilograms for display: "120 kg", "5 tonnes", "1.5 K tonnes". Pure. */
export function formatMass(kg) {
  const m = Math.max(0, Number(kg) || 0);
  if (m < 1000) return `${m.toLocaleString("en", { maximumFractionDigits: 1 })} kg`;
  const t = m / 1000;
  return `${t.toLocaleString("en", { maximumFractionDigits: 1 })} tonne${t === 1 ? "" : "s"}`;
}

/** What each PMV level (0-10) means. */
export const PMV_SCALES = {
  area: ["Pinpoint", "10 cm", "1 m", "10 m", "100 m", "1 km", "10 km", "100 km", "1,000 km", "10 k km", "100 k km"],
  duration: ["Instantaneous", "1 round", "5 rounds", "1 min", "10 min", "1 hr", "12 hr", "1 day", "1 week", "1 month", "6 months"],
  range: ["touch", "10 m", "100 m", "1 km", "10 km", "100 km", "1,000 km", "10 k km", "100 k km", "1 M km", "10 M km"],
  targets: ["self", "1 Person / 50 kg", "5 People / 100 kg", "10 People / 500 kg", "50 People / 1 tonne", "100 People / 5 tonne", "1,000 People / 10 tonne", "10 K People / 100 tonne", "100 K People / 1,000 tonne", "1 M People / 10 K tonne", "10 M People / 100 K tonne"],
};

/**
 * Combat Techniques. `max` = highest level (null = no limit). Each level costs one
 * point from the attribute's linear progression total.
 */
export const COMBAT_TECHNIQUES = {
  accuracy: { label: "Accuracy", max: null },
  acvKnockback: { label: "ACV Knockback", max: 1 },
  blindFighting: { label: "Blind Fighting", max: 1 },
  blindShooting: { label: "Blind Shooting", max: 2 },
  blockRangedAttacks: { label: "Block Ranged Attacks", max: 2 },
  concealment: { label: "Concealment", max: 1 },
  deflection: { label: "Deflection", max: 1 },
  judgeOpponent: { label: "Judge Opponent", max: 1 },
  leapAttack: { label: "Leap Attack", max: 1 },
  lightningReflexes: { label: "Lightning Reflexes", max: null },
  oneShotLeft: { label: "One Shot Left", max: 1 },
  portableArmoury: { label: "Portable Armoury", max: 1 },
  reflection: { label: "Reflection", max: 1 },
  steadyHand: { label: "Steady Hand", max: null },
  twoWeapons: { label: "Two Weapons", max: null },
  weaponsEncyclopaedia: { label: "Weapons Encyclopaedia", max: 1 }
};

/**
 * Special Attack abilities and disabilities (book Tables 3-9 and 3-10, pp. 33-36).
 * An attribute stores the slots spent on each (`level`, as CSB's "_Spent").
 * - `slots`: slot cost(s) of one assignment, e.g. [2, 4] = "2 or 4"; "variable" = any number.
 * - `takes`: how many times it can be assigned (null = as many as wanted).
 * - `text`: the book's "# of Slots" column.
 * Valid spent values come from rules.slotChoices / rules.snapSlots.
 */
const sa = (label, slots, takes = 1, text = null) => ({
  label, slots, takes, text: text ?? (slots === "variable" ? "Variable" : slots.join(" or "))
});
export const SA_ABILITIES = {
  accurate: sa("Accurate", [1], 3),                       // +2 per assignment, up to three (p. 33)
  affectsIncorporeal: sa("Affects Incorporeal", [1]),
  areaEffect: sa("Area Effect", [1], null),               // each doubles the radius
  aura: sa("Aura", [2]),
  autoFire: sa("Auto-Fire", [3]),
  burning: sa("Burning", [1]),
  concealable: sa("Concealable", [1]),
  contagious: sa("Contagious", [2, 4]),
  drainBody: sa("Drain Body", [1]),
  drainEnergy: sa("Drain Energy", [1]),
  drainMind: sa("Drain Mind", [1]),
  drainSoul: sa("Drain Soul", [1]),
  enduring: sa("Enduring", [1], null),                    // each adds a round
  flare: sa("Flare", [1], null),
  flexible: sa("Flexible", [1]),
  homing: sa("Homing", [1, 2]),
  incapacitating: sa("Incapacitating", [3]),
  incurable: sa("Incurable", [4]),
  indirect: sa("Indirect", [1]),
  irritant: sa("Irritant", [1]),
  knockback: sa("Knockback", [1], null),                  // each assignment doubles the distance (p. 34)
  linked: sa("Linked (Attack)", [2, 4]),
  longRange: sa("Long Range", [1], null),
  mindOrSoulAttack: sa("Mind or Soul Attack", [5]),
  musclePowered: sa("Muscle-Powered", [1]),
  // Not a book ability: a weapon-only tag for strikes with part of the body
  // (claws, fangs, a headbutt). No slots, not offered on Special Attack attributes; it can't Block.
  naturalWeapon: { ...sa("Natural Weapon", [0], 1, "No slots"), weaponOnly: true },
  noHealing: sa("No Healing", [1]),
  penetrating: sa("Penetrating (Armour)", [1], null),
  penetratingForceField: sa("Penetrating (Force Field)", [1], null),
  quake: sa("Quake", [1]),
  spreading: sa("Spreading", [1], null),
  stun: sa("Stun", [1]),
  tangle: sa("Tangle", [2]),
  targeted: sa("Targeted", [1, 2]),
  trap: sa("Trap", [1]),
  undetectable: sa("Undetectable", [4]),
  uniqueAbility: sa("Unique Ability", "variable", null),
  vampiric: sa("Vampiric", [2, 3, 4], 1, "2 - 4")
};

/** Special Attack disabilities. Same shape as abilities. */
export const SA_DISABILITIES = {
  backblast: sa("Backblast", [1, 2]),
  dropShields: sa("Drop Shields", [1]),
  handHeld: sa("Hand-Held", [1], 1, "1 or 0"),            // the GM may count it as 0 slots (p. 35)
  inaccurate: sa("Inaccurate", [1], 3),                   // −2 per assignment, up to three
  internal: sa("Internal", [1]),
  limitedShots: sa("Limited Shots", [1, 2, 3], 1, "1-3"),
  lowPenetration: sa("Low Penetration", [1], null),       // more than once only with GM approval
  melee: sa("Melee", [2]),
  noDamage: sa("No Damage", [1]),
  onlyIn: sa("Only In (Environment)", [1, 2]),
  selfDestruct: sa("Self-Destruct", [4]),
  shortRange: sa("Short Range", [1]),
  slow: sa("Slow", [1], 5, "1-5"),                        // each assignment takes longer
  static: sa("Static", [2]),
  stoppable: sa("Stoppable", [1], 5, "1-5"),
  toxic: sa("Toxic", [1]),
  uniqueDisability: sa("Unique Disability", "variable", null, "1"),
  unreliable: sa("Unreliable", [1]),
  usesEnergy: sa("Uses Energy", [1, 2])
};

/** Each Special Attack ability slot lowers damage by this much; each disability slot raises it. */
export const SA_DAMAGE_PER_SLOT = 20;

/**
 * Special Movement (p. 37): one type per attribute level. Wall-Crawling and Water-Walking
 * count as two; Dimension Hop is assigned once per dimension. `slots` = types used.
 */
/**
 * Natural Weapons (p. 27): one per level. `damage` is added to unarmed damage (ACV + Superstrength…);
 * `weapon: false` ones are passive (no attack of their own). Strikes become weapon entries ("Add to Weapons").
 */
export const NATURAL_WEAPONS = {
  claws: { label: "Claws or Spikes", damage: 10, max: 10, note: "+10 damage in melee; Unarmed Attack (Strikes)" },
  fangs: { label: "Fangs, Beak, or Mandibles", damage: 5, max: 10, note: "+5 damage; a bite past Armour can keep a grip: the same damage each round automatically, until the target defends successfully. While biting: no weapon defences, −4 to defend. Unarmed Attack (Bites)" },
  horns: { label: "Horns", damage: 5, max: 10, note: "+5 damage, or +20 on a charge (win Initiative, room for a run-up). A missed charge: −2 to defend this round, −4 Initiative next round" },
  spines: { label: "Spines", weapon: false, max: 10, note: "Anyone wrestling the character takes damage equal to its ACV each round" },
  tailStriker: { label: "Tail Striker", damage: 0, max: 10, options: [{ group: "saDisability", key: "inaccurate", hasValue: true, max: 3, level: 1 }], note: "Normal unarmed damage at −2 to hit; the target defends at −4" },
  tentacles: { label: "Tentacles", weapon: false, max: 10, note: "+2 to Unarmed Attack and Defence when grappling; opponents defend at −2" }
};

/**
 * Force Field Abilities and Disabilities (book pp. 19-20). Each Ability makes the field stop 20 less,
 * each Disability 20 more (flat). `slots` = how many it counts as: Limited is
 * minor (1) or major (2); Shield Only counts as three.
 */
export const FORCE_FIELD_ABILITIES = {
  airTight: { label: "Air-Tight", slots: [1] },
  blocksIncorporeal: { label: "Blocks Incorporeal", slots: [1] },
  blocksTeleport: { label: "Blocks Teleport", slots: [1] },
  fieldPenetrating: { label: "Field-Penetrating", slots: [1] },
  offensive: { label: "Offensive", slots: [1] },
  regenerating: { label: "Regenerating", slots: [1] }
};
export const FORCE_FIELD_DISABILITIES = {
  bothDirections: { label: "Both Directions", slots: [1] },
  fullImpact: { label: "Full Impact", slots: [1], knockbackOnly: true },
  internal: { label: "Internal", slots: [1] },
  limited: { label: "Limited (1 minor, 2 major)", slots: [1, 2] },
  shieldOnly: { label: "Shield Only", slots: [3] },
  static: { label: "Static", slots: [1] }
};

export const SPECIAL_MOVEMENT = {
  balance: { label: "Balance", slots: [1] },
  catLike: { label: "Cat-Like", slots: [1] },
  dimensionHop: { label: "Dimension Hop", slots: [1], takes: null },
  lightFooted: { label: "Light-Footed", slots: [1] },
  slithering: { label: "Slithering", slots: [1] },
  swinging: { label: "Swinging / Brachiating", slots: [1] },
  untrackable: { label: "Untrackable", slots: [1] },
  wallBouncing: { label: "Wall-Bouncing", slots: [1] },
  wallCrawling: { label: "Wall-Crawling", slots: [2] },
  waterWalking: { label: "Water-Walking", slots: [2] },
  zenDirection: { label: "Zen Direction", slots: [1] }
};

/**
 * Which builder an attribute uses (set on its Details tab; the compendium sets it).
 * Each shows only its own option groups.
 */
export const ATTRIBUTE_BUILDERS = {
  none: { label: "None", groups: [] },
  specialAttack: { label: "Special Attack", groups: ["saAbility", "saDisability"] },
  combatTechnique: { label: "Combat Techniques", groups: ["combatTechnique"] },
  specialMovement: { label: "Special Movement", groups: ["specialMovement"] },
  naturalWeapons: { label: "Natural Weapons", groups: ["naturalWeapon"] }
};

/** Catalogue for each attribute option group. */
export const OPTION_CATALOGUES = {
  combatTechnique: COMBAT_TECHNIQUES,
  saAbility: SA_ABILITIES,
  saDisability: SA_DISABILITIES,
  specialMovement: SPECIAL_MOVEMENT,
  naturalWeapon: NATURAL_WEAPONS,
  ffAbility: FORCE_FIELD_ABILITIES,
  ffDisability: FORCE_FIELD_DISABILITIES
};

/** A distance in metres for display: "256 m", "6.4 km" (km from 1,000 m). Pure. */
export function formatDistance(metres) {
  const m = Math.max(0, Number(metres) || 0);
  if (m < 1000) return `${m.toLocaleString("en", { maximumFractionDigits: 1 })} m`;
  return `${(m / 1000).toLocaleString("en", { maximumFractionDigits: 1 })} km`;
}

/**
 * Short notes shown beside an option on the attribute sheet, from the CSB labels.
 * Each takes the option's level and returns text ("" hides the note).
 */
export const OPTION_NOTES = {
  combatTechnique: {
    accuracy: l => `${l * 2} less penalty for accurate attacks, trick shots and long range`,
    blindShooting: l => (l >= 2 ? "No penalty for shooting without sight" : l === 1 ? "Half penalty for shooting without sight" : ""),
    acvKnockback: l => (l > 0 ? "Adds ACV in metres to knockback distance (Knockback rules only)" : ""),
    concealment: l => (l > 0 ? "−8 to search; −12 against a Special Attack with Concealable" : ""),
    leapAttack: l => (l > 0 ? "Must act before the opponent. On a hit, +5 damage and may add Acrobatics levels; on a miss, −2 to defence until next round." : ""),
    lightningReflexes: l => `+${l * 5} to initiative`,
    reflection: l => (l > 0 ? "After a successful Deflection and attack, reflect a melee or ranged attack at any target in range, including the attacker." : ""),
    steadyHand: l => `${l * 2} less penalty when attacking while moving or driving`,
    twoWeapons: l => `${l * 2} less penalty when attacking with two weapons`
  },
  saAbility: {
    accurate: l => `+${l * 2} to attack checks`,
    autoFire: () => "Combat Value, Massive Damage, Superstrength and critical bonuses only on the first hit of a burst (p. 33)",
    linked: () => "Damage bonuses (Combat Value, Massive Damage, Superstrength) only on the master attack, unless bought as four abilities (p. 34)",
    musclePowered: () => "Adds Superstrength (and Grow) damage (p. 34)",
    naturalWeapon: () => "Part of the body: dodge or parry with it, it can't Block",
    quake: () => "Massive Damage doesn't deepen the fissure unless the attack is also Muscle-Powered (p. 35)",
    knockback: l => (l > 1 ? `Knockback distance ×${2 ** (l - 1)} (Knockback rules only)` : "Knocks back 1 m per point of damage (Knockback rules only)"),
    penetrating: l => `Armour stops ${l * 20} less damage`,
    penetratingForceField: l => `Force Fields stop ${l * 20} less damage`,
    // A distance: with the Special Attack's level, the radius; without, metres per level.
    areaEffect: (l, saLevel) => (saLevel > 0 ? `Radius ${formatDistance(saLevel * 2 ** (l - 1))}`
      : l > 1 ? `${formatDistance(2 ** (l - 1))} radius per level` : ""),
    enduring: l => (l > 0 ? `Lasts ${l} more round${l > 1 ? "s" : ""}` : "")
  },
  saDisability: {
    inaccurate: l => `−${l * 2} to all attack checks`,
    limitedShots: l => ["", "Six attacks", "Three attacks", "One attack"][Math.min(l, 3)] ?? "",
    lowPenetration: l => `Armour stops ${l * 20} more damage`,
    slow: l => ["", "One combat action to prepare each attack", "3 rounds to prepare", "10 rounds (about a minute)", "2 to 6 hours", "Days"][Math.min(l, 5)] ?? "",
    stoppable: l => (l > 1 ? `${l - 1} extra round${l > 2 ? "s" : ""} to intercept` : "")
  },
  specialMovement: {},
  ffAbility: {
    airTight: () => "Stops gas, including air",
    blocksIncorporeal: () => "Astral and incorporeal beings can't pass",
    blocksTeleport: () => "No teleporting in or out",
    fieldPenetrating: () => "In melee, ignores a weaker field (both up)",
    offensive: () => "Touching it: 10 damage per 20 it stops",
    regenerating: () => "A non-combat action regains a level while up"
  },
  ffDisability: {
    bothDirections: () => "Your own attacks go through it too",
    fullImpact: () => "Knockback uses the damage before the field",
    internal: () => "Only inside a particular place",
    limited: l => (l >= 2 ? "Major limitation" : "Minor limitation"),
    shieldOnly: () => "Stops nothing on its own: Block with it",
    static: () => "Can't move while it's up"
  },
  naturalWeapon: Object.fromEntries(Object.entries(NATURAL_WEAPONS).map(([k, w]) => [k, () => w.note]))
};

/** Display labels for attribute choice fields. */
export const LABELS = {
  attributeKinds: { special: "Special", mundane: "Mundane" },
  attributeStats: {
    none: "None", body: "Body", mind: "Mind", soul: "Soul", variable: "Variable",
    bodyMind: "Body / Mind", bodySoul: "Body / Soul", mindSoul: "Mind / Soul"
  },
  progressions: {
    none: "None", fast: "Fast", medium: "Medium", slow: "Slow", time: "Time", descriptive: "Descriptive",
    timeRev: "Time (reversed)", slowRev: "Slow (reversed)", mediumRev: "Medium (reversed)", fastRev: "Fast (reversed)", linear: "Linear"
  },
  pmvs: { area: "Area", duration: "Duration", range: "Range", targets: "Targets" },
  optionGroups: {
    combatTechnique: "Combat Techniques", saAbility: "Special Attack abilities",
    saDisability: "Special Attack disabilities", specialMovement: "Special Movement", naturalWeapon: "Natural Weapons",
    ffAbility: "Force Field Abilities (−20 each)", ffDisability: "Force Field Disabilities (+20 each)"
  }
};

/**
 * Damage multiplier by the separate damage roll (two of the game dice), per die size.
 * Each band is [lowest roll, multiplier]; a roll uses the last band it reaches.
 *   2d4:  2 full, 3-4 ¾, 5-7 ½, 8 ¼
 *   2d6:  2-3 full, 4-6 ¾, 7-10 ½, 11-12 ¼
 *   2d8:  2-4 full, 5-8 ¾, 9-13 ½, 14-16 ¼   (the CSB table)
 *   2d10: 2-5 full, 6-10 ¾, 11-16 ½, 17-20 ¼
 *   2d12: 2-6 full, 7-12 ¾, 13-19 ½, 20-24 ¼
 *   2d20: 2-10 full, 11-20 ¾, 21-32 ½, 33-40 ¼
 */
export const DAMAGE_BANDS = {
  4: [[2, 1], [3, 0.75], [5, 0.5], [8, 0.25]],
  6: [[2, 1], [4, 0.75], [7, 0.5], [11, 0.25]],
  8: [[2, 1], [5, 0.75], [9, 0.5], [14, 0.25]],
  10: [[2, 1], [6, 0.75], [11, 0.5], [17, 0.25]],
  12: [[2, 1], [7, 0.75], [13, 0.5], [20, 0.25]],
  20: [[2, 1], [11, 0.75], [21, 0.5], [33, 0.25]]
};

/** Special Attack options that change a weapon's attack check: points per slot. */
export const ATTACK_CHECK_OPTIONS = { saAbility: { accurate: 2 }, saDisability: { inaccurate: -2 } };

/** Armour and protective items worn on the character (book p. 81). Only armour adds to the Armour total; shields protect on a Block Defence. */
export const ARMOR_KINDS = { armour: "Armour", shield: "Shield" };

/**
 * Wound penalties (optional rule, book p. 69, Table 8-8): at or below each share of maximum
 * health, all Stat, Skill and combat checks take the penalty. Checked from the lowest share up.
 */
export const WOUND_TIERS = [
  { tier: 3, share: 0.25, penalty: -6 },
  { tier: 2, share: 0.5, penalty: -4 },
  { tier: 1, share: 0.75, penalty: -2 }
];

/** Limited Shots (book p. 35): attacks before reloading, by slots spent (1-3). */
export const LIMITED_SHOTS = [0, 6, 3, 1];

/**
 * Tri-Stat conditions shown as token status icons. Counts live on the character; the icon's name
 * carries the count ("Defences this round (2)"). Stunned uses Foundry's own "stun" status.
 */
export const TRISTAT_STATUSES = {
  defences: { id: "tristat-defences", name: "Defences this round", img: "icons/svg/shield.svg" },
  forceField: { id: "tristat-forcefield", name: "Force Field weakened", img: "icons/svg/aura.svg" },
  critical: { id: "tristat-critical", name: "Critical injuries", img: "icons/svg/blood.svg" },
  prepared: { id: "tristat-prepared", name: "Prepared attack", img: "icons/svg/sword.svg" },
  grabbed: { id: "tristat-grabbed", name: "Grabbed", img: "icons/svg/net.svg" },
  pinned: { id: "tristat-pinned", name: "Pinned", img: "icons/svg/padlock.svg" },
  grabbing: { id: "tristat-grabbing", name: "Grabbing", img: "icons/svg/combat.svg" },
  preparing: { id: "tristat-preparing", name: "Preparing", img: "icons/svg/clockwork.svg" },
  delayed: { id: "tristat-delayed", name: "Delaying", img: "icons/svg/clockwork.svg" },
  mindCombat: { id: "tristat-mindcombat", name: "In mind combat", img: "icons/svg/daze.svg" },
  // Special Attack effects (pp. 34-35; scaled-effects.mjs)
  blinded: { id: "tristat-blinded", name: "Blinded", img: "icons/svg/blind.svg" },
  senses: { id: "tristat-senses", name: "Senses overloaded", img: "icons/svg/deaf.svg" },
  sensesBlocked: { id: "tristat-senses-blocked", name: "Senses blocked", img: "icons/svg/silenced.svg" },
  irritated: { id: "tristat-irritated", name: "Irritated: −2 to all checks", img: "icons/svg/poison.svg" },
  incapacitated: { id: "tristat-incapacitated", name: "Incapacitated", img: "icons/svg/unconscious.svg" },
  entangled: { id: "tristat-entangled", name: "Entangled", img: "icons/svg/net.svg" },
  // Health at or below 0 (p. 69): Foundry's own Unconscious and Dead statuses, which
  // everyone sees; Dead is renamed "Mortally wounded" for this system. Shown, nothing blocked.
  unconscious: { id: "unconscious", name: "Unconscious", img: "icons/svg/unconscious.svg", core: true },
  mortal: { id: "dead", name: "Mortally wounded", img: "icons/svg/skull.svg", core: true },
  // Round-by-round effects (ongoing.mjs)
  burning: { id: "tristat-burning", name: "Burning", img: "icons/svg/fire.svg" },
  timed: { id: "tristat-timed", name: "Timed condition", img: "icons/svg/clockwork.svg" },
  triggered: { id: "tristat-triggered", name: "Triggered defect", img: "icons/svg/terror.svg" },
  bane: { id: "tristat-bane", name: "Exposed to a Bane", img: "icons/svg/poison.svg" },
  // Shared costs (link.mjs): taking it off the token ends the link.
  linked: { id: "tristat-linked", name: "Linked", img: "icons/svg/aura.svg" }
};

/**
 * Grappling manoeuvres (book pp. 64-65), chosen in the Attack window with any attack (a man-catcher,
 * a chain or a natural weapon can grapple too). Free hands are whatever the player
 * enters. `who`: which characters can use it (free = not in a grapple, holder = grabbing someone,
 * held = grabbed). `mod`: attack check modifier.
 */
export const GRAPPLE_MANOEUVRES = {
  none: { label: "No grapple", who: ["free", "holder", "held"], mod: 0 },
  grab: { label: "Grab (no damage; hold the target)", who: ["free"], mod: 0 },
  grabWeapon: { label: "Grab a weapon (−2; the target's Body check keeps it)", who: ["free", "holder", "held"], mod: -2 },
  lock: { label: "Lock (automatic: ACV + Superstrength + Massive Damage)", who: ["holder"], mod: 0 },
  throw: { label: "Throw (+4; ACV + 5 + Superstrength)", who: ["holder"], mod: 4 },
  pin: { label: "Pin (the target can't attack or defend)", who: ["holder"], mod: 0 },
  release: { label: "Let go", who: ["holder"], mod: 0 },
  escape: { label: "Escape (opposed Body checks)", who: ["held"], mod: 0 }
};

/** Each defence after the first in a round (or after the Extra Defences) takes this, cumulative (book p. 67). */
export const DEFENCE_PENALTY_STEP = -4;

/** Force Field protection per effective level (book p. 19). */
export const FORCE_FIELD_PER_LEVEL = 20;

/**
 * Attack options (book pp. 63-66, Table 8-3). Chosen per attack in the Attack window.
 * Each entry: label and check modifier.
 */
export const CALLED_SHOTS = {
  none: { label: "None", mod: 0 },
  partialArmour: { label: "Partial armour (−4): ignores the target's Armour", mod: -4 },
  vital: { label: "Vital spot (−8): full damage if it hits", mod: -8 },
  weakTiny: { label: "Weak Point, tiny (−6)", mod: -6 },
  weakSmall: { label: "Weak Point, small (−4)", mod: -4 },
  weakLarge: { label: "Weak Point, large (−2)", mod: -2 },
  disarmMelee: { label: "Disarm, melee (−4): target's Body check keeps hold", mod: -4 },
  disarmRanged: { label: "Disarm, ranged (−8)", mod: -8 }
};
export const AIM_OPTIONS = { none: { label: "No", mod: 0 }, aim: { label: "A full round (+2)", mod: 2 }, scope: { label: "A full round with a scope (+3)", mod: 3 } };
export const TWO_WEAPON_OPTIONS = { none: { label: "No", mod: 0 }, same: { label: "Same target (−8)", mod: -8 }, different: { label: "Different targets (−12)", mod: -12 } };
export const TRICK_SHOTS = {
  none: { label: "None", mod: 0 }, fancy: { label: "Fancy (−2)", mod: -2 }, challenging: { label: "Challenging (−4)", mod: -4 },
  complex: { label: "Complex (−6)", mod: -6 }, difficult: { label: "Difficult (−8)", mod: -8 }, fantastic: { label: "Fantastic (−10)", mod: -10 }
};
export const STRIKE_OPTIONS = { normal: { label: "Normal", mod: 0 }, incapacitate: { label: "To incapacitate (−6; target unaware)", mod: -6 }, wound: { label: "To wound (cap the damage)", mod: 0 } };
/** The pace the sheet's Speed dropdown is set to (Table 8-2, p. 66), as an "Attacker moving" choice. */
export function paceFromSpeed(speedMeters) {
  return { 5: "running", 6: "sprinting" }[Number(speedMeters)] ?? "none";
}

export const SITUATION_OPTIONS = {
  movement: { label: "Attacker moving", choices: { none: ["Jogging or still", 0], running: ["Running (−2)", -2], sprinting: ["Sprinting (−4)", -4] } },
  vehicle: { label: "Attacker in a vehicle / acrobatics", choices: { none: ["No", 0], moving: ["Firing from a moving vehicle (−2)", -2], movingFast: ["From a fast vehicle (−4)", -4], piloting: ["While piloting (−8)", -8], acrobatics: ["Swimming or acrobatics (−4)", -4] } },
  targetSpeed: { label: "Target moving at", choices: { none: ["Up to 99 kph", 0], s1: ["100-499 kph (−2)", -2], s2: ["500-999 kph (−4)", -4], s3: ["1,000-4,999 kph (−6)", -6], s4: ["5,000-9,999 kph (−8)", -8], s5: ["10,000-49,999 kph (−10)", -10], s6: ["50,000 kph or more (−12)", -12] } },
  cover: { label: "Concealment / cover", choices: { none: ["None", 0], c2: ["−2", -2], c4: ["−4", -4], c6: ["−6", -6], c8: ["−8", -8], c10: ["−10", -10] } },
  range: { label: "Range", choices: { none: ["Within range", 0], double: ["Up to twice range (−4)", -4], five: ["Up to five times range (−8)", -8] } }
};
/** Damage ranks (Table 8-6): extra targets drop two (p. 63). */
export const DAMAGE_RANKS = [1, 0.75, 0.5, 0.25, 0];



/**
 * Heightened Senses (book p. 22): one pick per level. Type I: one of the five senses
 * (+4 to notice with it, +8 taken twice). Sixth Sense: a house extension, enhancing one of the character's
 * Sixth Sense categories the same way. Type II: a technique (no bonus to notice; it does something new).
 */
export const SENSE_KINDS = { sight: "Sight", hearing: "Hearing", smell: "Smell", taste: "Taste", touch: "Touch", sixth: "Sixth Sense", technique: "Technique" };
export const PHYSICAL_SENSES = ["sight", "hearing", "smell", "taste", "touch"];
/** The book's examples of Type II techniques (p. 22), offered as suggestions. */
export const SENSE_TECHNIQUES = ["Electric current detection", "Infravision", "Magnetic field detection", "Microscopic vision", "Radar sense", "Radio reception",
  "Sonar detection", "Ultrasonic hearing", "Ultravision", "Vibration detection", "X-ray vision"];


/**
 * The sense a Flare overloads (p. 33: "can also be generalised to cover other senses"): set on
 * the weapon, Sight by default. A Sixth Sense Flare names the category it overwhelms.
 */
export const FLARE_SENSES = {
  sight: { label: "Sight", lost: "Blinded", verb: "blinded" },
  hearing: { label: "Hearing", lost: "Deafened", verb: "deafened" },
  smell: { label: "Smell", lost: "Can't smell", verb: "left unable to smell" },
  taste: { label: "Taste", lost: "Can't taste", verb: "left unable to taste" },
  touch: { label: "Touch", lost: "Numbed", verb: "numbed" },
  sixth: { label: "Sixth Sense", lost: "Sixth Sense overwhelmed", verb: "overwhelmed" }
};

/** How unspent Character and Skill Points count toward the icon (world setting pointsAlert). */
export const POINTS_ALERT_MODES = {
  page: "Listed only, not counted on the icon",
  viewed: "Counted until the list is opened, then not until the points change",
  toggle: "Counted until dismissed on the list, then not until the points change",
  always: "Counted until spent"
};
