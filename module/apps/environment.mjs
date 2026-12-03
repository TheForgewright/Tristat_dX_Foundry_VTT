/**
 * Deal Damage, for the GM: a button in the Token tools of the scene controls opens this window. Falls, collisions
 * and knockback into objects (book pp. 69-70, Table 8-7), or any other damage, applied to the selected tokens
 * (characters and vehicles) through the normal hit code (Force Field, Armour, the hit questions, Health, Shock), or
 * straight to Health when it ignores protection. Falls carry the damage type "falling" and collisions "collision";
 * other damage carries the types the GM gives it. Falls can be halved for a successful Acrobatics break fall.
 * The damage is always the full amount (no damage roll).
 */
import { crashDamage, fallDamage } from "../rules.mjs";
import { applyHit } from "../rolls.mjs";
import { parseTags, tagField, tagsFromForm, tagText } from "../damage-types.mjs";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

export const IMPACT_KINDS = { fall: "Falling (height)", crash: "Collision (speed)", knockback: "Knocked back into an object", other: "Other (set the damage and its types)" };

/**
 * Knocked back into an object (book p. 70): 1 damage per metre of knockback, at most 5 × the
 * object's Armour rating (Breaking Objects, p. 82).
 */
export function knockbackImpact(metres, objectArmour) {
  return Math.max(0, Math.min(Math.floor(Number(metres) || 0), 5 * Math.max(0, Number(objectArmour) || 0)));
}

/** The damage the window's choices come to. */
export function impactDamage({ kind, metres, kph, amount, breakFall, knockMetres, objectArmour }) {
  const base = kind === "fall" ? fallDamage(metres) : kind === "crash" ? crashDamage(kph)
    : kind === "knockback" ? knockbackImpact(knockMetres, objectArmour) : Math.max(0, Number(amount) || 0);
  return kind === "fall" && breakFall ? Math.floor(base / 2) : base;
}

/** The damage types the choices carry: "falling" for a fall, "collision" for a crash or knockback, else the GM's. Pure. */
export function impactTags(kind, tags = []) {
  return kind === "fall" ? ["falling"] : kind === "crash" || kind === "knockback" ? ["collision"] : parseTags(tags);
}

export class EnvironmentDamage extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tristat-environment",
    classes: ["tristat", "environment-damage"],
    window: { title: "Deal Damage", icon: "fa-solid fa-burst", resizable: true },
    position: { width: 420 },
    tag: "form",
    form: { handler: EnvironmentDamage.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: { apply: EnvironmentDamage.#onApply }
  };

  static PARTS = { form: { template: "systems/tristat-dx/templates/apps/environment.hbs" } };

  state_ = { kind: "fall", metres: 10, kph: 50, amount: 20, bypass: false, breakFall: false, knockMetres: 20, objectArmour: 10, objectName: "", what: "", tags: [] };

  /** Selected tokens that can take a hit. */
  #targets() {
    const actors = (globalThis.canvas?.tokens?.controlled ?? []).map(t => t.actor).filter(a => a && ["character", "vehicle"].includes(a.type));
    return [...new Set(actors)];
  }

  #mode() { return game.settings.get("tristat-dx", "damageTypeMode"); }
  #list() { return game.settings.get("tristat-dx", "damageTypeList"); }

  async _prepareContext() {
    const s = this.state_;
    return { state: s, kinds: IMPACT_KINDS, damage: impactDamage(s),
      isFall: s.kind === "fall", isCrash: s.kind === "crash", isOther: s.kind === "other", isKnockback: s.kind === "knockback",
      knockCapped: s.kind === "knockback" && Math.floor(Number(s.knockMetres) || 0) > 5 * (Number(s.objectArmour) || 0),
      tagField: tagField(this.#mode(), this.#list(), s.tags), presetTags: s.kind === "other" ? "" : tagText(impactTags(s.kind)),
      targets: this.#targets().map(a => a.name) };
  }

  static async #onChange(event, form, formData) {
    const d = foundry.utils.expandObject(formData.object);
    const s = this.state_;
    const tags = s.kind === "other" && (d.tagsText !== undefined || d.tagPick !== undefined)
      ? tagsFromForm(this.#mode(), this.#list(), s.tags, { text: d.tagsText, picks: d.tagPick }) : s.tags;
    Object.assign(s, { kind: d.kind ?? s.kind, metres: Number(d.metres ?? s.metres) || 0, kph: Number(d.kph ?? s.kph) || 0, amount: Number(d.amount ?? s.amount) || 0,
      bypass: !!d.bypass, breakFall: !!d.breakFall, tags,
      knockMetres: Number(d.knockMetres ?? s.knockMetres) || 0, objectArmour: Number(d.objectArmour ?? s.objectArmour) || 0,
      objectName: d.objectName ?? s.objectName, what: d.what ?? s.what });
    this.render();
  }

  static async #onApply() {
    const targets = this.#targets();
    if (!targets.length) return ui.notifications.warn("Select the tokens that take it first.");
    const s = this.state_;
    const damage = impactDamage(s);
    const tags = impactTags(s.kind, s.tags);
    const what = s.kind === "fall" ? `Fall of ${s.metres} m${s.breakFall ? ", break fall (half)" : ""}`
      : s.kind === "crash" ? `Collision at ${s.kph} kph`
      : s.kind === "knockback" ? `Knocked back ${s.knockMetres} m into ${s.objectName || "an object"} (Armour ${s.objectArmour}; 1 per metre, at most 5 × its Armour, p. 70)`
      : (s.what || "Damage");
    const table = s.kind === "fall" || s.kind === "crash" ? " (Table 8-7, p. 69)" : "";
    const typed = tags.length ? ` Type: ${tags.join(", ")}.` : "";
    for (const actor of targets) await applyHit(damage, { actorUuid: actor.uuid, unprotected: s.bypass, damageTypes: tags, sizeDamage: false,
      source: `${what}: ${damage} damage${table}.${typed}` });
    this.render();
  }
}

