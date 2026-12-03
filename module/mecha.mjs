/**
 * Own a Big Mecha (book p. 28). The attribute (Feature "Own a Big Mecha") holds the mecha's
 * attributes and defects, at half cost to the character, and they don't count on the pilot. Its vehicle sheet reads
 * them live from the attribute, so a change there shows on the mecha:
 * - Table 3-7 for its level: Health 20, Armour 10, unarmed damage 10 (its Superstrength) a level, top speed;
 * - plus its attributes' and defects' effects: Armour, Health (Tough), Muscle-Powered damage (Superstrength), the
 *   mecha's own Attack / Defence Combat Mastery on its pilot's rolls, its Force Fields; its Special Attacks and an
 *   unarmed strike become its weapons (kept in step);
 * - no Stats of its own: its pilot (the vehicle's driver) rolls with their Stats, skills, ACV and DCV (their Combat
 *   Mastery and techniques included), Massive Damage, Extra Attacks and Defences, and pays Energy; a pilot's Force
 *   Field ticked "Projected (covers a vehicle)" also covers it. Nothing else of the pilot's adds to the mecha.
 */
import { obmBaseline, collectEffects, deriveNested, isForceField, forceFieldState, specialAttackWeapon, hasFeature, FLIGHT_PER_PACE, levelChartValue } from "./rules.mjs";
import { updateAttributes } from "./attribute-access.mjs";
import { energyCosts } from "./energy.mjs";
import { vehicleOwnership } from "./vehicle-link.mjs";

const SOCKET = "system.tristat-dx";
const fromUuid = uuid => { try { return uuid ? globalThis.fromUuidSync?.(uuid) ?? null : null; } catch { return null; } };

/** Whether an attribute is Own a Big Mecha (its Feature, or its holds kind). Pure. */
export function isMecha(system) {
  return system?.nesting === "mecha" || hasFeature(system, "mecha");
}

/** The Own a Big Mecha attribute a vehicle stands for, or null. */
export function mechaSource(vehicle) {
  const uuid = vehicle?.flags?.["tristat-dx"]?.mechaSource;
  return uuid ? fromUuid(uuid) : null;
}

/**
 * What a mecha comes to, from its attribute's level and contents and its pilot. Pure.
 * @param {{level:number, contents:object[], ownerUuid:string, itemId:string}} mecha
 * @param {object|null} driver  the pilot (their projected Force Fields cover it)
 */
export function mechaDerived({ level = 0, contents = [], ownerUuid = "", itemId = "" } = {}, driver = null, { ownEnergy = false } = {}) {
  const base = obmBaseline(level);
  const attrs = (contents ?? []).filter(e => e?.type !== "defect");
  const defects = (contents ?? []).filter(e => e?.type === "defect");
  // A power with a per-round Energy cost counts only while it's Active, when its driver uses Energy or the
  // vehicle has its own, as on a character.
  const energyOn = !!driver?.system?.energy?.active || ownEnergy;
  const counts = e => e.system?.switchedOff ? false : !energyOn || isForceField(e.name, e.system) || !!e.system?.energyActive || !energyCosts({ id: e._id, name: e.name, system: e.system }, contents).sustained.length;
  const sources = [
    ...attrs.filter(counts).map(e => ({ ...deriveNested(e), name: e.name })),
    ...defects.map(e => ({ name: e.name, level: Number(e.system?.points) || 0, levelLabel: "BP", effects: e.system?.effects ?? [], item: e.system }))
  ];
  const { bonus } = collectEffects(sources, {});
  const fields = attrs.filter(e => !e.system?.switchedOff && isForceField(e.name, e.system)).map(e => ({ id: `mecha:${e._id}`, name: e.name,
    owner: { actorUuid: ownerUuid, key: `${itemId}/${e._id}` }, ...forceFieldState(e.system?.level, e.system?.forceField, e.system?.options) }));
  const projected = (driver?.system?.forceFields ?? []).filter(f => f.projected).map(f => ({ ...f, id: `pilot:${f.id}`, name: `${f.name} (${driver.name}'s, projected)`,
    owner: { actorUuid: driver.uuid, key: f.id } }));
  // Speed and Flight inside it: its top speed is the faster of Table 3-7 and its Speed (that attribute's running
  // speed in kph, from the chart at its total level); Flight gives it a flying top speed.
  const runKph = Math.max(0, levelChartValue("speedLevel", bonus.speedLevel) + Math.round((Number(bonus.speed) || 0) / FLIGHT_PER_PACE));
  const flightKph = Math.max(0, Math.round(levelChartValue("flight", bonus.flight) + (Number(bonus.flightSpeed) || 0)));
  return {
    base, health: base.health + Math.trunc(Number(bonus.health) || 0), armour: base.armour + Math.trunc(Number(bonus.armour) || 0),
    speed: Math.max(base.speed, runKph), flightSpeed: flightKph, muscleDamage: base.unarmed + Math.trunc(Number(bonus.muscleDamage) || 0),
    bonus: { acv: Math.trunc(Number(bonus.acv) || 0), dcv: Math.trunc(Number(bonus.dcv) || 0) },
    energy: Math.max(0, Math.trunc(Number(bonus.energy) || 0)),
    forceFields: [...fields, ...projected],
    attributes: attrs.map(e => `${e.name} ${Number(e.system?.level) || 0}`), defects: defects.map(e => `${e.name} (${Number(e.system?.points) || 0} BP)`),
    attacks: attrs.filter(e => e.system?.builder === "specialAttack").map(e => ({ key: e._id, name: e.name, ...specialAttackWeapon(e.system) }))
  };
}

