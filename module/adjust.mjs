/**
 * Changes to attribute levels from buffs and Add / Set effects, worked out per attribute (by its rulebook name),
 * in this order:
 * 1. Nullify: every source of a nullified attribute is switched off while the buff lasts.
 * 2. Transfer: the newest Transfer of an attribute counts; older ones stop counting until it ends. (Its replacing the
 *    target's own sources is the buff's `replaces`, set when it was accepted.)
 * 3. Set: the highest set counts. A Mimic copy is a set that only counts when it's higher than the character's own
 *    total. A copy that wins switches the own sources off; a Set effect moves the strongest own source to its level
 *    and switches the others off. No set where a Transfer of the attribute counts.
 * 4. Add effects go on top, on the strongest source still counting, never below level 0. Stacking buffs (items) are
 *    sources like any other and are never switched off by a set.
 * 5. Vulnerability while exposed (p. 57): each attribute's level drops by a quarter or a half of what it is after the
 *    steps above (the drop rounded up), or every attribute is switched off. Containers' own levels are left alone;
 *    what they hold drops like any other attribute.
 */
import { attributeIdentity } from "./buffs.mjs";
import { isContainer } from "./rules.mjs";

const n = v => Number(v) || 0;

/**
 * @param {{id:string, name:string, system:object, buff?:{kind:string, createdAt?:number}|null}[]} handles
 *   the character's counting attributes (own and in containers); `buff` for those inside a buff
 * @param {{nullifies?:string[]}[]} nullify  active Nullify buffs: the attribute names they switch off
 * @param {object} settings  collectEffects' settings (attributeAdd / attributeSet: {name, value, key})
 * @param {Set<string>} [off]  keys already switched off
 * @param {{fraction:number, from:string}|null} [vulnerable]  an exposed Vulnerability: the share lost (1: all)
 * @returns {{suppress:string[], raise:Object<string,{levels:number, sources:string[]}>, notes:string[]}} Pure.
 */
