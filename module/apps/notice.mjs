/**
 * Notice checks, for the GM: a button next to Deal Damage in the Token
 * tools. The book has no Perception skill: noticing is a Stat check on the Stat (or average of Stats, rounded
 * up) the GM picks (p. 60), often rolled secretly so a failure doesn't give away that something is there.
 * "Notice checks" effects add their amount (Heightened Awareness: +2 per level, p. 22). Heightened Senses adds +4 for a check using an enhanced
 * sense, +8 if that sense was taken twice (p. 22): the GM ticks the senses involved, and the character's
 * Heightened Senses picks (attribute `senses` rows) say which senses are enhanced; an attribute with no picks
 * falls back to the senses its name or notes mention. With several senses ticked, the best one counts.
 * Sixth Sense (p. 31): the window also lists the Sixth Sense categories the selected
 * characters have; only a character with that category can notice with it, and Heightened Senses can
 * sharpen a category (house extension).
 * Homebrew: "Default Notice Stats" sets which Stats are ticked when the window opens
 * (Mind otherwise); the GM can still change them in the window.
 */
import { statBase, checkModFor, applicableNested, isHeightenedSenses, isSixthSense } from "../rules.mjs";
import { postCheck } from "../rolls.mjs";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;
const STAT_LABELS = { body: "Body", mind: "Mind", soul: "Soul" };

/** The five senses, and the words that name each in an attribute's name or notes. */
export const SENSES = {
  sight: { label: "Sight", words: ["sight", "vision", "visual", "see", "eyes"] },
  hearing: { label: "Hearing", words: ["hearing", "hear", "audio", "ears"] },
  smell: { label: "Smell", words: ["smell", "scent", "olfactory", "nose"] },
  taste: { label: "Taste", words: ["taste"] },
  touch: { label: "Touch", words: ["touch", "tactile"] }
};

export { attributesOf, sixthSenseCategories } from "../senses.mjs";
import { attributesOf, sixthSenseCategories, key6 } from "../senses.mjs";
import { senseLostLabel } from "../senses.mjs";
import { blockedSenses, sensePenalty } from "../sensory-block.mjs";
import { impairedSenses } from "../defect-states.mjs";

/**
 * Heightened Awareness and Heightened Senses bonuses for a Notice check. Pure.
 * @param {{name:string, baseName?:string, level:number, notes?:string}[]} attrs
 * @param {string[]} senses  the senses the GM ticked
 * @param {number} awareness  the character's "Notice checks" effects (Heightened Awareness: +2 per level)
 * @returns {{awareness:number, senseBonus:number, sense:string, parts:string[]}}
 */
export function noticeBonuses(attrs, senses = [], awareness = 0) {
  awareness = Number(awareness) || 0;
  // How many times each sense was enhanced: the picks' levels, or (no picks) each mention in the name or notes.
  const count = {};
  const add = (k, v) => { count[k] = (count[k] ?? 0) + v; };
  for (const a of attrs.filter(x => isHeightenedSenses(x.name, x))) {
    const picks = (a.senses ?? []).filter(r => r.kind !== "technique" && r.kind !== "category");
    if ((a.senses ?? []).length) {   // any picks at all (techniques too): the name and notes aren't read
      for (const r of picks) add(r.kind === "sixth" ? (r.name?.trim() ? key6(r.name) : "sixth:*") : r.kind, Math.max(1, Math.min(2, Number(r.level) || 1)));
      continue;
    }
    const text = `${a.name} ${a.notes}`.toLowerCase();
    for (const [k, s] of Object.entries(SENSES)) {
      const hits = s.words.reduce((t, w) => t + (text.match(new RegExp(`\\b${w}\\b`, "g"))?.length ?? 0), 0);
      if (hits) add(k, hits);
    }
  }
  let senseBonus = 0, sense = "";
  for (const k of senses) {
    const times = (count[k] ?? 0) + (k.startsWith("sixth:") ? count["sixth:*"] ?? 0 : 0);
    const b = Math.min(2, times) * 4;
    if (b > senseBonus) { senseBonus = b; sense = k; }
  }
  const label = k => SENSES[k]?.label ?? `Sixth Sense: ${k.slice(6)}`;
  const parts = [...(awareness ? [`Notice effects ${awareness > 0 ? "+" : ""}${awareness}`] : []), ...(senseBonus ? [`Heightened Senses (${label(sense)}) +${senseBonus}`] : [])];
  return { awareness, senseBonus, sense, parts };
}

