/**
 * Vehicle sheet (book pp. 78-81). Tabs: Vehicle (its numbers, driver, mounted weapons, customisations)
 * and Inventory (anything stowed in it, in named groups), plus Description.
 * Drop a character on the sheet to make it the driver: the driver rolls its weapons and makes its
 * defence checks (p. 66). Drop weapons to mount them, gear to stow it, Table 9-4 customisations to fit them.
 */
import { clampNumberInputs } from "./helpers.mjs";
import { weaponOptionList, resolveWeaponSkill } from "../rolls.mjs";
import { objectArmour } from "../rules.mjs";
import { vehiclePowers, vehiclePowerSource, costText } from "../energy.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

/** Gear fitted to a vehicle rather than stowed in it (Table 9-4). */
export function isCustomisation(item) {
  return item?.type === "gear" && !!item.getFlag?.("tristat-dx", "vehicleCustomisation");
}

export class VehicleSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["tristat", "sheet", "actor", "vehicle"],
    position: { width: 700, height: 680 },
    window: { resizable: true },
    form: { submitOnChange: true },
    actions: {
      createItem: VehicleSheet.#onCreateItem,
      editItem: VehicleSheet.#onEditItem,
      deleteItem: VehicleSheet.#onDeleteItem,
      addGroup: VehicleSheet.#onAddGroup,
      deleteGroup: VehicleSheet.#onDeleteGroup,
      rollMounted: VehicleSheet.#onRollMounted,
      openDriver: VehicleSheet.#onOpenDriver,
      clearDriver: VehicleSheet.#onClearDriver,
      controlCheck: VehicleSheet.#onControlCheck,
      toggleMechaField: VehicleSheet.#onToggleMechaField,
      toggleVehiclePower: VehicleSheet.#onToggleVehiclePower
    }
  };

  static PARTS = {
    header: { template: "systems/tristat-dx/templates/vehicle/header.hbs" },
    tabs: { template: "templates/generic/tab-navigation.hbs" },
    vehicle: { template: "systems/tristat-dx/templates/vehicle/vehicle.hbs", scrollable: [""] },
    inventory: { template: "systems/tristat-dx/templates/vehicle/inventory.hbs", scrollable: [""] },
    description: { template: "systems/tristat-dx/templates/vehicle/description.hbs", scrollable: [""] }
  };

  static TABS = {
    primary: {
      tabs: [{ id: "vehicle", label: "Vehicle" }, { id: "inventory", label: "Inventory" }, { id: "description", label: "Description" }],
      initial: "vehicle"
    }
  };

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.document;
    const sys = actor.system;
    const driver = sys.driverActor;
    const items = actor.items.contents.sort((a, b) => a.sort - b.sort);
    const gear = items.filter(i => i.type === "gear" && !isCustomisation(i));
    const groups = sys.gearGroups ?? [];
    const known = new Set(groups.map(g => g.id));
    const groupChoices = { "": "Ungrouped", ...Object.fromEntries(groups.map(g => [g.id, g.name || "(unnamed)"])) };
    const row = i => ({ id: i.id, name: i.name, img: i.img, group: i.system.group ?? "" });
    return Object.assign(context, {
      actor, system: sys, source: actor._source.system, editable: this.isEditable,
      driver: driver ? { name: driver.name, img: driver.img, uuid: driver.uuid } : null,
      driverMissing: !!sys.driver && !driver,
      mounted: items.filter(i => i.type === "weapon").map(w => {
        const skill = driver ? resolveWeaponSkill(driver, w.system.skill) : null;
        return { id: w.id, name: w.name, img: w.img, damage: w.system.damage, skill: skill?.label ?? "",
          armour: objectArmour(w), options: weaponOptionList(w).map(o => `${o.label}${o.level !== null ? ` ${o.level}` : ""}`).join(", "),
          destroyed: !!w.system.blockDamage?.destroyed };
      }),
      customisations: items.filter(isCustomisation).map(row),
      armourItems: items.filter(i => i.type === "armor").map(row),
      inventory: {
        groupChoices,
        sections: [
          ...groups.map((g, index) => ({ id: g.id, name: g.name, path: `system.gearGroups.${index}`, isGroup: true, items: gear.filter(i => i.system.group === g.id).map(row) })),
          { id: "", name: "Ungrouped", isGroup: false, items: gear.filter(i => !known.has(i.system.group)).map(row) }
        ]
      },
      // Own a Big Mecha: what it comes to, and its Force Fields (the pilot's projected ones too).
      mecha: sys.mecha ? { ...sys.mecha, bonusText: [sys.mechaBonus?.acv ? `ACV ${sys.mechaBonus.acv > 0 ? "+" : ""}${sys.mechaBonus.acv}` : "", sys.mechaBonus?.dcv ? `DCV ${sys.mechaBonus.dcv > 0 ? "+" : ""}${sys.mechaBonus.dcv}` : ""].filter(Boolean).join(", ") } : null,
      fields: (sys.forceFields ?? []).map(f => {
        let owner = null;
        try { owner = f.owner?.actorUuid ? globalThis.fromUuidSync?.(f.owner.actorUuid) : null; } catch { owner = null; }
        return { ...f, switchedOn: !!f.up, canSwitch: String(f.id).startsWith("mecha:") && !!owner?.isOwner, ownerName: owner?.name ?? "" };
      }),
      // Powers that use Energy: its driver pays; per-round ones have an Active box.
      powers: (() => {
        const src = vehiclePowerSource(this.document);
        if (!src) return null;
        let driver = null;
        try { driver = sys.driver ? globalThis.fromUuidSync?.(sys.driver) : null; } catch { driver = null; }
        const rows = vehiclePowers(this.document, src).filter(p => !p.forceField || p.perUse.length).map(p => ({ entryId: p.entryId, name: p.name, on: p.on,
          sustained: p.sustained.length && !p.forceField ? p.sustained.map(costText).join(" + ") : "", perUse: p.perUse.reduce((t, c) => t + c.amount, 0),
          canSwitch: !!src.parent?.isOwner, ownerName: src.parent?.name ?? "" }));
        const fieldCosts = vehiclePowers(this.document, src).filter(p => p.forceField && p.sustained.length).map(p => `${p.name} ${p.sustained.map(costText).join(" + ")} while up`);
        return rows.length || fieldCosts.length ? { rows, fieldCosts, driver: driver?.name ?? "", energyOn: !!driver?.system?.energy?.active || !!sys.energy?.active,
          vehicleEnergy: sys.energy?.active ? `${sys.energy.value} / ${sys.energy.max}` : "",
          energy: driver?.system?.energy?.active ? `${driver.system.energy.value} / ${driver.system.energy.max}` : "" } : null;
      })(),
      cargoHint: sys.cargo ? `Carries ${sys.cargo} without slowing down${sys.cargoConvertible ? "; cargo space can seat 5 people per tonne" : ""} (p. 78).` : "No cargo space listed; small things can still be tucked away."
    });
  }

  /** A vehicle power with a per-round Energy cost switched on or off: written on the attribute holding it. */
  static async #onToggleVehiclePower(event, target) {
    const entryId = target.closest("[data-entry-id]")?.dataset.entryId;
    const src = vehiclePowerSource(this.document);
    if (!entryId || !src?.parent?.isOwner) return;
    const { updateAttributes } = await import("../attribute-access.mjs");
    await updateAttributes(src.parent, [{ _id: `${src.id}/${entryId}`, "system.energyActive": !!target.checked }]);
  }

  /** A mecha's Force Field switched up or down: written on its Own a Big Mecha attribute. */
  static async #onToggleMechaField(event, target) {
    const id = target.closest("[data-field-id]")?.dataset.fieldId;
    if (!id) return;
    const { setMechaField } = await import("../mecha.mjs");
    await setMechaField(this.document, id, target.checked);
  }

  /** @override */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    context.tab = context.tabs?.[partId];
    if (partId === "description") {
      const TextEditor = foundry.applications.ux.TextEditor.implementation;
      context.descriptionField = this.document.system.schema.fields.description;
      context.enrichedDescription = await TextEditor.enrichHTML(this.document.system.description, { secrets: this.document.isOwner, relativeTo: this.document });
    }
    return context;
  }

  /** Item fields edited in the lists (name, group) change the item, not the vehicle. */
  async _onRender(context, options) {
    await super._onRender(context, options);
    clampNumberInputs(this.element);
    for (const input of this.element.querySelectorAll("[data-item-field]")) {
      input.addEventListener("change", event => {
        event.stopPropagation();
        const item = this.document.items.get(input.closest("[data-item-id]")?.dataset.itemId);
        if (item) item.update({ [input.dataset.itemField]: input.type === "number" ? Number(input.value) : input.value });
      });
    }
  }

  /** A character dropped on the sheet becomes the driver. @override */
  async _onDropActor(event, actor) {
    if (!this.isEditable || actor?.type !== "character") return null;
    await this.document.update({ "system.driver": actor.uuid });
    return actor;
  }

  /** Vehicles hold weapons, armour, gear and customisations, not attributes or defects. @override */
  async _onDropItem(event, item, ...rest) {
    if (["attribute", "defect", "attackOption"].includes(item?.type)) {
      ui.notifications.warn(`${item.name} belongs on a character, not a vehicle.`);
      return null;
    }
    return super._onDropItem(event, item, ...rest);
  }

  static async #onCreateItem(event, target) {
    const { type, group, customisation } = target.dataset;
    const data = { name: { weapon: "New mounted weapon", gear: customisation ? "New customisation" : "New item" }[type] ?? "New item", type, system: {} };
    if (group) data.system.group = group;
    if (customisation) data.flags = { "tristat-dx": { vehicleCustomisation: true } };
    const [item] = await this.document.createEmbeddedDocuments("Item", [data]);
    item?.sheet.render(true);
  }

  static #onEditItem(event, target) {
    this.document.items.get(target.closest("[data-item-id]").dataset.itemId)?.sheet.render(true);
  }

  static async #onDeleteItem(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]").dataset.itemId);
    if (item) await item.delete();
  }

  static async #onAddGroup() {
    const rows = foundry.utils.deepClone(this.document._source.system.gearGroups ?? []);
    rows.push({ id: foundry.utils.randomID(), name: "New group" });
    await this.document.update({ "system.gearGroups": rows });
  }

  static async #onDeleteGroup(event, target) {
    const id = target.closest("[data-group-id]").dataset.groupId;
    await this.document.update({ "system.gearGroups": (this.document._source.system.gearGroups ?? []).filter(g => g.id !== id) });
    const orphans = this.document.items.filter(i => i.system.group === id).map(i => ({ _id: i.id, "system.group": "" }));
    if (orphans.length) await this.document.updateEmbeddedDocuments("Item", orphans);
  }

  /** A mounted weapon: the driver rolls it through the Attack window (their skill and ACV). */
  static async #onRollMounted(event, target) {
    const driver = this.document.system.driverActor;
    if (!driver) return ui.notifications.warn(`${this.document.name} has no driver. Drop a character on its sheet first.`);
    const weaponId = target.closest("[data-item-id]").dataset.itemId;
    const { AttackWindow } = await import("../apps/attack.mjs");
    return new AttackWindow(driver, { weaponId, vehicleUuid: this.document.uuid }).render(true);
  }

  /** The driver's Driving / Piloting / Boating check, with a negative Manoeuvre Bonus taken off. */
  static async #onControlCheck() {
    const { rollVehicleControl } = await import("../rolls.mjs");
    return rollVehicleControl(this.document);
  }

  static #onOpenDriver() {
    this.document.system.driverActor?.sheet.render(true);
  }

  static async #onClearDriver() {
    await this.document.update({ "system.driver": "" });
  }
}
