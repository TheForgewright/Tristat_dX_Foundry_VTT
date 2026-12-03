/**
 * Mind combat (book p. 71).
 *
 * An attribute with an "Enables mind combat" effect (amount = attribute level needed, 0 = any; Telepathy 8)
 * gets a "Create mind combat" button; that puts a row in the Mind Combat section of the Equipment tab
 * (flag `mindCombat` on the attribute). From the row:
 *  - Attack a targeted token, or someone already in contact: a check against the average of Mind and Soul
 *    (rounded down, like ACV / DCV), with a GM modifier. The first attack makes contact: both get a numbered
 *    "In mind combat N" status. The card notes the attacker gives up physical actions (not enforced).
 *  - The defender answers from the card: Defend (mind) rolls the average −2 plus Mind Shield's defence;
 *    failing (or No defence), "Apply" takes the attacker's average less Mind Armour from Energy (when the
 *    character uses Energy) or Health. At 0 or below the mind is broken: a card lists the winner's options,
 *    with a GM-only "Alter mind" (Social Sciences check, rolled for the GM).
 *  - Withdraw (the initiator, any time) or Break contact (the target: Mind check at −4) end it. A physical hit
 *    on an initiator offers the GM "Break mind contact".
 * Contacts: flags["tristat-dx"].mindContacts = [{ id, otherUuid, otherName, initiator }].
 */
import { lockMessage } from "./reroll.mjs";
import { mindCombatEnabler, mindDamage } from "./rules.mjs";
import { postCheck, statCheckTarget } from "./rolls.mjs";

const SOCKET = "system.tristat-dx";
const n = v => Number(v) || 0;
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const NOT_IN_CONTACT = "You're not currently in mind combat.";

/* -------------------------------------------- */
/*  Rows on the Equipment tab                   */
/* -------------------------------------------- */

/** The character's mind combat rows: attributes made into one ("Create mind combat") that still enable it. */
export function mindCombatRows(actor) {
  const mc = actor.system?.mindCombat ?? {};
  return (actor.items ?? []).filter(i => i.type === "attribute" && i.flags?.["tristat-dx"]?.mindCombat).map(i => {
    const en = mindCombatEnabler(i.system);
    return { id: i.id, name: i.name, img: i.img, level: n(i.system.level), needed: en?.needed ?? 0,
      ok: !!en?.ok, lost: !en, attack: mc.attack ?? 0, damage: mc.damage ?? 0 };
  });
}

/** "Create mind combat" on an attribute: add (or refresh) its row. */
export async function createMindCombat(item) {
  const en = mindCombatEnabler(item?.system);
  if (!en) return ui.notifications.warn(`${item?.name ?? "This attribute"} has no "Enables mind combat" effect.`);
  if (!item.actor) return ui.notifications.warn("Put the attribute on a character first.");
  await item.setFlag("tristat-dx", "mindCombat", true);
  ui.notifications.info(`${item.name}: mind combat on ${item.actor.name}'s Equipment tab${en.ok ? "" : ` (needs level ${en.needed})`}.`);
}

/* -------------------------------------------- */
/*  Contact                                     */
/* -------------------------------------------- */

export function contactsOf(actor) {
  return foundry.utils.deepClone(actor?.flags?.["tristat-dx"]?.mindContacts ?? []);
}

/** Every character that might be in mind contact (world actors and this scene's tokens). */
function everyone() {
  const out = new Map();
  for (const a of globalThis.game?.actors ?? []) out.set(a.uuid, a);
  for (const t of globalThis.canvas?.tokens?.placeables ?? []) if (t.actor) out.set(t.actor.uuid, t.actor);
  return [...out.values()];
}

/** The next mind combat number: one more than any in use (numbered, for several at once). */
export function nextContactId(actors = everyone()) {
  return 1 + Math.max(0, ...actors.flatMap(a => contactsOf(a).map(c => n(c.id))));
}

/** Save a character's contacts (the GM's client does it when this user doesn't own them). */
async function saveContacts(actor, list) {
  if (actor.isOwner) {
    await actor.update({ "flags.tristat-dx.mindContacts": list });
    const { syncStatuses } = await import("./conditions.mjs");
    await syncStatuses(actor);
  } else {
    if (!game.users?.activeGM) ui.notifications.warn(`A GM needs to be online to update ${actor.name}'s mind combat.`);
    game.socket?.emit(SOCKET, { type: "updateActor", uuid: actor.uuid, changes: { "flags.tristat-dx.mindContacts": list } });
  }
}

/** The contact between two characters, if any. */
export function contactBetween(a, b) {
  return contactsOf(a).find(c => c.otherUuid === b?.uuid) ?? null;
}

