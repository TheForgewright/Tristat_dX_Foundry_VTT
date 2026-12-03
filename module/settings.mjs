import { SKILL_COST_PRESETS } from "./skill-cost-presets.mjs";
import { DIE_SIZES, DEFAULT_DIE, SKILLS, COMBAT_SKILLS, POINTS_ALERT_MODES } from "./config.mjs";
import { limitsFor } from "./limits.mjs";

export const SYSTEM_ID = "tristat-dx";

/** Register world settings. Called from the init hook, before anything reads them. */
export function registerSettings() {
  game.settings.register(SYSTEM_ID, "dieSize", {
    name: "TRISTAT.Settings.dieSize.name",
    hint: "TRISTAT.Settings.dieSize.hint",
    scope: "world",
    config: true,
    type: Number,
    choices: Object.fromEntries(Object.entries(DIE_SIZES).map(([d, cfg]) => [d, cfg.label])),
    default: DEFAULT_DIE,
    requiresReload: true
  });

  // Skill cost genre (book Table 4-3): one of the book's 30 genre columns, or Custom
  // (the GM's own costs from the Skill costs form). Multi-Genre is the book's default.
  game.settings.register(SYSTEM_ID, "skillCostPreset", {
    name: "TRISTAT.Settings.skillCostPreset.name",
    hint: "TRISTAT.Settings.skillCostPreset.hint",
    scope: "world", config: true, type: String, default: "multiGenre",
    choices: { ...Object.fromEntries(Object.entries(SKILL_COST_PRESETS).map(([k, p]) => [k, p.label])), custom: "Custom (set the costs yourself)" },
    onChange: refreshCharacters
  });

  // Per-world skill costs set by the GM: { skills: { law: 2, ... }, combat: { archery: 4, ... } }.
  // Anything not set uses the default in config.mjs. Edited through the Skill costs form (apps/skill-costs.mjs).
  game.settings.register(SYSTEM_ID, "skillCosts", {
    scope: "world",
    config: false,
    type: Object,
    default: { skills: {}, combat: {} },
    // Recalculate every character so new costs show at once.
    onChange: refreshCharacters
  });

  // Which data migrations have run in this world (effect-migration.mjs).
  game.settings.register(SYSTEM_ID, "effectsMigration", { scope: "world", config: false, type: Number, default: 0 });


  // Character creation (Tables 2-1, 4-1): what new characters start with; 0 = from the game dice.
  game.settings.register(SYSTEM_ID, "startingCharacterPoints", {
    name: "TRISTAT.Settings.startingCharacterPoints.name",
    hint: "TRISTAT.Settings.startingCharacterPoints.hint",
    scope: "world", config: true, type: Number, default: 0
  });
  game.settings.register(SYSTEM_ID, "startingSkillPoints", {
    name: "TRISTAT.Settings.startingSkillPoints.name",
    hint: "TRISTAT.Settings.startingSkillPoints.hint",
    scope: "world", config: true, type: Number, default: 0
  });
  // Variable Stat Costs (optional rule, Table 2-2): only the Character Points spent on Stats change.
  game.settings.register(SYSTEM_ID, "variableStatCosts", {
    name: "TRISTAT.Settings.variableStatCosts.name",
    hint: "TRISTAT.Settings.variableStatCosts.hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshCharacters
  });

  // Optional rules, per game.
  // Energy Points (p. 57): on = every character has them; off = each character chooses on its sheet
  // (so a player can still take Burns Energy or Uses Energy in a game that doesn't use them).
  game.settings.register(SYSTEM_ID, "energyForAll", {
    name: "TRISTAT.Settings.energyForAll.name",
    hint: "TRISTAT.Settings.energyForAll.hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshCharacters
  });
  // Shock (optional rule, p. 58 / p. 70): Shock Value, Shock checks and stunning.
  game.settings.register(SYSTEM_ID, "shockRule", {
    name: "TRISTAT.Settings.shockRule.name",
    hint: "TRISTAT.Settings.shockRule.hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshCharacters
  });
  // Critical injuries (optional rule, p. 70): needs Shock.
  game.settings.register(SYSTEM_ID, "criticalInjuries", {
    name: "TRISTAT.Settings.criticalInjuries.name",
    hint: "TRISTAT.Settings.criticalInjuries.hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshCharacters
  });
  // Knockback (optional rule, p. 70).
  game.settings.register(SYSTEM_ID, "knockbackRule", {
    name: "TRISTAT.Settings.knockbackRule.name",
    hint: "TRISTAT.Settings.knockbackRule.hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshCharacters
  });
  // Effects based on damage inflicted (optional, p. 33): Drain and the like scale with every 10 damage, not the level.
  game.settings.register(SYSTEM_ID, "effectsByDamage", {
    name: "TRISTAT.Settings.effectsByDamage.name",
    hint: "TRISTAT.Settings.effectsByDamage.hint",
    scope: "world", config: true, type: Boolean, default: false
  });
  // Fixed damage (optional, p. 69): every hit does the attack's maximum damage, no damage roll.
  game.settings.register(SYSTEM_ID, "fixedDamage", {
    name: "TRISTAT.Settings.fixedDamage.name",
    hint: "TRISTAT.Settings.fixedDamage.hint",
    scope: "world", config: true, type: Boolean, default: false
  });
  // Damage types on weapons (read by Achilles Heel, Damage Absorption, Damage Conversion): typed freely, or the GM's list.
  // Character check: how unspent Character and Skill Points count toward the sheet's icon.
  game.settings.register(SYSTEM_ID, "pointsAlert", {
    name: "TRISTAT.Settings.pointsAlert.name",
    hint: "TRISTAT.Settings.pointsAlert.hint",
    scope: "world", config: true, type: String, default: "toggle",
    choices: POINTS_ALERT_MODES,
    onChange: refreshCharacters
  });
  game.settings.register(SYSTEM_ID, "damageTypeMode", {
    name: "TRISTAT.Settings.damageTypeMode.name",
    hint: "TRISTAT.Settings.damageTypeMode.hint",
    scope: "world", config: true, type: String, default: "free",
    choices: { free: "Typed freely", list: "From the list below" }
  });
  game.settings.register(SYSTEM_ID, "damageTypeList", {
    name: "TRISTAT.Settings.damageTypeList.name",
    hint: "TRISTAT.Settings.damageTypeList.hint",
    scope: "world", config: true, type: String, default: "fire, cold, electricity, acid, sonic, silver, wood, magic, holy"
  });
  // Margin-based defence (optional, p. 69): a defence that beats the check but not the attack's margin halves the damage.
  game.settings.register(SYSTEM_ID, "marginDefence", {
    name: "TRISTAT.Settings.marginDefence.name",
    hint: "TRISTAT.Settings.marginDefence.hint",
    scope: "world", config: true, type: Boolean, default: false
  });
  // Recovery (p. 71): Health back per hour instead of per day, for less "realistic" campaigns.
  game.settings.register(SYSTEM_ID, "healthPerHour", {
    name: "TRISTAT.Settings.healthPerHour.name",
    hint: "TRISTAT.Settings.healthPerHour.hint",
    scope: "world", config: true, type: Boolean, default: false
  });
  // Pushing Attributes (optional, p. 72): a Pushed points box beside each attribute to track points put toward it.
  game.settings.register(SYSTEM_ID, "pushingAttributes", {
    name: "TRISTAT.Settings.pushingAttributes.name",
    hint: "TRISTAT.Settings.pushingAttributes.hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshCharacters
  });
  // Homebrew: a natural 2X fails a Shock check even at or under Soul (p. 60), and the book's
  // formula (rounds = roll − Soul) gives 0 rounds; this makes it 1.
  game.settings.register(SYSTEM_ID, "naturalShockStun", {
    name: "TRISTAT.Settings.naturalShockStun.name",
    hint: "TRISTAT.Settings.naturalShockStun.hint",
    scope: "world", config: true, type: Boolean, default: false
  });
  // Homebrew: Backlash checks each round for attributes left on, once the round-start windows are in.
  game.settings.register(SYSTEM_ID, "backlashEachRound", {
    name: "TRISTAT.Settings.backlashEachRound.name",
    hint: "TRISTAT.Settings.backlashEachRound.hint",
    scope: "world", config: true, type: Boolean, default: false
  });
  // Homebrew: a weapon dropped on a character with no Armour and no HP gets
  // Armour = its damage value and HP = 5 × that; the weapons table then shows Armour and HP.
  game.settings.register(SYSTEM_ID, "weaponHitPoints", {
    name: "TRISTAT.Settings.weaponHitPoints.name",
    hint: "TRISTAT.Settings.weaponHitPoints.hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshCharacters
  });
  // Round length: turns per-time Energy costs and Activation Time into rounds.
  game.settings.register(SYSTEM_ID, "secondsPerRound", {
    name: "TRISTAT.Settings.secondsPerRound.name",
    hint: "TRISTAT.Settings.secondsPerRound.hint",
    scope: "world", config: true, type: Number, default: 5, range: { min: 1, max: 10, step: 1 }
  });
  // Book option (p. 61): initiative rolled once for the whole combat.
  game.settings.register(SYSTEM_ID, "initiativeOncePerCombat", {
    name: "TRISTAT.Settings.initiativeOncePerCombat.name",
    hint: "TRISTAT.Settings.initiativeOncePerCombat.hint",
    scope: "world", config: true, type: Boolean, default: false
  });
  // Wound penalties (p. 69): −2 / −4 / −6 to checks at 75% / 50% / 25% health.
  game.settings.register(SYSTEM_ID, "woundPenalties", {
    name: "TRISTAT.Settings.woundPenalties.name",
    hint: "TRISTAT.Settings.woundPenalties.hint",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: refreshCharacters
  });
}

