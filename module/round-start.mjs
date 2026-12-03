/**
 * The round-start window.
 *
 * At the start of every combat round each user gets one window for all the actors they control in the
 * combat (the GM: NPCs and anything no connected player owns). It shows an initiative table and, per
 * actor, the round's decisions: preparations (Continue), Force Fields (Up / Down), Energy-costing
 * attributes (Active this round), size in use, Delay, and reminders. Ready applies them, rolls everyone's
 * initiative and posts one card per user.
 *
 * A placeholder combatant ("Round start") sits first in the tracker and holds the round until every
 * window is in; the GM moving past it closes the windows and carries everyone else's choices over.
 * State: combat.flags["tristat-dx"].roundStart = { round, waiting: [userIds], done: [userIds], closed }.
 */
import { SYSTEM_ID } from "./settings.mjs";
import { initiativeTotal, forceFieldState, isForceField } from "./rules.mjs";
import { DIE_SIZES } from "./config.mjs";
import { energyCosts, sustainedIds, roundCharge, costText, drivenPowers, splitEnergy, setVehicleEnergy } from "./energy.mjs";
import { preparations, preparingText, advancePreparations, actionsPerRound, chatLine } from "./preparing.mjs";
import { grappleOf } from "./grapple.mjs";
import { restrictionsOf } from "./use-effects.mjs";
import { attributeHandles, updateAttributes, usesOf } from "./attribute-access.mjs";
import { hasEffect, hasFeature } from "./rules.mjs";
import { baneText } from "./defect-states.mjs";

const SOCKET = "system.tristat-dx";
const n = v => Number(v) || 0;
const setting = (key, fallback) => { try { return globalThis.game?.settings?.get?.(SYSTEM_ID, key) ?? fallback; } catch { return fallback; } };
export const PLACEHOLDER_INITIATIVE = 1000;
/** Where a delayed combatant waits (taken out of the order for the round). */
export const DELAYED_INITIATIVE = -1000;

/* -------------------------------------------- */
/*  Who and what                                */
/* -------------------------------------------- */

/** The round-start placeholder combatant, if any. */
export function placeholderOf(combat) {
  return (combat?.combatants ?? []).find(c => c.flags?.["tristat-dx"]?.placeholder) ?? null;
}

/** The connected player who decides for an actor: the first (by id) who owns it, or null (the GM). */
function deciderFor(actor, users) {
  return [...(users ?? [])].filter(u => u.active && !u.isGM && actor?.testUserPermission?.(u, "OWNER")).sort((a, b) => a.id.localeCompare(b.id))[0] ?? null;
}

/**
 * The combatants a user decides for: a player, the characters they own; the GM, everything no
 * connected player owns. Placeholders, defeated combatants, vehicles and those without an actor are left out.
 * @returns {{combatant:object, actor:object}[]}
 */
export function entriesForUser(combat, user, users = globalThis.game?.users ?? []) {
  const out = [];
  for (const c of combat?.combatants ?? []) {
    // Vehicles aren't in it: a character has to act for them.
    if (c.flags?.["tristat-dx"]?.placeholder || c.isDefeated || !c.actor || c.actor.type === "vehicle") continue;
    const decider = deciderFor(c.actor, users);
    const mine = user.isGM ? !decider : decider?.id === user.id;
    if (mine) out.push({ combatant: c, actor: c.actor });
  }
  return out;
}

/** An actor's Force Fields (outermost first) with what the window needs. */
function fieldRows(actor, energyOn, spr) {
  const items = actor.items ?? [];
  const attrs = attributeHandles(actor);   // fields in containers too
  return (actor.system?.forceFields ?? []).map(f => {
    const item = attrs.find(h => h.id === f.id);
    const sustained = energyOn && item ? energyCosts(item, items).sustained : [];
    return {
      id: f.id, name: f.name, up: !!f.up, current: f.current, max: f.max, rating: f.rating,
      shieldOnly: f.shieldOnly, regains: !item?.system?.forceField?.up && f.lost > 0,
      cost: sustained.length ? roundCharge(sustained, 0, spr).charge || 0 : 0, costText: sustained.map(costText).join(" + "), sustained
    };
  });
}

