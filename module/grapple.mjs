/**
 * Grappling (book pp. 64-65). The held character carries the link in `flags.tristat-dx.grappled`
 * { byUuid, byName, attackerHands, pinned }; the grabber's "Grabbing" status is worked out from it.
 * Free hands are whatever the players enter: the system doesn't judge what a hand is.
 *
 * Changing a character you don't own (letting go of someone, from the grabber's side) goes through
 * the active GM's client over the system socket.
 */
import { TRISTAT_STATUSES } from "./config.mjs";
import { escapeOutcome, checkOutcome } from "./rules.mjs";

export const SOCKET = "system.tristat-dx";

/** The grapple holding this character, or null. */
export function grappleOf(actor) {
  return actor?.flags?.["tristat-dx"]?.grappled ?? null;
}

/** Every character (world actors and tokens on the scene) held by this one. */
export function heldBy(holder) {
  if (!holder?.uuid) return [];
  const pool = new Map();
  for (const a of globalThis.game?.actors ?? []) pool.set(a.uuid, a);
  for (const t of globalThis.canvas?.tokens?.placeables ?? []) if (t.actor) pool.set(t.actor.uuid, t.actor);
  return [...pool.values()].filter(a => grappleOf(a)?.byUuid === holder.uuid);
}

/** "held" (grabbed or pinned), "holder" (grabbing someone) or "free". */
export function grappleRole(actor) {
  if (grappleOf(actor)) return "held";
  return heldBy(actor).length ? "holder" : "free";
}

/** The character's hands: 2, plus Extra Arms. */
export function naturalHands(actor) {
  const h = Number(actor?.system?.hands);
  return Number.isFinite(h) && h > 0 ? h : 2;
}

/**
 * Free hands last entered for this character, or all its hands. A number entered is kept only while the
 * character's hands are what they were then (`freeHandsFor`; 2 before Extra Arms counted), so gaining or
 * losing arms starts again from the new count.
 */
export function freeHands(actor) {
  const flags = actor?.flags?.["tristat-dx"] ?? {};
  const v = flags.freeHands, natural = naturalHands(actor);
  const was = flags.freeHandsFor ?? 2;
  return v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(was) === natural ? Number(v) : natural;
}

/** The flag update that remembers free hands entered in a window, or null when nothing changes. Pure. */
export function freeHandsUpdate(actor, entered) {
  const hands = Math.max(0, Number(entered) || 0);
  if (hands === freeHands(actor)) return null;
  return { "flags.tristat-dx.freeHands": hands, "flags.tristat-dx.freeHandsFor": naturalHands(actor) };
}

/** Is this character "much stronger" than its grabber (p. 65: Body 4+ higher)? A starting guess the player can change. */
export function muchStrongerGuess(actor) {
  const g = grappleOf(actor);
  const holder = g ? globalThis.fromUuidSync?.(g.byUuid) : null;
  if (!holder) return false;
  return (actor.system?.totals?.body ?? 0) >= (holder.system?.totals?.body ?? 0) + 4;
}

/** Set (or clear, with null) the grapple on a character; through the GM when the user doesn't own it. */
export async function setGrappled(target, data) {
  if (!target) return;
  if (target.isOwner) {
    if (data) await target.setFlag("tristat-dx", "grappled", data);
    else await target.unsetFlag("tristat-dx", "grappled");
    return;
  }
  game.socket.emit(SOCKET, { type: "setGrappled", uuid: target.uuid, data });
}

/**
 * Escape (p. 65): both roll Body checks modified by their Unarmed Attack (Grappling) skill
 * (rank, +1 if ticked); pinned −6. Highest margin wins. Posts one card; frees the character on a win or tie.
 */
export async function rollEscape(actor) {
  const g = grappleOf(actor);
  const holder = g ? globalThis.fromUuidSync?.(g.byUuid) : null;
  if (!g) return ui.notifications.warn(`${actor.name} isn't being held.`);
  const skill = a => (Number(a?.system?.combat?.unarmedAttack?.rank) || 0) + (a?.system?.combat?.unarmedAttack?.bonus ? 1 : 0);
  const die = Number(game.settings.get("tristat-dx", "dieSize"));
  const mine = await new Roll(`2d${die}`).evaluate();
  const theirs = await new Roll(`2d${die}`).evaluate();
  const myTarget = (actor.system.totals?.body ?? 0) + skill(actor) + (g.pinned ? -6 : 0) + (Number(actor.system.wound?.penalty) || 0);
  const theirTarget = (holder?.system?.totals?.body ?? 0) + skill(holder);
  const a = checkOutcome(mine.total, myTarget, die), b = checkOutcome(theirs.total, theirTarget, die);
  const margin = o => (o.success ? o.margin : -o.margin);
  const result = escapeOutcome(margin(a), margin(b));
  const text = {
    escape: `${actor.name} breaks free and can still act.`,
    tie: `${actor.name} breaks free but loses this action.`,
    held: `${actor.name} stays held and loses an attack and a defence this round.`
  }[result];
  const content = `<div class="tristat chat-card escape-card"><header class="card-header"><img src="${actor.img}" alt="" width="32" height="32"><h3>Escape from ${g.byName}</h3></header>
    <p class="card-note">${actor.name}: Body + grappling ${myTarget}${g.pinned ? " (pinned −6)" : ""}, rolled <strong>${mine.total}</strong> (${a.success ? "by" : "missed by"} ${a.margin}).</p>
    <p class="card-note">${g.byName}: Body + grappling ${theirTarget}, rolled <strong>${theirs.total}</strong> (${b.success ? "by" : "missed by"} ${b.margin}).</p>
    <p class="card-check">${text}</p></div>`;
  await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), content, rolls: [mine, theirs], sound: CONFIG.sounds.dice });
  if (result !== "held") await setGrappled(actor, null);
  return result;
}

