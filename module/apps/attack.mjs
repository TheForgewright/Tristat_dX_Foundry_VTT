/**
 * The Attack window (book pp. 63-66, Table 8-3). Opened by a weapon's or an attack skill's roll
 * button. Per-attack choices (called shots, Total Attack, extra targets, trick shots, situation)
 * are cleared each time; the weapon's Massive Damage boxes are saved on the weapon.
 *
 * Prepare (hold the attack, p. 72): saves the attack and its choices on the character with a
 * "Prepared attack" status. It can then be used as a defence from the Defence window, and lapses
 * at the start of the character's next turn.
 */
import {
  COMBAT_SKILLS, CALLED_SHOTS, AIM_OPTIONS, TWO_WEAPON_OPTIONS, TRICK_SHOTS, STRIKE_OPTIONS, SITUATION_OPTIONS, MUSCLE_SKILLS,
  GRAPPLE_MANOEUVRES, paceFromSpeed
} from "../config.mjs";
import { attackPlan, handsPenalty, heldPenalty, weaponBonuses, attachedBonuses, attachedAttack, entryAtPath, attributeAttackWeapon, throwDamage, THROW_SIZES, liftText, tkLiftText } from "../rules.mjs";
import { TK_MASS_BANDS } from "../config.mjs";
import { grappleOf, grappleRole, heldBy, freeHands, freeHandsUpdate, muchStrongerGuess, rollEscape, releaseAll } from "../grapple.mjs";
import { rollWeapon, rollCombatSkill, weaponIsMelee, resolveWeaponSkill } from "../rolls.mjs";
import { syncStatuses } from "../conditions.mjs";
import { combinationLevel, startCombination } from "../combination.mjs";
import { slowLevel, slowPreparation, preparations, startPreparing, endPreparing } from "../preparing.mjs";
import { useCosts, payEnergy, attributeAt } from "../energy.mjs";
import { useRestrictionsFor } from "../use-effects.mjs";
import { sizeDamageApplies } from "../size.mjs";
import { linkedDefects, maximumForceFloor } from "../linked-defects.mjs";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

const labels = table => Object.fromEntries(Object.entries(table).map(([k, v]) => [k, v.label]));

/** Default choices: nothing special. */
export function blankAttackOptions() {
  return { calledShot: "none", totalAttack: false, aim: "none", extraTargets: 0, weakerTargets: 0, muchWeakerTargets: 0,
    twoWeapons: "none", trickShot: "none", touch: false, strike: "normal", woundCap: 1, unaware: false, awkward: false, situational: 0,
    grapple: "none", freeHands: 2, muchStronger: false, offAttached: [], sizeDamage: null,
    ...Object.fromEntries(Object.keys(SITUATION_OPTIONS).map(k => [k, "none"])) };
}

/** What a saved attack refers to: { weapon } or { skill }, with its name and melee / ranged. */
export function attackSource(actor, { weaponId, skill, attributePath, vehicleUuid, throwObject } = {}) {
  // Throwing a heavy object (p. 64): something they carry (it stays in their inventory) or something nearby.
  if (throwObject) {
    const item = throwObject.itemId ? actor.items.get(throwObject.itemId) ?? null : null;
    const key = COMBAT_SKILLS[throwObject.skill]?.kind === "attack" ? throwObject.skill : "thrownWeapons";
    return { throwObject, item, skill: key, name: `Throw ${item?.name ?? (throwObject.name || "an object")}`, kind: "ranged" };
  }
  // A vehicle's mounted weapon, fired by its driver with the driver's skill.
  if (vehicleUuid && weaponId) {
    const vehicle = globalThis.fromUuidSync?.(vehicleUuid);
    const weapon = vehicle?.items?.get(weaponId);
    return weapon ? { weapon, name: `${weapon.name} (${vehicle.name})`, kind: weaponIsMelee(weapon) ? "melee" : "ranged" } : null;
  }
  // An attribute used against a target (p. 71), on the character or inside one of its containers.
  if (attributePath) {
    const [rootId, ...rest] = String(attributePath).split("/");
    const root = actor.items.get(rootId);
    const at = rest.length ? entryAtPath(root?._source?.system ?? root?.system, rest.join("/")) : (root ? { system: root.system, name: root.name, img: root.img } : null);
    if (!at?.system?.attack?.enabled) return null;
    const name = at.name ?? root.name;
    return { weapon: attributeAttackWeapon(name, at.img ?? root.img, at.system), attribute: true, attributeKey: String(attributePath), name, kind: "ranged" };
  }
  if (weaponId) {
    const weapon = actor.items.get(weaponId);
    return weapon ? { weapon, name: weapon.name, kind: weaponIsMelee(weapon) ? "melee" : "ranged" } : null;
  }
  if (COMBAT_SKILLS[skill]?.kind === "attack") return { skill, name: COMBAT_SKILLS[skill].label, kind: MUSCLE_SKILLS.includes(skill) ? "melee" : "ranged" };
  return null;
}