/** Make contact (the first attack): both get "In mind combat N". Returns the contact id. */
export async function makeContact(attacker, target) {
  const found = contactBetween(attacker, target);
  if (found) return found.id;
  const id = nextContactId();
  await saveContacts(attacker, [...contactsOf(attacker), { id, otherUuid: target.uuid, otherName: target.name, initiator: true }]);
  await saveContacts(target, [...contactsOf(target), { id, otherUuid: attacker.uuid, otherName: attacker.name, initiator: false }]);
  return id;
}

/** End a contact on both sides. */
export async function endContact(actor, id, reason = "") {
  const c = contactsOf(actor).find(x => x.id === id);
  if (!c) return ui.notifications.warn(NOT_IN_CONTACT);
  await saveContacts(actor, contactsOf(actor).filter(x => x.id !== id));
  const other = globalThis.fromUuidSync?.(c.otherUuid);
  if (other) await saveContacts(other, contactsOf(other).filter(x => x.id !== id));
  return line(actor, `Mind combat ${id} between ${esc(actor.name)} and ${esc(c.otherName)} ends${reason ? `: ${esc(reason)}` : ""}.`);
}

/** Withdraw (the one who made contact, any time). */
export async function withdraw(actor, id) {
  const c = contactsOf(actor).find(x => x.id === id);
  if (!c) return ui.notifications.warn(NOT_IN_CONTACT);
  if (!c.initiator) return ui.notifications.warn(`${actor.name} didn't make this contact: use Break contact.`);
  return endContact(actor, id, `${actor.name} withdraws`);
}

/** Break contact (the target): gives up the round; a Mind check at −4 forces the other mind out (p. 71). */
export async function breakContact(actor, id) {
  const c = contactsOf(actor).find(x => x.id === id);
  if (!c) return ui.notifications.warn(NOT_IN_CONTACT);
  let broke = false;
  await postCheck(actor, {
    title: "Break mind contact", subtitle: `Mind combat ${id} with ${c.otherName} · Mind check −4`, img: actor.img,
    target: statCheckTarget(actor, "mind") - 4, successText: "Forced out", failText: "Still in contact", rerollable: false,
    notes: (roll, outcome) => { broke = outcome.success; return ["Takes the whole round: no other actions (not enforced)."]; }
  });
  if (broke) await endContact(actor, id, `${actor.name} forces ${c.otherName} out`);
}

/* -------------------------------------------- */
/*  Attack, defence, damage                     */
/* -------------------------------------------- */

/** Who a mind attack can go at: targeted tokens, and anyone already in contact. */
function attackChoices(actor) {
  const out = new Map();
  for (const c of contactsOf(actor)) out.set(c.otherUuid, `${c.otherName} (mind combat ${c.id})`);
  for (const t of globalThis.game?.user?.targets ?? []) if (t.actor && t.actor !== actor) out.set(t.actor.uuid, out.get(t.actor.uuid) ?? `${t.actor.name} (targeted)`);
  return out;
}

/** The attack window: who, and the GM's modifier. Then the card. */
export async function mindAttack(actor, itemId) {
  const row = mindCombatRows(actor).find(r => r.id === itemId);
  if (!row) return null;
  if (row.lost) return ui.notifications.warn(`${row.name} no longer enables mind combat.`);
  if (!row.ok) return ui.notifications.warn(`${row.name} needs level ${row.needed} for mind combat (it's ${row.level}).`);
  const choices = attackChoices(actor);
  if (!choices.size) return ui.notifications.warn("Target the token to attack (the T key over it), or pick someone already in mind combat.");
  const { DialogV2 } = foundry.applications.api;
  const picked = await DialogV2.prompt({
    window: { title: `Mind attack: ${row.name}` },
    content: `<label>Against <select name="target">${[...choices].map(([u, l]) => `<option value="${u}">${esc(l)}</option>`).join("")}</select></label>
      <label>Modifier (GM) <input type="number" name="mod" value="0"></label>`,
    ok: { label: "Attack", callback: (e, b) => ({ uuid: b.form.elements.target.value, mod: n(b.form.elements.mod.value) }) },
    rejectClose: false
  });
  if (!picked) return null;
  const target = globalThis.fromUuidSync?.(picked.uuid);
  if (!target) return null;
  return rollMindAttack(actor, target, row, picked.mod);
}

