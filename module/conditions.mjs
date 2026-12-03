/**
 * Combat conditions that count up and reset (book pp. 19, 67, 70). The numbers live on the
 * character (and on its Force Field attributes); a token status icon follows each one, named
 * with its count, e.g. "Defences this round (2)".
 *
 * Resets, run on the active GM's client only so nothing happens twice:
 * - top of each round: defences made this round go back to 0 (p. 67);
 * - start of a character's turn: one stun round goes (p. 70); each untreated critical injury
 *   costs 1 Health (p. 70, when the GM uses the rule); a Force Field that's down regains a level (p. 19).
 */
import { buffTurnStart } from "./buffs.mjs";
import { mechaFieldRegain } from "./mecha.mjs";
import { attributeHandles, updateAttributes } from "./attribute-access.mjs";
import { lastingAtTurnStart } from "./use-effects.mjs";
import { TRISTAT_STATUSES } from "./config.mjs";
import { isForceField, forceFieldState, healthCondition, hasFeature, buffItems, buffInfo, exhaustion } from "./rules.mjs";
import { grappleOf, heldBy, grappleStatusNames } from "./grapple.mjs";
import { ongoingAtTurnStart, spinesAtTurnStart } from "./ongoing.mjs";
import { FLARE_SENSES } from "./config.mjs";
import { blockedSenses, blockLabel } from "./sensory-block.mjs";
import { senseLostLabel } from "./senses.mjs";
export { senseLostLabel };


/** Foundry's core stunned status. */
export const STUN_STATUS = "stun";

/** Add the Tri-Stat conditions to the token status list. */
export function registerStatuses() {
  for (const s of Object.values(TRISTAT_STATUSES)) {
    const existing = CONFIG.statusEffects.find(e => e.id === s.id);
    // Foundry's Dead status reads "Mortally wounded" in this system.
    if (existing) { if (s.id === "dead") existing.name = s.name; continue; }
    const { core, ...rest } = s;
    CONFIG.statusEffects.push(rest);
  }
}

/** Mortally wounded: above any initiative a character can roll, below the round-start placeholder (1000). */
export const MORTAL_INITIATIVE = 999;

/** Statuses the system sets and clears by itself, but which a GM may also set by hand (Foundry's own). */
const SHARED = new Set(Object.values(TRISTAT_STATUSES).filter(s => s.core).map(s => s.id));