/** What can be thrown from the inventory: weapons, armour and gear (not vehicles). */
export function throwableItems(actor) {
  return (actor.items ?? []).filter(i => ["weapon", "armor", "gear"].includes(i.type) && !i.flags?.["tristat-dx"]?.vehicleSource && !i.flags?.["tristat-dx"]?.vehicleActor);
}

/**
 * A throw's damage and defence penalty from the window's choices and the thrower: by muscle (p. 64: ACV +
 * Superstrength + 10 a BP of size), or by Telekinesis (p. 39: by the object's mass, no ACV or Superstrength;
 * the band's damage can be changed). Big objects are harder to dodge either way: defences −1 a BP.
 */
export function throwPlan(actor, t) {
  const md = (actor.system.massiveDamage ?? []).filter(m => (t.massive ?? []).includes(m.id));
  if (t.by === "telekinesis") {
    const band = TK_MASS_BANDS[Math.max(0, Math.min(TK_MASS_BANDS.length - 1, Number(t.band) || 0))];
    const base = Math.max(0, t.tkDamage === null || t.tkDamage === undefined || t.tkDamage === "" ? band.damage : Number(t.tkDamage) || 0);
    const massive = md.reduce((s, m) => s + (Number(m.amount) || 0), 0);
    const r = throwDamage({ muscle: 0, massive, size: t.size });
    const amount = base + massive;
    const parts = [`Telekinesis, ${band.label.toLowerCase()} ${base}${band.range ? ` (book ${band.range})` : ""}`, ...md.map(m => `${m.name} ${m.amount}`)];
    return { ...r, amount, muscle: 0, massive, acv: 0, total: amount, detail: parts.join(" + "), parts, telekinesis: true, band };
  }
  const muscle = Number(actor.system.muscleDamage) || 0;
  const massive = md.reduce((s, m) => s + (Number(m.amount) || 0), 0);
  const r = throwDamage({ muscle, massive, size: t.size });
  const acv = Number(actor.system.acv) || 0;
  const parts = [`ACV ${acv}`, ...(muscle ? [`Superstrength ${muscle}`] : []), ...md.map(m => `${m.name} ${m.amount}`), ...(r.size ? [`size ${r.size} BP × 10 = ${10 * r.size}`] : [])];
  return { ...r, muscle, massive, acv, total: r.amount + acv, detail: parts.slice(1).join(" + "), parts };
}

/** The attribute behind an attribute attack, on the character or inside a container (for its per-use Energy). */
function attributeItem(actor, src) {
  return src?.attributeKey ? attributeAt(actor.items, src.attributeKey) : null;
}

/**
 * Grappling's effect on an attack (pp. 64-65): the manoeuvre's own modifier; while held, −4 on melee
 * (−8 on other attacks, which need free movement; halved when much stronger) and the free-hands penalty.
 */
