/**
 * Divine Relationship re-rolls (book: re-roll undesirable dice, a number of times a session equal to its level).
 *
 * - Who: a character with a "Re-rolls per session" effect (Divine Relationship: its progression, 1 a level) and uses
 *   left. Its user sees a "Re-roll" button on check cards: the selected token's character (or their own character).
 *   Nobody else sees the button.
 * - What: their own roll ("Re-roll this?") or someone else's ("This forces [them] to re-roll this?"), confirmed. The
 *   new dice are rolled, the re-roller picks which result stands (the original or the re-roll, as the book says),
 *   and the card is worked out again with it: hit or miss, defended or not, and what follows. One use is counted
 *   down (which can feed a Damage Conversion that runs on it).
 * - When: before the next step. An attack can be re-rolled until someone defends or resists it; a defence until the
 *   damage is taken or someone else defends; any card until Apply hit is clicked on it. A card whose result has
 *   already changed something (a block that wore the shield down, healing done, a condition put on) can't be.
 * - How: the client that posted the card keeps what it needs to work it out again (until it's reloaded), so the
 *   re-roll goes to that user's client; they need to be connected.
 */
import { hasEffect, ownEffectTotal } from "./rules.mjs";
import { attributeHandles, updateAttributes, usesOf, raisedUsesLeft } from "./attribute-access.mjs";

const SOCKET = "system.tristat-dx";
const CHECKS = new Map();   // message id → { actor, args }, on the client that posted the card
const waiting = new Map();  // request id → resolve, on the re-roller's client

/** Keep a check's recipe so it can be rolled again. */
export function rememberCheck(id, actor, args) {
  CHECKS.set(id, { actor, args });
  if (CHECKS.size > 300) CHECKS.delete(CHECKS.keys().next().value);
}

/** An attribute's re-rolls per session (its "Re-rolls per session" effects). Pure. */
export function rerollsPerSession(item) {
  return hasEffect(item, "rerolls") ? Math.max(0, Math.trunc(ownEffectTotal(item, "rerolls"))) : 0;
}

/** The character's Divine Relationship (any attribute with re-rolls) with uses left, or null. Pure. */
export function rerollSource(actor) {
  if (actor?.type !== "character") return null;
  // In a container too.
  return attributeHandles(actor).find(h => hasEffect(h, "rerolls") && usesOf(h).value > 0) ?? null;
}

/** The characters this user would re-roll with: the selected tokens' (owned), else their own character. */
export function rerollers(user = game.user) {
  const selected = (globalThis.canvas?.tokens?.controlled ?? []).map(t => t.actor).filter(a => a?.isOwner);
  const pool = selected.length ? selected : [user?.character].filter(Boolean);
  return [...new Set(pool)].filter(a => rerollSource(a));
}

/** Whether a card can still be re-rolled. Pure. */
export function canReroll(message) {
  const t = message?.flags?.["tristat-dx"] ?? {};
  return !!t.reroll?.ok && !t.locked && !t.pending?.settled;
}

