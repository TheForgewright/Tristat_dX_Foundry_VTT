/**
 * Energy costs (book pp. 36, 51, 57). Only while the world uses Energy (the
 * character's Energy is on). Costs come from:
 *  - an attribute's own "Energy cost" effects (per use, or per time = sustained);
 *  - a Burns Energy defect linked to it: per use, or with "Sustained" ticked the book's per-time rate;
 *  - Uses Energy on a Special Attack: 10 per attack, or 10 per Special Attack level when taken twice.
 * Per-time costs make the attribute sustained: it's asked about each round, and while it's off its
 * effects don't count. A round is "Seconds per round" long (default 5).
 */
import { BURNS_ENERGY, ENERGY_COST_PER } from "./config.mjs";
import { attributeByKey, effectValue, progressionValue, isForceField, exhaustionNote } from "./rules.mjs";

const n = v => Number(v) || 0;
const SECONDS = { second: 1, minute: 60, hour: 3600, day: 86400 };

/** Whether a defect is Burns Energy. */
export function isBurnsEnergy(defect) {
  return /^\s*burns energy\b/i.test(defect?.system?.baseName || defect?.name || "");
}

/**
 * An attribute's Energy costs: { perUse: [{amount, label}], sustained: [{amount, per, label}] }.
 * @param {{id:string, name:string, system:object}} attribute
 * @param {object[]} items  the character's items (for linked Burns Energy defects)
 */
export function energyCosts(attribute, items = []) {
  const out = { perUse: [], sustained: [] };
  for (const e of attribute?.system?.effects ?? []) {
    if (e?.target !== "energyCost") continue;
    const s = attribute?.system ?? {};
    const amount = effectValue(e, { level: s.level, progression: s.progressionValue, pmvs: s.pmvs, item: s });
    if (!(amount > 0)) continue;
    const row = { amount, per: ENERGY_COST_PER[e.per] ? e.per : "use", label: `${attribute.name} (Energy cost)` };
    (row.per === "use" ? out.perUse : out.sustained).push(row);
  }
  for (const d of items ?? []) {
    if (d?.type !== "defect" || !isBurnsEnergy(d) || !attribute?.id || d.system?.attribute !== attribute.id) continue;
    const bp = Math.max(0, Math.min(10, n(d.system.points)));
    if (!bp) continue;
    if (d.system.sustained) {
      const [amount, per] = BURNS_ENERGY.sustained[bp];
      out.sustained.push({ amount, per, label: `${d.name} (${bp} BP)` });
    } else out.perUse.push({ amount: BURNS_ENERGY.use[bp], per: "use", label: `${d.name} (${bp} BP)` });
  }
  return out;
}

/** "5 per round", "10 per hour". */
export function costText({ amount, per }) {
  return `${amount} ${ENERGY_COST_PER[per] ?? per}`;
}

/** Energy per round for a per-time cost (may be a fraction: slow rates build up). */
export function perRound({ amount, per }, secondsPerRound = 5) {
  if (per === "round") return n(amount);
  if (!SECONDS[per]) return 0;
  return n(amount) * Math.max(1, n(secondsPerRound)) / SECONDS[per];
}

/**
 * This round's charge for a sustained attribute: what's owed builds up (carry) and whole points are
 * taken. Returns { charge, carry }.
 */
export function roundCharge(costs, carry = 0, secondsPerRound = 5) {
  const due = n(carry) + costs.reduce((t, c) => t + perRound(c, secondsPerRound), 0);
  const charge = Math.floor(due + 1e-9);
  return { charge, carry: Math.max(0, due - charge) };
}

/**
 * Attributes on a character (top level) whose effects wait on "Active this round": sustained Energy
 * costs, while the character uses Energy. Force Fields aren't here (Up is their switch).
 * @returns {Set<string>} attribute item ids
 */
export function sustainedIds(attributes, { energyOn = true, items = attributes } = {}) {
  const out = new Set();
  if (!energyOn) return out;
  for (const a of attributes ?? []) {
    if (a?.type !== "attribute") continue;
    if (/^\s*force field\b/i.test(a.system?.baseName || a.name || "")) continue;
    if (energyCosts(a, items).sustained.length) out.add(a.id);
  }
  return out;
}