/** Whether any of these senses is one the character has (a physical sense, or a Sixth Sense category they have). */
function canSenseAny(attrs, senses = []) {
  if (!senses.length) return false;
  return canSense(attrs, senses);
}

/** Whether a character can notice with any of the ticked senses: physical senses always; a Sixth Sense category only if they have it. */
export function canSense(attrs, senses = []) {
  if (!senses.length || senses.some(k => SENSES[k])) return true;
  const have = new Set(sixthSenseCategories(attrs).map(c => c.key));
  return senses.some(k => have.has(k));
}

/** A character's Notice check value: the Stat (or the average, rounded up) + its check mods + the bonuses. */
/**
 * The ticked senses a character has lost to a Flare (Blinded, Senses overloaded): their keys
 * and labels. A "sixth:*" loss covers every Sixth Sense category. Pure.
 */
export function lostSenses(actor, senses = []) {
  const t = actor.flags?.["tristat-dx"] ?? {};
  const lost = new Set(Object.entries(t.senses ?? {}).filter(([, v]) => Number(v) > 0).map(([k]) => k));
  if (Number(t.blinded) > 0) lost.add("sight");
  // Sensory Impairment (p. 55): senses lost for good.
  const impaired = impairedSenses(actor.items).lost;
  return senses.filter(k => lost.has(k) || impaired[k] || (k.startsWith("sixth:") && lost.has("sixth:*")))
    .map(k => ({ key: k, label: impaired[k] && !lost.has(k) ? impaired[k] : k === "sight" ? "Blinded" : senseLostLabel(lost.has(k) ? k : "sixth:*") }));
}

export function noticeTarget(actor, { stats, senses, mod = 0 }) {
  const picked = stats.filter(s => STAT_LABELS[s]);
  const totals = actor.system?.totals ?? {};
  const base = picked.length ? statBase(picked.length === 1 ? picked[0] : "average", "", totals, picked) : 0;
  const checkMod = picked.length ? checkModFor(picked.length === 1 ? picked[0] : "average", "", actor.system?.checkMods ?? {}, picked) : 0;
  const attrs = attributesOf(actor);
  // Senses lost to a Flare don't count: no Heightened Senses bonus from them, and if every
  // ticked sense the character has is lost, the check fails automatically.
  const able = canSense(attrs, senses);
  const lost = lostSenses(actor, senses);
  const lostKeys = new Set(lost.map(l => l.key));
  const usable = senses.filter(k => !lostKeys.has(k));
  const autoFail = able && senses.length > 0 && !canSenseAny(attrs, usable) ? lost : null;
  const b = noticeBonuses(attrs, usable, actor.system?.effectBonus?.noticeBonus);
  if (lost.length && !autoFail) b.parts.push(`not using ${lost.map(l => l.label.toLowerCase()).join(", ")}`);
  // Sensory Block (p. 30): −4 a block on the senses used; the least blocked of them counts. A sense Sensory Impairment
  // diminishes (p. 55) is −4 the same way.
  const blocked = blockedSenses(actor);
  const diminished = impairedSenses(actor.items).diminished;
  for (const [k, v] of Object.entries(diminished)) blocked[k] = (blocked[k] ?? 0) + v;
  const block = sensePenalty(blocked, usable, Object.keys(diminished).some(k => usable.includes(k)) ? "Senses impaired or blocked" : "Sensory Block");
  b.parts.push(...block.parts);
  return { base, checkMod, ...b, blockPenalty: block.penalty, able, autoFail, mod: Number(mod) || 0, target: base + checkMod + b.awareness + b.senseBonus + block.penalty + (Number(mod) || 0),
    statText: picked.length === 1 ? STAT_LABELS[picked[0]] : `average of ${picked.map(s => STAT_LABELS[s]).join(" and ")} (rounded up)` };
}

