/**
 * Preparing over several rounds: a countdown on the character, in actions.
 * Bookkeeping only: it informs, it doesn't enforce, and it doesn't track the character's actions.
 *
 *  - Slow (Special Attack disability, book p. 36): the count is the book's number read as actions:
 *    taken once 1, twice 3, three times 10; four or five times (hours, days) is a reminder only.
 *  - Activation Time (defect linked to an attribute, p. 50): its BP's time on the Time Progression
 *    Chart, in rounds (Seconds per round); an hour or more is a reminder only.
 *  - Anything else the GM wants to track: a name and a count.
 *
 * Starting it uses some of this round's actions (asked when the character has Extra Attacks). Each
 * later round it drops by the character's actions per round (1 + Extra Attacks) at round start, while
 * Continue is ticked. At 0 it's ready: "Fire" (or the attribute switches on).
 * Stored on the character: flags["tristat-dx"].preparing = [{ id, name, kind, count, long, ref }].
 */
import { PROGRESSION_CHARTS } from "./config.mjs";

const n = v => Number(v) || 0;
const SLOW_COUNTS = [0, 1, 3, 10];

/** Actions per round: 1 + Extra Attacks. */
export function actionsPerRound(actor) {
  return Math.max(1, n(actor?.system?.attacks) || 1);
}

/** A weapon's Slow assignments (0 = not Slow). */
export function slowLevel(weapon) {
  return (weapon?.system?.options ?? []).filter(o => o?.group === "saDisability" && o?.key === "slow").reduce((t, o) => t + Math.max(1, n(o.level)), 0);
}

/** What Slow asks for: { count } in actions, or { long: "2 to 6 hours" } for a reminder only. */
export function slowPreparation(level) {
  const l = n(level);
  if (l <= 0) return null;
  if (l <= 3) return { count: SLOW_COUNTS[l], long: "" };
  return { count: 0, long: l === 4 ? "2 to 6 hours" : "days" };
}

/** Activation Time by BP (p. 50, Time Progression Chart from "10 Initiative"): rounds, or a reminder. */
export function activationPreparation(bp, secondsPerRound = 5) {
  const label = PROGRESSION_CHARTS.time[Math.max(0, Math.min(9, n(bp) - 1))];
  const spr = Math.max(1, n(secondsPerRound) || 5);
  const rounds = { "10 initiative": 0, "1 round": 1, "5 rounds": 5, "1 min": Math.ceil(60 / spr), "10 min": Math.ceil(600 / spr) }[label];
  return rounds === undefined ? { count: 0, long: label, label } : { count: rounds, long: "", label };
}

/** The character's preparations. */
export function preparations(actor) {
  return foundry.utils.deepClone(actor?.getFlag?.("tristat-dx", "preparing") ?? actor?.flags?.["tristat-dx"]?.preparing ?? []);
}

/**
 * The first round's count after `used` of this round's actions went to it. `ready` once 0;
 * `nowLeft` = actions still free this round to fire with.
 */
export function startCount(count, used, perRound) {
  const u = Math.max(1, Math.min(n(perRound) || 1, n(used) || 1));
  const left = Math.max(0, n(count) - u);
  return { count: left, ready: left === 0, nowLeft: Math.max(0, (n(perRound) || 1) - u) };
}

/**
 * A new round, continuing: how the count stands. If it's no more than this round's actions, it's ready
 * after that many actions this round (count goes to 0); otherwise it drops by the actions per round.
 * @returns {{count:number, readyAfter:number}}  readyAfter: 0 = ready now (already 0); n = after the nth action
 */
export function roundCount(count, perRound) {
  const c = n(count), p = Math.max(1, n(perRound) || 1);
  if (c <= 0) return { count: 0, readyAfter: 0 };
  if (c <= p) return { count: 0, readyAfter: c };
  return { count: c - p, readyAfter: -1 };
}

