/**
 * Combination Attack (attribute, book p. 15).
 *
 * One character starts it from the Attack window of a Special Attack weapon: a chat card with
 * "Click to join" and, set apart, "Fire the attack!". Others join from that card (the selected token,
 * or the player's character), picking which Special Attack if they have several; each join posts a
 * card with the attack so far and "Click to leave". Joining needs: initiative below the initiator's,
 * Combination Attack level for the new size (2 others per level) for the joiner and everyone already
 * in, and Energy for 2 per member for each of them who uses Energy. A refusal posts the reasons.
 *
 * Fire (the initiator or the GM): the lowest-ACV member rolls against ACV alone (ties at random);
 * damage = 2 × (the Special Attacks' damages + the roller's damage bonuses), then the damage roll and
 * the roller's ACV; a critical hit doubles that again. No abilities' riders. The target defends at
 * −1 per member. Each member who uses Energy pays 2 per member. An unfired attack lapses at the
 * start of the next round.
 *
 * The attack lives in the start card's flags (flags["tristat-dx"].combo); players' changes go through the
 * GM over the system socket.
 */
import { combinationReasons, combinationAttack, weaponBonuses, specialAttackBoost } from "./rules.mjs";
import { postCheck, defendingActors, weaponIsMelee } from "./rolls.mjs";
import { useCosts } from "./energy.mjs";
import { SOCKET } from "./grapple.mjs";

const esc = s => foundry.utils.escapeHTML?.(String(s ?? "")) ?? String(s ?? "");

/** The character's Combination Attack level (its highest, if it has more than one). */
export function combinationLevel(actor) {
  // Its "Combination Attack level" effect.
  return Math.max(0, ...(actor?.system?.effectSettings?.combination ?? []).map(a => Math.trunc(Number(a.value) || 0)));
}

/** Special Attacks on the Weapons tab (made with Add to Weapons) that still work. */
export function comboWeapons(actor) {
  return (actor?.items ?? []).filter(i => i.type === "weapon" && i.getFlag?.("tristat-dx", "specialAttack") && !i.system.blockDamage?.destroyed);
}

/** The character's initiative in the current combat, or null outside one. */
function initiativeOf(actor) {
  const c = game.combat?.combatants?.find?.(x => x.actor === actor || (x.actorId && x.actorId === actor?.id));
  return c?.initiative ?? null;
}

function snapshot(actor, weapon) {
  return { actorUuid: actor.uuid, name: actor.name, weaponId: weapon.id, weaponName: weapon.name,
    damage: Number(weapon.system.damage) || 0, acv: Number(actor.system.acv) || 0, initiative: initiativeOf(actor),
    melee: weaponIsMelee(weapon) };
}

/** A member as they are now (level, Energy, ACV), for the checks and the roll. */
function live(m) {
  const actor = globalThis.fromUuidSync?.(m.actorUuid);
  return { ...m, actor, level: combinationLevel(actor), acv: Number(actor?.system?.acv ?? m.acv) || 0,
    energyActive: !!actor?.system?.energy?.active, energyValue: Number(actor?.system?.energy?.value) || 0 };
}

/** One line on the attack so far. */
export function comboSummary(combo) {
  const members = combo.members.map(live);
  const a = combinationAttack(members, 0);
  const low = Math.min(...members.map(m => m.acv));
  const tied = members.filter(m => m.acv === low).map(m => m.name);
  return [
    `${a.size} character${a.size === 1 ? "" : "s"}: ${combo.members.map(m => `${esc(m.name)} (${esc(m.weaponName)}, ${m.damage})`).join(", ")}.`,
    `Damage 2 × ${a.sum} = ${2 * a.sum}, plus the roller's damage bonuses; then the damage roll and the roller's ACV.`,
    `Rolled by ${tied.length > 1 ? `one of ${tied.map(esc).join(" / ")} (tied, picked when fired)` : esc(tied[0])} against ACV ${low} (no skills).`,
    `The target defends at ${a.defencePenalty}.${a.initiative !== null ? ` Fires on initiative ${a.initiative}.` : ""} ${a.energyEach} Energy Points each, for those who use Energy.`
  ];
}