/**
 * An actor's decisions and reminders this round. Pure apart from reading the actor.
 * @returns {{preparing:object[], fields:object[], energy:object[], size:object[], reminders:string[], concentrating:object[], has:boolean}}
 */
export function decisionsFor(actor, { secondsPerRound = setting("secondsPerRound", 5) } = {}) {
  const sys = actor.system ?? {};
  const items = actor.items ?? [];
  const energyOn = !!sys.energy?.active;
  const per = actionsPerRound(actor);
  const preparing = preparations(actor).map(p => ({ id: p.id, name: p.name, long: p.long, count: p.count, text: preparingText(p, per) }));
  const fields = fieldRows(actor, energyOn, secondsPerRound);
  const attrs = attributeHandles(actor);   // attributes in containers decide the same way
  const sustained = sustainedIds(attrs, { energyOn, items });
  const carry = actor.flags?.["tristat-dx"]?.energyCarry ?? {};
  const energy = attrs.filter(i => sustained.has(i.id)).map(i => {
    const costs = energyCosts(i, items).sustained;
    return { id: i.id, name: i.name, active: !!i.system.energyActive, text: costs.map(costText).join(" + "),
      charge: roundCharge(costs, carry[i.id] ?? 0, secondsPerRound).charge };
  });
  // A vehicle's powers (its own Energy first, then the driver's); its Force Fields are switched on the vehicle.
  for (const p of drivenPowers(actor).filter(x => x.sustained.length && !x.forceField && (energyOn || x.vehicle?.system?.energy?.active)))
    energy.push({ id: p.id, name: p.label, active: p.on, text: p.sustained.map(costText).join(" + "), charge: roundCharge(p.sustained, carry[p.id] ?? 0, secondsPerRound).charge });
  // Insubstantial (p. 24): solid or not this round.
  const phase = attrs.filter(i => hasFeature(i.system, "insubstantial") && n(i.system.level) > 0)
    .map(i => ({ id: i.id, name: i.name, level: n(i.system.level), on: !!i.system.insubstantialOn }));
  // Vulnerability (p. 57) and Bane (p. 51): exposed to it this round or not.
  const exposed = [...items].filter(d => d.type === "defect" && (hasFeature(d.system, "vulnerability") || hasFeature(d.system, "bane")))
    .map(d => ({ id: d.id, name: d.name, on: !!d.system.exposed, text: hasFeature(d.system, "bane") ? baneText(d.system)
      : n(d.system.points) >= 3 ? "no attributes work" : `attribute levels drop by ${n(d.system.points) >= 2 ? "half" : "a quarter"}` }));
  const size = attrs.filter(i => i.system?.nesting === "grantsScaled" && n(i.system.level) > 0)
    .map(i => ({ id: i.id, name: i.name, value: n(i.item?._source?.system?.inUse ?? i.system.inUse), max: n(i.system.level) }));
  // Concentration (p. 51): an attribute kept going by concentrating, while it's on.
  const concentrating = items.filter(d => d.type === "defect" && d.system?.attribute && /^\s*concentration\b/i.test(d.system.baseName || d.name))
    .map(d => items.get?.(d.system.attribute) ?? items.find?.(i => i.id === d.system.attribute)).filter(Boolean)
    .filter(a => isForceField(a.name, a.system) ? !!a.system.forceField?.up : (!sustained.has(a.id) || a.system.energyActive))
    .map(a => ({ id: a.id, name: a.name }));
  // "Initiative penalty in a round it's used": a box per attribute; ticked, the roll takes it.
  const declared = actor.flags?.["tristat-dx"]?.initiativePenalty?.ids ?? [];
  const using = attrs.filter(i => hasEffect(i, "useInitiative"))
    .map(i => ({ id: i.id, name: i.name, penalty: restrictionsOf(i, sys.formulaContext).initiative, active: declared.includes(i.id) }))
    .filter(u => u.penalty > 0);
  const reminders = [];
  if (n(sys.stunned)) reminders.push(`Stunned: ${sys.stunned} round${n(sys.stunned) === 1 ? "" : "s"} left`);
  const g = grappleOf(actor);
  if (g) reminders.push(g.pinned ? `Pinned by ${g.byName}` : `Held by ${g.byName}`);
  const readied = actor.flags?.["tristat-dx"]?.prepared;
  if (readied) reminders.push(`Readied defence (${readied.name}) lapses at the start of your turn`);
  const crit = n(sys.criticalInjuries?.untreated);
  if (sys.rules?.critical && crit) reminders.push(`${crit} untreated critical injur${crit === 1 ? "y" : "ies"}: costs Health at your turn`);
  if (n(sys.wound?.penalty)) reminders.push(`Wounded: ${sys.wound.penalty} to checks`);
  for (const i of attrs) { const u = usesOf(i); if (u.max > 0) reminders.push(`${i.name}: ${u.value} of ${u.max} uses left`); }
  for (const c of concentrating) reminders.push(`Concentrating to keep ${c.name} going`);
  for (const m of actor.flags?.["tristat-dx"]?.mindContacts ?? []) reminders.push(`In mind combat ${m.id} with ${m.otherName}: a mind attack gives up all physical actions`);
  for (const p of preparing.filter(x => x.long)) reminders.push(p.text);
  return {
    preparing: preparing.filter(p => !p.long), fields: fields.filter(f => !f.shieldOnly || f.max > 0), energy, size, phase, exposed, reminders, concentrating, using,
    has: preparing.some(p => !p.long) || fields.length > 0 || energy.length > 0 || size.length > 0 || phase.length > 0 || exposed.length > 0 || using.length > 0
  };
}

