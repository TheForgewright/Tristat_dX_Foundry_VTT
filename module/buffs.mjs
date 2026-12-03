/**
 * Buffs: temporary attributes. A buff is an attribute item on the character that receives it,
 * holding the attributes it grants (a container whose contents count, costing nothing), so everything that works for
 * containers works for buffs: effects, Force Fields, uses, Damage Conversion targets, Special Attack weapons.
 *
 * - Sources: a Transfer (transfer.mjs), or an item used on someone (item-use.mjs).
 * - Same buff twice: the strongest counts, each keeps its own timer; different sources stack.
 * - Stacking buffs never take an attribute past its maximum level; a Transfer replaces the target's net level of the
 *   attribute, up or down (book p. 40), by switching their other sources off while it lasts.
 * - Ends: a number of the target's turns, Scene over, a rest, Session reset, or removed by hand (the row's trash).
 * - Accepting: the card names the target; clicking Accept / Apply gives it to them (through the GM when the clicker
 *   doesn't own them). Who clicks isn't checked.
 */
import { BUFF_RANK, BUFF_DURATIONS } from "./config.mjs";
import { featureEffect, buffItems, buffInfo, maxLevelOf } from "./rules.mjs";
import { attributeHandles } from "./attribute-access.mjs";

const SOCKET = "system.tristat-dx";
const lc = s => String(s ?? "").trim().toLowerCase();
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const newId = () => globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2, 18);

/** Which attribute this is, for comparing sources: its rulebook name, or its name. Pure. */
export function attributeIdentity(name, system) {
  return lc(system?.baseName || name);
}

/** How long it lasts, in words. Pure. */
export function durationText(duration = {}, left = null) {
  if (duration.kind === "rounds") {
    const n = left ?? duration.rounds ?? 1;
    return `${n} round${n === 1 ? "" : "s"}${left !== null ? " left" : ""}`;
  }
  return (BUFF_DURATIONS[duration.kind] ?? BUFF_DURATIONS.scene).toLowerCase();
}

/** The handles that are other sources of an attribute on this character (not this buff, not its same-buff copies). Pure. */
function otherSources(actor, identity, sameKey) {
  return attributeHandles(actor).filter(h => h.system?.nesting !== "buff" && attributeIdentity(h.name, h.system) === identity
    && !(h.root && buffInfo(h.root).sameKey && buffInfo(h.root).sameKey === sameKey));
}

/** A character's net level of an attribute from every source that counts. Pure. */
export function netLevel(actor, name, system = {}, sameKey = null) {
  return otherSources(actor, attributeIdentity(name, system), sameKey).reduce((t, h) => t + (Number(h.system.level) || 0), 0);
}

/**
 * What an offer's attributes become on this character. Stacking: capped at the maximum level, counting every other
 * source. Transfer: its level replaces the net level (book p. 40), so the other sources are listed to switch off.
 * @returns {{entries:object[], replaces:string[], notes:string[]}} Pure.
 */
export function planBuff(actor, offer) {
  const entries = [], replaces = [], notes = [];
  for (const e of offer?.entries ?? []) {
    const want = Math.max(0, Number(e.system?.level) || 0);
    const others = otherSources(actor, attributeIdentity(e.name, e.system), offer.sameKey);
    const net = others.reduce((t, h) => t + (Number(h.system.level) || 0), 0);
    const copy = { ...structuredClone(e), _id: newId() };
    // Mimic: a copy at its level, counting only while it's higher than the character's own (adjust.mjs).
    if (offer.kind === "mimic") {
      copy.system.level = want;
      entries.push(copy);
      notes.push(`${e.name} ${want}${net ? ` (own ${net}; the higher counts)` : ""}`);
      continue;
    }
    if (offer.transfer) {
      // The character's own sources; other buffs (consumables) still stack on top, and an older Transfer of it stops
      // counting while this one is the newest (adjust.mjs).
      replaces.push(...others.filter(h => h.root?.system?.nesting !== "buff").map(h => h.id));
      copy.system.level = want;
      entries.push(copy);
      notes.push(net ? `${e.name} ${net} → ${want} while it lasts${want < net ? " (lower)" : ""}` : `${e.name} ${want}`);
      continue;
    }
    const max = Math.max(maxLevelOf(e.system), ...others.map(h => maxLevelOf(h.system)));
    const level = Math.min(want, Math.max(0, max - net));
    if (level <= 0) { notes.push(`${e.name}: already at its maximum level (${max})`); continue; }
    copy.system.level = level;
    entries.push(copy);
    notes.push(level < want ? `${e.name} +${level} (${net + level}, its maximum)` : `${e.name} +${level}${net ? ` (${net + level} in all)` : ""}`);
  }
  return { entries, replaces, notes };
}