/** Let go of everyone this character holds. */
export async function releaseAll(holder) {
  for (const t of heldBy(holder)) await setGrappled(t, null);
}

/**
 * What a grapple hit does to its target (from Apply hit). Grab: held. Pin: pinned (if already held by
 * the same grabber). Grab a weapon: a Body check to keep it. Throw: damage, and a note about keeping hold.
 * @returns {string[]} notes for the hit card
 */
export async function applyGrapple(target, { manoeuvre, holderUuid, holderName, attackerHands }) {
  const notes = [];
  if (manoeuvre === "grab") {
    await setGrappled(target, { byUuid: holderUuid, byName: holderName, attackerHands: Number(attackerHands) || 0, pinned: false });
    notes.push(`${target.name} is held by ${holderName}: −4 on melee attacks and defences (halved if much stronger), and the free-hands penalty (p. 64).`);
  } else if (manoeuvre === "pin") {
    const g = grappleOf(target);
    await setGrappled(target, { ...(g ?? {}), byUuid: holderUuid, byName: holderName, attackerHands: Number(attackerHands) || g?.attackerHands || 0, pinned: true });
    notes.push(`${target.name} is pinned by ${holderName}: can't attack or defend; −6 to escape (p. 65).`);
  } else if (manoeuvre === "grabWeapon") {
    notes.push(`${target.name} makes a Body check: failing, they drop the weapon; succeeding, they're −4 with it until after their next action (p. 65).`);
  } else if (manoeuvre === "throw") {
    notes.push(`Thrown. The grip breaks unless ${holderName} makes an Unarmed Attack (Grappling) check at −4 (p. 65).`);
  }
  return notes;
}

/** Status names follow the link: "Grabbed by X", "Pinned by X", "Grabbing X". */
export function grappleStatusNames(actor) {
  const g = grappleOf(actor);
  const held = heldBy(actor);
  return {
    [TRISTAT_STATUSES.grabbed.id]: g && !g.pinned ? `Grabbed by ${g.byName}` : null,
    [TRISTAT_STATUSES.pinned.id]: g?.pinned ? `Pinned by ${g.byName}` : null,
    [TRISTAT_STATUSES.grabbing.id]: held.length ? `Grabbing ${held.map(a => a.name).join(", ")}` : null
  };
}

/** Socket relay (GM side) and keeping both sides' icons in step. */
export function registerGrapple() {
  game.socket?.on(SOCKET, async msg => {
    if (!game.users.activeGM?.isSelf) return;
    // A weapon broken on someone else's armour (p. 83).
    if (msg?.type === "updateItem") { const item = globalThis.fromUuidSync?.(msg.uuid); if (item) await item.update(msg.changes); return; }
    // Combination Attack: the start card (joins, leaving, firing) and members' Energy.
    if (msg?.type === "updateMessage") { const m = game.messages.get(msg.id); if (m) await m.update(msg.changes); return; }
    if (msg?.type === "updateActor") { const a = globalThis.fromUuidSync?.(msg.uuid); if (a) await a.update(msg.changes); return; }
    // A player's vehicle item: make its vehicle (vehicle-link.mjs).
    if (msg?.type === "roundReady") { const { onRoundSocket } = await import("./round-start.mjs"); await onRoundSocket(msg); return; }
    if (["makeVehicle", "syncGadgets"].includes(msg?.type)) { const { onVehicleSocket } = await import("./vehicle-link.mjs"); await onVehicleSocket(msg); return; }
    if (msg?.type !== "setGrappled") return;
    const target = globalThis.fromUuidSync?.(msg.uuid);
    if (!target) return;
    if (msg.data) await target.setFlag("tristat-dx", "grappled", msg.data);
    else await target.unsetFlag("tristat-dx", "grappled");
  });
  // When a grapple changes, the GM updates both characters' icons (the grabber may not belong to whoever changed it).
  Hooks.on("updateActor", async (actor, changes) => {
    if (!game.users.activeGM?.isSelf || !foundry.utils.hasProperty(changes, "flags.tristat-dx")) return;
    const { syncStatuses } = await import("./conditions.mjs");
    await syncStatuses(actor);
    const pool = [...(game.actors ?? []), ...(globalThis.canvas?.tokens?.placeables ?? []).map(t => t.actor).filter(Boolean)];
    for (const a of pool) if (heldBy(a).length || a.statuses?.has(TRISTAT_STATUSES.grabbing.id)) await syncStatuses(a);
  });
}
