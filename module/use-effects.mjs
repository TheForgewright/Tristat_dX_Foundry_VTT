/**
 * Restriction effects: what using an attribute costs or needs, as effects on its Effects tab
 * (formulas, like any effect). They inform rather than enforce, apart from taking the Health.
 *
 * - "Using it costs Health (per use)": taken straight off Health (no Armour) when the attribute is used (Use,
 *   an attack with it, Heal) and when it's switched on (active this round, or a Force Field up).
 * - "Lasts this many rounds once switched on or used": the count starts then (`flags.tristat-dx.lasting`) and goes
 *   down at the start of the character's turns; at 0 an attribute with a switch is switched off, and a card says so.
 * - "Needs a Stat check when used": a Stat check card on use, on the attribute's Stat (asked when it has none
 *   or a variable one), with the effect's amount as the modifier. A failure is the GM's call.
 * - "Initiative penalty in a round it's used": a "Using X this round" box in the round-start window takes it
 *   off that round's initiative roll; used without the box, the card says the GM adjusts the tracker.
 */
import { attributeHandles } from "./attribute-access.mjs";
import { ownEffectTotal, hasEffect, raisedSystem } from "./rules.mjs";
import { linkedDefects, unreliableCheck, failedBy, firingBacklash, backlashThreshold, backlashText } from "./linked-defects.mjs";

export const RESTRICTION_TARGETS = ["useHealthCost", "durationRounds", "useCheck", "useInitiative"];
const STAT_LABEL = { body: "Body", mind: "Mind", soul: "Soul" };
const PAIRS = { bodyMind: ["body", "mind"], bodySoul: ["body", "soul"], mindSoul: ["mind", "soul"] };

/** Whether an attribute has any restriction effect. Pure. */
export function hasRestrictions(attr) {
  return RESTRICTION_TARGETS.some(t => hasEffect(attr, t));
}

/** An attribute's restriction values, with the character's formula context. Pure. */
export function restrictionsOf(attr, ctx = {}) {
  const v = t => ownEffectTotal(attr, t, ctx);
  return {
    healthCost: hasEffect(attr, "useHealthCost") ? Math.max(0, Math.ceil(v("useHealthCost"))) : 0,
    duration: hasEffect(attr, "durationRounds") ? Math.max(0, Math.trunc(v("durationRounds"))) : 0,
    check: hasEffect(attr, "useCheck") ? { mod: Math.trunc(v("useCheck")) } : null,
    initiative: hasEffect(attr, "useInitiative") ? Math.abs(Math.trunc(v("useInitiative"))) : 0
  };
}

/** The Stats a use check is on: the attribute's Stat, both of a pair (averaged), or null to ask. Pure. */
export function checkStats(attr) {
  const s = (attr?.system ?? attr)?.stat;
  if (STAT_LABEL[s]) return [s];
  return PAIRS[s] ?? null;
}

/** The check's target for these Stats (a pair averages, rounded down like ACV) plus the modifier. Pure. */
export function useCheckTarget(actor, stats, mod = 0) {
  const t = s => (Number(actor.system?.totals?.[s]) || 0) + (Number(actor.system?.checkMods?.[s]) || 0);
  const base = stats.length > 1 ? Math.floor(stats.reduce((a, s) => a + t(s), 0) / stats.length) : t(stats[0]);
  return base + (Number(mod) || 0);
}

/** Start (or restart) a "lasts N rounds" count. */
async function startLasting(actor, key, name, rounds) {
  await actor.update({ [`flags.tristat-dx.lasting.${key}`]: { name, rounds } });
}

/** Take a Health cost (shared through a link, link.mjs); returns the card line. */
async function payHealth(actor, name, cost) {
  const { takeHealth } = await import("./link.mjs");
  return takeHealth(actor, name, cost);
}

/**
 * Notes and a button for a use check that fails badly enough to set off Backlash (p. 51). Pure.
 * @returns {{notes:function, buttons:function}}
 */
export function backlashHooks(actor, backlash, target) {
  const fired = (roll, outcome) => firingBacklash(backlash, failedBy(roll, target + (Number(actor?.system?.wound?.penalty) || 0), outcome));
  return {
    notes: (roll, outcome) => fired(roll, outcome).map(d => `Backlash (${d.name}, fails by ${backlashThreshold(d.system?.points)} or more): ${backlashText(d.system)}.`),
    buttons: (roll, outcome) => fired(roll, outcome).map(d => ({ cls: "backlash-apply", icon: "fa-solid fa-bolt", label: `Apply ${d.name}`,
      title: `Applies to ${actor.name}: ${backlashText(d.system)}`, data: { "actor-uuid": actor.uuid, "defect-id": d.id } }))
  };
}

/**
 * Unreliable Power (p. 56): the check before the attribute works, on its Stat (Soul when it has none). With an attack
 * waiting on it, a failure holds the attack: the card offers to roll it anyway (`attack-anyway`, its spec in the
 * card's flags). Returns whether it failed.
 */
