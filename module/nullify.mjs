/**
 * Nullify (book p. 27). On a successful Soul check the character switches a target's attributes off for its
 * Duration PMV: a buff on the target that carries nothing and names what it switches off (adjust.mjs turns every
 * source of those attributes off while it lasts). Its rules:
 * - Nullify's level is the highest level it can switch off: an attribute above it (all sources added up) is untouched.
 * - 7 Points/Level: one attribute each use. 12 Points/Level: any number at once.
 * - Nullify (Drain): each chosen attribute loses Nullify's level instead (never below 0), whatever its level: an Add
 *   effect on the buff. 10 Points/Level one attribute, 15 any number.
 * The target needn't be willing: the card's Apply button is for its owner or the GM.
 */
import { hasFeature, isContainer, isLinked, pmvMeaning } from "./rules.mjs";
import { attributeHandles } from "./attribute-access.mjs";
import { useCheckTarget } from "./use-effects.mjs";
import { BUFF_DURATIONS } from "./config.mjs";
import { offerButton, durationText, attributeIdentity } from "./buffs.mjs";
import { durationFromPmv } from "./transfer.mjs";

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const n = v => Number(v) || 0;

/** Whether an attribute is Nullify (its Feature effect). Pure. */
export function isNullify(handle) {
  return hasFeature(handle?.system, "nullify");
}

/** Nullify (Drain): lowers levels instead of switching attributes off (its 10 or 15 Points/Level, or its name). Pure. */
export function isDrain(handle) {
  return [10, 15].includes(n(handle?.system?.costPerLevel)) || /\bdrain\b/i.test(`${handle?.system?.baseName ?? ""} ${handle?.name ?? ""}`);
}

/** All the target's attributes at once (12 or 15 Points/Level), or one each use (7 or 10). Pure. */
export function nullifiesMany(handle) {
  return [12, 15].includes(n(handle?.system?.costPerLevel));
}

/**
 * What this Nullify can reach on a target: its attributes by rulebook name (every counting source added up, buffs
 * included), each with whether it's within Nullify's level. Drain reaches any level. Pure.
 */