/** The round-start state on a combat. */
export function roundState(combat) {
  return combat?.flags?.["tristat-dx"]?.roundStart ?? null;
}

/** Whether a user should have the window open now. */
export function windowNeeded(combat, userId) {
  const s = roundState(combat);
  return !!(combat?.started && s && !s.closed && s.round === combat.round && s.waiting?.includes(userId) && !s.done?.includes(userId));
}

/* -------------------------------------------- */
/*  Ready: apply the choices, roll initiative   */
/* -------------------------------------------- */

/**
 * Apply one actor's choices. `choice`: { continued: {prepId: bool}, fields: {itemId: bool}, energy: {itemId: bool},
 * size: {itemId: level}, using: {itemId: bool}, delay: bool }. Returns chat lines.
 */
export async function applyChoices(actor, choice = {}, { secondsPerRound = setting("secondsPerRound", 5), carriedOver = false } = {}) {
  const lines = [];
  const items = actor.items;
  // The character's attributes and those in containers that count, by key.
  const attrs = attributeHandles(actor);
  const get = id => attrs.find(h => h.id === id) ?? null;
  const updates = [];
  // Preparations count down (or are abandoned).
  const prep = await advancePreparations(actor, choice.continued ?? {});
  lines.push(...prep.lines);
  // Force Fields: up / down for the round.
  for (const [id, up] of Object.entries(choice.fields ?? {})) {
    const item = get(id);
    if (!item || !!item.system.forceField?.up === !!up) continue;
    const f = forceFieldState(item.system.level, { ...item.system.forceField, up: true }, item.system.options);
    if (up && f.current <= 0) continue;
    updates.push({ _id: id, "system.forceField.up": !!up });
    lines.push(`${item.name} ${up ? "up" : "down"}`);
  }
  // Energy-costing attributes: on or off for the round. A vehicle's are written on the attribute holding them.
  const powers = drivenPowers(actor);
  for (const [id, on] of Object.entries(choice.energy ?? {})) {
    const power = powers.find(p => p.id === id);
    if (power) {
      if (power.on !== !!on && power.owner?.isOwner) await updateAttributes(power.owner, [{ _id: power.key, "system.energyActive": !!on }]);
      else if (power.on !== !!on) lines.push(`${power.label}: ${power.owner?.name ?? "its owner"}'s sheet switches it (not yours)`);
      continue;
    }
    const item = get(id);
    if (item && !!item.system.energyActive !== !!on) updates.push({ _id: id, "system.energyActive": !!on });
  }
  // Size in use.
  for (const [id, level] of Object.entries(choice.size ?? {})) {
    const item = get(id);
    const v = Math.max(0, Math.min(n(item?.system?.level), n(level)));
    if (item && n(item.item?._source?.system?.inUse ?? item.system.inUse) !== v) { updates.push({ _id: id, "system.inUse": v }); lines.push(`${item.name} at level ${v}`); }
  }
  // Insubstantial on or off.
  for (const [id, on] of Object.entries(choice.phase ?? {})) {
    const item = get(id);
    if (item && !!item.system.insubstantialOn !== !!on) { updates.push({ _id: id, "system.insubstantialOn": !!on }); lines.push(`${item.name} ${on ? "on (insubstantial)" : "off (solid)"}`); }
  }
  if (updates.length) await updateAttributes(actor, updates);
  // Vulnerability exposed or not.
  const defectUpdates = [];
  for (const [id, on] of Object.entries(choice.exposed ?? {})) {
    const d = items.get?.(id) ?? [...items].find(i => i.id === id);
    if (d?.type === "defect" && !!d.system.exposed !== !!on) { defectUpdates.push({ _id: id, "system.exposed": !!on }); lines.push(`${on ? "Exposed to" : "No longer exposed to"} ${d.name}`); }
  }
  if (defectUpdates.length) await actor.updateEmbeddedDocuments("Item", defectUpdates);
  // This round's Energy: active sustained attributes, and up Force Fields with a sustained cost.
  const ownOn = !!actor.system?.energy?.active;
  const driven = drivenPowers(actor);
  if (ownOn || driven.some(p => p.vehicle?.system?.energy?.active)) {
    const carry = { ...(actor.flags?.["tristat-dx"]?.energyCarry ?? {}) };
    const charges = [];
    if (ownOn) for (const item of attributeHandles(actor)) {   // as they are now, after this round's choices
      const on = isForceField(item.name, item.system) ? !!(actor.system.forceFields ?? []).find(f => f.id === item.id)?.up : !!item.system.energyActive;
      const costs = energyCosts(item, items).sustained;
      if (!on || !costs.length) continue;
      const r = roundCharge(costs, carry[item.id] ?? 0, secondsPerRound);
      carry[item.id] = r.carry;
      if (r.charge) charges.push({ name: item.name, amount: r.charge });
    }
    // Vehicle powers it drives: active ones, and its up Force Fields with a sustained cost. A vehicle with Energy of
    // its own pays first; the driver pays what it can't.
    const byVehicle = new Map();
    for (const p of driven) {
      if (!p.sustained.length) continue;
      const vehicleOn = !!p.vehicle?.system?.energy?.active;
      if (!ownOn && !vehicleOn) continue;
      const choiceOn = choice.energy?.[p.id];
      const on = choiceOn !== undefined && !p.forceField && p.owner?.isOwner ? !!choiceOn : p.on;
      if (!on) continue;
      const r = roundCharge(p.sustained, carry[p.id] ?? 0, secondsPerRound);
      carry[p.id] = r.carry;
      if (!r.charge) continue;
      if (vehicleOn) byVehicle.set(p.vehicle, [...(byVehicle.get(p.vehicle) ?? []), { name: p.name, amount: r.charge }]);
      else charges.push({ name: p.label, amount: r.charge });
    }
    for (const [v, list] of byVehicle) {
      const due = list.reduce((t, c) => t + c.amount, 0), vHave = n(v.system.energy.value);
      const { fromVehicle, fromDriver } = splitEnergy(due, vHave);
      if (fromVehicle) {
        await setVehicleEnergy(v, vHave - fromVehicle);
        lines.push(`−${fromVehicle} of ${v.name}'s Energy (${list.map(c => `${c.name} ${c.amount}`).join(", ")}): ${vHave} → ${vHave - fromVehicle}`);
      }
      if (fromDriver && ownOn) charges.push({ name: `${v.name}, its Energy ran out`, amount: fromDriver });
      else if (fromDriver) lines.push(`${v.name} is ${fromDriver} Energy short (the GM decides what stops)`);
    }
    const total = charges.reduce((t, c) => t + c.amount, 0);
    const have = n(actor.system.energy?.value);
    await actor.update({ "flags.tristat-dx.energyCarry": carry });
    if (total && ownOn) {
      // Shared through a link (link.mjs); never refused here: Energy stops at 0 and the GM decides what stops.
      const { takeEnergy } = await import("./link.mjs");
      const taken = await takeEnergy(actor, total, { refuse: false });
      lines.push(`−${total} Energy (${charges.map(c => `${c.name} ${c.amount}`).join(", ")}${taken.shared ? ", shared" : ""}): ${taken.parts.join(", ")}${!taken.shared && total > have ? " (not enough: the GM decides what stops)" : ""}`);
      for (const note of taken.notes) lines.push(note.replace(/\.$/, ""));
    }
  }
  // Attributes used this round with an initiative penalty: kept on the character for the roll.
  const usingIds = Object.entries(choice.using ?? {}).filter(([, on]) => on).map(([id]) => id).filter(id => get(id));
  const penalty = usingIds.reduce((t, id) => t + restrictionsOf(get(id), actor.system?.formulaContext).initiative, 0);
  if (penalty) {
    await actor.setFlag("tristat-dx", "initiativePenalty", { ids: usingIds, total: penalty, names: usingIds.map(id => get(id).name) });
    lines.push(`using ${usingIds.map(id => get(id).name).join(", ")} (initiative −${penalty})`);
  } else if (actor.flags?.["tristat-dx"]?.initiativePenalty) await actor.unsetFlag("tristat-dx", "initiativePenalty");
  // Delay: out of the order for the round (the token shows it).
  if (!!choice.delay !== !!actor.flags?.["tristat-dx"]?.delayed) {
    if (choice.delay) await actor.setFlag("tristat-dx", "delayed", true); else await actor.unsetFlag("tristat-dx", "delayed");
    if (choice.delay) lines.push("delays");
  }
  const { syncStatuses } = await import("./conditions.mjs");
  await syncStatuses(actor);
  if (lines.length || prep.ready.length) {
    await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
      content: `<div class="tristat chat-card"><p class="card-note">${carriedOver ? "Carried over: " : ""}${actor.name}: ${lines.join("; ") || "ready"}.</p></div>` });
    for (const p of prep.ready) await chatLine(actor, p.text, p);
  }
  return lines;
}