/** Roll the attack and post its card (exported for tests). */
export async function rollMindAttack(actor, target, row, mod = 0) {
  const id = await makeContact(actor, target);
  const mc = actor.system.mindCombat;
  const flag = { attackerUuid: actor.uuid, attackerName: actor.name, targetUuid: target.uuid, targetName: target.name, contactId: id, damage: mc.damage, name: row.name };
  const message = await postCheck(actor, {
    title: `Mind attack: ${row.name}`, subtitle: `Mind combat ${id} · against ${target.name} · average of Mind and Soul`, img: actor.img,
    target: mc.attack + n(mod), successText: "Hit", failText: "Miss",
    notes: (roll, outcome) => [
      ...(n(mod) ? [`Includes ${mod > 0 ? "+" : ""}${mod} (GM).`] : []),
      `${actor.name} gives up all physical actions this round (not enforced).`,
      ...(outcome.success ? [`Damage ${mc.damage} if it lands (less Mind Armour), from Energy or Health.`] : [])
    ],
    buttons: (roll, outcome) => [
      ...(outcome.success ? [
        { cls: "mind-defend", label: "Defend (mind)", icon: "fa-solid fa-brain", data: { "target-uuid": target.uuid }, title: `${target.name}: average of Mind and Soul −2, plus Mind Shield` },
        { cls: "mind-take", label: "No defence", icon: "fa-solid fa-burst", data: { "target-uuid": target.uuid } }] : []),
      { cls: "mind-break", label: "Break contact", icon: "fa-solid fa-link-slash", data: { "actor-uuid": target.uuid, contact: id }, title: `${target.name}: give up the round for a Mind check at −4` }
    ],
    flags: { mind: flag }
  });
  return message;
}

/** The Apply button for a landed mind attack. */
function applyButton(attack, target) {
  const dealt = mindDamage(attack.damage, target.system?.mindCombat?.armour);
  return { cls: "mind-apply", label: `Apply ${dealt} mind damage`, icon: "fa-solid fa-brain",
    data: { "target-uuid": target.uuid, damage: dealt, "attacker-uuid": attack.attackerUuid, contact: attack.contactId } };
}

/** Defend (mind): the target's check; failing, the attack lands. */
export async function defendMind(attack, target) {
  if (!target?.isOwner) return ui.notifications.warn("Only the target's owner or the GM can defend.");
  if (!contactsOf(target).some(c => c.id === attack.contactId)) return ui.notifications.warn(NOT_IN_CONTACT);
  const mc = target.system.mindCombat;
  const armour = n(mc.armour);
  return postCheck(target, {
    title: "Mind defence", subtitle: `Mind combat ${attack.contactId} · against ${attack.attackerName}'s ${attack.name}`, img: target.img,
    target: mc.defence, successText: "Repelled", failText: "Hit",
    notes: (roll, outcome) => [`Average of Mind and Soul −2${mc.defence - (mc.average - 2) ? `, +${mc.defence - (mc.average - 2)} Mind Shield` : ""}.`,
      ...(outcome.success ? ["No damage."] : [`${attack.damage} damage${armour ? ` − ${armour} Mind Armour` : ""} = ${mindDamage(attack.damage, armour)}.`])],
    buttons: (roll, outcome) => outcome.success ? [] : [applyButton(attack, target)]
  });
}

/** No defence: the hit lands as it is. */
export async function takeMind(attack, target) {
  if (!target?.isOwner) return ui.notifications.warn("Only the target's owner or the GM can do this.");
  if (!contactsOf(target).some(c => c.id === attack.contactId)) return ui.notifications.warn(NOT_IN_CONTACT);
  const armour = n(target.system.mindCombat?.armour);
  return line(target, `${esc(target.name)} doesn't defend against ${esc(attack.attackerName)}'s mind attack: ${attack.damage}${armour ? ` − ${armour} Mind Armour` : ""} = ${mindDamage(attack.damage, armour)}.`, [applyButton(attack, target)]);
}

/** Apply mind damage: from Energy when the character uses it, otherwise Health. At 0 or below the mind breaks. */
export async function applyMind(target, damage, { attackerUuid = "", contactId = null } = {}) {
  if (!target?.isOwner) return ui.notifications.warn("Only the target's owner or the GM can apply this.");
  const useEnergy = !!target.system.energy?.active;
  const before = n(useEnergy ? target.system.energy.value : target.system.health?.value);
  const after = before - n(damage);
  await target.update({ [useEnergy ? "system.energy.value" : "system.health.value"]: useEnergy ? Math.max(0, after) : after });
  await line(target, `${esc(target.name)} takes ${n(damage)} mind damage: ${useEnergy ? "Energy" : "Health"} ${before} → ${useEnergy ? Math.max(0, after) : after}.`);
  if (after > 0) return null;
  const winner = globalThis.fromUuidSync?.(attackerUuid);
  return line(target, `<strong>${esc(target.name)}'s mind is broken</strong> (mind combat ${contactId ?? ""}). ${esc(winner?.name ?? "The winner")} can end their life, search their memories, plant suggestions, erase thoughts, or leave them unconscious. Changes stay until another telepath undoes them (p. 71).`,
    winner ? [{ cls: "mind-alter gm-only", label: "Alter mind (GM)", icon: "fa-solid fa-brain", data: { "winner-uuid": winner.uuid, "target-name": target.name },
      title: "Social Sciences (Psychology) check, rolled for the GM: the margin is how long it lasts" }] : []);
}