/** The GM's button in the Token tools. */
export function registerEnvironment() {
  Hooks.on("getSceneControlButtons", controls => {
    const tokens = controls.tokens ?? controls.token;
    if (!tokens?.tools) return;
    tokens.tools.tristatEnvironment = {
      name: "tristatEnvironment", title: "Deal Damage: falls, collisions and other damage", icon: "fa-solid fa-burst",
      order: Object.keys(tokens.tools).length + 1, button: true, visible: !!game.user?.isGM,
      onChange: () => new EnvironmentDamage().render(true)
    };
    // A round passes outside combat: Regeneration, burns and buffs counting down move on one round.
    tokens.tools.tristatRoundPasses = {
      name: "tristatRoundPasses", title: "A round passes (outside combat): Regeneration, burns and buffs that last some rounds move on one round. Selected characters, or everyone", icon: "fa-solid fa-hourglass-half",
      order: Object.keys(tokens.tools).length + 1, button: true, visible: !!game.user?.isGM,
      onChange: () => import("../scene-over.mjs").then(m => m.aRoundPasses())
    };
    // Scene over: scene buffs end, Damage Conversions clear.
    tokens.tools.tristatSceneOver = {
      name: "tristatSceneOver", title: "Scene over: rounds left run out, scene buffs end, Damage Conversions clear", icon: "fa-solid fa-flag-checkered",
      order: Object.keys(tokens.tools).length + 1, button: true, visible: !!game.user?.isGM,
      onChange: () => import("../scene-over.mjs").then(m => m.sceneOver())
    };
    // Session reset: per-session uses back to full.
    tokens.tools.tristatSessionReset = {
      name: "tristatSessionReset", title: "Session reset: re-rolls and uses back to full", icon: "fa-solid fa-rotate-left",
      order: Object.keys(tokens.tools).length + 1, button: true, visible: !!game.user?.isGM,
      onChange: () => import("../session-reset.mjs").then(m => m.sessionReset())
    };
    // Multi-day rest: everyone rests for the days entered.
    tokens.tools.tristatRest = {
      name: "tristatRest", title: "Rest: every character rests for some days", icon: "fa-solid fa-bed",
      order: Object.keys(tokens.tools).length + 1, button: true, visible: !!game.user?.isGM,
      onChange: () => import("../rest.mjs").then(m => m.multiDayRest())
    };
  });
  // The target list follows token selection while the window is open.
  Hooks.on("controlToken", () => foundry.applications.instances.get("tristat-environment")?.render());
}
