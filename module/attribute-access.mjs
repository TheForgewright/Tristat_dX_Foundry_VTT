/**
 * Attributes inside containers work as they would on the character ("a container on its own
 * should not be a barrier to an attribute working"). One way to list and change every attribute that counts:
 * the character's own items, and the contents of containers whose contents count (an Unknown Superhuman Power's
 * only once revealed). A nested one is a "handle" on its stored data; changing it writes the container's contents.
 */
import { countingAttributes, hasEffect, ownEffectTotal, raisedSystem, isForceField, suppressedKeys } from "./rules.mjs";

/**
 * Every attribute that counts, as { id (item id, or "rootId/entryId/..."), type, name, img, system, root, path, nested }.
 * Top-level ones are their items' prepared data; nested ones their stored data.
 */
export function attributeHandles(actor, { all = false } = {}) {
  // Raised by Power Flux / Damage Conversion: the raise is part of the attribute.
  const boosts = actor?.system?.boosts ?? {};
  // Replaced by a Transfer, or lent away by one: it doesn't count while that lasts.
  const off = all ? new Set() : suppressedKeys(actor);   // `all`: lent-away ones too (their uses are still the giver's)
  return countingAttributes([...(actor?.items ?? [])]).filter(a => !off.has(a.key)).map(a => ({
    id: a.key, type: "attribute", name: a.name, system: raisedSystem(a.system, boosts[a.key]), baseSystem: a.system, root: a.root, path: a.path, nested: a.path.length > 0,
    img: a.path.length ? (entryAt(a.root, a.path)?.img ?? a.root.img) : a.root.img,
    item: a.path.length ? null : a.root
  }));
}

/** One attribute by key (item id or path), or null. */
export function findAttribute(actor, key) {
  return attributeHandles(actor).find(h => h.id === key) ?? null;
}

function entryAt(root, path) {
  let list = root?._source?.system?.contents ?? root?.system?.contents ?? [], entry = null;
  for (const id of path) { entry = list.find(e => e._id === id); if (!entry) return null; list = entry.system?.contents ?? []; }
  return entry;
}

/** Uses left / per period (Limited Use, Divine Relationship re-rolls): a "Re-rolls per session", "Uses per day" or "Uses per session" effect sets the most. Pure. */
export function usesOf(handle) {
  const sys = handle?.system ?? {};
  // A transferred attribute: its uses are the original owner's.
  const from = sys.usesFrom;
  if (from?.actorUuid && typeof globalThis.fromUuidSync === "function") {
    let giver = null;
    try { giver = globalThis.fromUuidSync(from.actorUuid); } catch { giver = null; }
    const h = giver ? attributeHandles(giver, { all: true }).find(x => x.id === from.key) : null;
    if (h) return usesOf(h);
  }
  const max = hasEffect(handle, "rerolls") ? Math.max(0, Math.trunc(ownEffectTotal(handle, "rerolls")))
    : hasEffect(handle, "usesPerDay") ? Math.max(0, Math.trunc(ownEffectTotal(handle, "usesPerDay")))   // Uses per day
    : hasEffect(handle, "usesMax") ? Math.max(0, Math.trunc(ownEffectTotal(handle, "usesMax")))         // Uses per session
    : Number(sys.uses?.max) || 0;
  return { value: Number(sys.uses?.value) || 0, max };
}

/** Which period an attribute's uses are for: "rerolls" (per session), "day", or "session" (also when it doesn't say). Pure. */
export function usesPeriod(handle) {
  if (hasEffect(handle, "rerolls")) return "rerolls";
  return hasEffect(handle, "usesPerDay") ? "day" : "session";
}

/** Put "system.x" changes into a stored entry (in place). */
function apply(entry, changes) {
  for (const [k, v] of Object.entries(changes)) {
    if (k === "_id") continue;
    const ks = k.split(".");
    let o = entry;
    for (const x of ks.slice(0, -1)) o = (o[x] ??= {});
    o[ks.at(-1)] = v;
  }
}