function cardHTML(combo) {
  const state = combo.done === "fired" ? "Fired." : combo.done === "lapsed" ? "Not fired this round: it lapsed." : combo.done === "cancelled" ? "Called off." : "";
  return `<div class="tristat chat-card combo-card"><header class="card-header"><h3>${esc(combo.initiatorName)} started a Combination Attack!</h3></header>
    ${comboSummary(combo).map(l => `<p class="card-note">${l}</p>`).join("")}
    ${state ? `<p class="card-check"><strong>${state}</strong></p>` : `<p class="card-actions"><button type="button" class="combo-join"><i class="fa-solid fa-user-plus"></i> Click to join</button></p>
    <div class="combo-gap" style="height: 2.5em"></div>
    <p class="card-actions"><button type="button" class="combo-fire" title="The initiator or the GM"><i class="fa-solid fa-burst"></i> Fire the attack!</button></p>`}</div>`;
}

/** Save the attack on its card (through the GM when this user can't change the card). */
async function saveCombo(message, combo) {
  const changes = { content: cardHTML(combo), "flags.tristat-dx.combo": combo };
  if (message.isOwner) return message.update(changes);
  game.socket?.emit(SOCKET, { type: "updateMessage", id: message.id, changes });
}

async function updateActor(actor, changes) {
  if (actor.isOwner) return actor.update(changes);
  game.socket?.emit(SOCKET, { type: "updateActor", uuid: actor.uuid, changes });
}

function simpleCard(actor, title, lines = [], extra = "") {
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<div class="tristat chat-card"><header class="card-header"><img src="${actor.img}" alt="" width="32" height="32"><h3>${title}</h3></header>${lines.map(l => `<p class="card-note">${l}</p>`).join("")}${extra}</div>` });
}

/** Start one with this Special Attack weapon (from the Attack window). */
export async function startCombination(actor, weapon) {
  const me = { name: actor.name, level: combinationLevel(actor), initiative: null, weapons: 1,
    energyActive: !!actor.system.energy?.active, energyValue: Number(actor.system.energy?.value) || 0 };
  const reasons = combinationReasons(me, [], null);
  if (reasons.length) return simpleCard(actor, `${esc(actor.name)} cannot start a Combination Attack`, reasons.map(esc));
  const combo = { initiatorUuid: actor.uuid, initiatorName: actor.name, initiatorInitiative: initiativeOf(actor),
    combatId: game.combat?.id ?? null, round: game.combat?.round ?? null, members: [snapshot(actor, weapon)], done: null };
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), content: cardHTML(combo), flags: { "tristat-dx": { combo } } });
}

/** Which Special Attack to bring, when there's more than one. */
async function pickWeapon(weapons) {
  const { DialogV2 } = foundry.applications.api;
  const id = await DialogV2.prompt({
    window: { title: "Combination Attack" },
    content: `<label>Special Attack <select name="weapon">${weapons.map(w => `<option value="${w.id}">${esc(w.name)} (${Number(w.system.damage) || 0})</option>`).join("")}</select></label>`,
    ok: { label: "Join", callback: (event, button) => button.form.elements.weapon.value }
  }).catch(() => null);
  return weapons.find(w => w.id === id) ?? null;
}

export async function joinCombination(message, actor) {
  const combo = message.flags?.["tristat-dx"]?.combo;
  if (!combo || combo.done) return null;
  const weapons = comboWeapons(actor);
  const joiner = { name: actor.name, level: combinationLevel(actor), initiative: initiativeOf(actor), weapons: weapons.length,
    energyActive: !!actor.system.energy?.active, energyValue: Number(actor.system.energy?.value) || 0,
    member: combo.members.some(m => m.actorUuid === actor.uuid) };
  const reasons = combinationReasons(joiner, combo.members.map(live), combo.initiatorInitiative);
  if (reasons.length) return simpleCard(actor, `${esc(actor.name)} cannot join the Combination Attack`, reasons.map(esc));
  const weapon = weapons.length > 1 ? await pickWeapon(weapons) : weapons[0];
  if (!weapon) return null;
  const next = { ...combo, members: [...combo.members, snapshot(actor, weapon)] };
  await saveCombo(message, next);
  return simpleCard(actor, `${esc(actor.name)} joined the Combination Attack!`, ["Current attack stats:", ...comboSummary(next)],
    `<p class="card-actions"><button type="button" class="combo-leave" data-message-id="${message.id}" data-actor-uuid="${actor.uuid}"><i class="fa-solid fa-user-minus"></i> Click to leave the attack</button></p>`);
}

export async function leaveCombination(message, actor) {
  const combo = message?.flags?.["tristat-dx"]?.combo;
  if (!combo || combo.done || !combo.members.some(m => m.actorUuid === actor.uuid)) return null;
  // The initiator leaving calls it off.
  const next = actor.uuid === combo.initiatorUuid ? { ...combo, done: "cancelled" } : { ...combo, members: combo.members.filter(m => m.actorUuid !== actor.uuid) };
  await saveCombo(message, next);
  return simpleCard(actor, `${esc(actor.name)} left the Combination Attack`, next.done ? ["It's called off."] : comboSummary(next));
}

export async function fireCombination(message, random = Math.random()) {
  const combo = message.flags?.["tristat-dx"]?.combo;
  if (!combo || combo.done) return null;
  const members = combo.members.map(live).filter(m => m.actor);
  const a = combinationAttack(members, random);
  const roller = a.firing?.actor;
  if (!roller) return null;
  const weapon = roller.items.get(a.firing.weaponId);
  const bonuses = weapon ? weaponBonuses(weapon.system, { muscleDamage: roller.system.muscleDamage, massiveDamage: roller.system.massiveDamage, raised: specialAttackBoost(roller, weapon) }) : [];
  const bonus = bonuses.reduce((t, b) => t + (Number(b.amount) || 0), 0);
  // Each member who uses Energy pays 2 per member (p. 15), plus their own Special Attack's per-use cost:
  // Uses Energy, or a per-use Energy cost / Burns Energy on it. Short, it doesn't fire.
  const bills = members.map(m => {
    const own = useCosts(m.actor, { weapon: m.actor.items.get(m.weaponId) });
    const total = (m.energyActive ? a.energyEach : 0) + own.reduce((t, c) => t + c.amount, 0);
    return { m, own, total };
  });
  const short = bills.filter(b => b.total > b.m.energyValue);
  if (short.length) {
    ui.notifications.warn(`Not enough Energy to fire: ${short.map(b => `${b.m.name} needs ${b.total}, has ${b.m.energyValue}`).join("; ")}.`);
    return null;
  }
  for (const b of bills) if (b.total) await updateActor(b.m.actor, { "system.energy.value": b.m.energyValue - b.total });
  await saveCombo(message, { ...combo, done: "fired" });
  return postCheck(roller, {
    title: "Combination Attack", subtitle: `${a.size} characters · ${roller.name}'s ACV (no skills)`, img: roller.img,
    target: Number(roller.system.acv) || 0, successText: "Hit", failText: "Miss",
    notes: () => [
      `${members.map(m => `${m.name} (${m.weaponName})`).join(" + ")}: their damages added and doubled (p. 15).`,
      `The target defends at ${a.defencePenalty}. Abilities' extra effects don't apply.`,
      ...bills.filter(b => b.total).map(b => `${b.m.name}: −${b.total} Energy (${[...(b.m.energyActive ? [`Combination Attack ${a.energyEach}`] : []), ...b.own.map(c => `${c.label} ${c.amount}`)].join(", ")}).`)
    ],
    damage: { amount: 2 * (a.sum + bonus), acv: Number(roller.system.acv) || 0, source: "combined damage", knockback: 0,
      detail: `2 × (${members.map(m => m.damage).join(" + ")}${bonus ? ` + ${bonuses.map(b => `${b.label} ${b.amount}`).join(" + ")}` : ""})`,
      kind: members.every(m => m.melee) ? "melee" : "ranged", combination: a.size }
  });
}