/** Roll one combatant's initiative (2 game dice + ACV + initiative + Manoeuvre Bonus). */
export async function rollInitiativeFor(actor) {
  const die = n(setting("dieSize", 8)) || 8;
  const roll = await new Roll(`2d${die}`).evaluate();
  const sys = actor.system ?? {};
  const mb = n(sys.manoeuvre);
  const pen = actor.flags?.["tristat-dx"]?.initiativePenalty;
  const total = initiativeTotal(roll.total, sys.acv, sys.initiative, mb) - n(pen?.total);
  const parts = `${roll.total} + ACV ${n(sys.acv)}${n(sys.initiative) ? ` + ${sys.initiative}` : ""}${mb ? ` ${mb > 0 ? "+" : "−"} ${Math.abs(mb)} MB` : ""}${n(pen?.total) ? ` − ${pen.total} (${(pen.names ?? []).join(", ")})` : ""}`;
  return { roll, total, parts };
}

/**
 * Ready, for one user: apply each actor's choices, then roll initiative for all (after the choices, so an
 * inactive Speed doesn't count), set the tracker, and post one card. `rollInitiative` false keeps them.
 */
export async function readyRound(combat, user, entries, choices, { rollInitiative = true } = {}) {   // choices by combatant id
  // The GM may have moved on (and carried this user's choices over) meanwhile: then stop.
  const round = combat.round;
  const open = () => { const s = roundState(combat); return !s || (!s.closed && s.round === round); };
  for (const e of entries) {
    if (!open()) return false;
    await applyChoices(e.actor, choices[e.combatant.id] ?? {});
  }
  const rows = [], rolls = [], updates = [];
  for (const e of entries) {
    const delayed = !!e.actor.flags?.["tristat-dx"]?.delayed;
    if (rollInitiative) {
      const r = await rollInitiativeFor(e.actor);
      rolls.push(r.roll);
      rows.push({ name: e.combatant.name ?? e.actor.name, img: e.combatant.img ?? e.actor.img, total: r.total, parts: r.parts, dice: await r.roll.getTooltip(), delayed });
      updates.push({ _id: e.combatant.id, initiative: delayed ? DELAYED_INITIATIVE : r.total, "flags.tristat-dx.initiative": r.total });
    } else if (delayed) {
      updates.push({ _id: e.combatant.id, initiative: DELAYED_INITIATIVE, "flags.tristat-dx.initiative": e.combatant.flags?.["tristat-dx"]?.initiative ?? e.combatant.initiative });
    }
  }
  if (updates.length) await combat.updateEmbeddedDocuments("Combatant", updates);
  if (rows.length) {
    const die = n(setting("dieSize", 8)) || 8;
    const content = await foundry.applications.handlebars.renderTemplate("systems/tristat-dx/templates/chat/initiative-card.hbs", {
      title: `Initiative: ${user.isGM ? "GM" : user.name}`, round: combat.round, diceLabel: DIE_SIZES[die]?.label ?? `2d${die}`, rows
    });
    await ChatMessage.implementation.create({ speaker: { alias: user.name }, content, rolls, sound: CONFIG.sounds.dice });
  }
}