/** The container updates for nested changes, by root item: { rootId: contents }. Pure. */
export function nestedUpdates(actor, updates) {
  const byRoot = new Map();
  for (const u of updates) {
    const [rootId, ...path] = String(u._id).split("/");
    if (!path.length) continue;
    const root = actor.items.get(rootId);
    if (!root) continue;
    if (!byRoot.has(rootId)) byRoot.set(rootId, { root, contents: structuredClone(root._source?.system?.contents ?? []) });
    const holder = { system: { contents: byRoot.get(rootId).contents } };
    const entry = entryAt(holder, path);
    if (!entry) continue;
    apply(entry, u);
    // As for the character's own: a Force Field knocked down to 0 switches off.
    const f = entry.system?.forceField;
    if (f && u["system.forceField.lost"] !== undefined && Number(f.lost) >= Number(entry.system.level)) f.up = false;
  }
  return byRoot;
}

/**
 * Change attributes by key ([{ _id: key, "system.x": value }]): the character's own items in one update, nested ones
 * by writing their container's contents. Through the GM when this user doesn't own the character. Switching a nested
 * attribute on or off runs its restrictions as it would for one of the character's own (use-effects.mjs).
 */
export async function updateAttributes(actor, updates) {
  updates = (updates ?? []).filter(u => u?._id);
  if (!updates.length) return;
  // Uses of a transferred attribute come off the original owner's sheet.
  const redirected = [], kept = [];
  for (const u of updates) {
    const from = u["system.uses.value"] === undefined ? null : attributeHandles(actor).find(x => x.id === u._id)?.system?.usesFrom;
    let giver = null;
    if (from?.actorUuid && typeof globalThis.fromUuidSync === "function") { try { giver = globalThis.fromUuidSync(from.actorUuid); } catch { giver = null; } }
    const gh = giver ? attributeHandles(giver, { all: true }).find(x => x.id === from.key) : null;
    if (!gh) { kept.push(u); continue; }
    const h = attributeHandles(actor).find(x => x.id === u._id);
    const spent = usesOf(h).value - (Number(u["system.uses.value"]) || 0);
    redirected.push([giver, { _id: from.key, "system.uses.value": Math.max(0, usesOf(gh).value - spent) }]);
    const rest = { ...u };
    delete rest["system.uses.value"];
    if (Object.keys(rest).length > 1) kept.push(rest);
  }
  updates = kept;
  for (const [giver, u] of redirected) await updateAttributes(giver, [u]);
  if (!updates.length) return;
  const top = updates.filter(u => !String(u._id).includes("/"));
  let nested = updates.filter(u => String(u._id).includes("/"));
  // Permanent (p. 54) inside a container: switching it off is undone, as for one on the character.
  if (nested.length) {
    const { isPermanent, permanentBlocked } = await import("./linked-defects.mjs");
    nested = nested.map(u => {
      const blocked = isPermanent(actor.items, u._id) ? permanentBlocked(u) : [];
      if (!blocked.length) return u;
      globalThis.ui?.notifications?.info(`${attributeHandles(actor).find(x => x.id === u._id)?.name ?? "That attribute"} is Permanent: it stays on.`);
      const kept = { ...u };
      for (const k of blocked) delete kept[k];
      return kept;
    }).filter(u => Object.keys(u).length > 1);
  }
  const before = nested.length ? attributeHandles(actor) : [];
  if (top.length) {
    if (actor.isOwner) await actor.updateEmbeddedDocuments("Item", top);
    else for (const u of top) { const { _id, ...changes } = u; game.socket?.emit("system.tristat-dx", { type: "updateItem", uuid: actor.items.get(_id)?.uuid, changes }); }
  }
  for (const { root, contents } of nestedUpdates(actor, nested).values()) {
    if (root.isOwner ?? actor.isOwner) await root.update({ "system.contents": contents });
    else game.socket?.emit("system.tristat-dx", { type: "updateItem", uuid: root.uuid, changes: { "system.contents": contents } });
  }
  // Nested: switching on / off (restrictions), and uses counted down (a Damage Conversion that runs on them).
  if (!nested.length) return;
  const { switchChange, onSwitch } = await import("./use-effects.mjs");
  const { feedUseConversions } = await import("./conversion.mjs");
  for (const u of nested) {
    const h = before.find(x => x.id === u._id);
    if (!h) continue;
    const s = switchChange(u);
    if (s !== null) await onSwitch({ id: h.id, name: h.name, img: h.img, type: "attribute", system: h.system, parent: actor }, s);
    const next = u["system.uses.value"];
    const spent = next === undefined ? 0 : (Number(h.system.uses?.value) || 0) - (Number(next) || 0);
    if (spent > 0) {
      const lines = await feedUseConversions(actor, h, spent);
      if (lines.length) await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
        content: `<div class="tristat chat-card"><p class="card-note">${lines.join(" ")}</p></div>` });
    }
  }
}

