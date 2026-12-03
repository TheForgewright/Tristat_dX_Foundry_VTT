/**
 * Effects that work round by round, at the start of each character's turn. Beneficial
 * effects come before detrimental ones: Regeneration heals first, then Burning and critical injuries hurt.
 *
 * - Regeneration (p. 30): its "Health regained each round" effect (5 per level), never above maximum Health.
 *   (Damage from No Healing or Incurable attacks isn't tracked separately: the GM rules on that.)
 * - Burning (p. 33): a hit that got past Armour leaves a tenth of the attack's damage (rounded down, at
 *   least 1) each round for five rounds; Armour doesn't help. Each burn is its own entry.
 * - Spines (p. 27): a character wrestling (grappling or grappled by) one with Spines takes damage equal to
 *   that character's ACV at the start of its own turn, through its protection.
 * - Timed conditions (Nullify, Mind Control): rounds left, counting down; the GM sets them from the
 *   attribute's card (its Duration in rounds to start), and can change the number.
 */
import { applicableNested } from "./rules.mjs";
import { exposedBanes } from "./defect-states.mjs";

/** A character's attributes, with the contents of containers whose contents count as theirs. */
function attributeRows(actor) {
  const items = (actor?.items ?? []).filter(i => i.type === "attribute");
  return [
    ...items.map(i => ({ name: i.name, baseName: i.system?.baseName ?? "", level: Number(i.system?.level) || 0, options: i.system?.options ?? [] })),
    ...items.filter(i => i.system?.contentsApply).flatMap(i => applicableNested(i.system.nested, i.name, i.id)
      .map(e => ({ name: e.name ?? "", baseName: e.baseName ?? "", level: Number(e.level) || 0, options: e.options ?? [] })))
  ];
}

/** Health regained each round: the "Health regained each round" effects (Regeneration: 5 per level, p. 30). Pure. */
export function regenerationPerRound(actor) {
  return Math.max(0, Number(actor?.system?.effectBonus?.regenPerRound) || 0);
}

/** The Health Regeneration can reach: maximum, short of No Healing and Incurable damage. Pure. */
export function regenerationCeiling(actor) {
  const h = actor?.system?.health ?? {};
  return Math.max(0, (Number(h.max) || 0) - (Number(h.noHealing) || 0) - (Number(h.incurable) || 0));
}

/** Scene over: a character whose Regeneration is still going heals as far as it can. The Health to set, or null. Pure. */
export function regenerationAtSceneEnd(actor) {
  if (regenerationPerRound(actor) <= 0) return null;
  const now = Number(actor?.system?.health?.value) || 0, to = regenerationCeiling(actor);
  return now < to ? to : null;
}

/** Whether the character has Spines (a Natural Weapons pick, p. 27). Pure. */
export function hasSpines(actor) {
  return attributeRows(actor).some(a => (a.options ?? []).some(o => o.group === "naturalWeapon" && o.key === "spines" && Number(o.level) > 0));
}

/** A burn from an attack's damage (before ACV): a tenth, rounded down, at least 1 (p. 33). Pure. */
export function burnAmount(damage) {
  const d = Math.max(0, Number(damage) || 0);
  return d > 0 ? Math.max(1, Math.floor(d / 10)) : 0;
}

/**
 * Health and flag changes for the start of a turn, in order: Regeneration, then Burning (p. 30, p. 33).
 * Critical injuries come after (conditions.mjs). Pure.
 * @returns {{health:number, flags:object, notes:string[]}}
 */