/** Uses Energy on a weapon's options (p. 36): 10 per attack, or 10 per Special Attack level when taken twice. */
export function usesEnergyCost(options = [], saLevel = 0) {
  const o = (options ?? []).find(x => x?.group === "saDisability" && x?.key === "usesEnergy");
  if (!o) return 0;
  return n(o.level) >= 2 ? 10 * Math.max(1, n(saLevel)) : 10;
}

/**
 * An attribute by key, as energyCosts wants it ({id: key, name, system}): an item id, or
 * "itemId/entryId/..." for one inside a container (per-use costs count there too).
 */
export function attributeAt(items, key) {
  const found = attributeByKey(items, key);
  return found ? { id: String(key), name: found.name, system: found.system } : null;
}

/**
 * What using something costs right now, for a character: [{amount, label}] (empty when Energy isn't on).
 * `src`: { weapon } (a weapon or Special Attack weapon) or { attribute } ({id, name, system}; the id is the
 * attribute's key, so a Burns Energy defect linked to it is found, nested ones included).
 */
export function useCosts(actor, { weapon = null, attribute = null } = {}) {
  // A vehicle's weapon also costs when the vehicle has Energy of its own (it pays first).
  const vehicleEnergy = weapon?.parent?.type === "vehicle" && !!weapon.parent.system?.energy?.active;
  if (!actor?.system?.energy?.active && !vehicleEnergy) return [];
  const items = actor.items ?? [];
  const out = [];
  let attr = attribute;
  let costItems = items;
  if (weapon) {
    // A Special Attack's weapon: the attribute that made it (for its level, and its own per-use costs).
    // (Inside an Item of Power or another container too: its key is "itemId/entryId/...".)
    const key = weapon.getFlag?.("tristat-dx", "specialAttack") ?? weapon.flags?.["tristat-dx"]?.specialAttack;
    if (!attr && key) attr = attributeAt(items, key);
    // A vehicle's weapon made from a mecha's Special Attack: its costs, paid by the driver.
    const mechaKey = weapon.flags?.["tristat-dx"]?.mechaWeapon;
    if (!attr && mechaKey && weapon.parent?.type === "vehicle") {
      const power = vehiclePowers(weapon.parent).find(p => p.entryId === mechaKey);
      const src = vehiclePowerSource(weapon.parent);
      const entry = (src?._source?.system?.contents ?? []).find(e => e?._id === mechaKey);
      if (entry) {
        attr = { id: entry._id, name: entry.name, system: power?.system ?? entry.system };
        costItems = src._source.system.contents;
      }
    }
    const level = attr?.system?.level ?? Math.round(n(weapon.system?.damage) / 20);
    const ue = usesEnergyCost(weapon.system?.options, level);
    if (ue) out.push({ amount: ue, label: `${weapon.name} (Uses Energy)` });
  }
  if (attr) out.push(...energyCosts(attr, costItems).perUse);
  return out;
}

/** A cost split between a vehicle's own Energy (first) and its driver's. Pure. */
export function splitEnergy(total, vehicleHave) {
  const fromVehicle = Math.max(0, Math.min(n(total), n(vehicleHave)));
  return { fromVehicle, fromDriver: Math.max(0, n(total) - fromVehicle) };
}

/** Change a vehicle's Energy (through the GM when this user doesn't own it). */
export async function setVehicleEnergy(vehicle, value) {
  if (vehicle.isOwner) return vehicle.update({ "system.energy.value": value });
  if (globalThis.game?.users?.activeGM) globalThis.game.socket?.emit("system.tristat-dx", { type: "updateActor", uuid: vehicle.uuid, changes: { "system.energy.value": value } });
}

/**
 * Take a use's Energy (refused, with a warning, when short). With a `vehicle` that has Energy of its own, it pays
 * first and the driver pays the rest. A character's part is shared through a link (link.mjs). Returns the card line,
 * "" when free, or null when refused.
 */