/** A card moves on to its next step (defended, resisted, applied): no more re-rolls. */
export async function lockMessage(message) {
  if (!message || message.flags?.["tristat-dx"]?.locked || !message.flags?.["tristat-dx"]?.reroll) return;
  const changes = { "flags.tristat-dx.locked": true };
  if (message.isOwner) await message.update(changes);
  else game.socket?.emit(SOCKET, { type: "updateMessage", id: message.id, changes });
}

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The Re-roll button: confirm, roll, pick, then the card's author works the card out again. */
export async function onRerollClick(message) {
  const [actor] = rerollers();
  const source = rerollSource(actor);
  if (!actor || !source) return ui.notifications.warn("Your current character has no Divine Relationship re-rolls left.");
  if (!canReroll(message)) return ui.notifications.warn("Too late to re-roll that: it has moved on.");
  const roller = ChatMessage.implementation.getSpeakerActor?.(message.speaker) ?? null;
  const author = message.author ?? game.users.get(message.user);
  if (!author?.active) return ui.notifications.warn(`${author?.name ?? "Whoever rolled it"} isn't connected, so it can't be re-rolled now.`);
  const left = usesOf(source).value;
  const raised = raisedUsesLeft(actor, source.id);
  const leftText = `${left} re-roll${left === 1 ? "" : "s"} left this session${raised ? `, ${raised} of them raised (used first)` : ""}`;
  const self = roller && roller.uuid === actor.uuid;
  const title = message.flags?.["tristat-dx"]?.attack?.name ?? (message.content.match(/<h3>(.*?)<\/h3>/)?.[1] ?? "this roll");
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title: "Divine Relationship", icon: "fa-solid fa-dice" },
    content: self ? `<p>Re-roll ${title} with ${esc(source.name)}? ${leftText}.</p>`
      : `<p>This forces ${esc(roller?.name ?? "them")} to re-roll ${title}, using ${esc(actor.name)}'s ${esc(source.name)} (${leftText}). Confirm?</p>`,
    rejectClose: false
  });
  if (!ok) return;
  const die = Number(game.settings.get("tristat-dx", "dieSize")) || 8;
  const roll = await new Roll(`2d${die}`).evaluate();
  const before = Number(message.rolls?.[0]?.total ?? message.flags?.["tristat-dx"]?.reroll?.history?.at(-1)) || 0;
  // The book: use the original roll or the re-roll. The re-roller picks.
  const keep = await foundry.applications.api.DialogV2.wait({
    window: { title: "Which result stands?", icon: "fa-solid fa-dice" },
    content: `<p>Before: <strong>${before}</strong>. Re-roll: <strong>${roll.total}</strong>.</p>`,
    buttons: [{ action: "new", label: `Re-roll (${roll.total})`, default: true }, { action: "old", label: `Keep ${before}` }],
    rejectClose: false
  });
  if (!keep) return;
  const request = { type: "reroll", id: foundry.utils.randomID(), messageId: message.id, authorId: author.id, from: game.user.id,
    roll: keep === "new" ? roll.toJSON() : null, before, after: roll.total, kept: keep === "new" ? roll.total : before,
    by: actor.name, source: source.name, forced: !self };
  const done = author.id === game.user.id ? await applyReroll(request) : await ask(request);
  if (!done) return ui.notifications.warn("That card can't be re-rolled any more (the page it was rolled on has been reloaded).");
  await updateAttributes(actor, [{ _id: source.id, "system.uses.value": left - 1 }]);
}

/** Ask the card's author to work it out again; wait a few seconds. */
function ask(request) {
  return new Promise(resolve => {
    const timer = setTimeout(() => { waiting.delete(request.id); resolve(false); }, 5000);
    waiting.set(request.id, ok => { clearTimeout(timer); resolve(ok); });
    game.socket?.emit(SOCKET, request);
  });
}

/** On the card's author's client: the same check again with the kept dice. Returns whether it was done. */
export async function applyReroll(request) {
  const message = game.messages.get(request.messageId);
  const entry = CHECKS.get(request.messageId);
  if (!message || !entry || !canReroll(message)) return false;
  const { buildCheck } = await import("./rolls.mjs");
  const roll = request.roll ? Roll.fromData(request.roll) : Roll.fromData(message.rolls[0].toJSON());
  const t = message.flags["tristat-dx"] ?? {};
  const line = `${request.forced ? `${request.by} forced a re-roll` : "Re-rolled"} with ${request.source} (Divine Relationship): ${request.before} → ${request.after}; ${request.kept} stands.`;
  const notes = [...(t.reroll?.notes ?? []), line];
  const built = await buildCheck(entry.actor, entry.args, roll, { extraNotes: notes, history: t.reroll?.history ?? [request.before] });
  built.flags.reroll.notes = notes;
  const changes = { content: built.content, rolls: built.rolls.map(r => r.toJSON()), "flags.tristat-dx": built.flags };
  if (!built.flags.attack && t.attack) changes["flags.tristat-dx.-=attack"] = null;
  await message.update(changes);
  return true;
}

/** Hooks: the button on cards (for users who could re-roll). The socket is set up when the game is ready. */
export function registerRerolls() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!canReroll(message) || !rerollers().length) return;
    const card = html.querySelector(".tristat.chat-card.roll-card");
    if (!card) return;
    const p = (card.ownerDocument ?? document).createElement("p");   // chat may be in a detached window (V14)
    p.className = "card-actions reroll";
    p.innerHTML = `<button type="button" class="dr-reroll" title="Divine Relationship: re-roll this (yours, or force theirs) before it moves on"><i class="fa-solid fa-dice"></i> Re-roll</button>`;
    p.querySelector("button").addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); onRerollClick(message); });
    card.appendChild(p);
  });
  Hooks.once("ready", () => game.socket?.on(SOCKET, async msg => {
    if (msg?.type === "reroll" && msg.authorId === game.user.id) {
      const ok = await applyReroll(msg);
      game.socket.emit(SOCKET, { type: "rerollDone", id: msg.id, to: msg.from, ok });
    } else if (msg?.type === "rerollDone" && msg.to === game.user.id) waiting.get(msg.id)?.(msg.ok);
  }));
}