/** The mecha's weapons: its unarmed strike and its Special Attacks, by key. Pure. */
export function mechaWeapons(derived) {
  const unarmed = { key: "unarmed", name: "Unarmed strike", damage: 0, skill: "combat.unarmedAttack",
    options: [{ group: "saAbility", key: "musclePowered", hasValue: false, max: 1, level: 1 }] };
  return [unarmed, ...(derived?.attacks ?? []).map(a => ({ key: a.key, name: a.name, damage: a.damage, skill: a.skill, options: a.options }))];
}

/** Bring a mecha vehicle's weapons in step with its attribute (its owner, or the GM). */
export async function syncMechaWeapons(vehicle) {
  const src = mechaSource(vehicle);
  if (!src || !vehicle?.isOwner) return;
  const want = mechaWeapons(vehicle.system?.mecha ?? mechaDerived({ level: src.system.level, contents: src._source?.system?.contents ?? [] }));
  const have = vehicle.items.filter(i => i.type === "weapon" && i.flags?.["tristat-dx"]?.mechaWeapon);
  const updates = [], creates = [], deletes = [];
  for (const w of want) {
    const found = have.find(i => i.flags["tristat-dx"].mechaWeapon === w.key);
    if (!found) creates.push({ name: w.name, type: "weapon", img: src.img, system: { damage: w.damage, skill: w.skill, options: w.options }, flags: { "tristat-dx": { mechaWeapon: w.key } } });
    else if (found.name !== w.name || Number(found._source.system.damage) !== w.damage || JSON.stringify(found._source.system.options ?? []) !== JSON.stringify(w.options))
      updates.push({ _id: found.id, name: w.name, "system.damage": w.damage, "system.options": w.options });
  }
  for (const i of have) if (!want.some(w => w.key === i.flags["tristat-dx"].mechaWeapon)) deletes.push(i.id);
  if (creates.length) await vehicle.createEmbeddedDocuments("Item", creates);
  if (updates.length) await vehicle.updateEmbeddedDocuments("Item", updates);
  if (deletes.length) await vehicle.deleteEmbeddedDocuments("Item", deletes);
}

/** Make the mecha's vehicle for an Own a Big Mecha attribute and link it (active GM). */
export async function makeMecha(item) {
  const character = item?.parent;
  if (character?.type !== "character" || !isMecha(item.system)) return null;
  const linked = fromUuid(item.flags?.["tristat-dx"]?.vehicleActor);
  if (linked) return linked;
  const folder = game.folders?.find(f => f.type === "Actor" && f.name === "Vehicles" && !f.folder)?.id ?? null;
  const base = obmBaseline(item.system.level);
  const vehicle = await Actor.implementation.create({ name: `${item.name} (${character.name})`, type: "vehicle", img: item.img, folder,
    ownership: vehicleOwnership(character), system: { driver: character.uuid, skill: "Piloting", health: { value: base.health, max: base.health } },
    flags: { "tristat-dx": { mechaSource: item.uuid } } });
  if (!vehicle) return null;
  await item.update({ "flags.tristat-dx.vehicleActor": vehicle.uuid });
  await syncMechaWeapons(vehicle);
  ui.notifications.info(`${vehicle.name} made: ${character.name} pilots it.`);
  return vehicle;
}