/* -------------------------------------------- */
/*  Holding the round (GM's client)             */
/* -------------------------------------------- */

/** The placeholder's name: who's still deciding. */
function waitingName(combat, state) {
  const left = (state.waiting ?? []).filter(id => !(state.done ?? []).includes(id)).map(id => game.users.get(id)?.name ?? "?");
  return left.length ? `Round start (waiting: ${left.join(", ")})` : "Round start";
}

/** Make sure the placeholder is in the combat, first. */
async function ensurePlaceholder(combat) {
  const p = placeholderOf(combat);
  if (p) {
    if (p.initiative !== PLACEHOLDER_INITIATIVE) await p.update({ initiative: PLACEHOLDER_INITIATIVE });
    return p;
  }
  const [made] = await combat.createEmbeddedDocuments("Combatant", [{ name: "Round start", img: "icons/svg/hourglass.svg",
    initiative: PLACEHOLDER_INITIATIVE, flags: { "tristat-dx": { placeholder: true } } }]);
  return made;
}

/** A new round (GM): reset delays, decide who's asked, hold the round on the placeholder. */
export async function startRound(combat) {
  const once = !!setting("initiativeOncePerCombat", false);
  // First round of an encounter: Energy-costing attributes start off.
  if (combat.round === 1) {
    for (const c of combat.combatants) {
      const a = c.actor;
      if (!a || c.flags?.["tristat-dx"]?.placeholder) continue;
      const off = attributeHandles(a).filter(i => i.system?.energyActive).map(i => ({ _id: i.id, "system.energyActive": false }));
      if (off.length) await updateAttributes(a, off);
      if (a.flags?.["tristat-dx"]?.energyCarry) await a.unsetFlag("tristat-dx", "energyCarry");
    }
  }
  // Delay lasts one round: back to their own initiative.
  const restore = [];
  for (const c of combat.combatants) {
    if (!c.actor?.flags?.["tristat-dx"]?.delayed) continue;
    await c.actor.unsetFlag("tristat-dx", "delayed");
    const { syncStatuses } = await import("./conditions.mjs");
    await syncStatuses(c.actor);
    if (c.flags?.["tristat-dx"]?.initiative !== undefined) restore.push({ _id: c.id, initiative: c.flags["tristat-dx"].initiative });
  }
  if (restore.length) await combat.updateEmbeddedDocuments("Combatant", restore);
  // Who's asked: users with actors in the combat (with "once per combat", after round 1, only those with a decision).
  const waiting = [];
  for (const u of game.users) {
    if (!u.active) continue;
    const entries = entriesForUser(combat, u);
    if (!entries.length) continue;
    if (once && combat.round > 1 && !entries.some(e => decisionsFor(e.actor).has)) continue;
    waiting.push(u.id);
  }
  const state = { round: combat.round, waiting, done: [], closed: false };
  if (!waiting.length) {
    // Nobody to ask: no hold, and the first character's turn starts now.
    await placeholderOf(combat)?.delete();
    await combat.setFlag("tristat-dx", "roundStart", { ...state, closed: true });
    if (combat.turn !== 0) await combat.update({ turn: 0 }, { turnEvents: false });
    const { runTurnStart } = await import("./conditions.mjs");
    await runTurnStart(combat.combatant?.actor);
    return;
  }
  const p = await ensurePlaceholder(combat);
  await combat.setFlag("tristat-dx", "roundStart", state);
  await p.update({ name: waitingName(combat, state) });
  // The round starts on the placeholder.
  const idx = combat.turns.findIndex(t => t.id === p.id);
  if (idx >= 0 && combat.turn !== idx) await combat.update({ turn: idx }, { turnEvents: false });
}

