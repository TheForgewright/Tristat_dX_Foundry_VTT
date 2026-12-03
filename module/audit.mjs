/**
 * Character check: what's left to spend or fill in on a character, and what goes past the book's limits
 * (book pp. 7-9, 41, 50). Reminders only; nothing is blocked. Pure.
 */
import { SKILLS, COMBAT_SKILLS, DIE_SIZES, DEFAULT_DIE } from "./config.mjs";
import { attributeCost, containerEntries, containerPoolFor, hasFeature, overDiceLevel } from "./rules.mjs";
import { achillesHeels } from "./damage-types.mjs";
import { LINKED_FEATURES } from "./linked-defects.mjs";

const n = v => Number(v) || 0;
const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
const STAT_LABEL = { body: "Body", mind: "Mind", soul: "Soul" };

/** The book recommends no more than this many Defects, not counting ones linked to an attribute (p. 50). */
export const DEFECT_LIMIT = 8;

/** Whether a defect limits one attribute (Linked to Attribute, Unreliable Power, Backlash…). Pure. */
export function isLinkedDefect(system) {
  return hasFeature(system, "linkedToAttribute") || LINKED_FEATURES.some(f => hasFeature(system, f));
}

/**
 * Every attribute on a character at any layer: { key, rootId, path, name, system, depth }. `key` is the item id, or
 * "itemId/entryId/…" inside a container. Top-level ones use the prepared item data. Pure.
 */
export function allAttributes(items = []) {
  const out = [];
  const walk = (entries, rootId, prefix, depth) => {
    for (const e of entries ?? []) {
      const key = `${prefix}/${e._id}`;
      out.push({ key, rootId, path: key.split("/").slice(1).join("/"), name: e.name ?? "", system: e.system ?? {}, depth });
      walk(e.system?.contents, rootId, key, depth + 1);
    }
  };
  for (const i of items ?? []) {
    if (i?.type !== "attribute") continue;
    const id = i.id ?? i._id;
    out.push({ key: id, rootId: id, path: "", name: i.name ?? "", system: i.system ?? {}, depth: 0 });
    walk(i._source?.system?.contents ?? i.system?.contents, id, id, 1);
  }
  return out;
}

/**
 * Containers whose points are spent when the character is made. Power Flux, Damage Conversion and Dynamic Powers are
 * spent in play; linked characters (Servant, Agents…) have their own sheets; granted contents and mechas have no pool.
 */
const POOL_KINDS = ["itemOfPower", "formFullPowered", "unknownPower"];

/** A container's pool left to spend, or null. Pure. */
function poolOf(system) {
  if (!POOL_KINDS.includes(system?.nesting)) return null;
  try { return containerPoolFor(system, containerEntries(system)); } catch { return null; }
}

/** The skills with a rank but no Specialisation written in (the first one comes with the Skill, p. 41). Pure. */
export function missingSpecialisations(system) {
  const out = [];
  const check = (row, label) => { if (n(row?.rank) > 0 && !String(row?.specialties ?? "").trim()) out.push(label); };
  for (const [key, cfg] of Object.entries(SKILLS)) {
    if (cfg.noBonus) continue;
    const row = system?.skills?.[key];
    if (cfg.lines) for (const line of row?.lines ?? []) check(line, line.name ? `${cfg.label} (${line.name})` : cfg.label);
    else check(row, cfg.label);
  }
  for (const [key, cfg] of Object.entries(COMBAT_SKILLS)) check(system?.combat?.[key], cfg.label);
  return out;
}

/**
 * Which lines count toward the icon. `dismissed` is { lineId: sig } for the viewer and this character; a soft line
 * whose sig still matches stays listed but isn't counted. Returns { lines (with muted, canDismiss), count }. Pure.
 */
