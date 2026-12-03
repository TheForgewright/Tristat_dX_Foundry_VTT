/**
 * Special Attack effects that scale with its level (book pp. 33-35): Area Effect, Spreading, Flare,
 * Irritant, Incapacitating and Tangle. The scope is the Special Attack level (damage ÷ 20), or with the
 * GM's "Effects based on damage inflicted" setting 1 per 10 damage (p. 33); rules.scaledEffects works it out.
 *
 * A landed hit's card lists each scope. Flare, Irritant and Incapacitating get a check
 * button (selected tokens, or the hit's target); a failure sets a condition. Tangle gets an Entangle button;
 * the trap's Health goes down from a button on its card, and it frees the character at 0.
 * Conditions (token status, named with the count):
 * - Blinded (Flare): rounds; one goes at the start of each of the character's turns.
 * - Irritated (Irritant): rounds, −2 to all checks (shown, not applied); counts down the same way.
 * - Incapacitated: until removed (it wears off in several minutes, p. 35).
 * - Entangled: the trap's Health; attacks at −4, can't defend (shown, not enforced).
 */
import { postCheck, statCheckTarget, checkNotes, defendingActors } from "./rolls.mjs";
import { FLARE_SENSES } from "./config.mjs";

const STAT_LABELS = { body: "Body", mind: "Mind", soul: "Soul" };

/** Special Defence against an effect (p. 36): +3 for one slot, +6 for two (the character's picks by name). Pure. */
export function specialDefenceBonus(system, name) {
  return 3 * Math.min(2, Number(system?.specialDefences?.[String(name ?? "").trim().toLowerCase()]) || 0);
}
const sign = v => (v >= 0 ? `+${v}` : `−${-v}`);

/** The check and Entangle buttons for a landed hit's scaled effects. */
export function scaledButtons(scaled, target, attack) {
  const out = [];
  const source = attack?.name || scaled.name || "the attack";
  for (const e of scaled.effects) {
    if (e.check) out.push({ cls: "scaled-check", icon: e.key === "flare" ? "fa-solid fa-sun" : e.key === "irritant" ? "fa-solid fa-head-side-cough" : "fa-solid fa-bed",
      label: `${e.label}: ${STAT_LABELS[e.check.stat]} check ${sign(e.check.mod)}`,
      data: { kind: e.key, stat: e.check.stat, mod: e.check.mod, "actor-uuid": target?.uuid ?? "", source, ...(e.sense ? { sense: e.sense, "sense-name": e.senseName ?? "" } : {}) },
      title: `Rolls for the selected tokens you own, or ${target?.name ?? "the target"}` });
    if (e.key === "tangle" && e.hp > 0) out.push({ cls: "scaled-tangle", icon: "fa-solid fa-spider",
      label: `Entangle ${target?.name ?? "the target"} (${e.hp} Health)`,
      data: { hp: e.hp, "actor-uuid": target?.uuid ?? "", source }, title: "Only if they didn't defend successfully (p. 35)" });
  }
  return out;
}

/** Update a character, through the GM when the user doesn't own it. */
async function updateActor(actor, changes) {
  if (actor.isOwner) return actor.update(changes);
  if (!game.users?.activeGM) return ui.notifications.warn(`A GM needs to be online to change ${actor.name}.`);
  game.socket?.emit("system.tristat-dx", { type: "updateActor", uuid: actor.uuid, changes });
}

/** Who a check button is for: selected tokens the user owns, else the hit's target if the user owns it. */
function checkActors(uuid) {
  const picked = defendingActors();
  if (picked.length && (globalThis.canvas?.tokens?.controlled ?? []).length) return picked;
  const target = uuid ? globalThis.fromUuidSync?.(uuid) : null;
  return target?.isOwner ? [target] : picked;
}

/**
 * A Flare, Irritant or Incapacitating check. A failure sets the condition: Blinded or Irritated for as many
 * rounds as the roll missed by, or Incapacitated.
 */