export function grappleAdjust(actor, o, kind) {
  const parts = [], notes = [];
  let mod = 0;
  const add = (amount, label) => { if (amount) { mod += amount; parts.push(`${label} ${amount > 0 ? "+" : ""}${amount}`); } };
  add(GRAPPLE_MANOEUVRES[o.grapple]?.mod ?? 0, "grapple");
  // Fighting from the ground (p. 65): Foundry's Prone status, −4 on all attacks.
  if (actor.statuses?.has?.("prone")) add(-4, "prone");
  const g = grappleOf(actor);
  if (g && o.grapple !== "escape") {
    const base = heldPenalty({ muchStronger: o.muchStronger });
    add(kind === "melee" ? base : base * 2, `held by ${g.byName}`);
    add(handsPenalty(g.attackerHands, o.freeHands), "fewer free hands");
  }
  return { mod, parts, notes };
}

/** What an attack rolls against before the window's choices: its skill, or for an attribute its Stat. */
export function attackBase(actor, src) {
  if (src?.weapon) return resolveWeaponSkill(actor, src.weapon.system.skill)?.target ?? 0;
  if (src?.skill) return actor.system.combat?.[src.skill]?.target ?? 0;
  return 0;
}

/**
 * Roll an attack with the window's choices (including a grapple manoeuvre). `extraNotes` go on the card. With `ref`
 * (the window's), a failed Unreliable Power check holds the attack: returns { held: true }, and its card offers to
 * roll it anyway. `paidNotes`: rolled anyway, its costs were taken already (these are their card lines).
 */