/** Open the mecha, or ask for it to be made (the GM does it). */
export function openMecha(item) {
  const vehicle = fromUuid(item?.flags?.["tristat-dx"]?.vehicleActor);
  if (vehicle) return vehicle.sheet?.render(true);
  if (game.user?.isGM) return makeMecha(item);
  if (!game.users?.activeGM) return ui.notifications.warn(`A GM needs to be online to make ${item.name}'s mecha.`);
  game.socket?.emit(SOCKET, { type: "makeMecha", uuid: item.uuid });
  ui.notifications.info(`Asked the GM to make ${item.name}'s mecha.`);
}

/** Force Field changes from a hit: a vehicle's are written where each field lives (the mecha's attribute, or the pilot). */
export async function writeFieldUpdates(actor, updates) {
  if (!updates?.length) return;
  if (actor?.type !== "vehicle") return updateAttributes(actor, updates);
  for (const u of updates) {
    const f = (actor.system?.forceFields ?? []).find(x => x.id === u._id);
    const owner = f?.owner ? fromUuid(f.owner.actorUuid) : null;
    if (!owner) continue;
    const { _id, ...rest } = u;
    await updateAttributes(owner, [{ _id: f.owner.key, ...rest }]);
  }
}

/** Switch a mecha's Force Field up or down from its vehicle sheet. */
export async function setMechaField(vehicle, id, up) {
  const f = (vehicle.system?.forceFields ?? []).find(x => x.id === id);
  const owner = f?.owner ? fromUuid(f.owner.actorUuid) : null;
  if (owner) await updateAttributes(owner, [{ _id: f.owner.key, "system.forceField.up": !!up }]);
}

/** The pilot's turn start: a mecha's Force Fields that are down regain a level (as the pilot's own do). Updates for the pilot. Pure. */
export function mechaFieldRegain(pilot, vehicle) {
  return (vehicle?.system?.forceFields ?? []).filter(f => f.owner?.actorUuid === pilot?.uuid && String(f.id).startsWith("mecha:") && !f.up && f.lost > 0)
    .map(f => ({ _id: f.owner.key, "system.forceField.lost": f.lost - 1, "system.forceField.up": false, note: `${f.name} regains a level (${f.current + 1} of ${f.max})` }));
}

/** Vehicles that read this character (their mecha, or they drive it): worked out again and redrawn. */
function refreshVehiclesOf(actor) {
  if (!actor || actor.type !== "character") return;
  for (const v of game.actors ?? []) {
    if (v.type !== "vehicle") continue;
    const src = v.flags?.["tristat-dx"]?.mechaSource ?? "";
    if (v.system?.driver !== actor.uuid && !src.startsWith(`${actor.uuid}.`)) continue;
    v.reset?.();
    if (v.sheet?.rendered) v.sheet.render();
  }
}

export function registerMecha() {
  Hooks.on("updateItem", (item, changes, options, userId) => {
    refreshVehiclesOf(item.parent);
    if (userId !== game.user.id || !isMecha(item.system)) return;
    const vehicle = fromUuid(item.flags?.["tristat-dx"]?.vehicleActor);
    if (vehicle?.isOwner) syncMechaWeapons(vehicle);
    else if (vehicle && game.users?.activeGM) game.socket?.emit(SOCKET, { type: "syncMecha", uuid: vehicle.uuid });
  });
  Hooks.on("updateActor", actor => refreshVehiclesOf(actor));
  Hooks.once("ready", () => {
    for (const v of game.actors ?? []) if (v.type === "vehicle" && v.flags?.["tristat-dx"]?.mechaSource) v.reset?.();
    game.socket?.on(SOCKET, async msg => {
      if (!game.users?.activeGM?.isSelf) return;
      if (msg?.type === "makeMecha") { const item = fromUuid(msg.uuid); if (item) await makeMecha(item); }
      else if (msg?.type === "syncMecha") { const v = fromUuid(msg.uuid); if (v) await syncMechaWeapons(v); }
    });
  });
}