/**
 * Raised uses are a pool of their own: uses a raise adds (Divine Relationship's re-rolls, or any
 * attribute whose uses go up with its level) arrive full; uses are spent from the raised pool first, and from the
 * attribute's own only once that's empty; when the raise ends (Scene over) or shrinks, the raised uses left go with
 * it and the attribute's own uses stay as they were. Every use spent still counts as a use (a Damage Conversion that
 * runs on it is fed either way).
 *
 * Uses left on the attribute stay one number (both pools). What's raised is kept on the character
 * (`flags.tristat-dx.raisedUses`, by key): { granted: uses the raise adds, left: raised uses left, seen: uses left
 * when last checked }. A drop in uses left since then is spent from the raised pool first. Pure.
 */
export function raisedUsesChanges(actor) {
  const record = actor?.flags?.["tristat-dx"]?.raisedUses ?? {};
  const updates = [], next = {};
  let changed = false;
  for (const h of attributeHandles(actor)) {
    const now = usesOf(h), base = usesOf({ ...h, system: h.baseSystem });
    const extra = Math.max(0, now.max - base.max);
    const old = record[h.id];
    if (!extra && !old) continue;
    // Before v0.0.193 the record was the number granted: take it as all still there (as much as uses left allow).
    const was = typeof old === "number" ? { granted: old, left: Math.min(old, now.value), seen: now.value }
      : { granted: Number(old?.granted) || 0, left: Number(old?.left) || 0, seen: Number(old?.seen ?? now.value) || 0 };
    let value = now.value;
    // Spent since last time: from the raised pool first.
    let left = Math.max(0, was.left - Math.max(0, was.seen - value));
    if (extra > was.granted) { value += extra - was.granted; left += extra - was.granted; }   // more raised: they arrive full
    else if (extra < was.granted) { const keep = Math.min(left, extra); value -= left - keep; left = keep; }   // less: the raised ones left go
    value = Math.max(0, Math.min(value, now.max));
    left = Math.min(left, value);
    if (value !== now.value) updates.push({ _id: h.id, "system.uses.value": value });
    if (extra) next[h.id] = { granted: extra, left, seen: value };
    if (JSON.stringify(next[h.id] ?? null) !== JSON.stringify(old ?? null)) changed = true;
  }
  for (const k of Object.keys(record)) if (!(k in next)) changed = true;
  return { updates, granted: next, changed };
}

/**
 * A Force Field that shrinks (a raise ends or gets smaller) keeps what it has up to its new
 * maximum: levels already lost are taken from the levels that went, so its current levels become the smaller of
 * before and the new maximum. The maximum last seen is kept on the character (`flags.tristat-dx.fieldMax`, by key). Pure.
 * @returns {{updates:object[], record:Object<string,number>, changed:boolean}}
 */
