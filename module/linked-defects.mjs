/**
 * Defects linked to an attribute that change how it's used (book pp. 50-56):
 *
 * - Unreliable Power: a Stat check at −2 per BP before the attribute works (the attribute's Stat, Soul when it has
 *   none); a failure means it doesn't work, and it can be tried again next round (or after a while out of combat).
 * - Backlash: when a check to use the attribute fails by 6 / 3 / 1 or more (1 / 2 / 3 BP), the effects agreed on
 *   the defect (Health damage, a Stat drop for a while, Energy lost, a note) are offered on the card.
 * - Maximum Force: the level in use must be above its BP (Grow, Shrink, Mass Increase); a Special Attack's damage
 *   can't be held back. Shown, not enforced.
 * - Permanent: once on, the attribute's switch (Active, Up, Insubstantial, Transformed) stays on.
 */
import { hasFeature } from "./rules.mjs";

export const LINKED_FEATURES = ["unreliablePower", "backlash", "maximumForce", "permanent"];

/** What a Backlash effect can do. */
export const BACKLASH_KINDS = { damage: "Health damage", stat: "Stat drop", energy: "Energy lost", note: "Something else (a note)" };

const n = v => Number(v) || 0;
const STAT_LABEL = { body: "Body", mind: "Mind", soul: "Soul" };

/** A character's defects with this Feature that limit the attribute with this id or path. Pure. */
export function linkedDefects(items, attrId, feature) {
  if (!attrId) return [];
  return [...(items ?? [])].filter(i => i?.type === "defect" && String(i.system?.attribute ?? "") === String(attrId) && hasFeature(i.system, feature));
}

/** Unreliable Power's check: −2 per BP, and how long before another try out of combat (p. 56). Pure. */
export function unreliableCheck(points) {
  const p = Math.max(1, Math.min(3, Math.trunc(n(points)) || 1));
  return { mod: -2 * Math.max(1, Math.trunc(n(points)) || 1), wait: ["1-10 minutes", "10-30 minutes", "30 minutes to 2 hours"][p - 1] };
}

/** How badly a check must fail for Backlash to hit: 6, 3 or 1 (1, 2, 3 BP; p. 51). Pure. */
export function backlashThreshold(points) {
  const p = Math.trunc(n(points));
  return p >= 3 ? 1 : p === 2 ? 3 : 6;
}

/** How much a check failed by (0 on a success; a natural failure counts as at least 1). Pure. */
export function failedBy(roll, target, outcome) {
  if (outcome?.success) return 0;
  return Math.max(1, n(roll) - n(target));
}

/** The Backlash defects that a check failed by this much sets off. Pure. */
export function firingBacklash(defects, by) {
  return (defects ?? []).filter(d => by > 0 && by >= backlashThreshold(d.system?.points));
}

/** One Backlash effect in words. Pure. */
export function backlashEffectText(e) {
  const amount = Math.max(0, Math.trunc(n(e?.amount)));
  switch (e?.kind) {
    case "damage": return `${amount} Health damage`;
    case "energy": return `${amount} Energy lost`;
    case "stat": {
      const d = e.duration ?? "scene";
      const how = d === "rounds" ? `for ${Math.max(1, n(e.rounds))} round${n(e.rounds) === 1 ? "" : "s"}` : { scene: "until Scene over", rest: "until a rest", session: "until Session reset", manual: "until removed" }[d] ?? "until Scene over";
      return `${STAT_LABEL[e.stat] ?? "Body"} −${amount} ${how}`;
    }
    default: return String(e?.text ?? "").trim() || "a side effect (the GM decides)";
  }
}

/** All of a Backlash defect's effects in words. Pure. */
export function backlashText(system) {
  const list = system?.backlash ?? [];
  return list.length ? list.map(backlashEffectText).join("; ") : "no effect set yet (the GM decides)";
}

/**
 * What applying a Backlash does to the character: the actor changes (Health, Energy), the Stat drops as buff offers,
 * and the card lines. Health damage comes straight off Health. Pure.
 */
export function backlashChanges(actor, defect) {
  const sys = actor?.system ?? {}, changes = {}, buffs = [], lines = [];
  let health = n(sys.health?.value), energy = n(sys.energy?.value);
  for (const e of defect?.system?.backlash ?? []) {
    const amount = Math.max(0, Math.trunc(n(e.amount)));
    if (e.kind === "damage" && amount) {
      changes["system.health.value"] = health - amount;
      lines.push(`${amount} Health damage (${health} → ${health - amount})`);
      health -= amount;
    } else if (e.kind === "energy" && amount) {
      const to = Math.max(0, energy - amount);
      if (sys.energy?.active) { changes["system.energy.value"] = to; lines.push(`${energy - to} Energy lost (${energy} → ${to})`); energy = to; }
      else lines.push(`${amount} Energy lost (this character doesn't use Energy)`);
    } else if (e.kind === "stat" && amount) {
      const stat = STAT_LABEL[e.stat] ? e.stat : "body";
      const duration = { kind: e.duration || "scene", rounds: Math.max(1, n(e.rounds) || 1) };
      buffs.push({ name: `Backlash: ${STAT_LABEL[stat]} −${amount}`, kind: "backlash", source: defect.name, duration,
        effects: [{ target: stat, scale: "level", amount: 1, formula: String(-amount), per: "use" }] });
      lines.push(backlashEffectText(e));
    } else if (e.kind === "note" || !e.kind) lines.push(backlashEffectText(e));
  }
  return { changes, buffs, lines };
}

