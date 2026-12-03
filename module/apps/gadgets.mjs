/**
 * Label gear as Gadgets: opened from a Gadgets attribute. One row per weapon, armour and gear item
 * on the character: Minor or Major, how many slots it takes (0: not a Gadget) and, for gear, whether it's a vehicle.
 * Saving sets each item's effect: Gadget, Vehicle gadget (a vehicle that counts), the plain Vehicle effect (a vehicle
 * that doesn't), or none, with its kind and slots. Gadgets attached to an item are edited on its own sheet.
 * Weapons made from Special Attacks are listed too, but only the GM can make one a Gadget: for players their row is
 * locked. Anyone can still attach gadgets to them from the weapon's sheet.
 */
import { GADGET_KINDS } from "../config.mjs";
import { isGadget, isSpecialAttackWeapon } from "../rules.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const GADGET_TARGETS = ["gadget", "vehicleGadget", "vehicle"];
const effect = target => ({ target, feature: "", scale: "level", amount: 1, formula: "", per: "use" });

/** Equipment that can be labelled: weapons, armour and gear, including Special Attack weapons; not Natural Weapons or a mecha's weapons. Pure. */
export function labellable(items = []) {
  return [...items].filter(i => ["weapon", "armor", "gear"].includes(i?.type)
    && !i.flags?.["tristat-dx"]?.naturalWeapon && !i.flags?.["tristat-dx"]?.mechaWeapon);
}

/** Whether a user may change an item's row: Special Attack weapons only by the GM. Pure. */
export function rowLocked(item, isGM = false) {
  return !isGM && isSpecialAttackWeapon(item);
}

/** A row as the window shows it. Pure. */
export function gadgetRow(item, { isGM = false } = {}) {
  const g = item.system?.gadget ?? {};
  const effects = item.system?.effects ?? [];
  const counted = isGadget(item) && g.counted !== false;
  return {
    id: item.id ?? item._id, name: item.name, type: item.type, kind: g.kind === "major" ? "major" : "minor",
    slots: counted ? Math.max(1, Number(g.slots) || 1) : 0, canBeVehicle: item.type === "gear",
    vehicle: item.type === "gear" && effects.some(e => ["vehicleGadget", "vehicle"].includes(e?.target)),
    attached: (g.attached ?? []).length, locked: rowLocked(item, isGM)
  };
}

/**
 * The update for one item from its row, or null when nothing changes. Pure.
 * @param {object} item
 * @param {{kind:string, slots:number, vehicle:boolean}} row
 */
export function gadgetLabelUpdate(item, row) {
  const g = item.system?.gadget ?? {};
  const slots = Math.max(0, Math.trunc(Number(row.slots) || 0));
  const kind = row.kind === "major" ? "major" : "minor";
  const vehicle = item.type === "gear" && !!row.vehicle;
  // Gadgets attached keep it a (0-slot) Gadget so they still count, unless it carries gadgets anyway.
  const attached = (g.attached ?? []).length > 0 && !isSpecialAttackWeapon(item);
  const kept = (item.system?.effects ?? []).filter(e => !GADGET_TARGETS.includes(e?.target));
  // Its effect: a vehicle that counts, one that doesn't, a Gadget, or (0 slots) none, unless gadgets are attached to it.
  const target = vehicle ? (slots ? "vehicleGadget" : "vehicle") : (slots || attached ? "gadget" : null);
  const effects = target ? [...kept, effect(target)] : kept;
  const wasTargets = (item.system?.effects ?? []).map(e => e?.target).filter(t => GADGET_TARGETS.includes(t));
  const was = wasTargets.some(t => t !== "vehicle");   // a Gadget before (it had counts of its own)
  const before = { effects: JSON.stringify(wasTargets), counted: was && g.counted !== false, kind: was && g.counted !== false ? g.kind ?? "minor" : "", slots: was && g.counted !== false ? Number(g.slots) || 1 : 0 };
  const after = { effects: JSON.stringify(target ? [target] : []), counted: slots > 0, kind: slots ? kind : "", slots };
  if (JSON.stringify(before) === JSON.stringify(after)) return null;
  return { _id: item.id ?? item._id, "system.effects": effects, "system.gadget.counted": slots > 0,
    ...(slots ? { "system.gadget.kind": kind, "system.gadget.slots": slots } : {}) };
}

export class GadgetsConfig extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(actor, options = {}) {
    super({ id: `tristat-gadgets-${actor.id}`, ...options });
    this.actor = actor;
  }

  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["tristat", "gadgets-config"],
    window: { title: "Gadgets", icon: "fa-solid fa-screwdriver-wrench" },
    position: { width: 560 },
    form: { handler: GadgetsConfig.#onSubmit, closeOnSubmit: true }
  };

  static PARTS = { form: { template: "systems/tristat-dx/templates/apps/gadgets.hbs" } };

  get title() { return `Gadgets: ${this.actor.name}`; }

  async _prepareContext() {
    const g = this.actor.system?.gadgets;
    return { kinds: GADGET_KINDS, status: g?.text ?? "", over: !!g?.over,
      rows: labellable(this.actor.items).sort((a, b) => a.name.localeCompare(b.name)).map(i => gadgetRow(i, { isGM: !!game.user?.isGM })) };
  }

  static async #onSubmit(event, form, formData) {
    const d = foundry.utils.expandObject(formData.object).row ?? {};
    const isGM = !!game.user?.isGM;
    const updates = labellable(this.actor.items).map(i => d[i.id] && !rowLocked(i, isGM) ? gadgetLabelUpdate(i, d[i.id]) : null).filter(Boolean);
    if (updates.length) await this.actor.updateEmbeddedDocuments("Item", updates);
  }
}

/** Open it for a character. */
export function openGadgets(actor) {
  if (!actor) return;
  new GadgetsConfig(actor).render(true);
}