/** The buff item for an offer. Pure. */
export function buffItemData(offer, plan) {
  const d = offer.duration ?? { kind: "scene" };
  return {
    name: offer.name || "Buff", type: "attribute", img: offer.img || "icons/svg/aura.svg",
    system: { nesting: "buff", builder: "none", level: 1, costPerLevel: 0, featuresMigrated: true, buffActive: true,
      effects: [featureEffect("buff"), ...structuredClone(offer.effects ?? [])], contents: plan.entries },
    flags: { "tristat-dx": { buff: { kind: offer.kind ?? "other", source: offer.source ?? "", sameKey: offer.sameKey ?? "",
      duration: { kind: d.kind ?? "scene", rounds: Math.max(1, Number(d.rounds) || 1) },
      roundsLeft: d.kind === "rounds" ? Math.max(1, Number(d.rounds) || 1) : null,
      replaces: plan.replaces, giverUuid: offer.giverUuid ?? "", createdAt: Date.now(), ...((offer.nullifies ?? []).length ? { nullifies: offer.nullifies } : {}),
      ...(Object.keys(offer.blocksSenses ?? {}).length ? { blocksSenses: offer.blocksSenses } : {}), ...(offer.link ? { link: offer.link } : {}) } } }
  };
}

/** Same buff twice: only the strongest copy counts. The updates to make. Pure. */
export function rebalanceChanges(actor) {
  const groups = new Map();
  for (const b of buffItems(actor)) {
    const k = buffInfo(b).sameKey;
    if (!k) continue;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(b);
  }
  const updates = [];
  const strength = b => (b._source?.system?.contents ?? b.system?.contents ?? []).reduce((t, e) => t + (Number(e.system?.level) || 0), 0);
  for (const list of groups.values()) {
    const best = list.slice().sort((a, b) => strength(b) - strength(a) || (buffInfo(b).createdAt ?? 0) - (buffInfo(a).createdAt ?? 0))[0];
    for (const b of list) {
      const active = b === best;
      if ((b.system?.buffActive !== false) !== active) updates.push({ _id: b.id, "system.buffActive": active });
    }
  }
  return updates;
}

async function rebalance(actor) {
  const updates = rebalanceChanges(actor);
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
}

