/**
 * Vehicles as equipment. The Equipment compendium has a gear item for each
 * vehicle in the (GM-only) Vehicles compendium, flagged `vehicleSource` = that vehicle actor's uuid.
 * Dropping one on a character makes a world copy of the vehicle owned by the character's owners,
 * and the item keeps a link to it (`vehicleActor`); the equipment line opens its sheet.
 *
 * Players can't read the Vehicles compendium or (by default) create actors, so the active GM's
 * client makes the actor: straight away when the GM is online, otherwise from the line's
 * "make the vehicle" button later (over the system socket).
 *
 * Hand-me-downs: an item already linked to a vehicle (dragged from another
 * character's sheet, or pointed at an existing vehicle on its item sheet) makes nothing; the GM
 * gives the new character's owners Owner on that vehicle. Nobody loses access automatically.
 */
const SOCKET = "system.tristat-dx";

/** The compendium vehicle a gear item stands for, or "". */
export function vehicleSource(item) {
  return item?.getFlag?.("tristat-dx", "vehicleSource") ?? item?.flags?.["tristat-dx"]?.vehicleSource ?? "";
}

/** A gear entry with the Vehicle gadget effect: it stands for a vehicle, compendium or not. Pure. */
export function isVehicleGadget(item) {
  return item?.type === "gear" && (item.system?.effects ?? []).some(e => e?.target === "vehicleGadget");
}

/** Gear with the Vehicle gadget or the plain Vehicle effect: it makes or links a vehicle sheet. Pure. */
export function hasVehicleEffect(item) {
  return item?.type === "gear" && (item.system?.effects ?? []).some(e => ["vehicleGadget", "vehicle"].includes(e?.target));
}

/** Whether a gear item stands for a vehicle: from the compendium, linked to one, or with a vehicle effect. */
export function isVehicleEntry(item) {
  return !!(vehicleSource(item) || linkedVehicle(item) || hasVehicleEffect(item));
}

/**
 * What a Vehicle gadget installs on its vehicle: its attached gadgets, weapons as mounted weapons,
 * armour as armour and gear as customisations, each flagged with the attached entry it came from. Pure.
 * @returns {{creates:object[], updates:object[], deletes:string[]}}
 */
export function gadgetInstallPlan(attached = [], have = []) {
  const creates = [], updates = [], deletes = [];
  const flagsFor = a => ({ "tristat-dx": { fromGadget: a._id, ...(a.type === "gear" ? { vehicleCustomisation: true } : {}) } });
  const systemFor = a => { const sys = structuredClone(a.system ?? {}); delete sys.gadget; return sys; };
  for (const a of attached) {
    if (!a?._id || !["weapon", "gear", "armor"].includes(a.type)) continue;
    const found = have.find(i => i.flags?.["tristat-dx"]?.fromGadget === a._id);
    if (!found) creates.push({ name: a.name, type: a.type, img: a.img, system: systemFor(a), flags: flagsFor(a) });
    else if (found.name !== a.name) updates.push({ _id: found.id ?? found._id, name: a.name });
  }
  for (const i of have) if (i.flags?.["tristat-dx"]?.fromGadget && !attached.some(a => a?._id === i.flags["tristat-dx"].fromGadget)) deletes.push(i.id ?? i._id);
  return { creates, updates, deletes };
}

/** Bring a vehicle in step with the gadgets attached to its gear entry (Vehicle gadget or Vehicle) (the vehicle's owner, or the GM). */
export async function syncVehicleGadgets(item) {
  const vehicle = linkedVehicle(item);
  if (!vehicle || !hasVehicleEffect(item)) return;
  if (!vehicle.isOwner) {
    if (game.users?.activeGM) game.socket?.emit(SOCKET, { type: "syncGadgets", uuid: item.uuid });
    return;
  }
  const plan = gadgetInstallPlan(item._source?.system?.gadget?.attached ?? item.system?.gadget?.attached ?? [], vehicle.items.filter(i => i.flags?.["tristat-dx"]?.fromGadget));
  if (plan.creates.length) await vehicle.createEmbeddedDocuments("Item", plan.creates);
  if (plan.updates.length) await vehicle.updateEmbeddedDocuments("Item", plan.updates);
  if (plan.deletes.length) await vehicle.deleteEmbeddedDocuments("Item", plan.deletes);
}

/** Vehicles an item can be pointed at on its sheet: world vehicles this user can see (all, for the GM). */
export function vehicleChoices(item) {
  const current = linkedVehicle(item);
  const list = (game.actors ?? []).filter(a => a.type === "vehicle" && (game.user?.isGM || a.testUserPermission?.(game.user, "LIMITED")));
  if (current && !list.includes(current)) list.push(current);
  return { "": "— None (make a new one) —", ...Object.fromEntries(list.sort((a, b) => a.name.localeCompare(b.name)).map(a => [a.uuid, a.name])) };
}

/** The world vehicle made for this item, if it still exists. */
export function linkedVehicle(item) {
  const uuid = item?.getFlag?.("tristat-dx", "vehicleActor") ?? item?.flags?.["tristat-dx"]?.vehicleActor;
  return uuid ? globalThis.fromUuidSync?.(uuid) ?? null : null;
}

/** Owners of the character (users with Owner on it): they get Owner on the vehicle. */
export function vehicleOwnership(character) {
  const out = { default: 0 };
  for (const [id, level] of Object.entries(character?.ownership ?? {})) if (id !== "default" && level >= 3) out[id] = 3;
  return out;
}