/** Lapse unfired attacks from an earlier round of this combat (called by the GM at a new round). */
export async function lapseCombinations(combat) {
  for (const message of game.messages ?? []) {
    const combo = message.flags?.["tristat-dx"]?.combo;
    if (!combo || combo.done || combo.combatId !== combat.id || combo.round === null || combo.round >= combat.round) continue;
    await saveCombo(message, { ...combo, done: "lapsed" });
  }
}

/** Card buttons. */
export function registerCombination() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const on = (selector, fn) => {
      for (const button of html.querySelectorAll(`.tristat.chat-card ${selector}`)) {
        button.addEventListener("click", event => { event.preventDefault(); event.stopPropagation(); fn(button); });
      }
    };
    on(".combo-join", () => {
      const actor = defendingActors()[0];
      if (!actor) return ui.notifications.warn("Select your token (or have a character assigned) to join.");
      joinCombination(message, actor);
    });
    on(".combo-fire", () => {
      const combo = message.flags?.["tristat-dx"]?.combo;
      const initiator = globalThis.fromUuidSync?.(combo?.initiatorUuid);
      if (!game.user?.isGM && !initiator?.isOwner) return ui.notifications.warn("Only the character who started it, or the GM, can fire it.");
      fireCombination(message);
    });
    on(".combo-leave", button => {
      const actor = globalThis.fromUuidSync?.(button.dataset.actorUuid);
      if (!actor?.isOwner) return ui.notifications.warn("Only that character's owner or the GM can take them out.");
      leaveCombination(game.messages.get(button.dataset.messageId), actor);
    });
  });
}
