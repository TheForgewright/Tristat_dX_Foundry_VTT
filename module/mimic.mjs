/**
 * Mimic Powers (book p. 26): Transfer in reverse. On a successful Mind check the character copies attributes, Skill
 * levels and (from Mimic level 5) Stat values from a target, for its Duration PMV. Its rules:
 * - Mimic's level caps the level copied. A copy only counts when it's higher than the character's own (adjust.mjs for
 *   attributes; Stats and Skills are only offered when higher). The target needn't be willing.
 * - 7 Points/Level: one thing at a time, and a new copy ends the last one. 10 Points/Level: any number at once.
 * - The copies are a buff on the character: copied attributes held in it, Stats and Skills as Set effects on it.
 */
import { hasFeature, isContainer, isLinked, pmvMeaning, buffInfo } from "./rules.mjs";
import { attributeHandles } from "./attribute-access.mjs";
import { useCheckTarget } from "./use-effects.mjs";
import { BUFF_DURATIONS, SKILLS, COMBAT_SKILLS } from "./config.mjs";
import { netLevel, offerButton, durationText, attributeIdentity } from "./buffs.mjs";
import { durationFromPmv } from "./transfer.mjs";

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const newId = () => globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2, 18);
const n = v => Number(v) || 0;
const STAT_NAMES = { body: "Body", mind: "Mind", soul: "Soul" };

/** Whether an attribute is Mimic Powers (its Feature effect). Pure. */
export function isMimic(handle) {
  return hasFeature(handle?.system, "mimic");
}

/** Whether a handle is inside a buff (a copy, a transfer, a potion), not the character's own. Pure. */
const inBuff = h => h.root?.system?.nesting === "buff" || !!(h.root && buffInfo(h.root).sameKey);

/**
 * What this Mimic can copy from a target: its attributes (by rulebook name, all sources added up), Skill levels and,
 * from level 5, Stat values, each capped at Mimic's level and only when higher than the user's own. Pure.
 */
export function mimicChoices(user, mimic, target) {
  const cap = Math.max(0, n(mimic?.system?.level));
  const out = { attributes: [], skills: [], stats: [] };
  if (!target || !cap) return out;
  const groups = new Map();
  for (const h of attributeHandles(target)) {
    if (inBuff(h) || h.system?.nesting === "buff" || isContainer(h.system) || isLinked(h.system) || isMimic(h) || n(h.system?.level) < 1) continue;
    const id = attributeIdentity(h.name, h.system);
    const g = groups.get(id) ?? groups.set(id, { key: h.id, name: h.name, theirs: 0 }).get(id);
    g.theirs += n(h.system.level);
  }
  for (const g of groups.values()) {
    const handle = attributeHandles(target).find(h => h.id === g.key);
    const own = netLevel(user, g.name, handle?.system);
    const level = Math.min(g.theirs, cap);
    if (level > own) out.attributes.push({ ...g, level, own });
  }
  const skill = (key, label, theirs, own) => { const level = Math.min(n(theirs), cap); if (level > n(own)) out.skills.push({ key, label, level, own: n(own) }); };
  for (const [key, cfg] of Object.entries(SKILLS)) if (!cfg.lines) skill(key, cfg.label, target.system?.skills?.[key]?.rank, user.system?.skills?.[key]?.rank);
  for (const [key, cfg] of Object.entries(COMBAT_SKILLS)) skill(key, cfg.label, target.system?.combat?.[key]?.rank, user.system?.combat?.[key]?.rank);
  if (cap >= 5) for (const s of Object.keys(STAT_NAMES)) {
    const theirs = n(target.system?.stats?.[s]?.value), own = n(user.system?.stats?.[s]?.value);
    if (theirs > own) out.stats.push({ key: s, label: STAT_NAMES[s], level: theirs, own });
  }
  return out;
}

const setEffect = (target, value, key = "") => ({ target, scale: "level", amount: 1, formula: String(value), per: "use", feature: "", key });

/** The offer a copy makes: picks are {kind: "attribute"|"skill"|"stat", key, level}. The user receives it. Pure. */
export function mimicOffer(user, mimic, target, picks, duration) {
  const handles = attributeHandles(target);
  const entries = [], effects = [], names = [];
  for (const p of picks) {
    if (p.kind === "attribute") {
      const h = handles.find(x => x.id === p.key);
      if (!h) continue;
      const system = { ...structuredClone(h.item?._source?.system ?? h.baseSystem ?? h.system), level: Math.max(1, n(p.level)) };
      for (const k of ["contents", "boosts", "autoSpend", "usesFrom"]) delete system[k];
      entries.push({ _id: newId(), name: h.name, type: "attribute", img: h.img, system });
      names.push(`${h.name} ${system.level}`);
    } else if (p.kind === "skill") {
      effects.push(setEffect("skillSet", n(p.level), p.key));
      names.push(`${SKILLS[p.key]?.label ?? COMBAT_SKILLS[p.key]?.label ?? p.key} ${n(p.level)}`);
    } else if (p.kind === "stat" && STAT_NAMES[p.key]) {
      effects.push(setEffect(`${p.key}Set`, n(p.level)));
      names.push(`${STAT_NAMES[p.key]} ${n(p.level)}`);
    }
  }
  return {
    kind: "mimic", name: `${names.join(", ")} (mimicked from ${target?.name ?? "someone"})`, img: mimic.img ?? user.img, source: target?.name ?? "",
    sameKey: `${user.uuid}:${mimic.id}:mimic`, transferKey: `${mimic.id}-mimic`, single: n(mimic.system?.costPerLevel) < 10,
    giverUuid: user.uuid, lends: [], entries, effects, duration, targetUuid: user.uuid, targetName: user.name
  };
}