/** The world "Vehicles" actor folder, made if needed (GM). */
async function vehicleFolder() {
  const found = game.folders?.find(f => f.type === "Actor" && f.name === "Vehicles" && !f.folder);
  if (found) return found.id;
  const made = await Folder.implementation.create({ name: "Vehicles", type: "Actor" });
  return made?.id ?? null;
}

/**
 * Make the world vehicle for a gear item on a character and link it (active GM only).
 * @returns {Promise<Actor|null>}
 */
export async function makeLinkedVehicle(item) {
  const character = item?.parent;
  const src = vehicleSource(item);
  if (!(src || hasVehicleEffect(item)) || character?.documentName !== "Actor" || character.type !== "character") return null;
  const existing = linkedVehicle(item);
  if (existing) return existing;
  let data;
  if (src) {
    const source = await fromUuid(src);
    if (!source) { ui.notifications.warn(`${item.name}: its vehicle isn't in the Vehicles compendium any more.`); return null; }
    data = game.actors.fromCompendium(source);
  } else data = { name: item.name, type: "vehicle", img: item.img };   // a Vehicle gadget of the player's own: a blank vehicle
  data.flags = { ...(data.flags ?? {}), "tristat-dx": { ...(data.flags?.["tristat-dx"] ?? {}), gadgetSource: item.uuid } };
  data.ownership = vehicleOwnership(character);
  data.folder = await vehicleFolder();
  const actor = await Actor.implementation.create(data);
  if (!actor) return null;
  await item.setFlag("tristat-dx", "vehicleActor", actor.uuid);
  await syncVehicleGadgets(item);   // its attached gadgets installed
  ui.notifications.info(`${actor.name} made for ${character.name}.`);
  return actor;
}

/**
 * The character's owners get Owner on the item's linked vehicle (active GM). For a vehicle handed on
 * or picked on the item sheet. Returns whether anything changed.
 */
export async function shareVehicle(item) {
  const vehicle = linkedVehicle(item), character = item?.parent;
  if (!vehicle || character?.type !== "character") return false;
  const add = {};
  for (const id of Object.keys(vehicleOwnership(character))) {
    if (id === "default") continue;
    if ((vehicle.ownership?.[id] ?? vehicle.ownership?.default ?? 0) < 3) add[id] = 3;
  }
  if (!Object.keys(add).length) return false;
  await vehicle.update({ ownership: { ...vehicle.ownership, ...add } });
  ui.notifications.info(`${character.name}'s owners now own ${vehicle.name}.`);
  return true;
}

/** Whatever the item needs: its vehicle made, or (already linked) shared with the character's owners. */
export async function settleVehicle(item) {
  return linkedVehicle(item) ? shareVehicle(item) : makeLinkedVehicle(item);
}

/** Ask for the vehicle (made, or shared): the GM does it; a player asks the GM's client. */
export function requestVehicle(item) {
  if (game.user?.isGM) return settleVehicle(item);
  if (!game.users?.activeGM) return ui.notifications.warn(`A GM needs to be online for ${item.name}'s vehicle. Then use the car button on its line.`);
  game.socket?.emit(SOCKET, { type: "makeVehicle", uuid: item.uuid });
}

export function registerVehicleLinks() {
  // A vehicle item dropped on a character: the active GM makes its vehicle, or, when the item is
  // already linked (handed over from another sheet), shares that vehicle with the new owners.
  Hooks.on("createItem", (item, options, userId) => {
    if (!isVehicleEntry(item) || item.parent?.type !== "character") return;
    if (game.users?.activeGM?.isSelf) settleVehicle(item);
    else if (userId === game.user?.id && !game.users?.activeGM) ui.notifications.warn(`A GM needs to be online for ${item.name}'s vehicle. Then use the car button on its line.`);
  });
  // The item pointed at another (existing) vehicle on its sheet: share it with the character's owners.
  // A Vehicle gadget's attached gadgets changed, or it was pointed at a vehicle: install them.
  Hooks.on("updateItem", (item, changes, options, userId) => {
    if (userId !== game.user?.id || !hasVehicleEffect(item) || !linkedVehicle(item)) return;
    if (foundry.utils.hasProperty(changes, "system.gadget") || foundry.utils.hasProperty(changes, "flags.tristat-dx.vehicleActor") || foundry.utils.hasProperty(changes, "system.effects")) syncVehicleGadgets(item);
  });
  Hooks.on("updateItem", (item, changes, options, userId) => {
    if (!foundry.utils.hasProperty(changes, "flags.tristat-dx.vehicleActor") || !linkedVehicle(item) || item.parent?.type !== "character") return;
    if (game.users?.activeGM?.isSelf) shareVehicle(item);
    else if (userId === game.user?.id && !game.users?.activeGM) ui.notifications.warn(`A GM needs to be online to give ${item.parent.name} ${linkedVehicle(item).name}. Then use the car button on its line.`);
  });
}

/** GM side of the socket (called from the system's relay). */
export async function onVehicleSocket(msg) {
  if (!["makeVehicle", "syncGadgets"].includes(msg?.type)) return false;
  const item = globalThis.fromUuidSync?.(msg.uuid);
  if (item) await (msg.type === "syncGadgets" ? syncVehicleGadgets(item) : settleVehicle(item));
  return true;
}