async function postUnreliableCheck(actor, attr, defect, backlash, attack = null) {
  const stats = checkStats(attr) ?? ["soul"];
  const u = unreliableCheck(defect.system?.points);
  const target = useCheckTarget(actor, stats, u.mod);
  const { postCheck } = await import("./rolls.mjs");
  const bl = backlashHooks(actor, backlash, target);
  let failed = false;
  await postCheck(actor, {
    title: attr.name, subtitle: `${defect.name}: ${stats.map(s => STAT_LABEL[s]).join(" / ")} check (${u.mod}) for it to work`,
    img: attr.img ?? actor.img, target, successText: "It works",
    failText: `It doesn't work: try again next round (out of combat, after ${u.wait})`,
    notes: (roll, outcome) => [...bl.notes(roll, outcome), ...(attack && !outcome.success ? [`The attack wasn't rolled${attack.notes?.length ? ` (${attack.notes.join(" ")})` : ""}.`] : [])],
    buttons: (roll, outcome) => [...bl.buttons(roll, outcome), ...(attack && !outcome.success ? [{ cls: "attack-anyway", icon: "fa-solid fa-crosshairs",
      label: "Roll the attack anyway", title: "The GM allows it: rolls the attack, without paying for it again", data: { "actor-uuid": actor.uuid } }] : [])],
    land: async (roll, outcome) => { failed = !outcome.success; return null; },
    ...(attack ? { flags: { attackAnyway: attack } } : {})
  });
  return failed;
}

/** Post the use check (asks for the Stat when the attribute has none). */
async function postUseCheck(actor, attr, mod, backlash = []) {
  let stats = checkStats(attr);
  if (!stats) {
    const pick = await foundry.applications.api.DialogV2.wait({
      window: { title: `${attr.name}: Stat check` }, content: `<p>${attr.name} needs a Stat check when used. Which Stat?</p>`,
      buttons: Object.entries(STAT_LABEL).map(([k, l]) => ({ action: k, label: l })), rejectClose: false
    });
    if (!pick) return;
    stats = [pick];
  }
  const { postCheck } = await import("./rolls.mjs");
  const target = useCheckTarget(actor, stats, mod);
  return postCheck(actor, {
    title: attr.name, subtitle: `Restriction: ${stats.map(s => STAT_LABEL[s]).join(" / ")} check to use it${mod ? ` (${mod > 0 ? "+" : ""}${mod})` : ""}`,
    img: attr.img ?? actor.img, target, successText: "Works", failText: "Fails (GM's call)", ...backlashHooks(actor, backlash, target)
  });
}

/**
 * The checks to use an attribute: any Unreliable Power and its "needs a Stat check" restriction, each with Backlash.
 * Returns whether an Unreliable Power check failed.
 */
async function useChecks(actor, attr, check, attack = null) {
  const items = actor.items ?? [];
  const backlash = linkedDefects(items, attr.id, "backlash");
  let failed = false;
  for (const d of linkedDefects(items, attr.id, "unreliablePower")) if (await postUnreliableCheck(actor, attr, d, backlash, failed ? null : attack)) failed = true;
  if (check) await postUseCheck(actor, attr, check.mod, backlash);
  return failed;
}

/**
 * Homebrew (setting "backlashEachRound"): a fresh use check for each linked attribute that's on, rolled once the
 * round-start windows are in; a failure bad enough sets its Backlash off, applied straight away. The check is
 * Unreliable Power's when it has one, else its "needs a Stat check" restriction's, else its Stat with no modifier.
 */
export async function roundBacklash(actor) {
  const { backlashWhileOn, applyBacklashTo } = await import("./linked-defects.mjs");
  const { postCheck } = await import("./rolls.mjs");
  for (const { handle, backlash } of backlashWhileOn(actor.items, attributeHandles(actor))) {
    const stats = checkStats(handle) ?? ["soul"];
    const unreliable = linkedDefects(actor.items, handle.id, "unreliablePower")[0];
    const mod = unreliable ? unreliableCheck(unreliable.system?.points).mod
      : (restrictionsOf(handle, actor.system?.formulaContext).check?.mod ?? 0);
    const target = useCheckTarget(actor, stats, mod);
    const wound = Number(actor.system?.wound?.penalty) || 0;
    await postCheck(actor, {
      title: handle.name, subtitle: `Still on: ${stats.map(s => STAT_LABEL[s]).join(" / ")} check${mod ? ` (${mod > 0 ? "+" : ""}${mod})` : ""} for Backlash (house rule)`,
      img: handle.img ?? actor.img, target, successText: "No backlash", failText: "Failed",
      land: async (roll, outcome) => {
        const fired = firingBacklash(backlash, failedBy(roll, target + wound, outcome));
        if (!fired.length) return outcome.success ? null : { notes: ["Not by enough for Backlash."] };
        const notes = [];
        for (const d of fired) notes.push(`${d.name}: ${(await applyBacklashTo(actor, d)).join("; ") || "nothing set"}.`);
        return { notes, locked: true };
      }
    });
  }
}

/** Whether using or switching on the attribute does anything here. Pure. */
function hasUseEffects(actor, attr) {
  return hasRestrictions(attr) || linkedDefects(actor?.items ?? [], attr?.id, "unreliablePower").length > 0;
}