export async function rollAttack(actor, src, options, extraNotes = [], { ref = null, prepId = "", paidNotes = null } = {}) {
  const saKey = src.weapon?.getFlag?.("tristat-dx", "specialAttack");
  const used = src.attribute ? attributeItem(actor, src) : saKey ? attributeAt(actor.items, saKey) : null;
  let costs = paidNotes;
  if (!costs) {
    // Energy: Uses Energy and per-use costs are taken when the attack is made; short, it's refused.
    const vehicle = src.weapon?.parent?.type === "vehicle" ? src.weapon.parent : null;
    const paid = await payEnergy(actor, useCosts(actor, src.attribute ? { attribute: attributeItem(actor, src) } : { weapon: src.weapon }), { vehicle });
    if (paid === null) return null;
    // Restriction effects on the attribute used: Health cost, a check, a duration.
    const r = used ? await useRestrictionsFor(actor, used, ref ? { attack: { ref, options, extraNotes, prepId, notes: paid ? [paid] : [] } } : {}) : { lines: [], held: false };
    if (r.held) return { held: true };
    costs = [...(paid ? [paid] : []), ...r.lines];
  }
  const plan = attackPlan(options, src.kind);
  plan.notes.push(...extraNotes, ...costs);
  // Maximum Force (p. 53) on a Special Attack: its damage can't be held back.
  const force = used ? linkedDefects(actor.items, used.id, "maximumForce")[0] : null;
  if (force) plan.notes.push(`${force.name}: ${used.name}'s damage can't be held back (at least level ${maximumForceFloor(actor.items, used.id)}).`);
  // A weak-point called shot (p. 57): carried to Apply hit, where the target's side says whether it hit the weak point.
  plan.calledShot = String(options.calledShot ?? "").startsWith("weak") ? options.calledShot : "";
  // Size damage (Shrink, Diminutive): the window's box when it was shown; otherwise decided on Apply hit.
  if (typeof options.sizeDamage === "boolean") plan.sizeDamage = options.sizeDamage;
  const adj = grappleAdjust(actor, options, src.kind);
  plan.mod += adj.mod;
  plan.parts.push(...adj.parts);
  // Gadgets attached to the weapon (a laser sight): their attack bonus, unless switched off for this attack.
  if (src.weapon) {
    const att = attachedAttack(src.weapon.system, options.offAttached);
    plan.mod += att.mod;
    plan.parts.push(...att.parts);
  }
  // Throwing a heavy object (p. 64): fixed damage, defences at −1 per BP; the object takes the same damage.
  if (src.throwObject) {
    const t = throwPlan(actor, src.throwObject);
    plan.damageOverride = { amount: t.amount, source: t.telekinesis ? "telekinesis" : "throw", detail: t.detail || "" };
    plan.awkwardThrow = -t.defence;
    plan.heavyThrow = true;
    if (t.telekinesis) plan.noAcv = true;   // damage by mass (p. 39)
    plan.notes.push(t.telekinesis
      ? `Thrown with Telekinesis: ${src.item?.name ?? (src.throwObject.name || "an object")}${t.size ? `, Awkward Size ${t.size} BP (defences ${t.defence})` : ""}. A short-ranged thrown weapon; damage by its mass, no ACV. ${tkLiftText(actor.system)} (p. 39; the GM judges the object).`
      : `Thrown: ${src.item?.name ?? (src.throwObject.name || "an object")}${t.size ? `, Awkward Size ${t.size} BP (defences ${t.defence})` : ""}. Lifting it takes an action and throwing it another. ${liftText(actor.system)} (p. 64; the GM judges the object).`);
    if (src.item) plan.cardButtons = [{ cls: "thrown-damage", icon: "fa-solid fa-hammer", label: `Damage ${src.item.name} (${t.total})`,
      data: { "item-uuid": src.item.uuid, damage: t.total }, title: `The object takes the same damage as the target (p. 64), through its Armour. It stays in the inventory.` }];
    else plan.notes.push(`The object takes ${t.total} damage too.`);
  }
  // Mind Control used against a target: a timed condition, its Duration in rounds to start. (Nullify has its own
  // button and buff: nullify.mjs.)
  if (src.attribute) {
    const at = attributeItem(actor, src);
    const nm = `${(at?.system ?? at)?.baseName ?? ""} ${src.name}`;
    const kind = /\bmind control\b/i.test(nm) ? { name: "mind controlled", label: "Mind controlled" } : null;
    if (kind) {
      const { durationRounds } = await import("../ongoing.mjs");
      const { pmvMeaning } = await import("../rules.mjs");
      const pm = (at?.system ?? at)?.pmvs ?? {};
      let spr = 5; try { spr = Number(game.settings.get("tristat-dx", "secondsPerRound")) || 5; } catch { spr = 5; }
      plan.timed = { ...kind, rounds: durationRounds(pmvMeaning("duration", pm.duration, !!pm.reversed?.duration), spr) ?? 1 };
    }
  }
  const m = options.grapple;
  if (["grab", "pin", "grabWeapon", "throw"].includes(m)) {
    plan.grapple = { manoeuvre: m, holderUuid: actor.uuid, holderName: actor.name, attackerHands: Number(options.freeHands) || 0,
      label: { grab: "grab", pin: "pin", grabWeapon: "weapon grab", throw: "throw" }[m] };
    if (m !== "throw") plan.noDamage = true;
    // Throw: ACV + 5 + Superstrength (p. 65), no damage roll.
    if (m === "throw") plan.damageOverride = { amount: 5 + (Number(actor.system.muscleDamage) || 0), source: "throw 5 + Superstrength" };
  }
  return src.weapon ? rollWeapon(actor, src.weapon, plan) : rollCombatSkill(actor, src.skill, plan);
}

/** "Roll the attack anyway" on a failed Unreliable Power card: the attack it held, its costs already paid. */
export async function rollHeldAttack(actor, held, failedName = "") {
  const src = attackSource(actor, held.ref);
  if (!src) return ui.notifications.warn("That attack is no longer on the character.");
  const message = await rollAttack(actor, src, held.options ?? {}, [...(held.extraNotes ?? []), `Rolled anyway after ${failedName || "its check"} failed (GM's call).`],
    { paidNotes: held.notes ?? [] });
  if (message && held.prepId) await endPreparing(actor, held.prepId);
  return message;
}

/**
 * Lock (p. 65): automatic, ACV + Superstrength + Massive Damage (the weapon's counted ones), against
 * everyone this character holds. One card per held character, with Apply hit for them.
 */