export function nullifyChoices(nullify, target) {
  const cap = Math.max(0, n(nullify?.system?.level));
  const drain = isDrain(nullify);
  const groups = new Map();
  for (const h of attributeHandles(target ?? {})) {
    if (h.system?.nesting === "buff" || isContainer(h.system) || isLinked(h.system) || n(h.system?.level) < 1) continue;
    const id = attributeIdentity(h.name, h.system);
    const g = groups.get(id) ?? groups.set(id, { id, name: h.system?.baseName || h.name, level: 0 }).get(id);
    g.level += n(h.system.level);
  }
  return [...groups.values()].map(g => ({ ...g, within: drain || g.level <= cap, after: drain ? Math.max(0, g.level - cap) : 0 }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The offer: a buff on the target that switches the picks off, or (Drain) lowers them by Nullify's level. Pure. */
export function nullifyOffer(actor, nullify, target, picks, duration) {
  const drain = isDrain(nullify), cap = Math.max(0, n(nullify.system?.level));
  const names = picks.map(p => p.name);
  return {
    kind: "nullify", name: `${drain ? "Drained" : "Nullified"}: ${names.join(", ")} (by ${actor.name})`, img: nullify.img ?? "icons/svg/cancel.svg",
    source: actor.name, sameKey: `nullify:${actor.uuid}:${nullify.id}:${picks.map(p => p.id).sort().join(",")}`,
    entries: [], nullifies: drain ? [] : picks.map(p => p.id),
    effects: drain ? picks.map(p => ({ target: "attributeAdd", scale: "level", amount: 1, formula: String(-cap), per: "use", feature: "", key: p.id })) : [],
    duration, targetUuid: target?.uuid ?? "", targetName: target?.name ?? ""
  };
}

/** The Nullify window, then the Soul check card with an Apply button for the target's owner or the GM. */
export async function openNullify(actor, key) {
  const nullify = attributeHandles(actor).find(h => h.id === key);
  if (!nullify) return;
  const target = [...(game.user?.targets ?? [])].map(t => t.actor).find(a => a && a !== actor) ?? null;
  if (!target) return ui.notifications.warn("Target the character to nullify first.");
  const choices = nullifyChoices(nullify, target);
  if (!choices.length) return ui.notifications.warn(`${target.name} has no attributes to nullify.`);
  const drain = isDrain(nullify), cap = n(nullify.system?.level);
  const many = nullifiesMany(nullify);
  let spr = 5;
  try { spr = Number(game.settings.get("tristat-dx", "secondsPerRound")) || 5; } catch { /* default */ }
  const rank = n(nullify.system?.pmvs?.duration);
  const def = durationFromPmv(rank, spr);
  const firstOk = choices.findIndex(c => c.within);
  const rows = choices.map((c, i) => `<tr${c.within ? "" : ' class="dim"'}><td><input type="${many ? "checkbox" : "radio"}" name="pick" value="${i}"${c.within ? "" : " disabled"}${i === firstOk && !many ? " checked" : ""}></td>
    <th>${esc(c.name)}</th><td>${c.level}</td><td class="hint">${drain ? `→ ${c.after}` : c.within ? "off" : `above level ${cap}: untouched`}</td></tr>`).join("");
  const kinds = Object.entries(BUFF_DURATIONS).map(([k, l]) => `<option value="${k}"${k === def.kind ? " selected" : ""}>${l}</option>`).join("");
  const content = `<div class="tristat transfer">
    <p>${esc(nullify.name)} level ${cap}: ${many ? "any number of attributes" : "one attribute"}, ${drain ? `each lowered by ${cap} (never below 0)` : `switched off if at level ${cap} or lower`}. A Soul check first.</p>
    <p>On <strong>${esc(target.name)}</strong> (your target). Levels count every source.</p>
    <table class="tristat-table"><thead><tr><th></th><th>Attribute</th><th>Level</th><th></th></tr></thead><tbody>${rows}</tbody></table>
    <div class="form-grid"><label title="Duration PMV: ${esc(pmvMeaning("duration", rank) || "none")}">Lasts <select name="kind">${kinds}</select></label>
      <label>Rounds <input type="number" name="rounds" value="${def.rounds}" min="1"></label></div>
  </div>`;
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: `Nullify: ${nullify.name}`, icon: "fa-solid fa-ban" }, content, rejectClose: false,
    buttons: [{ action: "go", label: drain ? "Drain" : "Nullify", icon: "fa-solid fa-ban", default: true, callback: (event, button) => {
      const f = button.form.elements;
      const chosen = [...button.form.querySelectorAll('input[name="pick"]:checked')].map(i => choices[Number(i.value)]).filter(c => c?.within);
      return { picks: chosen, duration: { kind: f.kind.value, rounds: Math.max(1, Number(f.rounds.value) || 1) } };
    } }, { action: "cancel", label: "Cancel" }]
  });
  if (!picked || picked === "cancel" || !picked.picks.length) return;
  const offer = nullifyOffer(actor, nullify, target, picked.picks, picked.duration);
  const { postCheck } = await import("./rolls.mjs");
  return postCheck(actor, {
    title: nullify.name, subtitle: `${drain ? "Drain" : "Nullify"} ${target.name}: Soul check`, img: nullify.img ?? actor.img,
    target: useCheckTarget(actor, ["soul"]), successText: drain ? "Drained" : "Nullified", failText: "Fails",
    notes: () => [`${picked.picks.map(p => (drain ? `${p.name} ${p.level} → ${p.after}` : `${p.name} off`)).join(", ")}.`, `Lasts ${durationText(offer.duration)}.`],
    buttons: (total, outcome) => (outcome.success ? [offerButton(`Apply to ${target.name}`)] : []),
    flags: { buffOffer: offer }
  });
}