export function attributeAdjustments(handles, nullify = [], settings = {}, off = new Set(), vulnerable = null) {
  const suppress = new Set(), raise = {}, notes = [];
  const live = () => handles.filter(h => !off.has(h.id) && !suppress.has(h.id) && h.system?.nesting !== "buff");
  const idOf = h => attributeIdentity(h.name, h.system);
  const level = h => n(h.system?.level) + n(raise[h.id]?.levels);
  const bump = (h, by, why) => {
    const r = (raise[h.id] ??= { levels: 0, sources: [] });
    r.levels += by;
    r.sources.push(why);
  };

  // 1. Nullify.
  const nullified = new Set(nullify.flatMap(b => (b.nullifies ?? []).map(x => String(x).trim().toLowerCase())));
  for (const h of live()) if (nullified.has(idOf(h))) suppress.add(h.id);

  // 2. The newest Transfer of each attribute.
  const transfers = new Map();
  for (const h of live().filter(x => x.buff?.kind === "transfer")) {
    const id = idOf(h), best = transfers.get(id);
    if (!best || n(h.buff.createdAt) > n(best.buff.createdAt)) { if (best) suppress.add(best.id); transfers.set(id, h); }
    else suppress.add(h.id);
  }

  // 3. Sets: Mimic copies (only when higher than the own total) and Set effects; the highest counts.
  const setEffects = new Map();
  for (const r of settings.attributeSet ?? []) {
    const id = String(r.key ?? "").trim().toLowerCase();
    if (id) (setEffects.get(id) ?? setEffects.set(id, []).get(id)).push({ value: Math.max(0, Math.trunc(n(r.value))), from: r.name });
  }
  const ids = new Set([...setEffects.keys(), ...live().filter(h => h.buff?.kind === "mimic").map(idOf)]);
  for (const id of ids) {
    if (transfers.has(id)) continue;
    const of = live().filter(h => idOf(h) === id);
    const own = of.filter(h => !h.buff);
    const ownTotal = own.reduce((t, h) => t + level(h), 0);
    const copies = of.filter(h => h.buff?.kind === "mimic");
    const higher = copies.filter(h => level(h) > ownTotal);
    for (const c of copies) if (!higher.includes(c)) suppress.add(c.id);
    const bestCopy = higher.sort((a, b) => level(b) - level(a))[0] ?? null;
    const bestSet = (setEffects.get(id) ?? []).sort((a, b) => b.value - a.value)[0] ?? null;
    if (bestCopy && (!bestSet || level(bestCopy) >= bestSet.value)) {
      for (const c of higher) if (c !== bestCopy) suppress.add(c.id);
      for (const h of own) suppress.add(h.id);
      continue;
    }
    for (const c of higher) suppress.add(c.id);
    if (!bestSet) continue;
    if (!own.length) { notes.push(`${bestSet.from}: sets ${id} to ${bestSet.value}, but the character doesn't have it`); continue; }
    const carrier = own.slice().sort((a, b) => level(b) - level(a))[0];
    for (const h of own) if (h !== carrier) suppress.add(h.id);
    bump(carrier, bestSet.value - level(carrier), `set to ${bestSet.value} by ${bestSet.from}`);
  }

  // 4. Add effects, on the strongest source still counting.
  const adds = new Map();
  for (const r of settings.attributeAdd ?? []) {
    const id = String(r.key ?? "").trim().toLowerCase(), v = Math.trunc(n(r.value));
    if (id && v) (adds.get(id) ?? adds.set(id, []).get(id)).push({ value: v, from: r.name });
  }
  for (const [id, list] of adds) {
    const carrier = live().filter(h => idOf(h) === id).sort((a, b) => level(b) - level(a))[0];
    if (!carrier) { notes.push(`${list.map(a => a.from).join(", ")}: adds to ${id}, but the character doesn't have it`); continue; }
    const by = list.reduce((t, a) => t + a.value, 0);
    const room = Math.max(by, -level(carrier));   // never below level 0
    bump(carrier, room, list.map(a => `${a.from} ${a.value > 0 ? "+" : ""}${a.value}`).join(", "));
  }

  // 5. Vulnerability.
  if (vulnerable?.fraction >= 1) {
    for (const h of live()) suppress.add(h.id);
    notes.push(`${vulnerable.from}: no attributes work while exposed`);
  } else if (vulnerable?.fraction > 0) {
    const byId = new Map();
    for (const h of live().filter(x => !isContainer(x.system) && level(x) > 0)) (byId.get(idOf(h)) ?? byId.set(idOf(h), []).get(idOf(h))).push(h);
    for (const list of byId.values()) {
      let drop = Math.ceil(list.reduce((t, h) => t + level(h), 0) * vulnerable.fraction);
      for (const h of list.sort((a, b) => level(b) - level(a))) {
        const by = Math.min(drop, level(h));
        if (by > 0) bump(h, -by, `${vulnerable.from} −${by}`);
        drop -= by;
      }
    }
  }
  for (const [k, r] of Object.entries(raise)) if (!r.levels) delete raise[k];
  return { suppress: [...suppress], raise, notes };
}

/** The worst exposed Vulnerability among a character's defects: {fraction, from}, or null. 1 BP a quarter, 2 a half, 3 all. Pure. */
export function exposedVulnerability(defects = []) {
  const on = defects.filter(d => d?.system?.exposed && (d.system.effects ?? []).some(e => e?.target === "feature" && e.feature === "vulnerability"));
  if (!on.length) return null;
  const share = d => (Number(d.system.points) || 0) >= 3 ? 1 : (Number(d.system.points) || 0) >= 2 ? 0.5 : 0.25;
  const worst = on.sort((a, b) => share(b) - share(a))[0];
  return { fraction: share(worst), from: `${worst.name} (exposed)` };
}