/** Restore Health / Energy / drained points from an item used on someone ("When used" effects). Changes and lines. Pure. */
export function instantChanges(actor, instant = {}) {
  const sys = actor.system ?? {}, changes = {}, lines = [];
  const heal = Math.max(0, Number(instant.heal) || 0);
  if (heal) {
    // Counts as healing received today (p. 21): up to the day's limit and to what can be healed.
    const h = sys.health ?? {};
    const cap = Math.max(Number(h.healCap) || 0, heal);
    const left = Math.max(0, cap - (Number(h.healedToday) || 0));
    const room = Math.max(0, (Number(h.healLimit ?? h.max) || 0) - (Number(h.value) || 0));
    const got = Math.min(heal, left, room);
    if (got > 0) {
      changes["system.health.value"] = (Number(h.value) || 0) + got;
      changes["system.health.healedToday"] = (Number(h.healedToday) || 0) + got;
      changes["system.health.healCap"] = cap;
    }
    lines.push(got > 0 ? `Health +${got} (${h.value} → ${(Number(h.value) || 0) + got})` : room <= 0 ? "Health already full" : "no more healing today (p. 21)");
  }
  const energy = Math.max(0, Number(instant.energy) || 0);
  if (energy && sys.energy?.active) {
    const v = Number(sys.energy.value) || 0, to = Math.min(Number(sys.energy.max) || 0, v + energy);
    if (to > v) { changes["system.energy.value"] = to; lines.push(`Energy +${to - v}`); }
  }
  const drain = Math.max(0, Number(instant.drain) || 0);
  if (drain) for (const s of ["body", "mind", "soul"]) {
    const d = Number(sys.stats?.[s]?.drained) || 0;
    if (d > 0) { changes[`system.stats.${s}.drained`] = Math.max(0, d - drain); lines.push(`${s[0].toUpperCase()}${s.slice(1)} drain −${Math.min(d, drain)}`); }
  }
  return { changes, lines };
}

/** Update a document through the GM when this user doesn't own it. */
async function asGM(doc, kind, payload) {
  if (doc.isOwner) return kind === "delete" ? doc.delete() : doc.update(payload);
  if (!game.users?.activeGM) return null;
  game.socket?.emit(SOCKET, kind === "delete" ? { type: "deleteDoc", uuid: doc.uuid } : { type: "updateActor", uuid: doc.uuid, changes: payload });
}

const fromUuid = uuid => { try { return uuid ? globalThis.fromUuidSync?.(uuid) ?? null : null; } catch { return null; } };

/**
 * Give an offer to a character (its owner, or the GM): the buff item, the "When used" restores, a recipient without
 * Energy starting full, and for a Transfer the giver's side (a 5-point Transfer ends the last one; "loses it while
 * transferred" switches the giver's off). Returns the card lines.
 */
export async function applyBuff(actor, offer) {
  const lines = [];
  const instant = instantChanges(actor, offer.instant);
  if (Object.keys(instant.changes).length) await actor.update(instant.changes);
  lines.push(...instant.lines);
  // Special Attacks it applies: they land automatically.
  if ((offer.attacks ?? []).length) lines.push(...await applyAttacks(actor, offer.attacks, offer.source || offer.name));
  // A buff holds attributes, or carries Set / Add effects (Mimic's Stats and Skills) or what it switches off (Nullify).
  const carries = (offer.effects ?? []).length || (offer.nullifies ?? []).length || Object.keys(offer.blocksSenses ?? {}).length || offer.kind === "triggered" || !!offer.link;
  if (!(offer.entries ?? []).length && !carries) {
    if ((offer.later ?? []).length) lines.push(...await scheduleStages(actor, offer, null));
    return lines;
  }
  const plan = planBuff(actor, offer);
  lines.push(...plan.notes);
  if (!plan.entries.length && !carries) {
    if ((offer.later ?? []).length) lines.push(...await scheduleStages(actor, offer, null));
    return lines;
  }
  const hadEnergy = !!actor.system?.energy?.active;
  const [item] = await actor.createEmbeddedDocuments("Item", [buffItemData(offer, plan)]);
  await rebalance(actor);
  // Statuses that come from buffs (Senses blocked).
  if (Object.keys(offer.blocksSenses ?? {}).length) await (await import("./conditions.mjs")).syncStatuses(actor);
  // No Energy of their own: they start with a full Energy total.
  if (!hadEnergy && actor.system?.energy?.active) await actor.update({ "system.energy.value": Number(actor.system.energy.max) || 0 });
  lines.push(`lasts ${durationText(offer.duration)}`);
  // Later stages: the next one waits for this buff to wear off, or for its rounds.
  if ((offer.later ?? []).length) lines.push(...await scheduleStages(actor, offer, item?.id ?? null));
  const giver = fromUuid(offer.giverUuid);
  if (giver && item) {
    const changes = {};
    if (offer.single && offer.transferKey) {
      const flagKey = String(offer.transferKey).replace(/\./g, "_");
      for (const uuid of giver.flags?.["tristat-dx"]?.transfers?.[flagKey] ?? []) {
        const old = fromUuid(uuid);
        if (old && old.uuid !== item.uuid) { await asGM(old, "delete"); lines.push(`ends ${old.name} on ${old.parent?.name ?? "its target"} (one transfer at a time)`); }
      }
      changes[`flags.tristat-dx.transfers.${flagKey}`] = [item.uuid];
    }
    if ((offer.lends ?? []).length) changes[`flags.tristat-dx.lent.${item.id}`] = { keys: offer.lends, buffUuid: item.uuid, to: actor.name };
    if (Object.keys(changes).length) await asGM(giver, "update", changes);
  }
  return lines;
}

