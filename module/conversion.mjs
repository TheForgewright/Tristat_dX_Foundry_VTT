/**
 * What fuels Damage Conversion (book p. 16). The pool is "Points converted"; each fuel adds
 * units × the attribute's rate. The rate is its progression at its level (Linear, 1 a level by default, so level ×
 * 1; the GM can change the progression). Units:
 * - Damage taken (any, or a specific kind): 1 per 20 damage from each single attack, rounded down, past Force
 *   Fields and Armour (at 8 points a level, damage Armour stopped counts too). Any: added on the hit; specific (damage
 *   type tags): added when the weapon's damage types match, nothing when they're other types, and a "Feeds" button on
 *   the hit card when the hit has none (once per card).
 * - Damage dealt (any, or a specific kind): the same, from the damage the character's attacks do to others.
 * - Drain [Stat]: 1 per point one of the character's own attacks drains from a target.
 * - Uses of an attribute (Divine Relationship re-rolls, a Limited Use...): 1 per use counted down on its row.
 * - Something else: the player enters the points.
 * Only top-level Damage Conversion at level 1 or more counts. "Scene over: clear" empties it (the book: the points go
 * shortly after the battle or before the next dramatic scene, GM's call).
 */
import { attributeHandles, usesOf } from "./attribute-access.mjs";
import { progressionValue, progressionNumber, autoSpend, attributeByKey, countingAttributes, secretConversions } from "./rules.mjs";
import { conversionTags, tagsMatch, tagText } from "./damage-types.mjs";

const STAT_LABEL = { body: "Body", mind: "Mind", soul: "Soul", energy: "Energy" };
export const DAMAGE_PER_UNIT = 20;
export const CONVERSION_SOURCES = {
  damage: "Damage taken (any)", specific: "Damage taken (specific)",
  dealt: "Damage dealt (any)", dealtSpecific: "Damage dealt (specific)",
  drain: "Drain Stat (a Special Attack)", uses: "Uses of an attribute (Divine Relationship re-rolls…)",
  other: "Something else"
};
const UNIT = { damage: "per 20 damage", specific: "per 20 damage", dealt: "per 20 damage dealt", dealtSpecific: "per 20 damage dealt",
  drain: "per point drained", uses: "per use", other: "" };

/**
 * The character's Damage Conversions at level 1+ that count: its own, and those inside containers whose contents
 * count (an Unknown Superhuman Power's once revealed). Each: { id (item id or nested path), name,
 * system, root (the item on the character), path (entry ids below it), uuid (the root's), flags (the root's) }.
 */
export function conversionsOf(actor) {
  const items = [...(actor?.items ?? [])];
  // Hidden in an Unknown Superhuman Power: works in secret, only the GM hears about it.
  return [...countingAttributes(items), ...secretConversions(items)]
    .filter(a => a.system?.nesting === "damageConversion" && (Number(a.system.level) || 0) >= 1)
    .map(a => ({ id: a.key, name: a.name, system: a.system, root: a.root, path: a.path, uuid: a.root.uuid, flags: a.root.flags ?? {}, secret: !!a.secret }));
}