export async function payEnergy(actor, costs, { vehicle = null } = {}) {
  const total = (costs ?? []).reduce((t, c) => t + n(c.amount), 0);
  if (!total) return "";
  const what = costs.map(c => c.label).join(", ");
  const { takeEnergy } = await import("./link.mjs");
  let rest = total, fromVehicle = 0, vHave = 0;
  if (vehicle?.system?.energy?.active) {
    vHave = n(vehicle.system.energy.value);
    ({ fromVehicle, fromDriver: rest } = splitEnergy(total, vHave));
    const own = actor.system.energy?.active ? n(actor.system.energy?.value) : 0;
    if (rest > own && !(await import("./link.mjs")).activeLink(actor)) {
      ui.notifications.warn(`${vehicle.name} and ${actor.name} need ${total} Energy (${what}) and have ${vHave + own}.`);
      return null;
    }
  }
  const taken = rest ? await takeEnergy(actor, rest, { what }) : { parts: [], notes: [] };
  if (!taken) return null;
  if (fromVehicle) await setVehicleEnergy(vehicle, vHave - fromVehicle);
  const parts = [...(fromVehicle ? [`${vehicle.name} ${vHave} → ${vHave - fromVehicle}`] : []),
    ...(rest ? (fromVehicle && !taken.shared ? taken.parts.map(p => `${actor.name} ${p}`) : taken.parts) : [])];
  return `−${total} Energy (${what}${taken.shared ? ", shared" : ""}): ${parts.join(", ")}.${taken.notes.length ? ` ${taken.notes.join(" ")}` : ""}`;
}

/* -------------------------------------------- */
/*  Vehicles                 */
/* -------------------------------------------- */

const fromUuid = uuid => { try { return uuid ? globalThis.fromUuidSync?.(uuid) ?? null : null; } catch { return null; } };

/** The attribute a vehicle's powers are stored in (Own a Big Mecha), or null. */
export function vehiclePowerSource(vehicle) {
  return fromUuid(vehicle?.flags?.["tristat-dx"]?.mechaSource);
}

/**
 * A vehicle's powers that use Energy, which its driver pays for ("anything that's using energy from
 * a vehicle"). Today that's the attributes in an Own a Big Mecha: their Energy cost effects, and Burns Energy defects
 * in it linked to them. Pure but for the arguments.
 * @param {object} vehicle  the vehicle actor
 * @param {object|null} source  the attribute holding its powers
 * @returns {{id:string, key:string, name:string, system:object, sustained:object[], perUse:object[], forceField:boolean, on:boolean}[]}
 */
export function vehiclePowers(vehicle, source = vehiclePowerSource(vehicle)) {
  const contents = source?._source?.system?.contents ?? source?.system?.contents ?? [];
  const out = [];
  for (const e of contents) {
    if (e?.type === "defect") continue;
    const sys = e?.system ?? {};
    const attr = { id: e._id, name: e.name, system: { ...sys, progressionValue: progressionValue(sys.progression?.type, sys.level, sys.progression?.offset) } };
    const costs = energyCosts(attr, contents);
    if (!costs.sustained.length && !costs.perUse.length) continue;
    const forceField = isForceField(e.name, sys);
    out.push({ id: `vehicle.${vehicle?.id}.${e._id}`, key: `${source?.id}/${e._id}`, entryId: e._id, name: e.name, label: `${e.name} (${vehicle?.name ?? "vehicle"})`,
      system: attr.system, sustained: costs.sustained, perUse: costs.perUse, forceField,
      on: forceField ? !!sys.forceField?.up : !!sys.energyActive });
  }
  return out;
}

/** The vehicles a character drives (world actors and the scene's tokens). */
export function drivenVehicles(actor) {
  const uuid = actor?.uuid;
  if (!uuid) return [];
  const pool = [...(globalThis.game?.actors ?? []), ...(globalThis.canvas?.tokens?.placeables ?? []).map(t => t.actor).filter(Boolean)];
  return [...new Set(pool.filter(a => a?.type === "vehicle" && a.system?.driver === uuid))];
}

/** Every vehicle power the character pays for, with where it's stored (the attribute's owner). */
export function drivenPowers(actor) {
  return drivenVehicles(actor).flatMap(v => {
    const src = vehiclePowerSource(v);
    return src ? vehiclePowers(v, src).map(p => ({ ...p, vehicle: v, owner: src.parent })) : [];
  });
}