/** Ready messages are handled one at a time (two arriving together mustn't lose one). */
let readyQueue = Promise.resolve();

/** A user's window is in (GM). When everyone's in, the round moves on. */
export function userReady(combat, userId) {
  readyQueue = readyQueue.then(() => markReady(combat, userId), () => markReady(combat, userId));
  return readyQueue;
}

async function markReady(combat, userId) {
  const state = foundry.utils.deepClone(roundState(combat));
  if (!state || state.closed || state.round !== combat.round || state.done.includes(userId)) return;
  state.done.push(userId);
  const allIn = state.waiting.every(id => state.done.includes(id));
  if (allIn) state.closed = true;
  await combat.setFlag("tristat-dx", "roundStart", state);
  const p = placeholderOf(combat);
  if (p) await p.update({ name: waitingName(combat, state) });
  if (allIn) await roundStartDone(combat);
  if (allIn && combat.combatant?.id === p?.id) await combat.nextTurn();
}

/**
 * The GM moved past the placeholder before everyone was in: windows close, and the rest keep last round's
 * choices (preparations continue, Energy is charged for what's on, Delay off).
 */
export async function closeRound(combat) {
  const state = foundry.utils.deepClone(roundState(combat));
  if (!state || state.closed) return;
  state.closed = true;
  await combat.setFlag("tristat-dx", "roundStart", state);
  const late = state.waiting.filter(id => !state.done.includes(id));
  for (const id of late) {
    const user = game.users.get(id);
    if (!user) continue;
    for (const e of entriesForUser(combat, user)) await applyChoices(e.actor, { delay: false }, { carriedOver: true });
  }
  await roundStartDone(combat);
  const p = placeholderOf(combat);
  if (p) await p.update({ name: "Round start" });
}