/** The counts each status follows. */
export function conditionCounts(actor) {
  const sys = actor.system ?? {};
  const fields = attributeHandles(actor).filter(i => isForceField(i.name, i.system));   // in containers too
  return {
    [STUN_STATUS]: Number(sys.stunned) || 0,
    [TRISTAT_STATUSES.defences.id]: Number(sys.defencesTaken) || 0,
    [TRISTAT_STATUSES.critical.id]: sys.rules?.critical ? (Number(sys.criticalInjuries?.untreated) || 0) + (Number(sys.criticalInjuries?.treated) || 0) : 0,
    [TRISTAT_STATUSES.forceField.id]: fields.reduce((sum, i) => sum + forceFieldState(i.system.level, i.system.forceField, i.system.options).lost, 0),
    [TRISTAT_STATUSES.prepared.id]: actor.flags?.["tristat-dx"]?.prepared ? 1 : 0,
    [TRISTAT_STATUSES.grabbed.id]: grappleOf(actor) && !grappleOf(actor).pinned ? 1 : 0,
    [TRISTAT_STATUSES.pinned.id]: grappleOf(actor)?.pinned ? 1 : 0,
    [TRISTAT_STATUSES.grabbing.id]: heldBy(actor).length,
    [TRISTAT_STATUSES.preparing.id]: (actor.flags?.["tristat-dx"]?.preparing ?? []).length,
    [TRISTAT_STATUSES.delayed.id]: actor.flags?.["tristat-dx"]?.delayed ? 1 : 0,
    [TRISTAT_STATUSES.mindCombat.id]: (actor.flags?.["tristat-dx"]?.mindContacts ?? []).length,
    [TRISTAT_STATUSES.blinded.id]: Number(actor.flags?.["tristat-dx"]?.blinded) || 0,
    [TRISTAT_STATUSES.senses.id]: Object.values(actor.flags?.["tristat-dx"]?.senses ?? {}).filter(v => Number(v) > 0).length,
    [TRISTAT_STATUSES.sensesBlocked.id]: Object.keys(blockedSenses(actor)).length,
    [TRISTAT_STATUSES.irritated.id]: Number(actor.flags?.["tristat-dx"]?.irritated) || 0,
    [TRISTAT_STATUSES.incapacitated.id]: actor.flags?.["tristat-dx"]?.incapacitated ? 1 : 0,
    // Unconscious from a severe wound (p. 69) or from exhaustion at 0 Energy (p. 57); either keeps it on.
    [TRISTAT_STATUSES.unconscious.id]: healthCondition(sys.health ?? {})?.key === "unconscious" || exhaustion(sys.energy) ? 1 : 0,
    [TRISTAT_STATUSES.mortal.id]: healthCondition(sys.health ?? {})?.key === "mortal" ? 1 : 0,
    [TRISTAT_STATUSES.burning.id]: (actor.flags?.["tristat-dx"]?.burning ?? []).length,
    [TRISTAT_STATUSES.timed.id]: (actor.flags?.["tristat-dx"]?.timed ?? []).length,
    [TRISTAT_STATUSES.triggered.id]: (actor.items ?? []).filter(i => i?.type === "attribute" && i.system?.nesting === "buff" && i.flags?.["tristat-dx"]?.buff?.kind === "triggered").length,
    [TRISTAT_STATUSES.bane.id]: (actor.items ?? []).filter(i => i?.type === "defect" && hasFeature(i.system, "bane") && i.system?.exposed).length,
    [TRISTAT_STATUSES.linked.id]: buffItems(actor).filter(b => buffInfo(b).link?.id).length,
    [TRISTAT_STATUSES.entangled.id]: actor.flags?.["tristat-dx"]?.tangle ? Math.max(1, Number(actor.flags["tristat-dx"].tangle.hp) || 0) : 0
  };
}