/**
 * Alter mind (GM): Social Sciences (Psychology), with the GM's penalty; the margin is how long it lasts,
 * in years (taking time) or days (rushed). Rolled for the GM only.
 */
export async function alterMind(winner, targetName) {
  if (!game.user?.isGM) return ui.notifications.warn("Only the GM rolls this.");
  const { DialogV2 } = foundry.applications.api;
  const r = await DialogV2.prompt({
    window: { title: `Alter ${targetName}'s mind` },
    content: `<label>How <select name="how"><option value="slow">Taking time (hours for minor, days for major)</option><option value="rushed">Rushed (rounds for minor, an hour for major)</option></select></label>
      <label>Penalty for a drastic change <input type="number" name="mod" value="0"></label>`,
    ok: { label: "Roll", callback: (e, b) => ({ rushed: b.form.elements.how.value === "rushed", mod: n(b.form.elements.mod.value) }) },
    rejectClose: false
  });
  if (!r) return null;
  const skill = winner.system.skills?.socialSciences;
  const target = n(skill?.target) + r.mod;
  let lasts = "";
  const message = await postCheck(winner, {
    title: `Alter ${targetName}'s mind`, subtitle: "Social Sciences (Psychology)", img: winner.img, target,
    successText: "It takes", failText: "It fails",
    notes: (roll, outcome) => {
      lasts = outcome.success ? `Lasts ${Math.max(1, outcome.margin)} ${r.rushed ? "day" : "year"}${Math.max(1, outcome.margin) === 1 ? "" : "s"}.` : "The change doesn't take.";
      return [...(r.mod ? [`Includes ${r.mod} (GM).`] : []), lasts, "Rolled for the GM: tell the player only that it worked or not."];
    }
  });
  if (message?.update) await message.update({ whisper: game.users.filter(u => u.isGM).map(u => u.id) });
  return message;
}

/** A plain card line, with optional buttons. */
function line(actor, html, buttons = []) {
  const b = buttons.length ? `<p class="card-actions">${buttons.map(x => `<button type="button" class="${x.cls}"${Object.entries(x.data ?? {}).map(([k, v]) => ` data-${k}="${esc(v)}"`).join("")}${x.title ? ` title="${esc(x.title)}"` : ""}><i class="${x.icon}"></i> ${esc(x.label)}</button>`).join(" ")}</p>` : "";
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), content: `<div class="tristat chat-card"><p class="card-note">${html}</p>${b}</div>` });
}

/** Chat buttons. */
export function registerMindCombat() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const on = (sel, fn) => html.querySelectorAll(`.tristat.chat-card button.${sel}`).forEach(b => b.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); fn(b); }));
    const attack = message.flags?.["tristat-dx"]?.mind;
    on("mind-defend", b => { lockMessage(message); return defendMind(attack, globalThis.fromUuidSync?.(b.dataset.targetUuid)); });
    on("mind-take", b => { lockMessage(message); return takeMind(attack, globalThis.fromUuidSync?.(b.dataset.targetUuid)); });
    on("mind-apply", b => { lockMessage(message); return applyMind(globalThis.fromUuidSync?.(b.dataset.targetUuid), n(b.dataset.damage), { attackerUuid: b.dataset.attackerUuid, contactId: n(b.dataset.contact) || null }); });
    on("mind-break", b => {
      const a = globalThis.fromUuidSync?.(b.dataset.actorUuid);
      if (!a?.isOwner) return ui.notifications.warn("Only that character's owner or the GM can do this.");
      return breakContact(a, n(b.dataset.contact));
    });
    on("mind-alter", b => alterMind(globalThis.fromUuidSync?.(b.dataset.winnerUuid), b.dataset.targetName));
    on("mind-break-hit", async b => {
      const a = globalThis.fromUuidSync?.(b.dataset.actorUuid);
      const mine = contactsOf(a).filter(c => c.initiator);
      if (!mine.length) return ui.notifications.warn(NOT_IN_CONTACT);
      for (const c of mine) await endContact(a, c.id, `${a.name} was hurt`);
    });
  });
}