/** Every round-start window is in (or closed): Backlash checks for attributes left on (homebrew). GM. */
async function roundStartDone(combat) {
  if (!setting("backlashEachRound", false)) return;
  const { roundBacklash } = await import("./use-effects.mjs");
  const seen = new Set();
  for (const c of combat.combatants ?? []) {
    const actor = c.actor;
    if (!actor || actor.type !== "character" || seen.has(actor.uuid)) continue;
    seen.add(actor.uuid);
    await roundBacklash(actor);
  }
}

/** "Take my turn now": a delayed combatant acts next, after the current one. */
export async function takeTurnNow(combat, combatant) {
  const current = combat.combatant;
  const at = n(current?.initiative) - 0.01;
  await combatant.update({ initiative: at });
  if (combatant.actor?.flags?.["tristat-dx"]?.delayed) {
    await combatant.actor.unsetFlag("tristat-dx", "delayed");
    const { syncStatuses } = await import("./conditions.mjs");
    await syncStatuses(combatant.actor);
  }
}

/* -------------------------------------------- */
/*  Hooks                                       */
/* -------------------------------------------- */

/** Rounds this client has readied ("combatId:round"), so the window doesn't come back while the GM catches up. */
export const readied = new Set();

/** Open (or close) this user's window as the combat's round-start state says. */
export async function syncWindow(combat) {
  const { RoundStartWindow } = await import("./apps/round-start.mjs");
  if (windowNeeded(combat, game.user.id) && !readied.has(`${combat.id}:${combat.round}`)) await RoundStartWindow.open(combat);
  else RoundStartWindow.closeFor(combat);
}

/**
 * Vehicles don't take turns: their driver acts for them, and a driverless vehicle runs on
 * its owner's initiative (the players' call, not tracked). Players can't add a vehicle to a combat; the GM can,
 * with a warning. A vehicle that thinks for itself is a character driving it, and that character is added.
 */
export function vehicleCombatantAllowed(actor, user) {
  if (actor?.type !== "vehicle") return { allowed: true, warn: "" };
  return user?.isGM
    ? { allowed: true, warn: `${actor.name} is a vehicle: its driver takes its turns. Added anyway (GM).` }
    : { allowed: false, warn: `${actor.name} is a vehicle and can't join a combat: its driver takes its turns.` };
}