/** "1st", "2nd"... */
export function ordinal(k) {
  const s = ["th", "st", "nd", "rd"], v = k % 100;
  return k + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** The round-start line for a preparation. */
export function preparingText(p, perRound) {
  if (p.long) return `Preparing ${p.name}: takes ${p.long} (the GM resolves it)`;
  if (n(p.count) <= 0) return `${p.name} is ready`;
  const r = roundCount(p.count, perRound);
  if (r.readyAfter > 0) return `Preparing ${p.name}: ${p.count} action${p.count === 1 ? "" : "s"} left, ready after your ${ordinal(r.readyAfter)} action this round`;
  return `Preparing ${p.name}: ${p.count} actions left`;
}

/** Save the list (and the status icon follows). */
async function save(actor, list) {
  if (list.length) await actor.setFlag("tristat-dx", "preparing", list);
  else await actor.unsetFlag("tristat-dx", "preparing");
  const { syncStatuses } = await import("./conditions.mjs");
  await syncStatuses(actor);
}

/** Ask how many of this round's actions went to it (only with Extra Attacks). Resolves null if cancelled. */
async function askUsed(actor, name) {
  const per = actionsPerRound(actor);
  if (per <= 1) return 1;
  const { DialogV2 } = foundry.applications.api;
  const options = Array.from({ length: per }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join("");
  return DialogV2.prompt({
    window: { title: `Start: ${name}` },
    content: `<label>Actions used on it this round (of ${per}) <select name="used">${options}</select></label>`,
    ok: { label: "Start", callback: (event, button) => Number(button.form.elements.used.value) || 1 },
    rejectClose: false
  });
}

/**
 * Start a preparation. `prep`: { name, kind, count, long, ref }. Asks for this round's actions when the
 * character has Extra Attacks, posts a chat line, and says when it's ready.
 */
export async function startPreparing(actor, prep) {
  const list = preparations(actor);
  if (list.some(p => p.kind === prep.kind && JSON.stringify(p.ref ?? {}) === JSON.stringify(prep.ref ?? {}))) {
    return ui.notifications.warn(`${actor.name} is already preparing ${prep.name}.`);
  }
  const entry = { id: foundry.utils.randomID(8), name: prep.name, kind: prep.kind, count: n(prep.count), long: prep.long ?? "", ref: prep.ref ?? {} };
  let line;
  if (entry.long) line = `${actor.name} starts preparing ${entry.name}: it takes ${entry.long}.`;
  else {
    const used = entry.count > 0 ? await askUsed(actor, entry.name) : 1;
    if (used === null || used === undefined) return null;
    const s = entry.count > 0 ? startCount(entry.count, used, actionsPerRound(actor)) : { count: 0, ready: true, nowLeft: actionsPerRound(actor) - 1 };
    entry.count = s.count;
    line = !s.ready ? `${actor.name} starts preparing ${entry.name}: ${s.count} action${s.count === 1 ? "" : "s"} left.`
      : s.nowLeft > 0 ? `${actor.name} has ${entry.name} ready: it can go with one of the ${s.nowLeft} action${s.nowLeft === 1 ? "" : "s"} left this round.`
      : `${actor.name} has ${entry.name} ready for next round.`;
  }
  list.push(entry);
  await save(actor, list);
  await chatLine(actor, line, entry.count <= 0 && !entry.long ? entry : null);
  return entry;
}

/** A chat line about a preparation; when it's ready, with a Fire / Switch on button. */
export async function chatLine(actor, text, ready = null) {
  const button = ready ? `<p class="card-actions"><button type="button" class="fire-prepared" data-actor-uuid="${actor.uuid}" data-prep="${ready.id}"><i class="fa-solid fa-play"></i> ${ready.kind === "activation" ? `Switch on ${ready.name}` : ready.kind === "slow" ? `Fire ${ready.name}` : `Done: ${ready.name}`}</button></p>` : "";
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<div class="tristat chat-card"><p class="card-note">${text}</p>${button}</div>` });
}

/** Remove a preparation (abandoned, or fired). */
export async function endPreparing(actor, id, { note = "" } = {}) {
  const list = preparations(actor);
  const p = list.find(x => x.id === id);
  if (!p) return null;
  await save(actor, list.filter(x => x.id !== id));
  if (note) await chatLine(actor, note);
  return p;
}

/**
 * New round: each continued preparation counts down (abandoned ones go). `continued`: id → bool
 * (default true). Returns chat lines, and the ones that are ready (for their Fire buttons).
 */
export async function advancePreparations(actor, continued = {}) {
  const list = preparations(actor);
  if (!list.length) return { lines: [], ready: [] };
  const per = actionsPerRound(actor);
  const keep = [], lines = [], ready = [];
  for (const p of list) {
    if (continued[p.id] === false) { lines.push(`abandons ${p.name}`); continue; }
    if (p.long) { keep.push(p); continue; }
    const wasReady = n(p.count) <= 0;
    const r = roundCount(p.count, per);
    p.count = r.count;
    keep.push(p);
    if (r.readyAfter > 0) ready.push({ ...p, text: `${p.name} is ready after ${actor.name}'s ${ordinal(r.readyAfter)} action this round.` });
    else if (wasReady) ready.push({ ...p, text: `${p.name} is ready.` });
  }
  await save(actor, keep);
  return { lines, ready };
}

/** The Fire / Switch on button: rolls the prepared attack (no Slow block), or switches the attribute on. */
export async function firePrepared(actor, id) {
  const p = preparations(actor).find(x => x.id === id);
  if (!p) return ui.notifications.warn("That preparation is gone.");
  if (n(p.count) > 0) ui.notifications.info(`${p.name} still has ${p.count} action${p.count === 1 ? "" : "s"} to go; going ahead anyway.`);
  if (p.kind === "slow") {
    const { AttackWindow } = await import("./apps/attack.mjs");
    return new AttackWindow(actor, p.ref, { preparedId: p.id }).render(true);
  }
  await endPreparing(actor, p.id);
  if (p.kind === "activation" && p.ref?.attributeId) {
    const item = actor.items.get(p.ref.attributeId);
    if (item) {
      const { sustainedIds } = await import("./energy.mjs");
      if (sustainedIds(actor.items, { energyOn: !!actor.system.energy?.active }).has(item.id)) await item.update({ "system.energyActive": true });
      return chatLine(actor, `${actor.name}'s ${item.name} is active.`);
    }
  }
  return chatLine(actor, `${actor.name}: ${p.name} done.`);
}