/**
 * Special Attacks applied to someone by an item (a combat stim's backlash). From inside them: they
 * land automatically, at full damage, with no defence, Armour or Force Field; Drain abilities take 1 per 20 damage
 * (p. 33). Other abilities are noted for the GM. Each posts its hit card. Returns the card lines.
 */
let hitImpl = null;
/** Tests: what applies a hit (default: the hit code's applyHit). */
export function setHitImpl(fn) { hitImpl = fn; }

export async function applyAttacks(actor, attacks, source = "") {
  const { specialAttack, drainAmount } = await import("./rules.mjs");
  const applyHit = hitImpl ?? (await import("./rolls.mjs")).applyHit;
  const lines = [];
  for (const a of attacks ?? []) {
    const sys = a.system ?? {};
    const damage = Math.max(0, Number(specialAttack(sys).damage) || 0);
    const has = key => (sys.options ?? []).some(o => o?.group === "saAbility" && o.key === key && (Number(o.level) || 0) > 0);
    const noDamage = (sys.options ?? []).some(o => o?.group === "saDisability" && o.key === "noDamage" && (Number(o.level) || 0) > 0);
    const per = drainAmount({ damage });
    const drain = {};
    for (const stat of ["body", "mind", "soul"]) if (has(`drain${stat[0].toUpperCase()}${stat.slice(1)}`) && per > 0) drain[stat] = per;
    if (has("drainEnergy")) drain.energy = noDamage ? damage : "taken";
    const others = (sys.options ?? []).filter(o => o?.group === "saAbility" && !/^drain/.test(o.key ?? "")).map(o => o.key);
    await applyHit(noDamage ? 0 : damage, { actorUuid: actor.uuid, unprotected: true, effectOnly: noDamage, drain: Object.keys(drain).length ? drain : null,
      source: `${a.name} (from ${source || "an item"}): lands automatically, full ${noDamage ? "effect" : "damage"} ${damage}, no defence.` });
    lines.push(`${a.name} (${noDamage ? "" : `${damage} damage`}${noDamage || !Object.keys(drain).length ? "" : ", "}${Object.entries(drain).map(([k, v]) => `${k} drain ${v === "taken" ? "as damage" : v}`).join(", ")}${others.length ? `; ${others.length} other abilit${others.length === 1 ? "y" : "ies"}: GM's call` : ""})`);
  }
  return lines;
}

/** A later stage as an offer of its own. Pure. */
export function stageOffer(base, stage, index, rest = []) {
  return { kind: base.kind ?? "item", name: `${base.source || base.name} (stage ${index + 2})`, img: base.img, source: base.source || base.name,
    sameKey: `${base.sameKey ?? ""}:${index + 1}`, instant: { heal: Number(stage.heal) || 0, energy: Number(stage.energy) || 0, drain: Number(stage.restoreDrain) || 0 },
    entries: (stage.grants ?? []).map(e => ({ ...structuredClone(e), _id: newId() })), attacks: stage.attacks ?? [],
    duration: stage.grantDuration ?? { kind: "rounds", rounds: 10 }, later: rest, stageIndex: index + 1 };
}

/** Wait for the next stage: when this buff wears off, or a number of the character's turns (or runs it now). Lines. */
async function scheduleStages(actor, offer, anchorId) {
  const [stage, ...rest] = offer.later ?? [];
  if (!stage) return [];
  const index = offer.stageIndex ?? 0;
  const next = stageOffer(offer, stage, index, rest);
  if (stage.when === "onEnd" && !anchorId) {
    const lines = await applyBuff(actor, next);
    return [`then at once: ${lines.join("; ") || "nothing"}`];
  }
  const id = newId();
  const pending = { offer: next, ...(stage.when === "onEnd" ? { afterBuff: anchorId } : { roundsLeft: Math.max(1, Number(stage.rounds) || 1) }) };
  await actor.update({ [`flags.tristat-dx.pendingStages.${id}`]: pending });
  return [stage.when === "onEnd" ? "then something more when it wears off" : `then something more in ${pending.roundsLeft} round${pending.roundsLeft === 1 ? "" : "s"}`];
}

/** Run a waiting stage now (its card says what it did). */
export async function runPending(actor, id) {
  const p = actor?.flags?.["tristat-dx"]?.pendingStages?.[id];
  if (!p) return;
  await actor.update({ [`flags.tristat-dx.pendingStages.-=${id}`]: null });
  const lines = await applyBuff(actor, p.offer);
  await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<div class="tristat chat-card"><p class="card-note"><strong>${esc(actor.name)}</strong>: ${esc(p.offer.source)} takes effect again: ${lines.map(esc).join("; ") || "nothing changes"}.</p></div>` });
}

/** Waiting stages that run when this buff ends. Pure. */
export function stagesAfter(actor, buffId) {
  return Object.entries(actor?.flags?.["tristat-dx"]?.pendingStages ?? {}).filter(([, p]) => p?.afterBuff === buffId).map(([id]) => id);
}

/** End a character's buffs that last up to this (Scene over: "scene"; a rest: "rest"; Session reset: "session"). Their names. */
export async function endBuffs(actor, upTo) {
  const rank = BUFF_RANK[upTo] ?? 0;
  const ending = buffItems(actor).filter(b => (BUFF_RANK[buffInfo(b).duration?.kind] ?? 1) <= rank);
  if (ending.length) {
    const after = ending.flatMap(b => stagesAfter(actor, b.id));
    await actor.deleteEmbeddedDocuments("Item", ending.map(b => b.id), { tristatStagesRun: true });
    await rebalance(actor);
    for (const id of after) await runPending(actor, id);
  }
  // The scene (or longer) is over: stages waiting some rounds have waited long enough.
  for (const [id, p] of Object.entries(actor.flags?.["tristat-dx"]?.pendingStages ?? {})) if (p?.roundsLeft) await runPending(actor, id);
  return ending.map(b => b.name);
}

/** At the start of the character's turn: round counts go down; at 0 the buff ends. Pure. */
export function buffTurnStart(actor) {
  const updates = [], ends = [], notes = [];
  for (const b of buffItems(actor)) {
    const info = buffInfo(b);
    if (info.duration?.kind !== "rounds") continue;
    const left = (Number(info.roundsLeft ?? info.duration.rounds) || 1) - 1;
    if (left > 0) updates.push({ _id: b.id, "flags.tristat-dx.buff.roundsLeft": left });
    else { ends.push(b.id); notes.push(`${b.name} wears off`); }
  }
  // Stages waiting some rounds count down; at 0 they run.
  const waiting = {}, due = [];
  for (const [id, p] of Object.entries(actor?.flags?.["tristat-dx"]?.pendingStages ?? {})) {
    if (!p?.roundsLeft) continue;
    if (p.roundsLeft > 1) waiting[`flags.tristat-dx.pendingStages.${id}.roundsLeft`] = p.roundsLeft - 1;
    else due.push(id);
  }
  // Buffs ending now set off the stages waiting for them.
  for (const id of ends) due.push(...stagesAfter(actor, id));
  return { updates, ends, notes, waiting, due };
}

/** The Accept / Apply button for a check card (roll-card buttons are specs). */
export function offerButton(label = "Accept") {
  return { cls: "buff-accept", icon: "fa-solid fa-hand-holding-heart", label, title: "Gives it to the target named on the card (or your selected token if none)" };
}

/** The same button for a card without a roll. */
export function offerButtonHtml(label = "Accept") {
  const b = offerButton(label);
  return `<button type="button" class="${b.cls}" title="${esc(b.title)}"><i class="${b.icon}"></i> ${esc(b.label)}</button>`;
}

/** Accept an offer from its card: to the named target (or the clicker's token), once. */
export async function acceptOffer(message) {
  const t = message?.flags?.["tristat-dx"] ?? {};
  const offer = t.buffOffer;
  if (!offer || t.buffAccepted) return;
  if (t.success === false) return ui.notifications.warn("That failed: there's nothing to accept.");
  const target = fromUuid(offer.targetUuid) ?? globalThis.canvas?.tokens?.controlled?.[0]?.actor ?? game.user?.character;
  if (!target) return ui.notifications.warn("Select the token that receives it first.");
  let lines;
  if (target.isOwner) lines = await applyBuff(target, offer);
  else if (game.users?.activeGM) { game.socket?.emit(SOCKET, { type: "applyBuff", uuid: target.uuid, offer, from: game.user.id }); lines = null; }
  else return ui.notifications.warn(`A GM needs to be online to give it to ${target.name}.`);
  const mark = { "flags.tristat-dx.buffAccepted": true, "flags.tristat-dx.locked": true };   // no re-rolls once accepted
  if (message.isOwner) await message.update(mark); else game.socket?.emit(SOCKET, { type: "updateMessage", id: message.id, changes: mark });
  if (lines) await postResult(target, offer, lines);
}

async function postResult(target, offer, lines) {
  await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor: target }),
    content: `<div class="tristat chat-card"><p class="card-note"><strong>${esc(target.name)}</strong> receives ${esc(offer.name)}: ${lines.map(esc).join("; ")}.</p></div>` });
}

/** Hooks: the Accept button, the GM's side of the socket, a removed buff rebalancing its copies. */
export function registerBuffs() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const button = html.querySelector?.(".tristat.chat-card button.buff-accept");
    if (!button) return;
    if (message.flags?.["tristat-dx"]?.buffAccepted) { button.disabled = true; button.textContent = "Accepted"; return; }
    button.addEventListener("click", event => { event.preventDefault(); button.disabled = true; acceptOffer(message); });
  });
  Hooks.on("deleteItem", (item, options, userId) => {
    if (userId !== game.user.id || item.system?.nesting !== "buff" || !item.parent) return;
    rebalance(item.parent);
    if (Object.keys(item.flags?.["tristat-dx"]?.buff?.blocksSenses ?? {}).length) import("./conditions.mjs").then(m => m.syncStatuses(item.parent));
    // Removed by hand (not by a turn start or Scene over, which run them themselves): its waiting stages run now.
    if (!options?.tristatStagesRun) for (const id of stagesAfter(item.parent, item.id)) runPending(item.parent, id);
  });
  Hooks.once("ready", () => game.socket?.on(SOCKET, async msg => {
    if (!game.users?.activeGM?.isSelf) return;
    if (msg?.type === "applyBuff") {
      const target = fromUuid(msg.uuid);
      if (!target) return;
      const lines = await applyBuff(target, msg.offer);
      await postResult(target, msg.offer, lines);
    } else if (msg?.type === "deleteDoc") {
      const doc = fromUuid(msg.uuid);
      if (doc) await doc.delete();
    }
  }));
}