/** A line about a secret conversion: whispered to the GM, not shown on the public card. */
async function tellGM(actor, html) {
  let gms = (ChatMessage.implementation.getWhisperRecipients?.("GM") ?? []).map(u => u.id ?? u);
  if (!gms.length) gms = (globalThis.game?.users ?? []).filter(u => u.isGM).map(u => u.id);
  if (!gms.length) return;   // never public: an empty whisper list would show it to everyone
  await ChatMessage.implementation.create({ whisper: gms, speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<div class="tristat chat-card"><p class="card-note"><strong>Secret (${actor.name}'s unknown power):</strong></p>${html}</div>` });
}

/** The character that a (possibly nested, temporary) attribute belongs to. */
export function actorOf(doc) {
  if (!doc) return null;
  if (doc.actor) return doc.actor;
  if (doc.parent?.documentName === "Actor") return doc.parent;
  return doc.tristatContainer ? actorOf(doc.tristatContainer) : null;
}

/** The update for a nested entry: the root's contents with the changes ("system.x" keys) put in at the path. Pure. */
export function nestedContentsUpdate(root, path, changes) {
  const contents = structuredClone(root._source?.system?.contents ?? root.system?.contents ?? []);
  let list = contents, entry = null;
  for (const id of path) {
    entry = list.find(e => e._id === id);
    if (!entry) return null;
    list = entry.system?.contents ?? [];
  }
  for (const [k, v] of Object.entries(changes)) {
    const ks = k.split(".");
    let o = entry;
    for (const x of ks.slice(0, -1)) o = (o[x] ??= {});
    o[ks.at(-1)] = v;
  }
  return { "system.contents": contents };
}

/** Write changes to a conversion (its item, or its entry in the container), through the GM when not owned. */
async function writeConversion(actor, conv, changes, rootExtra = {}) {
  const item = conv.root;
  const inner = conv.path.length ? nestedContentsUpdate(item, conv.path, changes) : changes;
  if (!inner) return false;
  const update = { ...inner, ...rootExtra };
  if (item.isOwner ?? actor.isOwner) await item.update(update);
  else if (game.users?.activeGM) game.socket?.emit("system.tristat-dx", { type: "updateItem", uuid: item.uuid, changes: update });
  else return false;
  return true;
}

/** Scene over (the GM's Scene over tool): every Damage Conversion's points and raises clear. Their names. */
export async function clearConversions(actor) {
  const cleared = [];
  for (const c of conversionsOf(actor)) {
    const s = c.system ?? {};
    if (!(Number(s.convertedPoints) || Number(s.damageTaken) || (s.boosts ?? []).length)) continue;
    if (await writeConversion(actor, c, { "system.damageTaken": 0, "system.convertedPoints": 0, "system.boosts": [] })) cleared.push(c.secret ? "an unknown power" : c.name);
  }
  return cleared;
}

/** Points per unit of fuel: the progression at the level (Linear 1 a level by default; level × 1 if it has none). Pure. */
export function conversionRate(system) {
  const level = Number(system?.level) || 0;
  const type = system?.progression?.type || "none";
  if (type === "none" || type === "descriptive") return level;
  if (type === "linear") return level * (Number(system.progression.offset) || 1);
  return progressionNumber(progressionValue(type, level, system.progression.offset)) ?? level;
}

/** Units from one attack's damage: 1 per 20, rounded down. At 8 points a level, damage Armour stopped counts too. Pure. */
export function damageUnits(system, taken, armourStopped = 0) {
  const counted = (Number(taken) || 0) + ((Number(system?.costPerLevel) || 0) >= 8 ? Number(armourStopped) || 0 : 0);
  return Math.floor(Math.max(0, counted) / DAMAGE_PER_UNIT);
}

/**
 * How a hit feeds this conversion, for the one taking it ("taken") or dealing it ("dealt"): "auto", "ask" or null.
 * A specific damage goes by the hit's damage types: matching, "auto"; other types, null; none, "ask". Pure.
 */
export function feedMode(system, side = "taken", damageTypes = []) {
  const s = system?.conversionSource || "damage";
  const specific = side === "taken" ? s === "specific" : s === "dealtSpecific";
  if (!specific) return (side === "taken" ? s === "damage" : s === "dealt") ? "auto" : null;
  if (!damageTypes.length) return "ask";
  const tags = conversionTags(system);
  return !tags.length ? "ask" : tagsMatch(tags, damageTypes) ? "auto" : null;
}

/** The Drain choices from the character's Special Attacks: [{value: stat, label}]. Pure. */
export function drainChoices(actor) {
  const by = {};
  for (const i of actor?.items ?? []) {
    if (i.type !== "attribute" || i.system?.builder !== "specialAttack") continue;
    for (const o of i.system.options ?? []) {
      const m = o.group === "saAbility" && Number(o.level) > 0 && /^drain(Body|Mind|Soul|Energy)$/.exec(o.key ?? "");
      if (m) (by[m[1].toLowerCase()] ??= []).push(i.name);
    }
  }
  return Object.entries(by).map(([value, names]) => ({ value, label: `Drain ${STAT_LABEL[value]} (${[...new Set(names)].join(", ")})` }));
}

/** Attributes whose uses can fuel it: the character's attributes with uses per day / session. Pure. */
export function usesChoices(actor) {
  // In containers too: keyed by path.
  return attributeHandles(actor).filter(h => usesOf(h).max > 0)
    .map(h => ({ value: h.id, label: `${h.name} (${usesOf(h).max} uses)` }));
}

/** Label for what the points come from (Conversion tab and cards). Pure. */
export function fuelLabel(system, actor = null) {
  const s = system?.conversionSource || "damage";
  const tags = conversionTags(system);
  const kind = tags.length ? `${tagText(tags)} damage` : "a specific damage";
  if (s === "specific") return `${kind} taken`;
  if (s === "dealt") return "damage dealt";
  if (s === "dealtSpecific") return `${kind} dealt`;
  if (s === "drain") return system.conversionDrain ? `Drain ${STAT_LABEL[system.conversionDrain] ?? system.conversionDrain}` : "a Drain";
  if (s === "uses") return `uses of ${(actor ? attributeHandles(actor).find(h => h.id === system.conversionUses)?.name : null) ?? "an attribute"}`;
  if (s === "other") return "something else";
  return "damage taken";
}

/** The unit text for the tab ("per 20 damage"). Pure. */
export function unitLabel(system) {
  return UNIT[system?.conversionSource || "damage"] ?? "";
}

/**
 * Add points to a conversion (through the GM when this user doesn't own it). A nested one's auto-spend is worked out
 * here (the item hook does a top-level one). Returns the card line(s), or a warning line.
 */
async function addPoints(actor, item, points, why, extra = {}) {
  const before = Number(item.system.convertedPoints) || 0;
  const changes = { "system.convertedPoints": before + points };
  let spent = [];
  if (item.path?.length) spent = autoSpendFor(item.system, changes, actor);
  const ok = await writeConversion(actor, item, changes, extra);
  const line = !ok ? `${actor.name}'s ${item.name} would gain ${points} (${why}), but no GM is online to add it.`
    : `${actor.name}'s ${item.name} gains ${points} point${points === 1 ? "" : "s"} (${why}): ${before} → ${before + points}.${spent.length ? ` Auto-spends: ${spent.join(", ")}.` : ""}`;
  if (item.secret) { await tellGM(actor, `<p class="card-note">${line}</p>`); return ""; }
  return line;
}

/** A "Feeds" button for a specific damage (the owner clicks it when the hit was that kind). */
function feedButton(actor, item, points, why) {
  return `<button type="button" class="conversion-feed" data-actor-uuid="${actor.uuid}" data-item-id="${item.id}" data-points="${points}" title="Click if this was ${fuelLabel(item.system, actor)}: ${item.name} gains ${points} point${points === 1 ? "" : "s"}"><i class="fa-solid fa-arrows-rotate"></i> Feeds ${actor.name}'s ${item.name} (${why}, +${points})</button>`;
}

/**
 * After a hit: the target's conversions fed by damage taken, and the attacker's fed by damage dealt. Any damage is
 * added now; a specific damage becomes a button. `taken` is past Force Fields and Armour; `armourStopped` what Armour stopped.
 * @returns {{notes:string[], buttons:string}}
 */
export async function feedConversions(actor, taken, { attacker = null, armourStopped = 0, damageTypes = [] } = {}) {
  const notes = [], buttons = [];
  const sides = [[actor, "taken"], ...(attacker && attacker !== actor && attacker.type === "character" ? [[attacker, "dealt"]] : [])];
  for (const [who, side] of sides) {
    if (who?.type !== "character") continue;
    for (const item of conversionsOf(who)) {
      const mode = feedMode(item.system, side, damageTypes);
      if (!mode) continue;
      const units = damageUnits(item.system, taken, armourStopped);
      const points = units * conversionRate(item.system);
      if (points <= 0) continue;
      const why = `${units * DAMAGE_PER_UNIT}+ damage ${side}`;
      if (mode === "auto") notes.push(await addPoints(who, item, points, why));
      else if (item.secret) await tellGM(who, `<p class="card-actions">${feedButton(who, item, points, why)}</p>`);
      else buttons.push(feedButton(who, item, points, why));
    }
  }
  return { notes: notes.filter(Boolean), buttons: buttons.length ? `<p class="card-actions">${buttons.join(" ")}</p>` : "" };
}

/** Whether a hit card already fed this conversion (kept on the item on the character, by card and path). Pure. */
export function alreadyFed(item, messageId) {
  const tag = item?.path?.length ? `${messageId}:${item.path.join("/")}` : messageId;
  return !!messageId && (item?.flags?.["tristat-dx"]?.fedFrom ?? []).includes(tag);
}

/** The "Feeds" button: add the points (the conversion's owner or the GM), once per card. */
export async function feedFromButton(button, messageId = "") {
  const actor = globalThis.fromUuidSync?.(button.dataset.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Only the character's owner or the GM can do this.");
  const item = conversionsOf(actor).find(c => c.id === button.dataset.itemId);
  if (!item) return;
  if (alreadyFed(item, messageId)) { button.disabled = true; return; }
  const add = Number(button.dataset.points) || 0;
  const tag = item.path?.length ? `${messageId}:${item.path.join("/")}` : messageId;
  const line = await addPoints(actor, item, add, fuelLabel(item.system, actor),
    messageId ? { "flags.tristat-dx.fedFrom": [...(item.flags?.["tristat-dx"]?.fedFrom ?? []), tag].slice(-50) } : {});
  button.disabled = true;
  if (line) ui.notifications.info(line);
}

/**
 * A hit drained a target: the attacker's conversions fuelled by that Drain gain points drained × the rate.
 * @param {Object<string,number>} drained  by stat: body / mind / soul / energy
 */
export async function feedDrainConversions(attacker, drained = {}, targetName = "") {
  const lines = [];
  if (!attacker || attacker.type !== "character") return lines;
  for (const item of conversionsOf(attacker)) {
    if (item.system.conversionSource !== "drain") continue;
    const stat = item.system.conversionDrain;
    const amount = Number(drained?.[stat]) || 0;
    if (!stat || amount <= 0) continue;
    lines.push(await addPoints(attacker, item, amount * conversionRate(item.system), `${amount} ${STAT_LABEL[stat] ?? stat} drained from ${targetName || "the target"}`));
  }
  return lines.filter(Boolean);
}

/** Uses counted down on an attribute (a Divine Relationship re-roll...): conversions fuelled by it gain uses × the rate. */
export async function feedUseConversions(actor, usedItem, spent) {
  const lines = [];
  if (!actor || actor.type !== "character" || !(spent > 0)) return lines;
  for (const item of conversionsOf(actor)) {
    if (item.system.conversionSource !== "uses" || item.system.conversionUses !== usedItem.id) continue;
    lines.push(await addPoints(actor, item, spent * conversionRate(item.system), `${spent} use${spent === 1 ? "" : "s"} of ${usedItem.name}`));
  }
  return lines.filter(Boolean);
}

/**
 * Points coming in (a feed, or the box raised by hand): auto-spend shares out the free points, in the same update.
 * Returns the chat lines (or none). `changes` is the update about to be made. Pure but for reading the item.
 */
export function autoSpendOnUpdate(item, changes) {
  if (item?.type !== "attribute" || item.system?.nesting !== "damageConversion") return [];
  return autoSpendFor(item._source?.system ?? item.system, changes, actorOf(item));
}

/** Auto-spend for a conversion's stored data and an update to it (adds the boosts to `changes`). Returns chat lines. */
export function autoSpendFor(src, changes, actor) {
  const get = path => path.split(".").reduce((o, k) => o?.[k], changes) ?? changes?.[path];
  const next = get("system.convertedPoints");
  if (next === undefined || !(Number(next) > (Number(src?.convertedPoints) || 0))) return [];
  const plan = autoSpend({ ...src, nesting: "damageConversion", convertedPoints: Number(next), boosts: get("system.boosts") ?? src.boosts },
    key => attributeByKey(actor?.items, key));
  if (!plan) return [];
  if (changes.system && typeof changes.system === "object") changes.system.boosts = plan.boosts;
  else changes["system.boosts"] = plan.boosts;
  return plan.lines;
}

/** Hooks: an attribute's uses going down feeds the conversions that run on it, with a chat line. */
export function registerConversionHooks() {
  Hooks.on("preUpdateItem", (item, changes, options, userId) => {
    if (userId !== game.user.id) return;
    const lines = autoSpendOnUpdate(item, changes);
    if (lines.length && item.parent) ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor: item.parent }),
      content: `<div class="tristat chat-card"><p class="card-note">${item.name} auto-spends: ${lines.join(", ")}.</p></div>` });
  });
  Hooks.on("preUpdateItem", (item, changes, options, userId) => {
    if (userId !== game.user.id || item.type !== "attribute" || !item.parent) return;
    const next = changes?.system?.uses?.value ?? changes?.["system.uses.value"];
    if (next === undefined) return;
    const spent = (Number(item.system.uses?.value) || 0) - (Number(next) || 0);
    if (spent <= 0 || !conversionsOf(item.parent).some(c => c.system.conversionSource === "uses" && c.system.conversionUses === item.id)) return;
    feedUseConversions(item.parent, item, spent).then(lines => lines.length && ChatMessage.implementation.create({
      speaker: ChatMessage.implementation.getSpeaker({ actor: item.parent }),
      content: `<div class="tristat chat-card"><p class="card-note">${lines.join(" ")}</p></div>` }));
  });
}