export function fieldCapChanges(actor) {
  const seen = actor?.flags?.["tristat-dx"]?.fieldMax ?? {};
  const updates = [], record = {};
  let changed = false;
  for (const h of attributeHandles(actor)) {
    if (!isForceField(h.name, h.system)) continue;
    const max = Math.max(0, Number(h.system.level) || 0);
    record[h.id] = max;
    if (seen[h.id] !== max) changed = true;
    const was = Number(seen[h.id]);
    const lost = Math.max(0, Number(h.baseSystem?.forceField?.lost ?? h.system.forceField?.lost) || 0);
    let next = lost;
    if (Number.isFinite(was) && max < was) next = Math.max(0, lost - (was - max));
    next = Math.min(next, max);
    if (next !== lost) updates.push({ _id: h.id, "system.forceField.lost": next });
  }
  for (const k of Object.keys(seen)) if (!(k in record)) changed = true;
  return { updates, record, changed };
}

/** Raised uses left for an attribute (of its uses left), from the character's record. Pure. */
export function raisedUsesLeft(actor, key) {
  const r = actor?.flags?.["tristat-dx"]?.raisedUses?.[key];
  return typeof r === "object" && r ? Math.max(0, Number(r.left) || 0) : 0;
}

/** The flag write for what's been granted: changed keys set, gone keys removed, in one update. Pure. */
export function raisedUsesFlagUpdate(before = {}, next = {}) {
  const out = {};
  for (const [k, v] of Object.entries(next)) if (JSON.stringify(before[k]) !== JSON.stringify(v)) {
    out[`flags.tristat-dx.raisedUses.${k}`] = v;
  }
  for (const k of Object.keys(before)) if (!(k in next)) out[`flags.tristat-dx.raisedUses.-=${k}`] = null;
  return out;
}

/** One pass: the record of what's granted, then the uses (so a pass that follows sees the record first). */
async function reconcileOnce(actor) {
  const r = raisedUsesChanges(actor);
  const f = fieldCapChanges(actor);
  if (!r.changed && !f.changed) return;
  const flags = r.changed ? raisedUsesFlagUpdate(actor.flags?.["tristat-dx"]?.raisedUses ?? {}, r.granted) : {};
  if (f.changed) {
    const seen = actor.flags?.["tristat-dx"]?.fieldMax ?? {};
    for (const [k, v] of Object.entries(f.record)) if (seen[k] !== v) flags[`flags.tristat-dx.fieldMax.${k}`] = v;
    for (const k of Object.keys(seen)) if (!(k in f.record)) flags[`flags.tristat-dx.fieldMax.-=${k}`] = null;
  }
  if (Object.keys(flags).length) await actor.update(flags);
  const updates = [...r.updates, ...f.updates];
  if (updates.length) await updateAttributes(actor, updates);
}

/**
 * Apply raisedUsesChanges (the character's owner). One at a time per character: changes that arrive while a pass
 * runs (several re-rolls in a row, auto-spend raising again) ask for one more pass, worked out afresh after it,
 * so a granted use is never counted twice or missed.
 */
const reconciling = new Map();   // actor uuid → { again, promise }
export function reconcileRaisedUses(actor) {
  if (!actor?.isOwner || actor.type !== "character") return Promise.resolve();
  const key = actor.uuid ?? actor.id;
  let state = reconciling.get(key);
  if (state) { state.again = true; return state.promise; }
  state = { again: true };
  reconciling.set(key, state);
  state.promise = (async () => {
    try { while (state.again) { state.again = false; await reconcileOnce(actor); } }
    finally { reconciling.delete(key); }
  })();
  return state.promise;
}

/** Hooks: after any attribute change by this user (a pool's raises, Scene over), keep raised uses in step. */
export function registerRaisedUses() {
  Hooks.on("updateItem", (item, changes, options, userId) => {
    if (userId !== game.user.id || item.type !== "attribute" || item.parent?.type !== "character") return;
    reconcileRaisedUses(item.parent);
  });
}