export function ongoingAtTurnStart(actor, health) {
  const sys = actor.system ?? {};
  // Regeneration stops short of No Healing and Incurable damage.
  const max = regenerationCeiling(actor);
  const notes = [], flags = {};
  let h = health;
  const regen = regenerationPerRound(actor);
  if (regen > 0 && h < max) {
    const to = Math.min(max, h + regen);
    notes.push(`regenerates ${to - h} Health (${h} → ${to})`);
    h = to;
  }
  const burns = actor.flags?.["tristat-dx"]?.burning ?? [];
  if (burns.length) {
    const total = burns.reduce((t, b) => t + (Number(b.amount) || 0), 0);
    h -= total;
    notes.push(`burns for ${total} (${burns.map(b => `${b.source}: ${b.amount}`).join(", ")}; Armour doesn't help)`);
    const left = burns.map(b => ({ ...b, rounds: (Number(b.rounds) || 0) - 1 })).filter(b => b.rounds > 0);
    flags.burning = left.length ? left : null;
    for (const b of burns) if (b.rounds <= 1) notes.push(`${b.source} stops burning`);
  }
  // Bane (p. 51): each one the character is exposed to, straight off Health.
  for (const b of exposedBanes(actor.items)) {
    if (b.damage <= 0) continue;
    h -= b.damage;
    notes.push(`takes ${b.damage} from ${b.name} (${{ touch: "touching it", near: "near it", ingested: "ingested" }[b.contact] ?? "touching it"}${b.tags.length ? `; ${b.tags.join(", ")}` : ""}; nothing protects against it)`);
  }
  const timed = actor.flags?.["tristat-dx"]?.timed ?? [];
  if (timed.length) {
    const left = timed.map(t => ({ ...t, rounds: (Number(t.rounds) || 0) - 1 }));
    for (const t of left) if (t.rounds <= 0) notes.push(`is no longer ${t.name}`);
    const keep = left.filter(t => t.rounds > 0);
    flags.timed = keep.length ? keep : null;
  }
  return { health: h, flags, notes };
}

/** Spines (p. 27): the start of this character's turn: damage from each wrestling partner with Spines. */
export async function spinesAtTurnStart(actor) {
  const { grappleOf, heldBy } = await import("./grapple.mjs");
  const holder = grappleOf(actor)?.byUuid ? globalThis.fromUuidSync?.(grappleOf(actor).byUuid) : null;
  const partners = [...new Set([holder, ...heldBy(actor)].filter(Boolean))].filter(hasSpines);
  if (!partners.length) return;
  const { applyHit } = await import("./rolls.mjs");
  for (const p of partners) {
    const acv = Number(p.system?.acv) || 0;
    if (acv > 0) await applyHit(acv, { actorUuid: actor.uuid, source: `Wrestling ${p.name}'s Spines: ${acv} damage (its ACV, p. 27).` });
  }
}

/** Duration PMV text → rounds (5 seconds a round by default); null when it isn't a short duration. */
export function durationRounds(text, secondsPerRound = 5) {
  const t = String(text ?? "").toLowerCase();
  const m = t.match(/^(\d+)\s*(round|min|hr|day)/);
  if (!m) return null;
  const n = Number(m[1]);
  const seconds = { round: null, min: 60, hr: 3600, day: 86400 }[m[2]];
  return seconds === null ? n : Math.max(1, Math.round((n * seconds) / Math.max(1, secondsPerRound)));
}

/** Put a timed condition on a character (GM through the socket when the clicker doesn't own it). */
export async function applyTimed(actor, { name, rounds, source }) {
  const list = [...(actor.flags?.["tristat-dx"]?.timed ?? []), { id: foundry.utils.randomID(), name, rounds: Math.max(1, Number(rounds) || 1), source: source ?? "" }];
  if (actor.isOwner) await actor.update({ "flags.tristat-dx.timed": list });
  else if (game.users?.activeGM) game.socket?.emit("system.tristat-dx", { type: "updateActor", uuid: actor.uuid, changes: { "flags.tristat-dx.timed": list } });
  else return ui.notifications.warn(`A GM needs to be online to change ${actor.name}.`);
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<div class="tristat chat-card"><p>${actor.name} is ${name} for ${Math.max(1, Number(rounds) || 1)} round${Number(rounds) === 1 ? "" : "s"}${source ? ` (${source})` : ""}. It counts down at the start of their turn.</p></div>` });
}

/** The card button: confirm the rounds, then apply. */
export function registerOngoing() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    for (const b of html.querySelectorAll(".tristat.chat-card button.apply-timed")) {
      b.addEventListener("click", async ev => {
        ev.preventDefault(); ev.stopPropagation();
        const actor = globalThis.fromUuidSync?.(b.dataset.actorUuid);
        if (!actor) return ui.notifications.warn("That character no longer exists.");
        const rounds = await foundry.applications.api.DialogV2.prompt({
          window: { title: `${b.dataset.name}: ${actor.name}` },
          content: `<label>Rounds <input type="number" name="rounds" value="${Number(b.dataset.rounds) || 1}" min="1" autofocus></label><p class="hint">Counts down at the start of ${actor.name}'s turn.</p>`,
          ok: { label: "Apply", callback: (e, button) => Number(button.form.elements.rounds.value) || 1 }, rejectClose: false
        });
        if (rounds) await applyTimed(actor, { name: b.dataset.name, rounds, source: b.dataset.source });
      });
    }
  });
}
