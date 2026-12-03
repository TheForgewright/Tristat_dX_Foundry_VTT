/**
 * Skill roll window: opened by a skill's dice on the sheet. Shows what the skill
 * rolls against, and takes the difficulty (Table 7-1, by game die) and any other modifier before rolling.
 * Also the plain ACV check (kind "acv"): a modifier only, no difficulty.
 */
import { DIFFICULTY, DIFFICULTY_DICE, SKILLS } from "../config.mjs";
import { rollSkill, rollSkillLine, rollCustomSkill, rollStat, rollCombatValue } from "../rolls.mjs";
import { needsStatChoice } from "../rules.mjs";

const STAT_LABELS = { body: "Body", mind: "Mind", soul: "Soul" };

/**
 * Save a picked Stat on a "choice" skill (built-in, line or custom), as the sheet's Stat buttons do.
 * @param {Actor} actor
 * @param {{kind:"skill"|"line"|"custom", key?:string, id?:string}} ref
 */
export async function saveSkillStat(actor, ref, stat) {
  const src = actor._source?.system ?? actor.system;
  const { kind, key, id } = ref;
  if (kind === "skill") return actor.update({ [`system.skills.${key}.choice`]: stat });
  if (kind === "line") {
    const lines = foundry.utils.deepClone(src.skills?.[key]?.lines ?? []);
    const line = lines.find(l => l.id === id);
    if (line) { line.choice = stat; return actor.update({ [`system.skills.${key}.lines`]: lines }); }
  }
  if (kind === "custom") {
    const rows = foundry.utils.deepClone(src.customSkills ?? []);
    const row = rows.find(r => r.id === id);
    if (row) { row.choice = stat; return actor.update({ "system.customSkills": rows }); }
  }
  return null;
}

/**
 * A built-in skill rolled from elsewhere (a vehicle control check): when its Stat isn't picked, ask once and save it.
 * @returns {Promise<boolean>} false when the player closed the question
 */
export async function ensureSkillStat(actor, key) {
  const cfg = SKILLS[key];
  const choices = needsStatChoice(cfg?.stat, actor.system.skills?.[key]?.choice, cfg?.choices);
  if (!choices) return true;
  const radios = choices.map((st, i) => `<label class="toggle-inline"><input type="radio" name="stat" value="${st}"${i ? "" : " checked"}> ${STAT_LABELS[st]}</label>`).join("");
  const stat = await foundry.applications.api.DialogV2.wait({
    window: { title: `${cfg.label}: which Stat?`, icon: "fa-solid fa-dice" }, rejectClose: false,
    content: `<div class="tristat"><p>${actor.name}'s ${cfg.label} has no Stat picked. Roll it with:</p>${radios}<p class="hint">Saved on the skill; change it on the sheet.</p></div>`,
    buttons: [{ action: "go", label: "Roll", icon: "fa-solid fa-dice", default: true, callback: (event, button) => button.form.querySelector('input[name="stat"]:checked')?.value }, { action: "cancel", label: "Cancel" }]
  });
  if (!STAT_LABELS[stat]) return false;
  await saveSkillStat(actor, { kind: "skill", key }, stat);
  return true;
}

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

/** The difficulty modifier for this game's die (Table 7-1). */
export function difficultyMod(key, die) {
  const col = DIFFICULTY_DICE.indexOf(Number(die));
  return DIFFICULTY[key]?.mods[col === -1 ? 2 : col] ?? 0;
}

