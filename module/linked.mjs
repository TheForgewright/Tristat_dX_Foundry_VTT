/**
 * Linked characters (8c): the separate character made for a partial-powered Alternate Form, a Servant,
 * or the template for Agents / Henchmen. The attribute stores the character's uuid
 * (`linkedActor`); the character stores its owner and the attribute's path (`system.link`).
 * Its point budget is worked out live from the attribute (see CharacterData / resolveLink).
 */
import { SYSTEM_ID } from "./settings.mjs";
import { entryAtPath, fieldUpdatesAt, isLinked } from "./rules.mjs";

/** The attribute at a path on a character: { item, system, name } or null. */
export function attributeAt(owner, path) {
  const [rootId, ...rest] = String(path).split("/");
  const item = owner.items.get(rootId);
  if (!item) return null;
  const entry = entryAtPath(item._source.system, rest.join("/"));
  return entry ? { item, system: entry.system, name: entry.name ?? item.name } : null;
}

/**
 * Whether the attribute at a path ("itemId/entryId/…") is one the player hasn't been shown: inside an Unknown
 * Superhuman Power, at any layer, that isn't revealed as a whole, and not revealed itself. Pure.
 * @param {object} rootSystem  the top-level item's source system
 * @param {string} subPath     the ids below the top-level item
 */
export function pathUnrevealed(rootSystem, subPath) {
  let sys = rootSystem;
  for (const id of String(subPath ?? "").split("/").filter(Boolean)) {
    const entry = (sys?.contents ?? []).find(e => e?._id === id);
    if (!entry) return false;
    if (sys.nesting === "unknownPower" && !sys.unknownRevealed && !entry.system?.revealed) return true;
    sys = entry.system;
  }
  return false;
}

/** Whether a linked character's tokens are linked: many-lackey kinds aren't. Pure. */
export function linkedTokenDefault(nesting) {
  return !["agents", "henchmen", "duplicate"].includes(nesting);
}

/** Make the linked character for the attribute at `path`, and link both ways. */
export async function createLinked(owner, path) {
  const attr = attributeAt(owner, path);
  if (!attr || !isLinked(attr.system)) return ui.notifications.warn("That attribute doesn't make a linked character.");
  // Unrevealed (Unknown Superhuman Power): the GM's alone until it's revealed (refreshLinked hands it over).
  const [rootId, ...rest] = String(path).split("/");
  const hidden = pathUnrevealed(owner.items.get(rootId)?._source.system, rest.join("/"));
  let created;
  try {
    created = await Actor.implementation.create({
      name: `${attr.name} (${owner.name})`,
      type: "character",
      img: owner.img,
      folder: owner.folder?.id ?? null,
      ownership: hidden ? { default: 0 } : foundry.utils.deepClone(owner.ownership),
      ...(hidden ? { flags: { [SYSTEM_ID]: { unrevealedLink: true } } } : {}),
      // Linked tokens for one-off companions (Servant, a partial-powered form); unlinked for many lackeys built on
      // one template (Agents, Henchmen, Duplicate), so each token keeps its own Health.
      prototypeToken: { name: attr.name, actorLink: linkedTokenDefault(attr.system.nesting) },
      system: { link: { owner: owner.uuid, path } }
    });
  } catch (err) {
    console.error(err);
    return ui.notifications.warn("Couldn't create the character. Players need the \"Create new actors\" permission; otherwise ask the GM.");
  }
  if (!created) return;
  await owner.updateEmbeddedDocuments("Item", fieldUpdatesAt([...owner.items], [{ path, changes: { linkedActor: created.uuid } }]));
  created.sheet.render(true);
}

/** Open the linked character, or say it's gone. */
export function openLinked(owner, path) {
  const attr = attributeAt(owner, path);
  const actor = attr?.system.linkedActor ? fromUuidSync(attr.system.linkedActor) : null;
  if (!actor) return ui.notifications.warn("The linked character no longer exists. Create a new one from the attribute.");
  return actor.sheet.render(true);
}

/** Break the link from the linked character's side (the owner's attribute forgets it too, if it can). */
export async function unlink(actor) {
  const { owner: ownerUuid, path } = actor.system.link ?? {};
  await actor.update({ "system.link.owner": "", "system.link.path": "" });
  const owner = ownerUuid ? fromUuidSync(ownerUuid) : null;
  const attr = owner ? attributeAt(owner, path) : null;
  if (attr && attr.system.linkedActor === actor.uuid && owner.isOwner) {
    await owner.updateEmbeddedDocuments("Item", fieldUpdatesAt([...owner.items], [{ path, changes: { linkedActor: "" } }]));
  }
}

/* -------------------------------------------- */
/*  Partial-powered Alternate Form: swapping tokens        */
/* -------------------------------------------- */

/** The token update that turns one of the owner's tokens into the form. Pure. */
export function tokenToForm(token, ownerId, form) {
  return {
    actorId: form.id,
    actorLink: true,
    name: form.prototypeToken?.name || form.name,
    "texture.src": form.prototypeToken?.texture?.src || form.img,
    [`flags.${SYSTEM_ID}.formOf`]: { actorId: ownerId, name: token.name, texture: token.texture?.src ?? "", actorLink: !!token.actorLink }
  };
}

/** The token update that turns a transformed token back. Pure. */
export function tokenFromForm(token) {
  const back = token.flags?.[SYSTEM_ID]?.formOf;
  if (!back) return null;
  return {
    actorId: back.actorId, actorLink: back.actorLink, name: back.name, "texture.src": back.texture,
    [`flags.${SYSTEM_ID}.-=formOf`]: null
  };
}

/** Turn the owner's tokens on this scene into the partial-powered form's character. */
export async function transformToForm(owner, path) {
  const attr = attributeAt(owner, path);
  const form = attr?.system.linkedActor ? fromUuidSync(attr.system.linkedActor) : null;
  if (!form) return ui.notifications.warn("Create the form's character first.");
  const tokens = owner.getActiveTokens(false, true);
  if (!tokens.length) return ui.notifications.warn(`${owner.name} has no token on this scene.`);
  for (const t of tokens) await t.update(tokenToForm(t, owner.id, form));
}

/** Turn the form's tokens on this scene back into their original character. */
export async function transformBack(form) {
  const tokens = form.getActiveTokens(false, true).filter(t => t.flags?.[SYSTEM_ID]?.formOf);
  if (!tokens.length) return ui.notifications.warn(`No transformed ${form.name} token on this scene.`);
  for (const t of tokens) await t.update(tokenFromForm(t));
}

/** Re-work linked characters' budgets when their owner changes (level, contents, deletion). */
/** A linked character made while its attribute was unrevealed: once the GM reveals it, the owner's players get it too. */
function revealLinked(owner, actor) {
  if (!actor.getFlag?.(SYSTEM_ID, "unrevealedLink") || game.users?.activeGM?.id !== game.user?.id) return;
  const [rootId, ...rest] = String(actor.system.link.path ?? "").split("/");
  const root = owner.items?.get(rootId);
  if (!root || pathUnrevealed(root._source.system, rest.join("/"))) return;
  actor.update({ ownership: foundry.utils.deepClone(owner.ownership), [`flags.${SYSTEM_ID}.-=unrevealedLink`]: null });
}

export function refreshLinked(owner) {
  if (!owner?.uuid || !globalThis.game?.actors) return;
  for (const a of game.actors) {
    if (a.system?.link?.owner !== owner.uuid) continue;
    revealLinked(owner, a);
    a.reset();
    if (a.sheet?.rendered) a.sheet.render();
  }
}
