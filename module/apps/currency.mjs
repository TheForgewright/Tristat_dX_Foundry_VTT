/**
 * Currency (homebrew; off by default). The GM lists the world's units (credits; or gold, silver and
 * copper), each with an optional image for its symbol. With the rule on, characters keep an amount of each on their
 * Weapons tab, under Equipment. Money is tracked, not spent automatically, and no exchange rates are applied.
 * A character with Wealth gets a note under their money: its level, or (homebrew "Wealth descriptions", also off by
 * default) the GM's description for that level, falling back to the level where none is written.
 */
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const SYSTEM_ID = "tristat-dx";
const newId = () => globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2, 18);

/** The setting, tidied: { enabled, units: [{ id, name, img }] }. Pure. */
export function currencyConfig(raw) {
  const units = (Array.isArray(raw?.units) ? raw.units : []).filter(u => u && typeof u === "object")
    .map(u => ({ id: String(u.id || ""), name: String(u.name ?? "").trim(), img: String(u.img ?? "") })).filter(u => u.id);
  return { enabled: !!raw?.enabled, units };
}

/** The world's currency when the rule is on, else null. */
export function activeCurrency() {
  let raw = null;
  try { raw = game.settings.get(SYSTEM_ID, "currency"); } catch { return null; }
  const c = currencyConfig(raw);
  return c.enabled && c.units.length ? c : null;
}

/** A character's purse rows for the sheet: each unit with its amount (0 when not set). Pure. */
export function purseRows(units = [], held = {}) {
  return units.map(u => ({ ...u, label: u.name || "(unnamed)", amount: Math.max(0, Number(held?.[u.id]) || 0) }));
}

/** The form's rows back into units: blank rows (no name, no image) dropped, ids kept. Pure. */
export function unitsFromForm(rows = {}) {
  return Object.keys(rows).sort((a, b) => Number(a) - Number(b)).map(k => rows[k])
    .map(r => ({ id: String(r?.id || newId()), name: String(r?.name ?? "").trim(), img: String(r?.img ?? "") }))
    .filter(r => r.name || r.img);
}

export class CurrencyConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tristat-currency",
    tag: "form",
    classes: ["tristat", "currency-config"],
    window: { title: "Currency (homebrew)", icon: "fa-solid fa-coins" },
    position: { width: 480 },
    form: { handler: CurrencyConfig.#onSubmit, closeOnSubmit: true },
    actions: { addUnit: CurrencyConfig.#onAddUnit, removeUnit: CurrencyConfig.#onRemoveUnit }
  };

  static PARTS = { form: { template: "systems/tristat-dx/templates/apps/currency.hbs" } };

  /** Unsaved rows while the window is open. */
  #draft = null;

  async _prepareContext() {
    if (!this.#draft) this.#draft = currencyConfig(game.settings.get(SYSTEM_ID, "currency"));
    return { enabled: this.#draft.enabled, units: this.#draft.units.map((u, index) => ({ ...u, index })) };
  }

  /** Keep what's been typed before a re-render (add / remove a row). */
  #readForm() {
    const fd = new foundry.applications.ux.FormDataExtended(this.element);
    const d = foundry.utils.expandObject(fd.object);
    this.#draft = { enabled: !!d.enabled, units: Object.keys(d.units ?? {}).sort((a, b) => Number(a) - Number(b))
      .map(k => ({ id: String(d.units[k].id || newId()), name: String(d.units[k].name ?? ""), img: String(d.units[k].img ?? "") })) };
  }

  static #onAddUnit() {
    this.#readForm();
    this.#draft.units.push({ id: newId(), name: "", img: "" });
    this.render();
  }

  static #onRemoveUnit(event, target) {
    this.#readForm();
    this.#draft.units.splice(Number(target.closest("[data-index]")?.dataset.index), 1);
    this.render();
  }

  static async #onSubmit(event, form, formData) {
    const d = foundry.utils.expandObject(formData.object);
    await game.settings.set(SYSTEM_ID, "currency", { enabled: !!d.enabled, units: unitsFromForm(d.units ?? {}) });
    this.#draft = null;
  }
}

/** Wealth levels the descriptions window offers. */
export const WEALTH_LEVELS = 10;

/** The Wealth descriptions setting, tidied: { enabled, levels: [, "desc for 1", ...] } (index = level). Pure. */
export function wealthDescriptions(raw) {
  const levels = [];
  for (let l = 1; l <= WEALTH_LEVELS; l++) levels[l] = String(raw?.levels?.[l] ?? "").trim();
  return { enabled: !!raw?.enabled, levels };
}

/** The Wealth descriptions setting as stored. */
export function wealthDescriptionSetting() {
  try { return wealthDescriptions(game.settings.get(SYSTEM_ID, "wealthDescriptions")); } catch { return wealthDescriptions(null); }
}

export class WealthDescriptionsConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tristat-wealth-descriptions",
    tag: "form",
    classes: ["tristat", "wealth-descriptions"],
    window: { title: "Wealth descriptions (homebrew)", icon: "fa-solid fa-sack-dollar" },
    position: { width: 440 },
    form: { handler: WealthDescriptionsConfig.#onSubmit, closeOnSubmit: true }
  };

  static PARTS = { form: { template: "systems/tristat-dx/templates/apps/wealth-descriptions.hbs" } };

  async _prepareContext() {
    const d = wealthDescriptionSetting();
    return { enabled: d.enabled, levels: d.levels.map((text, level) => ({ level, text })).filter(r => r.level >= 1) };
  }

  static async #onSubmit(event, form, formData) {
    const d = foundry.utils.expandObject(formData.object);
    const levels = [];
    for (let l = 1; l <= WEALTH_LEVELS; l++) levels[l] = String(d.level?.[l] ?? "").trim();
    await game.settings.set(SYSTEM_ID, "wealthDescriptions", { enabled: !!d.enabled, levels });
  }
}

function refreshCharacters() {
  for (const actor of game.actors ?? []) if (actor.type === "character" && actor.sheet?.rendered) actor.sheet.render();
}

export function registerCurrency() {
  game.settings.register(SYSTEM_ID, "currency", { scope: "world", config: false, type: Object, default: { enabled: false, units: [] }, onChange: refreshCharacters });
  game.settings.registerMenu(SYSTEM_ID, "currencyMenu", {
    name: "Currency (homebrew)",
    label: "Set",
    hint: "House rule, not in the book. When on, characters keep money in the units listed here (one, or several such as gold, silver and copper), each with an optional symbol image. It's tracked on the Weapons tab under Equipment; nothing is spent or converted automatically.",
    icon: "fa-solid fa-coins",
    type: CurrencyConfig,
    restricted: true
  });
  game.settings.register(SYSTEM_ID, "wealthDescriptions", { scope: "world", config: false, type: Object, default: { enabled: false, levels: [] }, onChange: refreshCharacters });
  game.settings.registerMenu(SYSTEM_ID, "wealthDescriptionsMenu", {
    name: "Wealth descriptions (homebrew)",
    label: "Set",
    hint: "House rule, not in the book. When on, the Wealth note under a character's money shows your description for their Wealth level (e.g. \"Comfortable\") instead of the number. Levels without a description still show the number.",
    icon: "fa-solid fa-sack-dollar",
    type: WealthDescriptionsConfig,
    restricted: true
  });
}