/** Show each status while its count is above 0 (named with the count), remove it at 0. */
export async function syncStatuses(actor) {
  if (!actor?.toggleStatusEffect) return;
  const names = Object.fromEntries(Object.values(TRISTAT_STATUSES).map(s => [s.id, s.name]));
  const prepared = actor.flags?.["tristat-dx"]?.prepared;
  for (const [id, count] of Object.entries(conditionCounts(actor))) {
    const on = count > 0;
    // Foundry's Unconscious / Dead: added when Health calls for it, and only cleared again if the system
    // added it (a GM's own Dead on a defeated mook stays).
    if (SHARED.has(id)) {
      const mine = actor.effects?.find(e => e.statuses?.has(id) && e.flags?.["tristat-dx"]?.auto);
      if (on && !actor.statuses?.has(id)) {
        const effect = await actor.toggleStatusEffect(id, { active: true });
        if (effect?.update) await effect.update({ "flags.tristat-dx.auto": true });
      } else if (!on && mine) await mine.delete();
      continue;
    }
    if (!!actor.statuses?.has(id) !== on) await actor.toggleStatusEffect(id, { active: on });
    if (on && names[id]) {
      const effect = actor.effects?.find(e => e.statuses?.has(id));
      const grappleNames = grappleStatusNames(actor);
      const preparing = (actor.flags?.["tristat-dx"]?.preparing ?? []).map(p => `${p.name} (${p.long || `${p.count} action${p.count === 1 ? "" : "s"} left`})`).join(", ");
      const t = actor.flags?.["tristat-dx"] ?? {};
      const effectName = { [TRISTAT_STATUSES.incapacitated.id]: `Incapacitated${t.incapacitated?.source ? ` by ${t.incapacitated.source}` : ""}`,
        [TRISTAT_STATUSES.entangled.id]: `Entangled (trap ${t.tangle?.hp ?? 0} Health; attacks −4, can't defend)`,
        [TRISTAT_STATUSES.senses.id]: Object.entries(t.senses ?? {}).filter(([, v]) => Number(v) > 0).map(([k, v]) => `${senseLostLabel(k)} (${v})`).join(", "),
        [TRISTAT_STATUSES.sensesBlocked.id]: `Senses blocked: ${Object.entries(blockedSenses(actor)).map(([k, v]) => `${blockLabel(k)} ${v}`).join(", ")}`,
        [TRISTAT_STATUSES.burning.id]: `Burning: ${(t.burning ?? []).map(b => `${b.amount} for ${b.rounds} more round${b.rounds === 1 ? "" : "s"}`).join(", ")}`,
        [TRISTAT_STATUSES.timed.id]: (t.timed ?? []).map(x => `${x.name[0].toUpperCase()}${x.name.slice(1)} (${x.rounds})`).join(", "),
        [TRISTAT_STATUSES.linked.id]: `Linked to ${buffItems(actor).map(b => buffInfo(b).link?.partnerName).filter(Boolean).join(", ")}` }[id];
      const name = effectName ?? grappleNames[id] ?? (id === TRISTAT_STATUSES.preparing.id ? `Preparing: ${preparing}` : id === TRISTAT_STATUSES.delayed.id ? "Delaying" : id === TRISTAT_STATUSES.mindCombat.id ? `In mind combat ${(actor.flags?.["tristat-dx"]?.mindContacts ?? []).map(c => `${c.id} (${c.otherName})`).join(", ")}` : id === TRISTAT_STATUSES.prepared.id ? `${names[id]}: ${prepared?.name ?? ""}${prepared?.targetName ? ` at ${prepared.targetName} (rolls ${prepared.rollTarget}; ${prepared.resist ? "they resist" : `their ${prepared.kind === "melee" ? "melee" : "ranged"} defence`})` : ""}` : `${names[id]} (${count})`);
      if (effect && effect.name !== name) await effect.update({ name });
    }
  }
}

/** Add stun rounds (they add up, p. 70) and show the status. */
export async function addStun(actor, rounds) {
  const total = (Number(actor.system.stunned) || 0) + Math.max(0, Number(rounds) || 0);
  await actor.update({ "system.stunned": total });
  await syncStatuses(actor);
}

/** Count one more defence this round (only in a running combat, where it resets each round). */
export async function countDefence(actor) {
  await actor.update({ "system.defencesTaken": (Number(actor.system.defencesTaken) || 0) + 1 });
  await syncStatuses(actor);
}

/** One more untreated critical injury (p. 70). */
export async function addCriticalInjury(actor) {
  const ci = actor.system.criticalInjuries ?? {};
  await actor.update({ "system.criticalInjuries.untreated": (Number(ci.untreated) || 0) + 1 });
  await syncStatuses(actor);
}

/**
 * What changes when a character's turn starts. Pure.
 * @param {{system:object, items?:object[]}} actor
 * @returns {{actor:Object<string,*>, items:{_id:string, [k:string]:*}[], notes:string[]}}
 */