/** A setting's value, or `fallback` before settings exist (tests, early init). */
export function setting(key, fallback) {
  try { return game.settings.get(SYSTEM_ID, key); } catch { return fallback; }
}

/** Recalculate and redraw every character (after a rule setting changes). */
function refreshCharacters() {
  for (const actor of game.actors ?? []) {
    if (actor.type !== "character") continue;
    actor.reset();
    actor.sheet?.rendered && actor.sheet.render();
  }
}

/** The current world's die size and limits. */
/**
 * Starting points for new characters: the GM's settings, or from the game dice when left at 0
 * (Table 2-1 range, low end; Table 4-1).
 */
export function startingPoints() {
  const limits = currentLimits();
  const cp = Number(game.settings.get(SYSTEM_ID, "startingCharacterPoints")) || 0;
  const sp = Number(game.settings.get(SYSTEM_ID, "startingSkillPoints")) || 0;
  return { characterPoints: cp || (parseInt(limits.characterPoints) || 0), skillPoints: sp || (limits.skillPoints ?? 0) };
}

export function currentLimits() {
  return limitsFor(game.settings.get(SYSTEM_ID, "dieSize"));
}

/** The world's skill cost genre: a SKILL_COST_PRESETS key, or "custom". */
export function skillCostPreset() {
  let key;
  try { key = game.settings.get(SYSTEM_ID, "skillCostPreset"); } catch { key = undefined; }
  return key === "custom" || SKILL_COST_PRESETS[key] ? key : "custom";   // (older worlds: their saved costs)
}

/**
 * Cost per rank of a built-in skill in this world. group = "skills" or "combat". With a genre picked,
 * its Table 4-3 column (null = not available in that genre); with Custom, the GM's costs over the defaults.
 */
export function skillCost(group, key) {
  const preset = SKILL_COST_PRESETS[skillCostPreset()];
  if (preset) { const c = preset[group]?.[key]; return c === undefined ? null : c; }
  const table = group === "combat" ? COMBAT_SKILLS : SKILLS;
  const set = game.settings.get(SYSTEM_ID, "skillCosts")?.[group]?.[key];
  return Number.isFinite(set) ? set : table[key]?.cost;
}
