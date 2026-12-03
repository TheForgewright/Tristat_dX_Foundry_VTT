/**
 * Transfer (book p. 40). On a successful Soul check the character grants the use of their
 * attributes to a willing target: a window to pick what and how much, then a check card naming the target with an
 * Accept button (the target can decline by not clicking). Its rules:
 * - Transfer's level caps the level given; the given level replaces the target's net level of it, up or down.
 * - 5 Points/Level: one attribute at a time, and a new transfer ends the last one. 10 Points/Level: any number at once.
 * - Dynamic Powers and Power Flux can't be transferred.
 * - It lasts its Duration PMV (offered as the default; the giver can change it).
 * - With the Restriction effect "loses an attribute while it's transferred", the giver's attribute is switched off
 *   while the buff lasts. Uses of a transferred attribute come off the giver's sheet; Energy is the recipient's.
 */
import { hasFeature, hasEffect, isContainer, isLinked, pmvMeaning, buffInfo } from "./rules.mjs";
import { attributeHandles, usesOf } from "./attribute-access.mjs";
import { useCheckTarget } from "./use-effects.mjs";
import { BUFF_DURATIONS } from "./config.mjs";
import { netLevel, offerButton, durationText } from "./buffs.mjs";

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const newId = () => globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2, 18);

/** Whether an attribute is a Transfer (its Feature effect). Pure. */
export function isTransfer(handle) {
  return hasFeature(handle?.system, "transfer");
}

/** The Restriction "Character loses Attribute while it is transferred" (a Feature; the older effect too). Pure. */
export function losesWhileTransferred(handle) {
  return hasFeature(handle?.system, "transferLoses") || hasEffect(handle, "transferLoses");
}

/** A Duration PMV rank as a buff duration (the book's ranks: instant, 1 round, 5 rounds, 1 min ... 6 months). Pure. */
export function durationFromPmv(rank, secondsPerRound = 5) {
  const r = Math.max(0, Number(rank) || 0);
  if (r <= 1) return { kind: "rounds", rounds: 1 };
  if (r === 2) return { kind: "rounds", rounds: 5 };
  if (r === 3) return { kind: "rounds", rounds: Math.max(1, Math.round(60 / (Number(secondsPerRound) || 5))) };
  if (r <= 5) return { kind: "scene", rounds: 1 };
  if (r <= 7) return { kind: "rest", rounds: 1 };
  return { kind: "session", rounds: 1 };
}

/** What this Transfer can give: the character's attributes but itself, containers, linked kinds, Dynamic Powers, Power Flux and buffs. Pure. */
export function transferChoices(actor, transfer) {
  const cap = Math.max(0, Number(transfer?.system?.level) || 0);
  return attributeHandles(actor)
    .filter(h => h.id !== transfer?.id && h.system?.nesting !== "buff" && !(h.root && buffInfo(h.root).sameKey)
      && !isContainer(h.system) && !isLinked(h.system) && !isTransfer(h)
      && !["dynamicPowers", "powerFlux"].includes(h.system?.nesting) && !/^\s*(dynamic powers|power flux)\b/i.test(h.system?.baseName || h.name))
    .map(h => ({ key: h.id, name: h.name, level: Number(h.system.level) || 0, most: Math.min(Number(h.system.level) || 0, cap) }))
    .filter(c => c.most > 0);
}

/** The offer a transfer makes (what the card carries). Pure. */
export function transferOffer(actor, transfer, picks, duration, target = null) {
  const handles = attributeHandles(actor);
  const entries = [];
  for (const p of picks) {
    const h = handles.find(x => x.id === p.key);
    if (!h) continue;
    const src = h.item?._source?.system ?? h.baseSystem ?? h.system;
    const system = { ...structuredClone(src), level: Math.max(1, Number(p.level) || 1) };
    for (const k of ["contents", "boosts", "autoSpend"]) delete system[k];
    // Its uses are the giver's.
    if (usesOf(h).max > 0) system.usesFrom = { actorUuid: actor.uuid, key: h.id };
    entries.push({ _id: newId(), name: h.name, type: "attribute", img: h.img, system });
  }
  const names = entries.map(e => `${e.name} ${e.system.level}`).join(", ");
  return {
    kind: "transfer", transfer: true, name: `${names} (from ${actor.name})`, img: actor.img, source: actor.name,
    sameKey: `${actor.uuid}:${transfer.id}`, transferKey: transfer.id, single: (Number(transfer.system?.costPerLevel) || 0) < 10,
    giverUuid: actor.uuid, lends: losesWhileTransferred(transfer) ? picks.map(p => p.key) : [],
    entries, duration, targetUuid: target?.uuid ?? "", targetName: target?.name ?? ""
  };
}