export function turnStartChanges(actor) {
  const sys = actor.system ?? {};
  const out = { actor: {}, items: [], notes: [], clearPrepared: false };
  if ((Number(sys.stunned) || 0) > 0) out.actor["system.stunned"] = sys.stunned - 1;
  // Other senses a Flare overloaded: each counts down the same way.
  const senses = actor.flags?.["tristat-dx"]?.senses ?? {};
  if (Object.keys(senses).length) {
    const left = {};
    for (const [k, v] of Object.entries(senses)) {
      const n = (Number(v) || 0) - 1;
      if (n > 0) left[k] = n;
      else if (Number(v) > 0) out.notes.push(`gets ${k.startsWith("sixth:") ? `Sixth Sense${k.slice(6) && k.slice(6) !== "*" ? ` (${k.slice(6)})` : ""}` : (FLARE_SENSES[k]?.label ?? k).toLowerCase()} back`);
    }
    out.actor["flags.tristat-dx.senses"] = Object.keys(left).length ? left : null;
  }
  // Blinded (Flare, p. 33) and Irritated (Irritant, p. 34) last a number of rounds.
  for (const k of ["blinded", "irritated"]) {
    const left = Number(actor.flags?.["tristat-dx"]?.[k]) || 0;
    if (left > 0) {
      out.actor[`flags.tristat-dx.${k}`] = left - 1;
      if (left === 1) out.notes.push(k === "blinded" ? "can see again" : "is no longer irritated");
    }
  }
  // A prepared (held) attack not used by now lapses.
  if (actor.flags?.["tristat-dx"]?.prepared) {
    out.clearPrepared = true;
    out.notes.push(`no longer holds ${actor.flags["tristat-dx"].prepared.name}`);
  }
  // Beneficial before detrimental: Regeneration, then Burning, then critical injuries.
  const start = Number(sys.health?.value) || 0;
  const ongoing = ongoingAtTurnStart(actor, start);
  let health = ongoing.health;
  out.notes.push(...ongoing.notes);
  for (const [k, v] of Object.entries(ongoing.flags)) out.actor[`flags.tristat-dx.${k}`] = v;
  const bleeding = sys.rules?.critical ? Number(sys.criticalInjuries?.untreated) || 0 : 0;
  if (bleeding > 0) {
    health -= bleeding;
    out.notes.push(`loses ${bleeding} Health to ${bleeding === 1 ? "a critical injury" : `${bleeding} critical injuries`}`);
  }
  if (health !== start) out.actor["system.health.value"] = health;
  // "Lasts N rounds" restrictions: count down; at 0 the attribute switches off.
  const lasting = lastingAtTurnStart(actor);
  Object.assign(out.actor, lasting.actor);
  out.items.push(...lasting.items);
  out.notes.push(...lasting.notes);
  // Buffs that last some rounds count down at the start of the turn.
  // A mecha its pilot drives: its Force Fields that are down regain a level on the pilot's turn.
  for (const u of mechaFieldRegain(actor, actor.system?.drivenVehicle)) { const { note, ...upd } = u; out.items.push(upd); out.notes.push(note); }
  const buffs = buffTurnStart(actor);
  if (buffs.updates.length || buffs.ends.length || Object.keys(buffs.waiting).length || buffs.due.length) out.buffs = buffs;
  out.notes.push(...buffs.notes);
  for (const item of attributeHandles(actor)) {   // in containers too
    if (!isForceField(item.name, item.system)) continue;
    const f = forceFieldState(item.system.level, item.system.forceField, item.system.options);
    // Down (switched off or knocked to 0): regains one level; stays down until switched back on.
    if (!f.up && f.lost > 0) {
      out.items.push({ _id: item.id, "system.forceField.lost": f.lost - 1, "system.forceField.up": false });
      out.notes.push(`${item.name} regains a level (${f.current + 1} of ${f.max})`);
    }
  }
  return out;
}

/**
 * Which combat update starts a new turn, and whose. Pure.
 * @returns {{actor:object, newRound:boolean}|null}
 */
export function turnStarted(combat, changes, options = {}) {
  if (!combat?.started || options.turnEvents === false) return null;
  if (!("turn" in (changes ?? {}) || "round" in (changes ?? {}))) return null;
  if (options.direction !== undefined && options.direction < 0) return null;
  const actor = combat.combatant?.actor;
  return actor ? { actor, newRound: "round" in changes } : null;
}

/** Most rounds Scene over runs for one character. */
export const SCENE_ROUND_LIMIT = 100;

/**
 * How many rounds the character's round-by-round effects still have to run: buffs and waiting stages that last
 * some rounds, burns, timed conditions, Blinded, Irritated, overloaded senses, Stunned and "lasts N rounds"
 * restrictions. 0 when nothing counts down. Pure.
 */