export async function rollScaledCheck(actor, { kind, stat, mod, source = "the attack", sense = "sight", senseName = "" }) {
  const s = STAT_LABELS[stat] ? stat : "body";
  // A Sixth Sense Flare only reaches characters with that category.
  if (kind === "flare" && sense === "sixth") {
    const { attributesOf, sixthSenseCategories } = await import("./senses.mjs");
    const want = `sixth:${senseName.trim().toLowerCase()}`;
    const has = sixthSenseCategories(attributesOf(actor)).some(c => !senseName.trim() || c.key === want);
    if (!has) return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
      content: `<div class="tristat chat-card"><p>${actor.name} has no Sixth Sense${senseName ? ` for ${senseName}` : ""}: ${source} doesn't affect them.</p></div>` });
  }
  const label = { flare: "Flare", irritant: "Irritant", incapacitating: "Incapacitating" }[kind] ?? "Effect";
  // Special Defence against it (p. 36): +3 a slot.
  const resist = specialDefenceBonus(actor.system, label);
  return postCheck(actor, {
    title: `${label}: ${source}`, subtitle: `${STAT_LABELS[s]} Stat check ${sign(Number(mod) || 0)}${resist ? ` ${sign(resist)} Special Defence` : ""}`, img: actor.img,
    target: statCheckTarget(actor, s) + (Number(mod) || 0) + resist, successText: "Unaffected", failText: "Affected",
    notes: () => [...checkNotes(actor, [s]), ...(resist ? [`Includes +${resist} from Special Defence (${label}, p. 36).`] : []), ...(kind === "flare" ? ["Armour doesn't help (p. 33)."] : [])],
    land: async (roll, outcome) => {
      if (outcome.success) return null;
      const rounds = Math.max(1, outcome.margin);
      const t = actor.flags?.["tristat-dx"] ?? {};
      if (kind === "flare") {
        const rs = `${rounds} round${rounds === 1 ? "" : "s"}`;
        if (sense === "sight" || !FLARE_SENSES[sense]) {
          await updateActor(actor, { "flags.tristat-dx.blinded": (Number(t.blinded) || 0) + rounds });
          return { notes: [`${actor.name} is blinded for ${rs}.`], buttons: [], locked: true };
        }
        // Other senses: flags["tristat-dx"].senses { hearing: rounds, "sixth:magic": rounds }.
        const key = sense === "sixth" ? `sixth:${senseName.trim().toLowerCase() || "*"}` : sense;
        await updateActor(actor, { "flags.tristat-dx.senses": { ...(t.senses ?? {}), [key]: (Number(t.senses?.[key]) || 0) + rounds } });
        return { notes: [`${actor.name} is ${FLARE_SENSES[sense].verb}${sense === "sixth" && senseName ? ` (Sixth Sense: ${senseName})` : ""} for ${rs}.`], buttons: [], locked: true };
      }
      if (kind === "irritant") {
        await updateActor(actor, { "flags.tristat-dx.irritated": (Number(t.irritated) || 0) + rounds });
        return { notes: [`${actor.name} is at −2 on all checks for ${rounds} round${rounds === 1 ? "" : "s"} (not applied automatically).`], buttons: [], locked: true };
      }
      await updateActor(actor, { "flags.tristat-dx.incapacitated": { source } });
      return { notes: [`${actor.name} is incapacitated by ${source} for several minutes. Remove the status when it wears off.`], buttons: [], locked: true };
    }
  });
}

/** Trap a character in a Tangle (p. 35). */
export async function entangle(actor, { hp, source = "the attack" }) {
  const max = Math.max(0, Number(hp) || 0);
  if (!max) return;
  await updateActor(actor, { "flags.tristat-dx.tangle": { hp: max, max, source } });
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: tangleCard(actor, max, max, source)
  });
}

function tangleCard(actor, hp, max, source, note = "") {
  return `<div class="tristat chat-card tangle-card"><header class="card-header"><img src="${actor.img}" alt="" width="32" height="32"><h3>${actor.name} is entangled</h3></header>`
    + `${note ? `<p class="card-note">${note}</p>` : ""}`
    + `<p class="card-note">${source}: the trap has ${hp} of ${max} Health. Trapped: attacks at −4, can't defend or make complex gestures, can usually speak (p. 35).</p>`
    + `<p class="card-actions"><button type="button" class="tangle-damage" data-actor-uuid="${actor.uuid}"><i class="fa-solid fa-scissors"></i> Damage the trap</button></p></div>`;
}

/** Damage a Tangle's trap: asks how much; at 0 Health it's destroyed and the character is free. */
export async function damageTangle(actor) {
  const t = actor.flags?.["tristat-dx"]?.tangle;
  if (!t) return ui.notifications.warn(`${actor.name} isn't entangled.`);
  const amount = await foundry.applications.api.DialogV2.prompt({
    window: { title: `Damage the trap on ${actor.name}` },
    content: `<label>Damage <input type="number" name="amount" value="0" min="0" autofocus></label><p class="hint">The trap has ${t.hp} of ${t.max} Health. Armour doesn't apply to it.</p>`,
    ok: { label: "Apply", callback: (event, button) => Number(button.form.elements.amount.value) || 0 },
    rejectClose: false
  });
  if (!(amount > 0)) return;
  const left = Math.max(0, t.hp - amount);
  if (left <= 0) {
    await updateActor(actor, { "flags.tristat-dx.tangle": null });
    return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
      content: `<div class="tristat chat-card"><p>${amount} damage destroys the trap: ${actor.name} is free.</p></div>` });
  }
  await updateActor(actor, { "flags.tristat-dx.tangle": { ...t, hp: left } });
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: tangleCard(actor, left, t.max, t.source, `${amount} damage to the trap.`) });
}

/** Chat buttons. */
export function registerScaledListeners() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    for (const button of html.querySelectorAll(".tristat.chat-card button.scaled-check")) {
      button.addEventListener("click", async event => {
        event.preventDefault();
        event.stopPropagation();
        const actors = checkActors(button.dataset.actorUuid);
        if (!actors.length) return ui.notifications.warn("Select the token (or tokens) making the check.");
        for (const a of actors) await rollScaledCheck(a, { kind: button.dataset.kind, stat: button.dataset.stat, mod: Number(button.dataset.mod) || 0, source: button.dataset.source,
          sense: button.dataset.sense || "sight", senseName: button.dataset.senseName ?? "" });
      });
    }
    for (const button of html.querySelectorAll(".tristat.chat-card button.scaled-tangle")) {
      button.addEventListener("click", async event => {
        event.preventDefault();
        event.stopPropagation();
        const actor = globalThis.fromUuidSync?.(button.dataset.actorUuid);
        if (!actor) return ui.notifications.warn("That character no longer exists.");
        await entangle(actor, { hp: Number(button.dataset.hp) || 0, source: button.dataset.source });
        button.disabled = true;
      });
    }
    for (const button of html.querySelectorAll(".tristat.chat-card button.tangle-damage")) {
      button.addEventListener("click", async event => {
        event.preventDefault();
        event.stopPropagation();
        const actor = globalThis.fromUuidSync?.(button.dataset.actorUuid);
        if (actor) await damageTangle(actor);
      });
    }
  });
}