/** The Transfer window, then the Soul check card with Accept. */
export async function openTransfer(actor, key) {
  const transfer = attributeHandles(actor).find(h => h.id === key);
  if (!transfer) return;
  const choices = transferChoices(actor, transfer);
  if (!choices.length) return ui.notifications.warn(`${actor.name} has nothing ${transfer.name} can give (level 1+, not Dynamic Powers or Power Flux).`);
  const target = [...(game.user?.targets ?? [])].map(t => t.actor).find(a => a && a !== actor) ?? null;
  const many = (Number(transfer.system?.costPerLevel) || 0) >= 10;
  let spr = 5;
  try { spr = Number(game.settings.get("tristat-dx", "secondsPerRound")) || 5; } catch { /* default */ }
  const rank = Number(transfer.system?.pmvs?.duration) || 0;
  const def = durationFromPmv(rank, spr);
  const rows = choices.map((c, i) => {
    const net = target ? netLevel(target, c.name, attributeHandles(actor).find(h => h.id === c.key)?.system) : null;
    return `<tr><td><input type="${many ? "checkbox" : "radio"}" name="pick" value="${i}"${i === 0 && !many ? " checked" : ""}></td>
      <th>${esc(c.name)}</th><td><input type="number" name="level-${i}" value="${c.most}" min="1" max="${c.most}"></td>
      <td class="hint">of ${c.level}${c.most < c.level ? ` (Transfer ${transfer.system.level})` : ""}${net !== null ? `; ${esc(target.name)} has ${net}` : ""}</td></tr>`;
  }).join("");
  const kinds = Object.entries(BUFF_DURATIONS).map(([k, l]) => `<option value="${k}"${k === def.kind ? " selected" : ""}>${l}</option>`).join("");
  const content = `<div class="tristat transfer">
    <p>${esc(transfer.name)} level ${transfer.system.level}: ${many ? "any number of attributes" : "one attribute at a time (a new transfer ends the last)"}, up to level ${transfer.system.level}. The given level replaces the target's own (up or down). A Soul check first.</p>
    <p>${target ? `To <strong>${esc(target.name)}</strong> (your target).` : "No target: whoever accepts the card receives it."}</p>
    <table class="tristat-table"><thead><tr><th></th><th>Attribute</th><th>Level</th><th></th></tr></thead><tbody>${rows}</tbody></table>
    <div class="form-grid"><label title="Duration PMV: ${esc(pmvMeaning("duration", rank) || "none")}">Lasts <select name="kind">${kinds}</select></label>
      <label>Rounds <input type="number" name="rounds" value="${def.rounds}" min="1"></label></div>
    ${losesWhileTransferred(transfer) ? `<p class="hint">${esc(actor.name)} loses what's given while it lasts (Restriction).</p>` : ""}
  </div>`;
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: `Transfer: ${transfer.name}`, icon: "fa-solid fa-people-arrows" }, content, rejectClose: false,
    buttons: [{ action: "go", label: "Transfer", icon: "fa-solid fa-people-arrows", default: true, callback: (event, button) => {
      const f = button.form.elements;
      const chosen = [...button.form.querySelectorAll('input[name="pick"]:checked')].map(i => Number(i.value));
      return { picks: chosen.map(i => ({ key: choices[i].key, level: Math.min(choices[i].most, Math.max(1, Number(f[`level-${i}`].value) || 1)) })),
        duration: { kind: f.kind.value, rounds: Math.max(1, Number(f.rounds.value) || 1) } };
    } }, { action: "cancel", label: "Cancel" }]
  });
  if (!picked || picked === "cancel" || !picked.picks.length) return;
  const offer = transferOffer(actor, transfer, picked.picks, picked.duration, target);
  const notes = offer.entries.map(e => {
    if (!target) return `${e.name} ${e.system.level}`;
    const net = netLevel(target, e.name, e.system, offer.sameKey);
    return `${e.name}: ${target.name} ${net} → ${e.system.level} while it lasts${e.system.level < net ? " (lower: they may decline)" : ""}`;
  });
  const { postCheck } = await import("./rolls.mjs");
  return postCheck(actor, {
    title: transfer.name, subtitle: `Transfer${target ? ` to ${target.name}` : ""}: Soul check`, img: transfer.img ?? actor.img,
    target: useCheckTarget(actor, ["soul"]), successText: "Transferred", failText: "Fails",
    notes: () => [...notes.map(n => `${n}.`), `Lasts ${durationText(offer.duration)}.`, ...(offer.lends.length ? [`${actor.name} loses it while it lasts.`] : [])],
    buttons: (total, outcome) => (outcome.success ? [offerButton(target ? `Accept (${target.name})` : "Accept")] : []),
    flags: { buffOffer: offer }
  });
}