export function auditAlerts(lines, mode = "toggle", dismissed = {}) {
  const out = lines.map(l => {
    if (!l.soft) return l;
    const muted = mode === "page" || ((mode === "viewed" || mode === "toggle") && dismissed?.[l.id] === l.sig);
    return { ...l, muted, canDismiss: mode === "toggle" };
  });
  return { lines: out, count: out.filter(l => !l.muted).length };
}

/** The dismissals to store when a list is opened under "viewed": every soft line not already matching. Pure. */
export function viewedDismissals(lines, dismissed = {}) {
  const changes = {};
  for (const l of lines) if (l.soft && dismissed?.[l.id] !== l.sig) changes[l.id] = l.sig;
  return Object.keys(changes).length ? changes : null;
}

/**
 * The check for one character: [{ id, text, tab?, itemId?, nestedPath?, gm?, soft?, sig? }]. `gm` lines are for the GM only.
 * @param {object} actor  { system (prepared), items }
 * @param {object} opts   die (game dice), isGM, vehicleExists(uuid) → boolean
 */
export function characterAudit(actor, { die = DEFAULT_DIE, isGM = false, vehicleExists = () => true } = {}) {
  const sys = actor?.system ?? {}, items = [...(actor?.items ?? [])];
  const limits = DIE_SIZES[die] ?? DIE_SIZES[DEFAULT_DIE];
  const out = [];
  const add = (id, text, extra = {}) => out.push({ id, text, ...extra });
  const where = a => a.depth ? { nestedPath: a.key } : { itemId: a.key };

  // Points left (or overspent).
  // Points left over are common, so they're `soft`: how they count toward the icon is the GM's choice (pointsAlert).
  // `sig` changes when the points are spent or the total changes, which brings back a dismissed line.
  const p = sys.pointTotals ?? {};
  if (n(p.remaining) > 0) add("points", `${plural(n(p.remaining), "Character Point")} not spent.`, { tab: "stats", soft: true, sig: `${n(p.available)}:${n(p.spent)}` });
  else if (n(p.remaining) < 0) add("points", `Character Points overspent by ${-n(p.remaining)}.`, { tab: "stats" });
  if (n(p.skillsRemaining) > 0) add("skillPoints", `${plural(n(p.skillsRemaining), "Skill Point")} not spent.`, { tab: "skills", soft: true, sig: `${n(p.skillsAvailable)}:${n(p.skillsUsed)}` });
  else if (n(p.skillsRemaining) < 0) add("skillPoints", `Skill Points overspent by ${-n(p.skillsRemaining)}.`, { tab: "skills" });

  // Stats past the Talent Threshold need the GM's approval (p. 8).
  for (const s of ["body", "mind", "soul"]) {
    const v = n(sys.stats?.[s]?.value);
    if (v > limits.talent) add(`talent-${s}`, `${STAT_LABEL[s]} ${v} is above the Talent Threshold (${limits.talent}): needs the GM's approval.`, { tab: "stats" });
  }

  // Skills without their free Specialisation.
  for (const label of missingSpecialisations(sys)) add(`spec-${label}`, `${label} has no Specialisation: its first one is free.`, { tab: "skills" });

  const attributes = allAttributes(items);
  for (const a of attributes) {
    const s = a.system;
    // Container pools.
    const pool = poolOf(s);
    if (pool && (s.nesting !== "unknownPower" || isGM)) {
      const extra = { ...where(a), ...(s.nesting === "unknownPower" ? { gm: true } : {}) };
      if (n(pool.remaining) > 0) add(`pool-${a.key}`, `${a.name}: ${plural(n(pool.remaining), "point")} not spent inside it.`, extra);
      else if (n(pool.remaining) < 0) add(`pool-${a.key}`, `${a.name}: overspent inside it by ${-n(pool.remaining)}.`, extra);
    }
    // Levels past the game dice (p. 9), when the GM hasn't set a maximum.
    if (overDiceLevel(s, die)) add(`dice-${a.key}`, `${a.name} is level ${n(s.level)}, above the game dice (${die}): needs the GM's permission.`, where(a));
    // Mind Control: its Duration rank no higher than its level without the GM's permission (p. 26).
    if (/^\s*mind control\b/i.test(s.baseName || a.name) && n(s.pmvs?.duration) > n(s.level))
      add(`mc-${a.key}`, `${a.name}: Duration rank ${n(s.pmvs.duration)} is above its level (${n(s.level)}): needs the GM's permission.`, where(a));
    // Senses with nothing picked.
    if (hasFeature(s, "heightenedSenses") && !(s.senses ?? []).length) add(`senses-${a.key}`, `${a.name}: no sense picked.`, where(a));
    if (hasFeature(s, "sixthSense") && !(s.senses ?? []).some(r => r?.kind === "category")) add(`sixth-${a.key}`, `${a.name}: no category picked.`, where(a));
    // Own a Big Mecha without its vehicle.
    if (!a.depth && (s.nesting === "mecha" || hasFeature(s, "mecha"))) {
      const item = items.find(i => (i.id ?? i._id) === a.key);
      const uuid = item?.flags?.["tristat-dx"]?.vehicleActor;
      if (!uuid || !vehicleExists(uuid)) add(`mecha-${a.key}`, `${a.name} has no vehicle yet.`, where(a));
    }
  }

  // Gadgets left to hand out (or too many).
  const g = sys.gadgets;
  if (g && (n(g.major?.max) || n(g.minor?.max) || g.over)) {
    if (g.over) add("gadgets", "More Gadgets than the Gadgets attribute allows.", { tab: "weapons" });
    else {
      const free = [n(g.major.max) - n(g.major.used), n(g.minor.max) - n(g.minor.used)];
      const parts = [free[0] > 0 ? `${free[0]} major` : "", free[1] > 0 ? `${free[1]} minor` : ""].filter(Boolean);
      if (parts.length) add("gadgets", `Gadgets not handed out: ${parts.join(" and ")}.`, { tab: "weapons" });
    }
  }

  // Defects.
  const defects = items.filter(i => i?.type === "defect");
  const linked = defects.filter(d => isLinkedDefect(d.system));
  const general = defects.length - linked.length;
  if (general > DEFECT_LIMIT) add("defects", `${general} Defects: the book suggests no more than ${DEFECT_LIMIT} (not counting ones linked to an attribute).`, { tab: "defects" });
  const byAttribute = new Map();
  for (const d of linked) {
    const target = String(d.system?.attribute ?? "");
    if (!target) { add(`unlinked-${d.id}`, `${d.name} isn't linked to an attribute yet.`, { itemId: d.id }); continue; }
    const a = attributes.find(x => x.key === target);
    if (!a) { add(`unlinked-${d.id}`, `${d.name} is linked to an attribute that's gone.`, { itemId: d.id }); continue; }
    byAttribute.set(a, [...(byAttribute.get(a) ?? []), d]);
  }
  // Linked Defects can't give back more Bonus Points than the attribute costs (p. 50).
  for (const [a, list] of byAttribute) {
    const bp = list.reduce((t, d) => t + n(d.system?.points), 0), cost = attributeCost(a.system).total;
    if (bp > cost) add(`linkedbp-${a.key}`, `${a.name}: its linked Defects give ${bp} Bonus Points, more than it costs (${cost}).`, where(a));
  }
  for (const d of defects) {
    if (hasFeature(d.system, "backlash") && !(d.system.backlash ?? []).length) add(`backlash-${d.id}`, `${d.name}: no effects set.`, { itemId: d.id });
  }
  for (const [i, heel] of achillesHeels(defects).entries()) {
    if (!heel.tags.length) { const d = defects.filter(x => hasFeature(x.system, "achillesHeel"))[i]; add(`heel-${d.id}`, `${d.name}: no damage type set.`, { itemId: d.id }); }
  }
  return out;
}