export class NoticeCheck extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tristat-notice",
    classes: ["tristat", "notice-check"],
    window: { title: "Notice check", icon: "fa-solid fa-eye", resizable: true },
    position: { width: 440 },
    tag: "form",
    form: { handler: NoticeCheck.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: { roll: NoticeCheck.#onRoll }
  };

  static PARTS = { form: { template: "systems/tristat-dx/templates/apps/notice.hbs" } };

  // Who sees the card: a blind GM roll by default; public; or private to the character's players.
  state_ = { stats: defaultNoticeStats(), senses: [], mod: 0, mode: "blind" };

  #targets() {
    const actors = (globalThis.canvas?.tokens?.controlled ?? []).map(t => t.actor).filter(a => a?.type === "character");
    return [...new Set(actors)];
  }

  async _prepareContext() {
    const s = this.state_;
    return {
      state: s, modes: NOTICE_MODES,
      stats: Object.entries(STAT_LABELS).map(([k, label]) => ({ key: k, label, checked: s.stats.includes(k) })),
      senses: [...Object.entries(SENSES).map(([k, v]) => ({ key: k, label: v.label })), ...this.#categories().map(c => ({ key: c.key, label: `Sixth Sense: ${c.label}` }))]
        .map(x => ({ ...x, checked: s.senses.includes(x.key), field: x.key.replace(/[^a-z0-9]+/gi, "_") })),
      noStat: !s.stats.length,
      rows: this.#targets().map(a => { const t = noticeTarget(a, s); return { name: a.name, target: t.target, able: t.able, autoFail: t.autoFail ? t.autoFail.map(l => l.label).join(", ") : "", parts: [`${t.statText} ${t.base}`, ...(t.checkMod ? [`check mods ${t.checkMod > 0 ? "+" : ""}${t.checkMod}`] : []), ...t.parts, ...(t.mod ? [`modifier ${t.mod > 0 ? "+" : ""}${t.mod}`] : [])].join(", ") }; })
    };
  }

  /** Sixth Sense categories the selected characters have. */
  #categories() {
    const out = [];
    for (const a of this.#targets()) for (const c of sixthSenseCategories(attributesOf(a))) if (!out.some(o => o.key === c.key)) out.push(c);
    return out;
  }

  static async #onChange(event, form, formData) {
    const d = foundry.utils.expandObject(formData.object);
    this.state_.stats = Object.keys(STAT_LABELS).filter(k => d.stat?.[k]);
    const all = [...Object.keys(SENSES), ...this.#categories().map(c => c.key)];
    this.state_.senses = all.filter(k => d.sense?.[k.replace(/[^a-z0-9]+/gi, "_")]);
    this.state_.mod = Number(d.mod) || 0;
    this.state_.mode = NOTICE_MODES[d.mode] ? d.mode : this.state_.mode;
    this.render();
  }

  static async #onRoll() {
    const s = this.state_;
    const targets = this.#targets();
    if (!targets.length) return ui.notifications.warn("Select the tokens making the check first.");
    if (!s.stats.length) return ui.notifications.warn("Tick at least one Stat.");
    for (const actor of targets) {
      const t = noticeTarget(actor, s);
      if (!t.able) continue;   // no Sixth Sense for what's ticked: nothing to roll
      // Every ticked sense lost to a Flare: fails without a roll.
      if (t.autoFail) {
        await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), ...noticeAudience(actor, s.mode),
          content: `<div class="tristat chat-card"><header class="card-header"><img src="${actor.img}" alt="" width="32" height="32"><h3>Notice</h3></header><p class="card-check"><strong>Automatically fails:</strong> ${actor.name} is ${t.autoFail.map(l => l.label.toLowerCase()).join(", ")}.</p></div>` });
        continue;
      }
      await postCheck(actor, {
        title: "Notice", subtitle: `${t.statText[0].toUpperCase()}${t.statText.slice(1)} check${s.senses.length ? ` · ${s.senses.map(k => SENSES[k]?.label ?? `Sixth Sense: ${this.#categories().find(c => c.key === k)?.label ?? k.slice(6)}`).join(", ")}` : ""}`,
        img: actor.img, target: t.target, successText: "Notices", failText: "Doesn't notice",
        notes: () => [`${t.statText} ${t.base}${t.checkMod ? `, check mods ${t.checkMod > 0 ? "+" : ""}${t.checkMod}` : ""}${t.parts.length ? `, ${t.parts.join(", ")}` : ""}${t.mod ? `, modifier ${t.mod > 0 ? "+" : ""}${t.mod}` : ""} (pp. 22, 60).`],
        ...noticeAudience(actor, s.mode)
      });
    }
  }
}

