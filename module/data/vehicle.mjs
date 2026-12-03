/**
 * Vehicle actor (book pp. 78-81, Table 9-3). Speed, Manoeuvre Bonus, Size, People, Cargo, Armour and
 * Health Points; the skill used to drive it; the driver (a character dropped on the sheet, who rolls
 * its weapons and makes its defence checks, p. 66); and an inventory. Its items are mounted weapons
 * (weapon), customisations (gear flagged as a vehicle customisation, Table 9-4) and anything stowed
 * in it (gear, in groups like a character's Equipment tab).
 */
import { mechaDerived } from "../mecha.mjs";
import { energyEffectFrom, itemsEnergy } from "../rules.mjs";

const { SchemaField, NumberField, StringField, BooleanField, HTMLField, ArrayField } = foundry.data.fields;

const int = (initial = 0, opts = {}) => new NumberField({ required: true, nullable: false, integer: true, initial, ...opts });
const text = () => new StringField({ required: true, blank: true, initial: "" });

export class VehicleData extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      description: new HTMLField({ required: true, blank: true, initial: "" }),
      book: text(),   // the source book's title, beside its page
      page: text(),
      cost: text(),
      speed: int(0, { min: 0 }),                 // top speed, kph
      flightSpeed: int(0, { min: 0 }),           // flying top speed, kph (0: it doesn't fly)
      manoeuvre: int(0),                         // MB: +N to Initiative only; −N to Initiative and Driving checks
      size: int(2, { min: 0, max: 5 }),          // 1 motorcycle … 5 50 m+
      people: text(),                            // seats, including the driver ("30-50")
      cargo: text(),                             // "1 tonne", "200 kg", "" = none
      cargoConvertible: new BooleanField({ required: true, initial: false }),   // ** cargo can seat 5 people per tonne
      armour: int(0, { min: 0 }),
      armourVehicleOnly: new BooleanField({ required: true, initial: false }), // * protects only the vehicle
      health: new SchemaField({ value: int(0), max: int(0, { min: 0 }) }),
      skill: text(),                             // e.g. "Driving (Car)"
      offRoad: text(),                           // e.g. "Half speed off-road"
      driver: text(),                            // uuid of the character driving / piloting it
      energy: new SchemaField({ value: int(0) }), // its own Energy, when something on it has an Energy effect
      gearGroups: new ArrayField(new SchemaField({ id: text(), name: text() }))
    };
  }

  /** What the hit code reads on any actor (Force Field, Shock, optional rules, size). */
  prepareDerivedData() {
    // Fitted customisations (Table 9-4) with effects: top speed, Armour and Initiative (flat, per item).
    const fx = { vehicleSpeed: 0, vehicleArmour: 0, vehicleInitiative: 0 };
    for (const i of this.parent?.items ?? []) {
      if (i.type !== "gear" || !i.getFlag?.("tristat-dx", "vehicleCustomisation")) continue;
      for (const e of i.system?.effects ?? []) if (e.target in fx) fx[e.target] += Number(e.amount) || 0;
    }
    this.customisationBonus = { speed: Math.trunc(fx.vehicleSpeed), armour: Math.trunc(fx.vehicleArmour), initiative: Math.trunc(fx.vehicleInitiative) };
    this.speed = Math.max(0, this.speed + this.customisationBonus.speed);
    this.armour = Math.max(0, this.armour + this.customisationBonus.armour);
    // The Manoeuvre Bonus as built: a negative one is a Driving penalty; Initiative also gets customisations.
    this.baseManoeuvre = this.manoeuvre;
    this.manoeuvre = this.manoeuvre + this.customisationBonus.initiative;
    this.forceFields = [];
    this.forceFieldStops = 0;
    this.incomingDamage = 0;
    this.shock = Infinity;        // vehicles don't make Shock checks
    this.rules = {};
    this.totals = { body: 0, mind: 0, soul: 0 };
    let driver = null;
    try { driver = this.driver ? (globalThis.fromUuidSync?.(this.driver) ?? null) : null; } catch { driver = null; }
    this.driverActor = driver;
    // A vehicle in the combat tracker rolls Initiative for its driver: 2 dice + the driver's ACV and
    // initiative, plus its own Manoeuvre Bonus (p. 78).
    this.die = Number(globalThis.game?.settings?.get?.("tristat-dx", "dieSize")) || 8;
    this.acv = Number(driver?.system?.acv) || 0;
    this.initiative = Number(driver?.system?.initiative) || 0;
    // Own a Big Mecha: Table 3-7 for its level plus the attribute's contents, read live; the
    // pilot's projected Force Fields cover any vehicle they drive.
    let src = null;
    try { src = this.parent?.flags?.["tristat-dx"]?.mechaSource ? (globalThis.fromUuidSync?.(this.parent.flags["tristat-dx"].mechaSource) ?? null) : null; } catch { src = null; }
    this.muscleDamage = 0;
    this.mechaBonus = { acv: 0, dcv: 0 };
    this.mecha = null;
    // Its own Energy: Energy effects on what it carries and in its mecha's contents (no Stats, so nothing else).
    const items = [...(this.parent?.items ?? [])];
    const contents = src?._source?.system?.contents ?? [];
    const gives = energyEffectFrom(items) || energyEffectFrom(contents);
    const derived = mechaDerived(src ? { level: Number(src._source?.system?.level ?? src.system?.level) || 0, contents,
      ownerUuid: src.parent?.uuid ?? "", itemId: src.id } : {}, driver, { ownEnergy: !!gives });
    const energyMax = Math.max(0, itemsEnergy(items) + (src ? derived.energy : 0));
    this.energy = { value: Number(this.energy?.value) || 0, max: energyMax, active: !!gives && energyMax > 0, from: gives };
    if (src) {
      this.mecha = { ...derived, sourceName: src.name, ownerName: src.parent?.name ?? "" };
      this.health.max = derived.health;
      this.armour = Math.max(0, derived.armour + this.customisationBonus.armour);
      this.speed = Math.max(0, derived.speed + this.customisationBonus.speed);
      this.flightSpeed = Math.max(this.flightSpeed, derived.flightSpeed);
      this.muscleDamage = derived.muscleDamage;
      this.mechaBonus = derived.bonus;
      this.acv += derived.bonus.acv;
    }
    this.forceFields = derived.forceFields;
    this.forceFieldStops = this.forceFields.reduce((t, f) => t + (Number(f.stops) || 0), 0);
  }
}