function registerVehicleCombat() {
  Hooks.on("preCreateCombatant", (combatant, data, options, userId) => {
    if (userId !== game.user?.id) return;
    const actor = combatant.actor ?? game.actors?.get(data.actorId);
    const r = vehicleCombatantAllowed(actor, game.user);
    if (r.warn) ui.notifications.warn(r.warn);
    if (!r.allowed) return false;
  });
  // Players don't get the combat button on a vehicle token.
  Hooks.on("renderTokenHUD", (hud, html) => {
    if (game.user?.isGM || hud.object?.actor?.type !== "vehicle") return;
    const root = html instanceof HTMLElement ? html : html?.[0];
    root?.querySelector('[data-action="combat"]')?.remove();
  });
}

export function registerRoundStart() {
  registerVehicleCombat();
  Hooks.on("updateCombat", async (combat, changes, options) => {
    const gm = game.users.activeGM?.isSelf;
    if (gm && combat.started) {
      const newRound = "round" in (changes ?? {}) && !(options.direction < 0);
      if (newRound) {
        // Next Round while windows were still open: carry the late ones over first.
        const old = roundState(combat);
        if (old && !old.closed) await closeRound(combat);
        return startRound(combat);
      }
      // Moved off the placeholder while windows are still open: close the round (carry-over).
      const state = roundState(combat);
      const p = placeholderOf(combat);
      if ("turn" in (changes ?? {}) && state && !state.closed && state.round === combat.round && p && combat.combatant?.id !== p.id) await closeRound(combat);
    }
    if (foundry.utils.hasProperty(changes ?? {}, "flags.tristat-dx.roundStart") || "round" in (changes ?? {})) await syncWindow(combat);
  });
  // Combat over: windows close; the placeholder goes with the combat.
  Hooks.on("deleteCombat", async combat => {
    const { RoundStartWindow } = await import("./apps/round-start.mjs");
    RoundStartWindow.closeFor(combat);
    if (game.users.activeGM?.isSelf) for (const c of game.actors ?? []) if (c.flags?.["tristat-dx"]?.delayed) await c.unsetFlag("tristat-dx", "delayed");
  });
  // Placeholder: no initiative roll, no turn of its own for anyone but the GM to see through.
  Hooks.on("renderCombatTracker", (app, html) => decorateTracker(html));
  Hooks.once("ready", () => { if (game.combat) syncWindow(game.combat); });
}

/** Socket (GM side): a user clicked Ready. */
export async function onRoundSocket(msg) {
  if (msg?.type !== "roundReady") return false;
  if (!game.users.activeGM?.isSelf) return true;
  const combat = game.combats.get(msg.combatId);
  if (combat) await userReady(combat, msg.userId);
  return true;
}

/** Tell the GM this user is in (or do it here, on the GM's client). */
export async function reportReady(combat) {
  if (game.users.activeGM?.isSelf) return userReady(combat, game.user.id);
  game.socket?.emit(SOCKET, { type: "roundReady", combatId: combat.id, userId: game.user.id });
}

/** Tracker: delayed combatants get a "Take my turn now" button; the placeholder has no roll button. */
function decorateTracker(html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  const combat = game.combat;
  if (!root || !combat) return;
  for (const li of root.querySelectorAll("[data-combatant-id]")) {
    const c = combat.combatants.get(li.dataset.combatantId);
    if (!c) continue;
    if (c.flags?.["tristat-dx"]?.placeholder) { li.classList.add("tristat-placeholder"); li.querySelectorAll(".combatant-control[data-action='rollInitiative'], .token-initiative button").forEach(b => b.remove()); continue; }
    if (!c.actor?.flags?.["tristat-dx"]?.delayed || !c.isOwner) continue;
    const button = (root.ownerDocument ?? document).createElement("button");   // the tracker may be in a detached window (V14)
    button.type = "button";
    button.className = "tristat-take-turn inline-control";
    button.title = "Take my turn now: act next, after the current turn";
    button.innerHTML = '<i class="fa-solid fa-forward"></i> Now';
    button.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); takeTurnNow(combat, c); });
    (li.querySelector(".token-initiative") ?? li).prepend(button);
  }
}
