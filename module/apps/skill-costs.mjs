import { SKILLS, COMBAT_SKILLS } from "../config.mjs";
import { SYSTEM_ID, skillCostPreset } from "../settings.mjs";
import { SKILL_COST_PRESETS } from "../skill-cost-presets.mjs";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

const TAB_LABELS = { body: "Body", mind: "Mind", soulVariable: "Soul & Variable" };

/**
 * GM form for this world's cost per rank of every built-in skill.
 * Only values that differ from the default are stored, so changing a default later still applies.
 */
export class SkillCostConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tristat-skill-costs",
    tag: "form",
    classes: ["tristat", "skill-costs"],
    window: { title: "Tri-Stat: Skill costs", icon: "fa-solid fa-coins", resizable: true },
    position: { width: 600, height: 720 },
    form: { handler: SkillCostConfig.#onSubmit, closeOnSubmit: true },
    actions: { resetDefaults: SkillCostConfig.#onResetDefaults }
  };

  static PARTS = {
    form: { template: "systems/tristat-dx/templates/apps/skill-costs.hbs", scrollable: [""] }
  };

  /** @override */
  async _prepareContext(options) {
    const set = game.settings.get(SYSTEM_ID, "skillCosts") ?? {};
    // A genre picked (Skill cost genre setting): its Table 4-3 costs, read-only. Custom: editable.
    const preset = SKILL_COST_PRESETS[skillCostPreset()] ?? null;
    const row = (group, key, cfg) => {
      if (preset) { const c = preset[group]?.[key]; return { key, label: cfg.label, name: `${group}.${key}`, default: cfg.cost, value: c ?? "", unavailable: c === null, changed: false }; }
      const value = set[group]?.[key];
      return { key, label: cfg.label, name: `${group}.${key}`, default: cfg.cost, value: Number.isFinite(value) ? value : cfg.cost, changed: Number.isFinite(value) && value !== cfg.cost };
    };
    const sections = Object.entries(TAB_LABELS).map(([tab, label]) => ({
      label,
      rows: Object.entries(SKILLS).filter(([, c]) => c.tab === tab).map(([k, c]) => row("skills", k, c))
    }));
    sections.push({ label: "Combat", rows: Object.entries(COMBAT_SKILLS).map(([k, c]) => row("combat", k, c)) });
    return { sections, preset: preset?.label ?? "", locked: !!preset };
  }

  static async #onSubmit(event, form, formData) {
    if (SKILL_COST_PRESETS[skillCostPreset()]) return;   // a genre's costs aren't edited here
    const data = foundry.utils.expandObject(formData.object);
    const out = { skills: {}, combat: {} };
    for (const [group, table] of [["skills", SKILLS], ["combat", COMBAT_SKILLS]]) {
      for (const [key, cfg] of Object.entries(table)) {
        const v = Number(data[group]?.[key]);
        if (Number.isInteger(v) && v >= 0 && v !== cfg.cost) out[group][key] = v;
      }
    }
    await game.settings.set(SYSTEM_ID, "skillCosts", out);
  }

  static async #onResetDefaults() {
    await game.settings.set(SYSTEM_ID, "skillCosts", { skills: {}, combat: {} });
    this.render();
  }
}