/** Maximum Force: the lowest level the attribute can be used at (Z + 1), or 0 when nothing limits it. Pure. */
export function maximumForceFloor(items, attrId) {
  const z = Math.max(0, ...linkedDefects(items, attrId, "maximumForce").map(d => Math.trunc(n(d.system?.points))));
  return z > 0 ? z + 1 : 0;
}

/** Whether a Permanent defect keeps this attribute on. Pure. */
export function isPermanent(items, attrId) {
  return linkedDefects(items, attrId, "permanent").length > 0;
}

/** The switch-off parts of an attribute update that a Permanent defect undoes (the keys to drop). Pure. */
export function permanentBlocked(changes = {}) {
  const flat = globalThis.foundry?.utils?.flattenObject ? foundry.utils.flattenObject(changes) : changes;
  return ["system.energyActive", "system.forceField.up", "system.insubstantialOn"].filter(k => flat[k] === false);
}

/** Apply a Backlash's effects to the character: the changes and the Stat-drop buffs. Returns the card lines. */
export async function applyBacklashTo(actor, defect) {
  const r = backlashChanges(actor, defect);
  if (Object.keys(r.changes).length) await actor.update(r.changes);
  if (r.buffs.length) {
    const { applyBuff } = await import("./buffs.mjs");
    for (const offer of r.buffs) await applyBuff(actor, offer);
  }
  return r.lines;
}

/** Apply a Backlash from its card button, and say so on a card. */
async function applyBacklash(button, message) {
  const actor = globalThis.fromUuidSync?.(button.dataset.actorUuid);
  if (!actor?.isOwner) return ui.notifications.warn("Only the character's owner or the GM can apply this.");
  const defect = actor.items.get(button.dataset.defectId);
  if (!defect) return ui.notifications.warn("That Backlash is no longer on the character.");
  const lines = await applyBacklashTo(actor, defect);
  if (message?.isOwner) await message.update({ "flags.tristat-dx.backlashApplied": true });
  await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<div class="tristat chat-card"><p class="card-note">${actor.name}'s ${defect.name}: ${lines.join("; ") || "nothing set"}.</p></div>` });
}

/** The GM sets a Backlash off by hand (no check): a card with its effects and the Apply button. */
export async function offerBacklash(actor, defect) {
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<div class="tristat chat-card"><header class="card-header"><img src="${esc(defect.img ?? actor.img)}" alt="" width="32" height="32"><h3>${esc(defect.name)}: ${esc(actor.name)}</h3></header>`
      + `<p class="card-note">Set off by the GM: ${esc(backlashText(defect.system))}.</p>`
      + `<p class="card-actions"><button type="button" class="backlash-apply" data-actor-uuid="${esc(actor.uuid)}" data-defect-id="${esc(defect.id)}"><i class="fa-solid fa-bolt"></i> Apply ${esc(defect.name)}</button></p></div>` });
}

/**
 * Which linked attributes are on now (Active, Up, Insubstantial, Transformed, a level in use), with the Backlash
 * defects on each: [{ handle, backlash: [defects] }]. Pure.
 */
export function backlashWhileOn(items, handles) {
  const out = [];
  for (const h of handles ?? []) {
    const s = h.system ?? {};
    const on = !!s.energyActive || !!s.forceField?.up || !!s.insubstantialOn || !!s.transformed || (s.nesting === "grantsScaled" && n(s.inUse) > 0);
    if (!on) continue;
    const backlash = linkedDefects(items, h.id, "backlash");
    if (backlash.length) out.push({ handle: h, backlash });
  }
  return out;
}

/** Card buttons and the Permanent guard. */
export function registerLinkedDefects() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    for (const button of html.querySelectorAll(".tristat.chat-card button.backlash-apply")) {
      if (message.flags?.["tristat-dx"]?.backlashApplied) button.disabled = true;
      button.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        button.disabled = true;
        applyBacklash(button, message);
      });
    }
    // Unreliable Power failed before an attack: the GM can let it be rolled anyway, once.
    for (const button of html.querySelectorAll(".tristat.chat-card button.attack-anyway")) {
      if (message.flags?.["tristat-dx"]?.attackAnywayUsed) button.disabled = true;
      button.addEventListener("click", async event => {
        event.preventDefault();
        event.stopPropagation();
        const actor = globalThis.fromUuidSync?.(button.dataset.actorUuid);
        const held = message.flags?.["tristat-dx"]?.attackAnyway;
        if (!actor?.isOwner || !held) return ui.notifications.warn("Only the character's owner or the GM can do this.");
        button.disabled = true;
        if (message.isOwner) await message.update({ "flags.tristat-dx.attackAnywayUsed": true });
        const { rollHeldAttack } = await import("./apps/attack.mjs");
        await rollHeldAttack(actor, held, "Unreliable Power");
      });
    }
  });
  // Permanent: switching the attribute off (by hand, at round start, a duration running out) leaves it on.
  Hooks.on("preUpdateItem", (item, changes) => {
    if (item.type !== "attribute" || !item.parent || !isPermanent(item.parent.items, item.id)) return;
    const blocked = permanentBlocked(changes);
    if (!blocked.length) return;
    for (const k of blocked) {
      foundry.utils.setProperty(changes, k, true);
      if (Object.hasOwn(changes, k)) changes[k] = true;
    }
    ui.notifications?.info(`${item.name} is Permanent: it stays on.`);
  });
}