export function roundsLeftOn(actor) {
  const f = actor?.flags?.["tristat-dx"] ?? {}, n = v => Math.max(0, Number(v) || 0);
  const counts = [
    ...buffItems(actor).map(b => buffInfo(b)).filter(i => i.duration?.kind === "rounds").map(i => n(i.roundsLeft ?? i.duration.rounds) || 1),
    ...Object.values(f.pendingStages ?? {}).map(p => n(p?.roundsLeft)),
    ...(f.burning ?? []).map(b => n(b.rounds)), ...(f.timed ?? []).map(t => n(t.rounds)),
    n(f.blinded), n(f.irritated), ...Object.values(f.senses ?? {}).map(n), n(actor?.system?.stunned),
    ...Object.values(f.lasting ?? {}).map(l => n(l?.rounds))
  ];
  return Math.min(SCENE_ROUND_LIMIT, Math.max(0, ...counts));
}

/**
 * Notes from rounds run in a row, shortened for one line: Health changes round by round (Regeneration, burns,
 * Bane, critical injuries) become one "Health a → b"; repeated notes appear once. Pure.
 */
export function roundsSummary(notes, healthBefore, healthAfter) {
  const perRound = /^(regenerates|burns for|takes \d|loses \d)/;
  const out = [...new Set(notes.filter(t => !perRound.test(t)))];
  if (healthBefore !== healthAfter) out.unshift(`Health ${healthBefore} → ${healthAfter}`);
  return out;
}

/** A character's turn starts (GM): stun counts down, a readied defence lapses, a down Force Field regains a level.
 *  `quiet`: no chat card, the notes are returned. `spines: false` leaves out wrestling a spiny character. */
export async function runTurnStart(actor, { quiet = false, spines = true } = {}) {
  if (!actor) return [];
  const next = turnStartChanges(actor);
  if (Object.keys(next.actor).length) await actor.update(next.actor);
  if (next.items.length) await updateAttributes(actor, next.items);
  if (next.clearPrepared) await actor.unsetFlag("tristat-dx", "prepared");
  if (next.buffs?.updates.length) await actor.updateEmbeddedDocuments("Item", next.buffs.updates);
  if (next.buffs?.ends.length) await actor.deleteEmbeddedDocuments("Item", next.buffs.ends, { tristatStagesRun: true });
  if (next.buffs && Object.keys(next.buffs.waiting).length) await actor.update(next.buffs.waiting);
  if (next.buffs?.due.length) { const { runPending } = await import("./buffs.mjs"); for (const id of next.buffs.due) await runPending(actor, id); }
  // Spines (p. 27): wrestling a spiny character hurts at the start of your turn, after the effects above.
  if (spines) await spinesAtTurnStart(actor);
  if (next.notes.length && !quiet) {
    await ChatMessage.implementation.create({
      speaker: ChatMessage.implementation.getSpeaker({ actor }),
      content: `<p>${actor.name} ${next.notes.join("; ")}.</p>`,
      whisper: game.users.filter(u => u.isGM).map(u => u.id)
    });
  }
  await syncStatuses(actor);
  return next.notes;
}

/**
 * Rounds pass for a character outside combat: each runs what the start of their turn would (Regeneration, burns,
 * buffs counting down…), and the defences taken reset. Wrestling Spines is left out. Short notes for one line.
 */
export async function passRounds(actor, rounds = 1) {
  const before = Number(actor.system?.health?.value) || 0, notes = [];
  for (let i = 0; i < rounds; i++) {
    if ((Number(actor.system?.defencesTaken) || 0) > 0) await actor.update({ "system.defencesTaken": 0 });
    notes.push(...await runTurnStart(actor, { quiet: true, spines: false }));
  }
  return roundsSummary(notes, before, Number(actor.system?.health?.value) || 0);
}