export async function postLock(actor, src) {
  const muscle = Number(actor.system.muscleDamage) || 0;
  const md = src.weapon ? weaponBonuses(src.weapon.system, { massiveDamage: actor.system.massiveDamage }).reduce((t, b) => t + b.amount, 0) : 0;
  const total = (Number(actor.system.acv) || 0) + muscle + md;
  for (const target of heldBy(actor)) {
    const content = `<div class="tristat chat-card lock-card"><header class="card-header"><img src="${actor.img}" alt="" width="32" height="32"><h3>Lock on ${target.name}</h3></header>
      <p class="card-check">Automatic hit: <strong>${total}</strong> damage (ACV ${actor.system.acv}${muscle ? ` + Superstrength ${muscle}` : ""}${md ? ` + Massive Damage ${md}` : ""}; p. 65).</p>
      <p class="card-actions"><button type="button" class="apply-hit" data-damage="${total}" data-actor-uuid="${target.uuid}"><i class="fa-solid fa-burst"></i> Apply ${total} damage</button></p></div>`;
    await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), content });
  }
}

export class AttackWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["tristat", "attack-window"],
    window: { title: "Attack", icon: "fa-solid fa-crosshairs", resizable: true },
    position: { width: 520, height: "auto" },
    form: { handler: AttackWindow.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: { rollAttack: AttackWindow.#onRoll, startPreparing: AttackWindow.#onStartPreparing, prepareAttack: AttackWindow.#onPrepare, startCombination: AttackWindow.#onStartCombination, showSection: AttackWindow.#onShowSection, toggleMassiveDamage: AttackWindow.#onToggleMassiveDamage, toggleAttached: AttackWindow.#onToggleAttached }
  };

  static PARTS = { form: { template: "systems/tristat-dx/templates/apps/attack.hbs" } };

  /** @param {Actor} actor  @param {{weaponId?:string, skill?:string}} ref */
  constructor(actor, ref, options = {}) {
    super({ ...options, id: `tristat-attack-${actor.id}-${foundry.utils.randomID(6)}` });
    this.actor = actor;
    this.ref = ref;
    // Movement starts at the pace on the sheet's Speed box; changed here, for this attack only.
    this.options_ = { ...blankAttackOptions(), freeHands: freeHands(actor), muchStronger: muchStrongerGuess(actor), movement: paceFromSpeed(actor.system?.speedMeters) };
    if (ref?.throwObject) this.ref = { throwObject: { itemId: "", name: "", size: 0, skill: "thrownWeapons", massive: [], by: "muscle", band: 0, tkDamage: null, ...ref.throwObject } };
    this.section = null;   // which option section is open (one at a time, all shut to start)
  }

  get title() { return `Attack: ${attackSource(this.actor, this.ref)?.name ?? ""}`; }

  /** @override */
  async _prepareContext() {
    const src = attackSource(this.actor, this.ref);
    const o = this.options_;
    const plan = src ? attackPlan(o, src.kind) : null;
    const base = attackBase(this.actor, src);
    const counted = new Set(src?.weapon?.system.massiveDamage ?? []);
    const thrown = src?.throwObject ? this.#throwContext(src) : null;
    // Grappling: which manoeuvres this character can use, and what holding / being held costs.
    const role = grappleRole(this.actor);
    const g = grappleOf(this.actor);
    const manoeuvres = Object.fromEntries(Object.entries(GRAPPLE_MANOEUVRES)
      .filter(([k, m]) => m.who.includes(role) && (!g?.pinned || k === "escape")).map(([k, m]) => [k, m.label]));
    if (!manoeuvres[o.grapple]) o.grapple = Object.keys(manoeuvres)[0];
    const adj = src ? grappleAdjust(this.actor, o, src.kind) : { mod: 0, parts: [] };
    if (plan) { plan.mod += adj.mod; plan.parts.push(...adj.parts); }
    // Attached gadgets with an attack bonus: a box each in the Weapon section, ticked to start.
    const off = new Set(o.offAttached ?? []);
    const attached = src?.weapon ? attachedBonuses(src.weapon.system, "itemAttack").map(b => ({ ...b, on: !off.has(b.id), text: `${b.amount > 0 ? "+" : ""}${b.amount}` })) : [];
    const att = src?.weapon ? attachedAttack(src.weapon.system, o.offAttached) : { mod: 0, parts: [] };
    if (plan) { plan.mod += att.mod; plan.parts.push(...att.parts); }
    const massive = src?.weapon && !src.attribute ? (this.actor.system.massiveDamage ?? []) : [];
    // A targeted token that takes size damage (Shrink, Diminutive): whether this attacker is big enough.
    const small = [...(game.user?.targets ?? [])].map(t => t.actor).find(a => a && a !== this.actor && (Number(a.system?.incomingDamage) || 0) > 0);
    const sizeBox = small ? { name: small.name, amount: Number(small.system.incomingDamage) || 0,
      checked: typeof o.sizeDamage === "boolean" ? o.sizeDamage : sizeDamageApplies(this.actor.system, small.system) } : null;
    return {
      sizeBox,
      role, held: g, holding: heldBy(this.actor).map(a => a.name).join(", "), manoeuvres,
      noRoll: ["escape", "release", "lock"].includes(o.grapple),
      src, o, plan, base, isRanged: src?.kind === "ranged", isWound: o.strike === "wound", thrown,
      calledShotChoices: labels(CALLED_SHOTS), aimChoices: labels(AIM_OPTIONS), twoWeaponChoices: labels(TWO_WEAPON_OPTIONS),
      trickChoices: labels(TRICK_SHOTS), strikeChoices: labels(STRIKE_OPTIONS),
      movementChoices: Object.fromEntries(Object.entries(SITUATION_OPTIONS.movement.choices).map(([k, c]) => [k, c[0]])),
      situation: Object.entries(SITUATION_OPTIONS).filter(([key]) => key !== "movement").map(([key, cfg]) => ({ key, label: cfg.label, value: o[key], choices: Object.fromEntries(Object.entries(cfg.choices).map(([k, c]) => [k, c[0]])) })),
      massiveDamage: massive.map(md => ({ ...md, counted: counted.has(md.id) })),
      attached,
      prepared: this.actor.getFlag?.("tristat-dx", "prepared") ?? null,
      final: base + (plan?.mod ?? 0),
      // Section buttons, radio-style: how many choices in each are set away from the default.
      sections: [
        { id: "attack", label: "This attack", count: ["calledShot", "aim", "twoWeapons", "trickShot"].filter(k => o[k] !== "none").length
          + (o.strike !== "normal" ? 1 : 0) + ["extraTargets", "weakerTargets", "muchWeakerTargets"].filter(k => Number(o[k]) > 0).length
          + ["totalAttack", "touch", "unaware"].filter(k => o[k]).length },
        { id: "movement", label: "Movement", count: o.movement !== "none" ? 1 : 0 },
        { id: "situation", label: "Situation", count: Object.keys(SITUATION_OPTIONS).filter(k => k !== "movement" && o[k] !== "none").length + (o.awkward ? 1 : 0) },
        { id: "grapple", label: "Grapple", count: (o.grapple && o.grapple !== "none" ? 1 : 0) + (g ? 1 : 0) },
        ...(massive.length || attached.length ? [{ id: "weapon", label: "Weapon", count: (massive.length ? counted.size : 0) + attached.filter(a => a.on).length }] : [])
      ].map(s => ({ ...s, open: this.section === s.id })),
      section: this.section,
      // Slow (p. 36): Start preparing until a preparation for it exists, then Fire.
      slow: this.#slow(src),
      // Combination Attack (p. 15): from a Special Attack weapon, for a character with the attribute.
      canCombine: !!src?.weapon?.getFlag?.("tristat-dx", "specialAttack") && combinationLevel(this.actor) > 0
    };
  }

  /** The Object panel for a throw: what's thrown, its size, the skill, Massive Damage and the damage it'll do. */
  #throwContext(src) {
    const t = src.throwObject;
    const p = throwPlan(this.actor, t);
    return {
      itemChoices: { "": "Something nearby…", ...Object.fromEntries(throwableItems(this.actor).map(i => [i.id, i.name])) },
      itemId: t.itemId, name: t.name, size: String(p.size), sizeChoices: THROW_SIZES, skill: src.skill,
      skillChoices: Object.fromEntries(Object.entries(COMBAT_SKILLS).filter(([, c]) => c.kind === "attack").map(([k, c]) => [k, c.label])),
      massive: (this.actor.system.massiveDamage ?? []).map(m => ({ ...m, counted: (t.massive ?? []).includes(m.id) })),
      total: p.total, breakdown: p.parts.join(" + "), defence: p.defence ? `−${-p.defence}` : "", lift: liftText(this.actor.system),
      // Telekinesis (p. 39): a second way to throw, when the character has it.
      byChoices: (Number(this.actor.system.telekinesis?.levels) || 0) > 0 ? { muscle: "Muscle", telekinesis: "Telekinesis" } : null,
      by: t.by ?? "muscle", telekinesis: !!p.telekinesis, tkLift: tkLiftText(this.actor.system),
      bandChoices: Object.fromEntries(TK_MASS_BANDS.map((b, i) => [i, `${b.label} (${b.range ?? b.damage})`])), band: String(t.band ?? 0),
      tkDamage: p.telekinesis ? p.amount - p.massive : 0
    };
  }

  /** This attack's Slow state: { start, prep, left, text } or null when it isn't Slow. */
  #slow(src) {
    const level = src?.weapon ? slowLevel(src.weapon) : 0;
    if (!level) return null;
    const prep = this.#preparation();
    const book = slowPreparation(level);
    return { start: !prep, prep, text: book.long ? `takes ${book.long}` : `${book.count} action${book.count === 1 ? "" : "s"} to prepare`,
      left: prep && prep.count > 0 ? `Still ${prep.count} action${prep.count === 1 ? "" : "s"} to go (not enforced)` : "" };
  }

  /** The preparation for this attack, if the character has one going. */
  #preparation() {
    const id = this.options.preparedId;
    return preparations(this.actor).find(p => p.kind === "slow" && (id ? p.id === id : JSON.stringify(p.ref) === JSON.stringify(this.ref))) ?? null;
  }

  /** Start preparing a Slow attack (counted in actions). */
  static async #onStartPreparing() {
    const src = attackSource(this.actor, this.ref);
    if (!src?.weapon) return;
    const book = slowPreparation(slowLevel(src.weapon));
    if (!book) return;
    const started = await startPreparing(this.actor, { name: src.name, kind: "slow", count: book.count, long: book.long, ref: { ...this.ref } });
    if (started) this.close();
  }

  static async #onChange(event, form, formData) {
    const d = foundry.utils.expandObject(formData.object);
    if (this.ref.throwObject && d.throw) {
      const t = this.ref.throwObject;
      const band = d.throw.band !== undefined ? Number(d.throw.band) || 0 : t.band;
      // A new mass band starts from its damage; otherwise the damage typed in stays.
      const tkDamage = band !== t.band || (d.throw.by && d.throw.by !== t.by) ? null : d.throw.tkDamage !== undefined ? Number(d.throw.tkDamage) || 0 : t.tkDamage;
      Object.assign(t, { itemId: d.throw.itemId ?? t.itemId, name: d.throw.name ?? t.name, size: Number(d.throw.size ?? t.size) || 0, skill: d.throw.skill ?? t.skill,
        massive: Object.entries(d.throw.md ?? {}).filter(([, v]) => v).map(([k]) => k), by: d.throw.by ?? t.by, band, tkDamage });
    }
    for (const [k, v] of Object.entries(d)) {
      if (!(k in this.options_)) continue;
      this.options_[k] = typeof this.options_[k] === "number" ? Number(v) || 0 : typeof this.options_[k] === "boolean" ? !!v : v;
    }
    this.render();
  }

  static async #onRoll() {
    const src = attackSource(this.actor, this.ref);
    if (!src) return ui.notifications.warn("That attack is no longer on the character.");
    // Free hands are remembered for next time (whatever the player says).
    const hands = this.actor.isOwner ? freeHandsUpdate(this.actor, this.options_.freeHands) : null;
    if (hands) await this.actor.update(hands);
    const m = this.options_.grapple;
    if (m === "escape") { await rollEscape(this.actor); return this.close(); }
    if (m === "release") { await releaseAll(this.actor); ui.notifications.info(`${this.actor.name} lets go.`); return this.close(); }
    if (m === "lock") { await postLock(this.actor, src); return this.close(); }
    // A destroyed weapon, or one with HP knocked to 0, doesn't work until repaired (p. 82).
    const ws = src.weapon?.system;
    if (ws?.blockDamage?.destroyed) return ui.notifications.warn(`${src.weapon.name} is destroyed.`);
    if (ws && ws.hp?.max > 0 && !(ws.hp.value > 0)) return ui.notifications.warn(`${src.weapon.name} has no HP left: it doesn't work until repaired.`);
    if (grappleOf(this.actor)?.pinned) return ui.notifications.warn(`${this.actor.name} is pinned: the only option is to escape (p. 65).`);
    if (src.weapon && !resolveWeaponSkill(this.actor, src.weapon.system.skill)) return ui.notifications.warn(`Choose which skill ${src.weapon.name} rolls with first.`);
    const prep = this.#preparation();
    const message = await rollAttack(this.actor, src, this.options_, prep ? [`Prepared over ${prep.long || "several actions"} (Slow).`] : [],
      { ref: this.ref, prepId: prep?.id ?? "" });
    // A prepared Slow attack is used up when it fires (and its Energy was taken by the roll); held by Unreliable
    // Power, when it's rolled anyway.
    if (message && !message.held && prep) await endPreparing(this.actor, prep.id);
    if (message !== null) this.close();
  }

  /**
   * Ready the attack as a defence (p. 72): needs the attack's target
   * (the user's targeted token). Saved with its choices, what it rolls against and the target; a card
   * says the character readied a defence (nothing to answer). Lapses at the start of the next turn.
   */
  static async #onPrepare() {
    const src = attackSource(this.actor, this.ref);
    if (!src) return;
    const target = [...(game.user?.targets ?? [])].map(t => t.actor).find(a => a && a !== this.actor);
    if (!target) return ui.notifications.warn("Target the token this attack will be aimed at (the T key over it), then ready it.");
    const plan = attackPlan(this.options_, src.kind);
    const adj = grappleAdjust(this.actor, this.options_, src.kind);
    const rollTarget = attackBase(this.actor, src) + plan.mod + adj.mod;
    await this.actor.setFlag("tristat-dx", "prepared", { ...this.ref, name: src.name, options: { ...this.options_ },
      targetUuid: target.uuid, targetName: target.name, rollTarget, kind: src.kind, resist: !!src.attribute });
    await syncStatuses(this.actor);
    await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor: this.actor }),
      content: `<div class="tristat chat-card"><header class="card-header"><img src="${this.actor.img}" alt="" width="32" height="32"><h3>${this.actor.name} readied a defence</h3></header></div>` });
    this.close();
  }

  /** Open a section (closing the one open), or shut it when it's already open. */
  static #onShowSection(event, target) {
    const id = target.dataset.section;
    this.section = this.section === id ? null : id;
    this.render();
  }

  /** Start a Combination Attack with this Special Attack: a card others join from. */
  static async #onStartCombination() {
    const src = attackSource(this.actor, this.ref);
    if (!src?.weapon) return;
    await startCombination(this.actor, src.weapon);
    this.close();
  }

  /** Massive Damage stays with the weapon (saved on it), unlike the per-attack choices. */
  /** An attached gadget's attack bonus, on or off for this attack only (a sight that can't be used this time). */
  static #onToggleAttached(event, target) {
    const off = new Set(this.options_.offAttached ?? []);
    if (target.checked) off.delete(target.dataset.attached); else off.add(target.dataset.attached);
    this.options_.offAttached = [...off];
    this.render();
  }

  static async #onToggleMassiveDamage(event, target) {
    const weapon = attackSource(this.actor, this.ref)?.weapon;
    if (!weapon) return;
    const ids = new Set(weapon.system.massiveDamage ?? []);
    if (target.checked) ids.add(target.dataset.md); else ids.delete(target.dataset.md);
    await weapon.update({ "system.massiveDamage": [...ids] });
    this.render();
  }
}