/**
 * A use of the attribute (Use, an attack with it, Heal): Health cost, the lasting count, the use check,
 * and an initiative note. Returns card lines. `attr`: {id, name, system} (id: the item id or nested key).
 */
export async function useRestrictions(actor, attr) {
  return (await useRestrictionsFor(actor, attr)).lines;
}

/**
 * useRestrictions for an attack: `attack` ({ref, options, extraNotes}) is what to roll anyway from the Unreliable
 * Power card. Returns { lines, held } (held: the Unreliable Power check failed, so the attack waits).
 */
export async function useRestrictionsFor(actor, attr, { attack = null } = {}) {
  if (!actor || !attr || !hasUseEffects(actor, attr)) return { lines: [], held: false };
  if (attr.id) attr = { ...attr, system: raisedSystem(attr.system, actor.system?.boosts?.[attr.id]) };   // raised levels folded in
  const r = restrictionsOf(attr, actor.system?.formulaContext);
  const lines = [];
  if (r.healthCost) lines.push(await payHealth(actor, attr.name, r.healthCost));
  const key = attr.id ?? "";
  if (r.duration && key && !actor.flags?.["tristat-dx"]?.lasting?.[key]) {
    await startLasting(actor, key, attr.name, r.duration);
    lines.push(`${attr.name} lasts ${r.duration} round${r.duration === 1 ? "" : "s"}.`);
  }
  if (r.initiative && !(actor.flags?.["tristat-dx"]?.initiativePenalty?.ids ?? []).includes(key))
    lines.push(`${attr.name}: initiative −${r.initiative} in a round it's used (not set at round start: the GM adjusts the tracker).`);
  const held = await useChecks(actor, attr, r.check, attack ? { ...attack, notes: [...(attack.notes ?? []), ...lines] } : null);
  return { lines, held: held && !!attack };
}

/** Whether an item update switches the attribute on or off: true, false, or null (neither). Pure. */
export function switchChange(changes) {
  const on = changes?.system?.energyActive ?? changes?.["system.energyActive"];
  const up = changes?.system?.forceField?.up ?? changes?.["system.forceField.up"];
  const phased = changes?.system?.insubstantialOn ?? changes?.["system.insubstantialOn"];
  const formed = changes?.system?.transformed ?? changes?.["system.transformed"];
  if (on === true || up === true || phased === true || formed === true) return true;
  if (on === false || up === false || phased === false || formed === false) return false;
  return null;
}

/** Switched on: Health cost and the lasting count. Switched off: the count stops. */
export async function onSwitch(item, on) {
  const actor = item.parent;
  if (!actor || item.type !== "attribute") return;
  if (!on) {
    if (actor.flags?.["tristat-dx"]?.lasting?.[item.id]) await actor.update({ [`flags.tristat-dx.lasting.-=${item.id}`]: null });
    return;
  }
  if (!hasUseEffects(actor, item)) return;
  const r = restrictionsOf(item, actor.system?.formulaContext);
  const lines = [];
  if (r.healthCost) lines.push(await payHealth(actor, item.name, r.healthCost));
  if (r.duration) { await startLasting(actor, item.id, item.name, r.duration); lines.push(`${item.name} lasts ${r.duration} round${r.duration === 1 ? "" : "s"}.`); }
  await useChecks(actor, { id: item.id, name: item.name, img: item.img, system: item.system }, r.check);
  if (lines.length) await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<div class="tristat chat-card"><p class="card-note">${actor.name} switches on ${item.name}: ${lines.join(" ")}</p></div>` });
}

/**
 * Turn start: each lasting count goes down; at 0 it ends, and an attribute with a switch is switched off. Pure.
 * @returns {{actor:object, items:object[], notes:string[]}}
 */
export function lastingAtTurnStart(actor) {
  const lasting = actor.flags?.["tristat-dx"]?.lasting ?? {};
  const out = { actor: {}, items: [], notes: [] };
  for (const [key, l] of Object.entries(lasting)) {
    const left = (Number(l?.rounds) || 0) - 1;
    if (left > 0) { out.actor[`flags.tristat-dx.lasting.${key}.rounds`] = left; continue; }
    out.actor[`flags.tristat-dx.lasting.-=${key}`] = null;
    out.notes.push(`${l?.name ?? "an attribute"} runs out`);
    const item = actor.items?.get?.(key) ?? [...(actor.items ?? [])].find(i => i.id === key) ?? attributeHandles(actor).find(h => h.id === key);
    if (item?.system?.energyActive) out.items.push({ _id: key, "system.energyActive": false });
    else if (item?.system?.forceField?.up) out.items.push({ _id: key, "system.forceField.up": false });
  }
  return out;
}

/** Hooks: switching on or off (by this user) starts or stops the restrictions. */
export function registerUseEffectHooks() {
  Hooks.on("updateItem", (item, changes, options, userId) => {
    if (userId !== game.user.id) return;
    const s = switchChange(changes);
    if (s !== null) onSwitch(item, s);
  });
}