/** Hooks: resets on round and turn start, and keep the icons in step with the numbers. */
export function registerConditionHooks() {
  Hooks.on("updateCombat", async (combat, changes, options) => {
    if (!game.users.activeGM?.isSelf) return;
    const t = turnStarted(combat, changes, options);
    // A new round starts on the round-start placeholder (no actor), so round resets don't wait for an actor's turn.
    const newRound = !!combat?.started && "round" in (changes ?? {}) && options.turnEvents !== false && !(options.direction < 0);
    if (newRound) {
      // A Combination Attack not fired by now lapses.
      const { lapseCombinations } = await import("./combination.mjs");
      await lapseCombinations(combat);
      for (const c of combat.combatants) {
        if (c.actor && (Number(c.actor.system?.defencesTaken) || 0) > 0) {
          await c.actor.update({ "system.defencesTaken": 0 });
          await syncStatuses(c.actor);
        }
      }
    }
    // A round starts on the round-start placeholder (round-start.mjs), which starts the first character's turn
    // itself when nobody is asked; so a round change never starts a character's turn here.
    if (!t || newRound) return;
    await runTurnStart(t.actor);
  });
  // Mortally wounded: the active GM moves the character to the top of the tracker, just under
  // the round-start placeholder, so healed this round they don't act again until they roll at the next round
  // start. Not with initiative once per combat: their initiative stays where it is.
  Hooks.on("updateActor", async (actor, changes) => {
    if (!game.users.activeGM?.isSelf || changes.system?.health === undefined) return;
    if (healthCondition(actor.system?.health ?? {})?.key !== "mortal") return;
    let once = false;
    try { once = game.settings.get("tristat-dx", "initiativeOncePerCombat") === true; } catch { once = false; }
    if (once) return;
    for (const combat of game.combats ?? []) {
      if (!combat.started) continue;
      const moves = (combat.combatants ?? []).filter(c => c.actor === actor || c.actorId === actor.id && !actor.isToken)
        .filter(c => c.initiative !== MORTAL_INITIATIVE).map(c => ({ _id: c.id, initiative: MORTAL_INITIATIVE }));
      if (moves.length) await combat.updateEmbeddedDocuments("Combatant", moves);
    }
  });
  // Numbers edited on the sheet: the user who changed them updates the icons.
  Hooks.on("updateActor", (actor, changes, options, userId) => {
    if (userId !== game.user.id) return;
    const s = changes.system ?? {};
    if (s.stunned !== undefined || s.defencesTaken !== undefined || s.criticalInjuries !== undefined || s.health !== undefined || s.energy !== undefined || changes.flags?.["tristat-dx"]?.mindContacts !== undefined) syncStatuses(actor);
  });
  // A Special Attack condition removed from the token (HUD): forget it, so it isn't put back.
  const flagOf = { [TRISTAT_STATUSES.senses.id]: "senses", [TRISTAT_STATUSES.blinded.id]: "blinded", [TRISTAT_STATUSES.irritated.id]: "irritated", [TRISTAT_STATUSES.burning.id]: "burning", [TRISTAT_STATUSES.timed.id]: "timed",
    [TRISTAT_STATUSES.incapacitated.id]: "incapacitated", [TRISTAT_STATUSES.entangled.id]: "tangle" };
  Hooks.on("deleteActiveEffect", async (effect, options, userId) => {
    if (userId !== game.user.id) return;
    const actor = effect.parent;
    if (!actor?.flags?.["tristat-dx"]) return;
    for (const id of effect.statuses ?? []) {
      const k = flagOf[id];
      if (k && actor.flags["tristat-dx"][k]) await actor.update({ [`flags.tristat-dx.${k}`]: null });
    }
  });
  Hooks.on("updateItem", (item, changes, options, userId) => {
    if (userId !== game.user.id || !item.parent || (changes.system?.forceField === undefined && changes.system?.exposed === undefined)) return;
    syncStatuses(item.parent);
  });
  // A triggered defect's condition starting or ending.
  for (const hook of ["createItem", "deleteItem"]) Hooks.on(hook, (item, options, userId) => {
    if (userId !== game.user.id || !item.parent || item.flags?.["tristat-dx"]?.buff?.kind !== "triggered") return;
    syncStatuses(item.parent);
  });
}