/** The Mimic window, then the Mind check card with a button to take the copies. */
export async function openMimic(actor, key) {
  const mimic = attributeHandles(actor).find(h => h.id === key);
  if (!mimic) return;
  const target = [...(game.user?.targets ?? [])].map(t => t.actor).find(a => a && a !== actor) ?? null;
  if (!target) return ui.notifications.warn("Target the character to mimic first.");
  const choices = mimicChoices(actor, mimic, target);
  const all = [...choices.attributes.map(c => ({ ...c, kind: "attribute" })), ...choices.skills.map(c => ({ ...c, kind: "skill" })), ...choices.stats.map(c => ({ ...c, kind: "stat" }))];
  if (!all.length) return ui.notifications.warn(`${target.name} has nothing ${mimic.name} can copy that's higher than ${actor.name}'s own (up to level ${mimic.system.level}${n(mimic.system.level) >= 5 ? "" : "; Stats from level 5"}).`);
  const many = n(mimic.system?.costPerLevel) >= 10;
  let spr = 5;
  try { spr = Number(game.settings.get("tristat-dx", "secondsPerRound")) || 5; } catch { /* default */ }
  const rank = n(mimic.system?.pmvs?.duration);
  const def = durationFromPmv(rank, spr);
  const kindLabel = { attribute: "Attribute", skill: "Skill", stat: "Stat" };
  const rows = all.map((c, i) => `<tr><td><input type="${many ? "checkbox" : "radio"}" name="pick" value="${i}"${i === 0 && !many ? " checked" : ""}></td>
    <th>${esc(c.name ?? c.label)}</th><td class="hint">${kindLabel[c.kind]}</td><td>${c.level}</td><td class="hint">yours ${c.own}${c.kind !== "stat" && c.theirs > c.level ? `; theirs ${c.theirs}, capped at Mimic ${mimic.system.level}` : ""}</td></tr>`).join("");
  const kinds = Object.entries(BUFF_DURATIONS).map(([k, l]) => `<option value="${k}"${k === def.kind ? " selected" : ""}>${l}</option>`).join("");
  const content = `<div class="tristat transfer">
    <p>${esc(mimic.name)} level ${mimic.system.level}: ${many ? "any number of things" : "one thing at a time (a new copy ends the last)"}, up to level ${mimic.system.level}${n(mimic.system.level) >= 5 ? ", Stats too" : ""}. Only what's higher than ${esc(actor.name)}'s own is listed. A Mind check first.</p>
    <p>From <strong>${esc(target.name)}</strong> (your target).</p>
    <table class="tristat-table"><thead><tr><th></th><th>Copy</th><th></th><th>Level</th><th></th></tr></thead><tbody>${rows}</tbody></table>
    <div class="form-grid"><label title="Duration PMV: ${esc(pmvMeaning("duration", rank) || "none")}">Lasts <select name="kind">${kinds}</select></label>
      <label>Rounds <input type="number" name="rounds" value="${def.rounds}" min="1"></label></div>
  </div>`;
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: `Mimic: ${mimic.name}`, icon: "fa-solid fa-masks-theater" }, content, rejectClose: false,
    buttons: [{ action: "go", label: "Mimic", icon: "fa-solid fa-masks-theater", default: true, callback: (event, button) => {
      const f = button.form.elements;
      const chosen = [...button.form.querySelectorAll('input[name="pick"]:checked')].map(i => all[Number(i.value)]);
      return { picks: chosen.map(c => ({ kind: c.kind, key: c.key, level: c.level })), duration: { kind: f.kind.value, rounds: Math.max(1, Number(f.rounds.value) || 1) } };
    } }, { action: "cancel", label: "Cancel" }]
  });
  if (!picked || picked === "cancel" || !picked.picks.length) return;
  const offer = mimicOffer(actor, mimic, target, picked.picks, picked.duration);
  const { postCheck } = await import("./rolls.mjs");
  return postCheck(actor, {
    title: mimic.name, subtitle: `Mimic ${target.name}: Mind check`, img: mimic.img ?? actor.img,
    target: useCheckTarget(actor, ["mind"]), successText: "Copied", failText: "Fails",
    notes: () => [`Copies ${picked.picks.map(p => { const c = all.find(x => x.kind === p.kind && x.key === p.key); return `${c?.name ?? c?.label} ${p.level} (yours ${c?.own ?? 0})`; }).join(", ")}.`,
      `Lasts ${durationText(offer.duration)}.`],
    buttons: (total, outcome) => (outcome.success ? [offerButton(`Take it (${actor.name})`)] : []),
    flags: { buffOffer: offer }
  });
}
