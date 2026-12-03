/**
 * Special Attack → weapon. The "Add to Weapons" button on a Special Attack attribute puts a
 * weapon on the character carrying the attack's damage, attack skill and abilities/disabilities.
 * The weapon remembers which attribute made it (flags["tristat-dx"].specialAttack), so pressing the
 * button again updates that weapon instead of adding another.
 */
import { specialAttackWeapon, naturalWeaponEntries, attributeByKey } from "./rules.mjs";

/**
 * The character an attribute is on, and a key naming the attribute there: its item id, or
 * "<item id>/<entry id>/..." for an attribute inside an Item of Power (whose attacks the
 * character also carries). Null when the attribute isn't on a character.
 */
export function attributeSource(doc) {
  const ids = [];
  let d = doc;
  while (d?.tristatContainer) { ids.unshift(d.id); d = d.tristatContainer; }
  if (!d?.actor) return null;
  ids.unshift(d.id);
  return { actor: d.actor, key: ids.join("/") };
}

/** The weapon made from this attribute earlier, if it's still on the character. */
export function linkedWeapon(doc) {
  const src = attributeSource(doc);
  if (!src) return null;
  return src.actor.items.find(i => i.type === "weapon" && i.getFlag?.("tristat-dx", "specialAttack") === src.key) ?? null;
}

/** Add the weapon, or update the one made before. The player's skill, armour and HP choices are kept on update. */
export async function syncSpecialAttackWeapon(doc) {
  const src = attributeSource(doc);
  if (!src) return null;
  const { damage, skill, options } = specialAttackWeapon(doc.system);
  const existing = linkedWeapon(doc);
  if (existing) {
    await existing.update({ name: doc.name, "system.damage": damage, "system.options": options });
    ui.notifications.info(`Updated weapon ${doc.name}.`);
    return existing;
  }
  const [weapon] = await src.actor.createEmbeddedDocuments("Item", [{
    name: doc.name, type: "weapon", img: doc.img,
    system: { damage, skill, options },
    flags: { "tristat-dx": { specialAttack: src.key } }
  }]);
  ui.notifications.info(`Added ${doc.name} to Weapons.`);
  return weapon;
}


/**
 * Weapons made from Special Attacks follow them: when an attack changes (on the character or
 * inside a container), its weapon's name, damage and abilities / disabilities change with it. Skill, Armour and HP
 * stay the player's. A raise is never written here: attacks and the Weapons tab read it from the attack. Pure:
 * the weapon updates, [{ _id, name?, "system.damage"?, "system.options"? }].
 */
export function linkedWeaponUpdates(actor) {
  const out = [];
  for (const w of actor?.items ?? []) {
    if (w.type !== "weapon") continue;
    const key = w.getFlag?.("tristat-dx", "specialAttack") ?? w.flags?.["tristat-dx"]?.specialAttack;
    const attr = key ? attributeByKey(actor.items, key) : null;
    if (!attr) continue;
    const { damage, options } = specialAttackWeapon(attr.system);
    const src = w._source?.system ?? w.system ?? {};
    const u = { _id: w.id };
    if (attr.name && attr.name !== w.name) u.name = attr.name;
    if (Number(src.damage) !== damage) u["system.damage"] = damage;
    if (JSON.stringify(src.options ?? []) !== JSON.stringify(options)) u["system.options"] = options;
    if (Object.keys(u).length > 1) out.push(u);
  }
  return out;
}

/** Hooks: after this user changes an attribute on a character, its Special Attack weapons follow. */
export function registerWeaponSync() {
  Hooks.on("updateItem", (item, changes, options, userId) => {
    if (userId !== game.user.id || item.type !== "attribute" || item.parent?.type !== "character" || !item.parent.isOwner) return;
    const updates = linkedWeaponUpdates(item.parent);
    if (updates.length) item.parent.updateEmbeddedDocuments("Item", updates);
  });
}

/**
 * Natural Weapons → weapon entries (p. 27): one per strike type taken. Each remembers its attribute
 * and type (flags["tristat-dx"].naturalWeapon = "<attribute key>:<type>"), so pressing again updates it;
 * the player's own changes to skill, armour and HP stay.
 */
export async function syncNaturalWeapons(doc) {
  const src = attributeSource(doc);
  if (!src) return [];
  const made = [];
  for (const e of naturalWeaponEntries(doc.system)) {
    const tag = `${src.key}:${e.key}`;
    const existing = src.actor.items.find(i => i.type === "weapon" && i.getFlag?.("tristat-dx", "naturalWeapon") === tag);
    const description = `<p>${e.note}.</p><p>Natural Weapon (p. 27).</p>`;
    if (existing) { await existing.update({ "system.damage": e.damage, "system.options": e.options, "system.description": description }); made.push(existing); continue; }
    const [w] = await src.actor.createEmbeddedDocuments("Item", [{ name: e.name, type: "weapon", img: doc.img,
      system: { damage: e.damage, skill: e.skill, options: e.options, description }, flags: { "tristat-dx": { naturalWeapon: tag } } }]);
    made.push(w);
  }
  ui.notifications.info(made.length ? `Natural Weapons on the Weapons tab: ${made.map(w => w.name).join(", ")}.` : "No strikes taken yet (Spines and Tentacles have no attack of their own).");
  return made;
}
