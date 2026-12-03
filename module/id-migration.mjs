/**
 * The system's ID changed from "tristat" to "tristat-dx". A world made under the old ID (its world.json switched to
 * the new system by hand) still has its data stored under the old one: flags under flags.tristat, compendium links
 * "Compendium.tristat.…", settings "tristat.…". This copies them across once, before anything reads them.
 */
import { SYSTEM_ID } from "./settings.mjs";

export const OLD_ID = "tristat";

const isObject = v => v !== null && typeof v === "object" && !Array.isArray(v);

/** A string with the old ID's paths changed to the new one's. Pure. */
export function renameIdString(s) {
  return s.replaceAll(`Compendium.${OLD_ID}.`, `Compendium.${SYSTEM_ID}.`).replaceAll(`systems/${OLD_ID}/`, `systems/${SYSTEM_ID}/`);
}

/**
 * Document data with the old ID's flags copied to the new ID (what's already under the new ID wins) and the old ID's
 * paths renamed, at every depth (nested contents, token deltas…). The old flags are left as they are. Pure.
 * @returns {{data:any, changed:boolean}}
 */
export function renameIdData(value) {
  let changed = false;
  const hasOldFlags = o => isObject(o.flags) && isObject(o.flags[OLD_ID]);
  const walk = v => {
    if (typeof v === "string") { const r = renameIdString(v); if (r !== v) changed = true; return r; }
    if (Array.isArray(v)) return v.map(walk);
    if (!isObject(v)) return v;
    const out = {};
    for (const [k, x] of Object.entries(v)) out[k] = walk(x);
    if (hasOldFlags(out)) {
      const now = isObject(out.flags[SYSTEM_ID]) ? out.flags[SYSTEM_ID] : {};
      const merged = { ...out.flags[OLD_ID], ...now };
      if (JSON.stringify(merged) !== JSON.stringify(out.flags[SYSTEM_ID])) { out.flags = { ...out.flags, [SYSTEM_ID]: merged }; changed = true; }
    }
    return out;
  };
  const data = walk(value);
  return { data, changed };
}

/**
 * The update that moves one document's data to the new ID, or null. Embedded collections are left out (they're
 * updated as their own documents). Pure but for foundry.utils.diffObject.
 */
export function idUpdate(source, embedded = []) {
  const src = { ...source };
  for (const key of embedded) delete src[key];
  const { data, changed } = renameIdData(src);
  if (!changed) return null;
  const diff = foundry.utils.diffObject(src, data);
  return Object.keys(diff).length ? { _id: source._id, ...diff } : null;
}

/** Update a set of world documents of one kind in one go. */
async function updateAll(cls, docs, embedded) {
  const updates = docs.map(d => idUpdate(d._source, embedded)).filter(Boolean);
  if (updates.length) await cls.updateDocuments(updates);
  return updates.length;
}

/** Update documents one at a time (embedded, synthetic or in a compendium: each knows where it's saved). */
async function updateEach(docs, embedded = []) {
  let n = 0;
  for (const d of docs) {
    const u = idUpdate(d._source, embedded);
    if (!u) continue;
    delete u._id;
    await d.update(u);
    n++;
  }
  return n;
}

/** An actor and everything on it. */
async function migrateActor(actor) {
  return await updateEach([actor], ["items", "effects"]) + await updateEach([...actor.items], ["effects"]) + await updateEach([...actor.effects]);
}

/** World settings stored under the old ID, copied to the new one where it has none. Active GM. */
async function migrateWorldSettings() {
  const stored = game.settings.storage.get("world");
  let n = 0;
  for (const [id, cfg] of game.settings.settings) {
    if (cfg.namespace !== SYSTEM_ID || cfg.scope !== "world" || cfg.key === "idMigrated") continue;
    const old = stored?.getSetting?.(`${OLD_ID}.${cfg.key}`);
    if (!old || stored.getSetting(id)) continue;
    let value = old.value;
    if (typeof value === "string") { try { value = JSON.parse(value); } catch { /* a plain string */ } }
    try { await game.settings.set(SYSTEM_ID, cfg.key, value); n++; } catch (err) { console.warn(`Tri-Stat dX | setting ${cfg.key} not moved`, err); }
  }
  return n;
}

/** This browser's settings stored under the old ID, copied to the new one where it has none. Every user. */
function migrateClientSettings() {
  try {
    for (const cfg of game.settings.settings.values()) {
      if (cfg.namespace !== SYSTEM_ID || cfg.scope !== "client") continue;
      const old = localStorage.getItem(`${OLD_ID}.${cfg.key}`);
      if (old !== null && localStorage.getItem(`${SYSTEM_ID}.${cfg.key}`) === null) localStorage.setItem(`${SYSTEM_ID}.${cfg.key}`, old);
    }
  } catch { /* no local storage */ }
}

/** Register the setting that marks the world as moved. Call during init. */
export function registerIdMigration() {
  game.settings.register(SYSTEM_ID, "idMigrated", { scope: "world", config: false, type: Boolean, default: false });
}

/** Move the world's data to the new ID once. Awaited in ready before anything else reads settings or flags. */
export async function migrateFromOldId() {
  migrateClientSettings();
  if (!game.user?.isGM || game.users.activeGM?.id !== game.user.id) return;
  if (game.settings.get(SYSTEM_ID, "idMigrated")) return;
  let settings = 0, docs = 0;
  try {
    settings = await migrateWorldSettings();
    for (const a of game.actors) docs += await migrateActor(a);
    for (const scene of game.scenes) {
      docs += await updateEach([...scene.tokens], ["delta"]);
      for (const t of scene.tokens) if (!t.actorLink && t.actor) docs += await migrateActor(t.actor);
    }
    docs += await updateAll(Item.implementation, [...game.items], ["effects"]);
    for (const i of game.items) docs += await updateEach([...i.effects]);
    docs += await updateAll(ChatMessage.implementation, [...game.messages], []);
    for (const c of game.combats) docs += await updateEach([c], ["combatants"]) + await updateEach([...c.combatants]);
    for (const [cls, coll] of [[User.implementation, game.users], [Macro.implementation, game.macros], [Folder.implementation, game.folders], [JournalEntry.implementation, game.journal]]) {
      docs += await updateAll(cls, [...coll], ["pages"]);
    }
    // The world's own unlocked compendiums of actors and items.
    for (const pack of game.packs) {
      if (pack.metadata.packageType !== "world" || pack.locked || !["Actor", "Item"].includes(pack.documentName)) continue;
      for (const doc of await pack.getDocuments()) docs += pack.documentName === "Actor" ? await migrateActor(doc) : await updateEach([doc], ["effects"]);
    }
  } catch (err) {
    console.error("Tri-Stat dX | moving the world from the old system ID failed", err);
    return ui.notifications.error("Tri-Stat dX: moving this world's data from the old system ID stopped part way (see the console). It will try again next time the world loads.");
  }
  await game.settings.set(SYSTEM_ID, "idMigrated", true);
  if (settings || docs) ui.notifications.info(`Tri-Stat dX: moved ${docs} document${docs === 1 ? "" : "s"} and ${settings} setting${settings === 1 ? "" : "s"} from the old "${OLD_ID}" system ID.`);
}