/** Roll modes for the Notice card. */
export const NOTICE_MODES = { blind: "Blind GM roll (only the GM sees it)", private: "Private to the character's players (and the GM)", public: "Public" };

/** Who a Notice card goes to: { whisper, blind } for postCheck. */
export function noticeAudience(actor, mode) {
  const gms = game.users.filter(u => u.isGM).map(u => u.id);
  if (mode === "public") return {};
  if (mode === "private") {
    const owners = game.users.filter(u => !u.isGM && actor.testUserPermission?.(u, "OWNER")).map(u => u.id);
    return { whisper: [...new Set([...gms, ...owners])], blind: false };
  }
  return { whisper: gms, blind: true };
}

/** The Stats ticked when the Notice window opens: the homebrew default when it's on, else Mind. */
export function defaultNoticeStats() {
  let d = null;
  try { d = game.settings.get("tristat-dx", "noticeDefaults"); } catch { d = null; }
  const stats = (d?.enabled ? d.stats ?? [] : []).filter(k => STAT_LABELS[k]);
  return stats.length ? stats : ["mind"];
}

/** Homebrew rule settings: Default Notice Stats (on / off, and which Stats). */
export class NoticeDefaultsConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tristat-notice-defaults",
    tag: "form",
    classes: ["tristat", "notice-defaults"],
    window: { title: "Default Notice Stats (homebrew)", icon: "fa-solid fa-eye" },
    position: { width: 380 },
    form: { handler: NoticeDefaultsConfig.#onSubmit, closeOnSubmit: true }
  };

  static PARTS = { form: { template: "systems/tristat-dx/templates/apps/notice-defaults.hbs" } };

  async _prepareContext() {
    const d = game.settings.get("tristat-dx", "noticeDefaults") ?? {};
    return { enabled: !!d.enabled, stats: Object.entries(STAT_LABELS).map(([k, label]) => ({ key: k, label, checked: (d.stats ?? ["mind"]).includes(k) })) };
  }

  static async #onSubmit(event, form, formData) {
    const d = foundry.utils.expandObject(formData.object);
    const stats = Object.keys(STAT_LABELS).filter(k => d.stat?.[k]);
    await game.settings.set("tristat-dx", "noticeDefaults", { enabled: !!d.enabled, stats: stats.length ? stats : ["mind"] });
  }
}

/** The GM's button in the Token tools, next to Deal Damage; the homebrew default setting. */
export function registerNotice() {
  game.settings.register("tristat-dx", "noticeDefaults", { scope: "world", config: false, type: Object, default: { enabled: false, stats: ["mind"] } });
  game.settings.registerMenu("tristat-dx", "noticeDefaultsMenu", {
    name: "Default Notice Stats (homebrew)",
    label: "Set",
    hint: "House rule, not in the book. When on, the Notice check window opens with these Stats ticked (two or three are averaged, rounded up) instead of Mind. They can still be changed in the window.",
    icon: "fa-solid fa-eye",
    type: NoticeDefaultsConfig,
    restricted: true
  });
  Hooks.on("getSceneControlButtons", controls => {
    const tokens = controls.tokens ?? controls.token;
    if (!tokens?.tools) return;
    tokens.tools.tristatNotice = {
      name: "tristatNotice", title: "Notice check", icon: "fa-solid fa-eye",
      order: Object.keys(tokens.tools).length + 1, button: true, visible: !!game.user?.isGM,
      onChange: () => new NoticeCheck().render(true)
    };
  });
  Hooks.on("controlToken", () => foundry.applications.instances.get("tristat-notice")?.render());
}