export class SkillRollWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    classes: ["tristat", "skill-roll"],
    window: { icon: "fa-solid fa-dice", resizable: false },
    position: { width: 340 },
    tag: "form",
    form: { handler: SkillRollWindow.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: { roll: SkillRollWindow.#onRoll }
  };

  static PARTS = { form: { template: "systems/tristat-dx/templates/apps/skill-roll.hbs" } };

  /**
   * @param {Actor} actor
   * @param {{kind:"skill"|"line"|"custom", key?:string, id?:string}} ref
   */
  constructor(actor, ref, options = {}) {
    super({ ...options, id: `tristat-skill-${actor.id}-${foundry.utils.randomID(6)}` });
    this.actor = actor;
    this.ref = ref;
    this.state_ = { difficulty: "average", situational: 0, stat: "" };
  }

  /** The Stats to pick from when this skill's Stat isn't picked yet, or null. */
  #statChoices() {
    const s = this.actor.system, { kind, key, id } = this.ref;
    if (kind === "skill") return needsStatChoice(SKILLS[key]?.stat, s.skills?.[key]?.choice, SKILLS[key]?.choices);
    if (kind === "line") { const l = s.skills?.[key]?.lines?.find(x => x.id === id); return l ? needsStatChoice(SKILLS[key]?.stat, l.choice, SKILLS[key]?.choices) : null; }
    if (kind === "custom") { const r = s.customSkills?.find(x => x.id === id); return r ? needsStatChoice(r.stat, r.choice) : null; }
    return null;
  }

  /** The skill's name and what it rolls against before modifiers. */
  #skill() {
    const s = this.actor.system, { kind, key, id } = this.ref;
    if (kind === "acv") return { label: "ACV", target: Number(s.acv) || 0, isCombat: true };
    if (kind === "stat") return s.totals?.[key] !== undefined ? { label: { body: "Body", mind: "Mind", soul: "Soul" }[key] ?? key, target: (Number(s.totals[key]) || 0) + (Number(s.checkMods?.[key]) || 0), isStat: true } : null;
    if (kind === "line") { const l = s.skills?.[key]?.lines?.find(x => x.id === id); return l ? { label: `${SKILLS[key]?.label ?? key}: ${l.name || "(unnamed)"}`, target: l.target } : null; }
    if (kind === "custom") { const r = s.customSkills?.find(x => x.id === id); return r ? { label: r.name || "Custom skill", target: r.target } : null; }
    const row = s.skills?.[key];
    return row ? { label: SKILLS[key]?.label ?? key, target: row.target } : null;
  }

  get title() { const s = this.#skill(); return `${s?.isCombat ? "Combat value" : s?.isStat ? "Stat" : "Skill"} check: ${s?.label ?? ""}`; }

  #modifier() {
    const die = this.actor.system.die ?? globalThis.game?.settings?.get?.("tristat-dx", "dieSize") ?? 8;
    const diff = this.ref.kind === "acv" ? 0 : difficultyMod(this.state_.difficulty, die);
    const sit = Number(this.state_.situational) || 0;
    const parts = [];
    if (diff) parts.push(`${DIFFICULTY[this.state_.difficulty].label.toLowerCase()} ${diff > 0 ? "+" : ""}${diff}`);
    if (sit) parts.push(`other ${sit > 0 ? "+" : ""}${sit}`);
    return { mod: diff + sit, parts };
  }

  async _prepareContext() {
    const skill = this.#skill();
    const choices = skill ? this.#statChoices() : null;
    if (choices && !choices.includes(this.state_.stat)) this.state_.stat = "";
    const picked = this.state_.stat;
    // Unpicked, the target holds no Stat: add the one being picked (with its check modifiers), as the sheet will.
    if (choices && picked) skill.target = (Number(skill.target) || 0) + (Number(this.actor.system.totals?.[picked]) || 0) + (Number(this.actor.system.checkMods?.[picked]) || 0);
    const pickStat = choices ? choices.map(st => ({ stat: st, label: STAT_LABELS[st], checked: st === picked })) : null;
    const m = this.#modifier();
    const die = this.actor.system.die ?? 8;
    return { skill, pickStat, ready: !choices || !!picked, state: this.state_, noDifficulty: this.ref.kind === "acv", base: skill?.target ?? 0, mod: m.mod, parts: m.parts, final: (skill?.target ?? 0) + m.mod,
      difficulties: Object.fromEntries(Object.entries(DIFFICULTY).map(([k, d]) => [k, `${d.label} (${difficultyMod(k, die) > 0 ? "+" : ""}${difficultyMod(k, die)})`])) };
  }

  static async #onChange(event, form, formData) {
    const d = formData.object;
    this.state_.difficulty = d.difficulty ?? this.state_.difficulty;
    this.state_.situational = Number(d.situational) || 0;
    if (d.stat !== undefined) this.state_.stat = d.stat ?? "";
    this.render();
  }

  static async #onRoll() {
    const extra = this.#modifier();
    const { kind, key, id } = this.ref;
    if (this.#statChoices()) {
      if (!this.state_.stat) return ui.notifications.warn("Pick the Stat this skill rolls with first.");
      await saveSkillStat(this.actor, this.ref, this.state_.stat);
    }
    if (kind === "acv") await rollCombatValue(this.actor, "acv", extra);
    else if (kind === "stat") await rollStat(this.actor, key, extra);
    else if (kind === "line") await rollSkillLine(this.actor, key, id, extra);
    else if (kind === "custom") await rollCustomSkill(this.actor, id, extra);
    else await rollSkill(this.actor, key, extra);
    this.close();
  }
}
