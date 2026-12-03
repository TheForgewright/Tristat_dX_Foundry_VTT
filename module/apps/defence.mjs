/**
 * The Defence window (book pp. 67-68, 72). Opened from an attack card's Defend button (filled in
 * with that attack) or from a defence button on the character sheet (the player types the attack
 * in). A defence can't be rolled until the window knows the attack.
 *
 * Defence types:
 * - Dodge / Parry: Ranged Defence against ranged attacks; against melee, Melee Defence (parrying
 *   with a weapon) or Unarmed Defence (dodging, or blocking with the body).
 * - Block: +2; a shield, a weapon or another object takes the blow and its Armour stops that much
 *   damage. Melee and unarmed attacks only, unless the character has Block Ranged Attacks.
 * - Total Defence: +2 per attack given up this round.
 * - Attribute defence: activating an automatic attribute (Teleport, Speed...) in time; a normal
 *   defence check that names the attribute.
 * A critical hit (natural 2) or a surprised defender can't defend (p. 68). An Undetectable attack is −8.
 */
import { updateAttributes, attributeHandles } from "../attribute-access.mjs";
import { COMBAT_SKILLS, SITUATION_OPTIONS, paceFromSpeed } from "../config.mjs";
import { rollDefence, defendingActors, hitButtons, rollHitDamage, landHit, postHitCard, throughOwnFields } from "../rolls.mjs";
import { attackSource, rollAttack } from "./attack.mjs";
import { syncStatuses } from "../conditions.mjs";
import { handsPenalty, heldPenalty, blockResult, objectArmour, blockWear, isNaturalWeapon, penetratedProtection, marginDefence } from "../rules.mjs";
import { grappleOf, freeHands, muchStrongerGuess } from "../grapple.mjs";
import { sizeDamageApplies } from "../size.mjs";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

export const DEFENCE_TYPES = {
  dodge: "Dodge / Parry",
  block: "Block (+2)",
  total: "Total Defence (+2 per attack given up)",
  attribute: "Attribute defence",
  prepared: "Use prepared attack"
};
/**
 * Defending someone else (book p. 68): push or pull them clear (a dodge, with Table 8-5's
 * penalties), block for them with an object (what gets past it reaches them), or take the hit yourself (a Block
 * check; the damage lands on the protector). Each counts as one of the protector's defences this round.
 */
export const PROTECT_TYPES = {
  pushClear: "Push or pull clear",
  blockFor: "Block for them (+2)",
  bodyBlock: "Take the hit yourself (+2)"
};
/** Table 8-5 (p. 68): defending others. */
export const PROTECT_SITUATION = {
  range: { label: "Where they are", choices: { reach: ["Within reach (−2)", -2], medium: ["Medium range (−4)", -4], long: ["Long range (−6)", -6] } },
  targetAwkward: { label: "They're in an awkward position", amount: -2 },
  defenderAwkward: { label: "You're in an awkward position", amount: -2 },
  concealment: { label: "They're hidden by", choices: { none: ["Nothing", 0], light: ["Trees or bush (−2)", -2], heavy: ["Darkness or smoke (−4)", -4] } }
};
/** Table 8-5's modifiers for the window's choices. */
export function protectExtras(o = {}) {
  const out = [];
  const r = PROTECT_SITUATION.range.choices[o.range ?? "reach"];
  if (r) out.push({ label: r[0].replace(/ \(.*\)$/, "").toLowerCase(), amount: r[1] });
  if (o.targetAwkward) out.push({ label: "they're awkwardly placed", amount: -2 });
  if (o.defenderAwkward) out.push({ label: "you're awkwardly placed", amount: -2 });
  const c = PROTECT_SITUATION.concealment.choices[o.concealment ?? "none"];
  if (c?.[1]) out.push({ label: `hidden by ${c[0].replace(/ \(.*\)$/, "").toLowerCase()}`, amount: c[1] });
  return out;
}

/** The two buttons a landed hit carries until it's settled: Take damage, or someone defends for them. */
export function pendingButtons(target, attack) {
  const dmg = !attack?.hit?.noDamage && !attack?.effectOnly;
  return [
    { cls: "take-damage", label: dmg ? "Take damage" : "Take the hit", icon: "fa-solid fa-burst", data: { "target-uuid": target.uuid }, title: `${target.name} takes it: the damage is rolled now` },
    { cls: "defend-other", label: `Defend ${target.name}`, icon: "fa-solid fa-user-shield", data: { "target-uuid": target.uuid }, title: "Someone else defends for them: your selected token (or your character) opens the Defence window" }
  ];
}

/** A card for a hit that landed with no check of its own (no defence, a failed readied defence). */
export async function postPendingHit(speaker, target, attack, { title, notes = [], defenders = [] } = {}) {
  const content = await foundry.applications.handlebars.renderTemplate("systems/tristat-dx/templates/chat/roll-card.hbs", {
    title, subtitle: `${attack.name || "An attack"}${attack.attackerName ? ` from ${attack.attackerName}` : ""}`, img: speaker.img,
    diceLabel: "", noCheck: true, notes, damage: null, landNotes: [], buttons: pendingButtons(target, attack), options: []
  });
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor: speaker }), content,
    flags: { "tristat-dx": { pending: { attack, targetUuid: target.uuid, defenders } } } });
}

const BLOCK_BONUS = 2;
const TOTAL_BONUS = 2;
const UNDETECTABLE = -8;

/** The defence skills that fit the attack (p. 67). */
export function defenceSkillChoices(kind) {
  const keys = kind === "ranged" ? ["rangedDefense"] : ["meleeDefense", "unarmedDefense"];
  return Object.fromEntries(keys.map(k => [k, COMBAT_SKILLS[k].label]));
}

/**
 * What the defence roll is against. Pure. The attack's damage isn't known yet: it is rolled after
 * the defence, when the hit lands, so a block's result comes on the card.
 * @param {object} p
 * @param {object} p.attack       { hit, kind, crit, undetectable, ... } (no `hit` = not entered yet)
 * @param {string} p.type         a DEFENCE_TYPES key
 * @param {number} p.skillTarget  the chosen defence skill's Total
 * @param {number} [p.sacrificed]    attacks given up (Total Defence)
 * @param {number} [p.situational]
 * @param {boolean} [p.canBlockRanged]
 * @returns {{ready:boolean, reason:string, needsAttack:boolean, target:number, parts:string[]}}
 */
export function defencePlan({ attack, type, skillTarget, sacrificed = 1, situational = 0, canBlockRanged = false, extra = [], pinned = false }) {
  const out = { ready: false, reason: "", needsAttack: false, target: 0, parts: [] };
  if (!attack?.hit) {
    out.reason = "Fill in the incoming attack first (Attack, below).";
    out.needsAttack = true;
    return out;
  }
  if (attack.crit) { out.reason = "A critical hit (natural 2) can't be defended against (p. 68)."; return out; }
  if (attack.unaware) { out.reason = "The target was unaware of the attack or couldn't move: no defence (p. 67)."; return out; }
  if (pinned) { out.reason = "Pinned: no defence until free (p. 65)."; return out; }
  if (type === "block" && attack.kind === "ranged" && !canBlockRanged) {
    out.reason = "A Block only works against melee and unarmed attacks without the Block Ranged Attacks technique (p. 67).";
    return out;
  }
  let target = Number(skillTarget) || 0;
  out.parts.push(`skill ${target}`);
  if (type === "block") { target += BLOCK_BONUS; out.parts.push(`Block +${BLOCK_BONUS}`); }
  if (type === "total") { const b = TOTAL_BONUS * Math.max(1, Number(sacrificed) || 1); target += b; out.parts.push(`Total Defence +${b}`); }
  if (attack.undetectable) { target += UNDETECTABLE; out.parts.push(`Undetectable ${UNDETECTABLE}`); }
  if (Number(attack.trickShot)) { target += Number(attack.trickShot); out.parts.push(`trick shot ${attack.trickShot}`); }   // p. 65
  for (const e of extra ?? []) if (Number(e.amount)) { target += Number(e.amount); out.parts.push(`${e.label} ${Number(e.amount) > 0 ? "+" : ""}${Number(e.amount)}`); }
  if (Number(situational)) { target += Number(situational); out.parts.push(`situational ${Number(situational) > 0 ? "+" : ""}${Number(situational)}`); }
  return { ...out, ready: true, target };
}

/** A typed-in attack (Defence window opened from the sheet): what its hit will do once it lands. */
export function enteredHit(entry, crit = false) {
  if (entry?.damage === "" || entry?.damage === null || entry?.damage === undefined || !Number.isFinite(Number(entry.damage))) return null;
  return { amount: Math.max(0, Number(entry.damage)), acv: Math.max(0, Number(entry.acv) || 0), source: "damage", detail: "", critical: !!crit, full: false,
    ranksDown: 0, incapacitate: false, woundCap: 0, knockback: null, acvKnockback: 0, effectOnly: false, drain: null };
}

export class DefenceWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    tag: "form",
    classes: ["tristat", "defence-window"],
    window: { title: "Defence", icon: "fa-solid fa-shield-halved", resizable: true },
    position: { width: 460, height: "auto" },
    form: { handler: DefenceWindow.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: { rollDefence: DefenceWindow.#onRoll, takeHit: DefenceWindow.#onTakeHit, setType: DefenceWindow.#onSetType, showSection: DefenceWindow.#onShowSection }
  };

  static PARTS = { form: { template: "systems/tristat-dx/templates/apps/defence.hbs" } };

  /**
   * @param {Actor} actor             the defender
   * @param {object|null} attack      from an attack card, or null (typed in)
   * @param {object} [opts]
   * @param {string} [opts.skill]     a defence skill to start with (from a sheet button)
   */
  constructor(actor, attack = null, { skill, hitTarget = null, protect = null, sourceMessage = null, defenders = [] } = {}, options = {}) {
    super({ ...options, id: `tristat-defence-${actor.id}-${foundry.utils.randomID(6)}` });
    this.actor = actor;
    // Defending someone else (p. 68): the hit is theirs; this character makes the defence.
    this.protect = protect;
    this.sourceMessage = sourceMessage;
    this.defenders = [...defenders];
    // A vehicle under attack: its driver defends, and the hit lands on the vehicle (p. 66).
    this.hitTarget = protect ?? hitTarget ?? actor;
    // From a card, the attack is filled in. Typed in from the sheet (or a card from before damage moved to the
    // defence, which has no `hit`): name, damage (before ACV), the attacker's ACV, kind, Undetectable, critical.
    this.fromCard = !!attack?.hit;
    this.attack = this.fromCard ? { ...attack } : { name: attack?.name ?? "", hit: null, entry: { damage: "", acv: "" }, kind: attack?.kind ?? (skill === "rangedDefense" ? "ranged" : "melee"), crit: false, undetectable: !!attack?.undetectable };
    this.state_ = { type: "dodge", skill: skill ?? "", block: "", otherArmour: 0, otherName: "", sacrificed: 1, attribute: "", situational: 0,
      freeHands: freeHands(actor), muchStronger: muchStrongerGuess(actor), twoHandsOnWeapon: false,
      range: "reach", targetAwkward: false, defenderAwkward: false, concealment: "none",
      // Running or sprinting penalises Block defences, not Parry or Dodge (p. 66): from the sheet's Speed box.
      movement: paceFromSpeed(actor.system?.speedMeters) };
    if (protect) this.state_.type = "pushClear";
    // Which option section is open (one at a time). A typed-in attack starts on Attack.
    this.section = this.fromCard ? null : "attack";
  }

  get title() {
    if (this.protect) return `Defending ${this.protect.name}: ${this.actor.name}`;
    return this.hitTarget !== this.actor ? `Defence: ${this.hitTarget.name} (driven by ${this.actor.name})` : `Defence: ${this.actor.name}`;
  }

  /** The defence type as the plan sees it: blocking for someone or with your body is a Block; pushing is a dodge. */
  #planType() {
    const t = this.state_.type;
    return t === "blockFor" || t === "bodyBlock" ? "block" : t === "pushClear" ? "dodge" : t;
  }

  /** Objects the character can block with: worn shields and its weapons (by their Armour). */
  /**
   * What the character can block with: weapons (as static objects), worn shields, equipment
   * marked "can block" on its item sheet, or another object typed in here. Destroyed items are left out.
   */
  #blockChoices() {
    const items = this.actor.items ?? [];
    const out = {};
    for (const i of items) {
      if (i.system?.blockDamage?.destroyed) continue;
      // Natural Weapons don't block: claws, fangs, a headbutt dodge or parry (Dodge / Parry).
      if (i.type === "weapon" && isNaturalWeapon(i)) continue;
      if (i.type === "weapon") out[i.id] = `${i.name} (Armour ${objectArmour(i)}${i.system.hp?.max > 0 ? `, HP ${i.system.hp.value}/${i.system.hp.max}` : ""})`;
      if (i.type === "armor" && i.system.kind === "shield" && i.system.equipped) out[i.id] = `${i.name} (Armour ${objectArmour(i)})`;
      if (i.type === "gear" && i.system.canBlock) out[i.id] = `${i.name} (Armour ${i.system.blockArmour ?? 0})`;
    }
    // Shield Only Force Fields (p. 20): up, they're interposed with a Block Defence.
    for (const f of this.#shieldFields()) out[`ff:${f.id}`] = `${f.name} (stops ${f.rating})`;
    out.other = "Other item";
    return out;
  }

  /** The character's up Shield Only Force Fields. */
  #shieldFields() {
    return (this.actor.system?.forceFields ?? []).filter(f => f.up && f.shieldOnly && f.rating > 0);
  }

  /** The attack the character holds (Attack window's Prepare), if any. */
  #prepared() {
    return this.actor.getFlag?.("tristat-dx", "prepared") ?? null;
  }

  #blockArmour() {
    if (this.state_.block === "other" || !this.state_.block) return Number(this.state_.otherArmour) || 0;
    if (String(this.state_.block).startsWith("ff:")) return 0;
    return objectArmour(this.actor.items.get(this.state_.block));
  }

  #plan() {
    const skills = defenceSkillChoices(this.attack.kind);
    if (!skills[this.state_.skill]) this.state_.skill = this.#planType() === "block" || this.attack.kind === "ranged" ? Object.keys(skills)[0] : (skills.unarmedDefense ? "unarmedDefense" : Object.keys(skills)[0]);
    const canBlockRanged = attributeHandles(this.actor).some(i => (i.system.options ?? []).some(o => o.key === "blockRangedAttacks" && o.level > 0));
    // Grappling (pp. 64-65): against a grapple, the grabber's extra free hands; while held, −4 (−8 against ranged; halved
    // when much stronger) and the holder's extra free hands; pinned: no defence. Grab a weapon: +2 holding it with 2+ hands.
    const extra = [];
    const ag = this.attack.grapple;
    if (ag) {
      extra.push({ label: "grabber's extra free hands", amount: handsPenalty(ag.attackerHands, this.state_.freeHands) });
      if (ag.manoeuvre === "grabWeapon" && this.state_.twoHandsOnWeapon) extra.push({ label: "weapon held in 2+ hands", amount: 2 });
    }
    // Fighting from the ground (p. 65): Foundry's Prone status, −4 on all defences.
    if (this.actor.statuses?.has?.("prone")) extra.push({ label: "prone", amount: -4 });
    if (Number(this.attack.combination)) extra.push({ label: "Combination Attack", amount: -Number(this.attack.combination) });
    // Moving fast (Table 8-2, p. 66): Block defences only.
    if (["block", "blockFor", "bodyBlock"].includes(this.state_.type)) {
      const pace = SITUATION_OPTIONS.movement.choices[this.state_.movement];
      if (pace?.[1]) extra.push({ label: `moving (${this.state_.movement})`, amount: pace[1] });
    }
    if (Number(this.attack.awkwardThrow)) extra.push({ label: "big thrown object", amount: -Number(this.attack.awkwardThrow) });   // p. 64
    const held = grappleOf(this.actor);
    if (held) {
      const base = heldPenalty({ muchStronger: this.state_.muchStronger });
      extra.push({ label: `held by ${held.byName}`, amount: this.attack.kind === "ranged" ? base * 2 : base });
      extra.push({ label: "holder's extra free hands", amount: handsPenalty(held.attackerHands, this.state_.freeHands) });
    }
    // Pushing someone clear (p. 68): Table 8-5's penalties.
    if (this.state_.type === "pushClear") extra.push(...protectExtras(this.state_));
    const plan = defencePlan({ extra, pinned: !!held?.pinned,
        attack: this.attack, type: this.#planType(), skillTarget: (this.actor.system.combat?.[this.state_.skill]?.target ?? ((Number(this.actor.system.dcv) || 0) + (Number(this.actor.system.checkMods?.combat) || 0)))
          + (this.hitTarget?.type === "vehicle" ? Math.trunc(Number(this.hitTarget.system?.mechaBonus?.dcv) || 0) : 0),   // a mecha's own Defence Combat Mastery
        sacrificed: this.state_.sacrificed, situational: this.state_.situational, canBlockRanged
      });
    // Table 8-5: no defending someone else against an Undetectable attacker.
    if (this.protect && this.attack.undetectable && plan.ready) Object.assign(plan, { ready: false, reason: "You can't defend someone else against an Undetectable attacker (p. 68)." });
    return { skills, plan };
  }

  /** @override */
  async _prepareContext() {
    const { skills, plan } = this.#plan();
    const ag = this.attack.grapple ?? null, held = grappleOf(this.actor);
    const attrs = attributeHandles(this.actor);   // in containers too
    if ((this.state_.type === "block" || this.state_.type === "blockFor") && !this.state_.block) this.state_.block = Object.keys(this.#blockChoices())[0];
    const typeTable = this.protect ? PROTECT_TYPES : Object.fromEntries(Object.entries(DEFENCE_TYPES).filter(([k]) => k !== "prepared" || this.#prepared()));
    // Size damage on the character hit (Shrink, Diminutive): whether the attacker is big enough.
    const extra = Number(this.hitTarget?.system?.incomingDamage) || 0;
    const attacker = this.attack.attackerUuid ? globalThis.fromUuidSync?.(this.attack.attackerUuid) : null;
    const sizeBox = extra > 0 && this.attack.hit ? { amount: extra,
      checked: typeof this.attack.sizeDamage === "boolean" ? this.attack.sizeDamage : sizeDamageApplies(attacker?.system, this.hitTarget.system) } : null;
    return {
      sizeBox,
      actor: this.actor, attack: this.attack, fromCard: this.fromCard, state: this.state_,
      // "Use prepared attack" only while the character holds one (p. 72).
      typeChoices: Object.fromEntries(Object.entries(DEFENCE_TYPES).filter(([k]) => k !== "prepared" || this.#prepared())
        .map(([k, v]) => [k, k === "prepared" ? `Defend with readied attack: ${this.#prepared()?.name ?? ""}` : v])),
      prepared: this.#prepared(), isPrepared: this.state_.type === "prepared", kindChoices: { melee: "Melee / unarmed", ranged: "Ranged" },
      skillChoices: skills, blockChoices: this.#blockChoices(), isBlock: this.state_.type === "block" || this.state_.type === "blockFor", isTotal: this.state_.type === "total",
      isAttribute: this.state_.type === "attribute", isOther: this.state_.block === "other",
      attributeChoices: { "": "— Choose —", ...Object.fromEntries(attrs.map(a => [a.id, a.name])) },
      grapple: ag, held, needsHands: !!(ag || held), isGrabWeapon: ag?.manoeuvre === "grabWeapon",
      // Defence types as buttons up front; option sections below, radio-style.
      types: Object.entries(typeTable)
        .map(([k, v]) => ({ id: k, label: k === "prepared" ? `Readied: ${this.#prepared()?.name ?? ""}` : v.replace(/ \(.*\)$/, ""), active: this.state_.type === k })),
      protect: this.protect, isPush: this.state_.type === "pushClear", isBody: this.state_.type === "bodyBlock",
      protectRange: Object.fromEntries(Object.entries(PROTECT_SITUATION.range.choices).map(([k, v]) => [k, v[0]])),
      protectConcealment: Object.fromEntries(Object.entries(PROTECT_SITUATION.concealment.choices).map(([k, v]) => [k, v[0]])),
      sections: [
        { id: "attack", label: "Attack", count: 0, missing: !this.attack.hit },
        ...(this.state_.type === "block" || this.state_.type === "blockFor" ? [{ id: "block", label: "Block with", count: 0 }] : []),
        ...(["block", "blockFor", "bodyBlock"].includes(this.state_.type) ? [{ id: "movement", label: "Movement", count: this.state_.movement !== "none" ? 1 : 0 }] : []),
        ...(this.state_.type === "pushClear" ? [{ id: "protect", label: "Situation", count: protectExtras(this.state_).filter(e => e.amount !== -2 || e.label !== "within reach").length }] : []),
        ...(this.state_.type === "total" ? [{ id: "total", label: "Attacks given up", count: Number(this.state_.sacrificed) > 1 ? 1 : 0 }] : []),
        ...(this.state_.type === "attribute" ? [{ id: "attribute", label: "Attribute", count: this.state_.attribute ? 1 : 0 }] : []),
        ...(ag || held ? [{ id: "grapple", label: "Grapple", count: 1 }] : [])
      ].map(s => ({ ...s, open: this.section === s.id })),
      section: this.section,
      movementChoices: Object.fromEntries(Object.entries(SITUATION_OPTIONS.movement.choices).map(([k, c]) => [k, c[0]])),
      isBlockCheck: ["block", "blockFor", "bodyBlock"].includes(this.state_.type),
      blockName: this.state_.type === "block" || this.state_.type === "blockFor" ? (this.#blockChoices()[this.state_.block] ?? "") : this.state_.type === "bodyBlock" ? "your own body (the hit is yours)" : "",
      attributeName: this.state_.type === "attribute" ? (attrs.find(a => a.id === this.state_.attribute)?.name ?? "") : "",
      // Without an attack, both buttons stay live: clicking opens the Attack section instead.
      plan, canRoll: plan.ready || plan.needsAttack, canTakeHit: !this.attack.hit || (this.attack.effectOnly ? !!this.attack.hit.drain : !this.attack.hit.noDamage || !!this.attack.grapple)
    };
  }

  /** The defence type buttons (Dodge / Parry, Block, Total Defence, Attribute, Readied attack). */
  static #onSetType(event, target) {
    this.state_.type = target.dataset.type;
    if (this.section && !["grapple", "attack"].includes(this.section)) this.section = null;
    this.render();
  }

  /** Open an option section (closing the one open), or shut it when it's already open. */
  static #onShowSection(event, target) {
    const id = target.dataset.section;
    this.section = this.section === id ? null : id;
    this.render();
  }

  /** Every change: keep the choices (and a typed-in attack), then redraw. */
  static async #onChange(event, form, formData) {
    const d = foundry.utils.expandObject(formData.object);
    Object.assign(this.state_, {
      type: d.type ?? this.state_.type, skill: d.skill ?? this.state_.skill, block: d.block ?? this.state_.block,
      otherArmour: Number(d.otherArmour ?? this.state_.otherArmour) || 0, otherName: d.otherName ?? this.state_.otherName, sacrificed: Number(d.sacrificed ?? this.state_.sacrificed) || 1,
      freeHands: d.freeHands === undefined ? this.state_.freeHands : Number(d.freeHands) || 0,
      muchStronger: d.muchStronger === undefined ? this.state_.muchStronger : !!d.muchStronger,
      twoHandsOnWeapon: d.twoHandsOnWeapon === undefined ? this.state_.twoHandsOnWeapon : !!d.twoHandsOnWeapon,
      attribute: d.attribute ?? this.state_.attribute, situational: Number(d.situational ?? this.state_.situational) || 0,
      range: d.range ?? this.state_.range, concealment: d.concealment ?? this.state_.concealment, movement: d.movement ?? this.state_.movement,
      targetAwkward: d.targetAwkward === undefined ? (this.section === "protect" ? false : this.state_.targetAwkward) : !!d.targetAwkward,
      defenderAwkward: d.defenderAwkward === undefined ? (this.section === "protect" ? false : this.state_.defenderAwkward) : !!d.defenderAwkward
    });
    if (d.sizeDamage !== undefined) this.attack.sizeDamage = !!d.sizeDamage;
    if (!this.fromCard && d.attack) {
      const entry = { damage: d.attack.damage === "" || d.attack.damage === null || d.attack.damage === undefined ? "" : Number(d.attack.damage),
        acv: d.attack.acv === "" || d.attack.acv === null || d.attack.acv === undefined ? "" : Number(d.attack.acv) };
      Object.assign(this.attack, { name: d.attack.name ?? "", entry, kind: d.attack.kind ?? this.attack.kind,
        undetectable: !!d.attack.undetectable, crit: !!d.attack.crit, hit: enteredHit(entry, !!d.attack.crit) });
    }
    this.render();
  }

  /**
   * Roll the defence. If it fails, the attack lands and its damage is rolled on the same card; a
   * successful block rolls it too, and the object's Armour takes what it can (p. 67).
   */
  static async #onRoll() {
    const { plan } = this.#plan();
    if (!plan.ready) {
      // No attack yet: open the Attack section and don't roll.
      if (plan.needsAttack) { this.section = "attack"; this.render(); }
      return ui.notifications.warn(plan.reason);
    }
    const attack = this.attack, actor = this.actor, state = this.state_, target = this.hitTarget;
    const type = DEFENCE_TYPES[state.type];
    const blocking = state.type === "block" || state.type === "blockFor";
    const shield = blocking && String(state.block).startsWith("ff:") ? this.#shieldFields().find(f => `ff:${f.id}` === state.block) ?? null : null;
    const blockItem = blocking && state.block !== "other" && !shield ? actor.items.get(state.block) : null;
    const blockName = blocking ? (shield?.name ?? blockItem?.name ?? (state.otherName || "the object")) : "";
    const protect = this.protect;
    const defenders = [...new Set([...this.defenders, actor.uuid])];
    const blockArmour = this.#blockArmour();
    const attrName = state.type === "attribute" ? attributeHandles(actor).find(h => h.id === state.attribute)?.name ?? "an attribute"
      : state.type === "prepared" ? this.#prepared()?.name ?? "" : "";
    const held = state.type === "prepared" ? this.#prepared() : null;
    const against = `${attack.name || "The attack"}${attack.attackerName ? ` from ${attack.attackerName}` : ""}`;
    // Defending with a readied attack (p. 72): the readied attack goes off
    // first, at the target chosen when it was readied, and is used up. If it fails, this attack hits;
    // if it succeeds, a defence roll (as a dodge) decides this attack.
    if (held) {
      const src = attackSource(actor, held);
      const message = src ? await rollAttack(actor, src, held.options ?? {},
        [`Readied defence${attack.attackerName ? ` against ${attack.attackerName}` : ""}, aimed at ${held.targetName || "its target"}.`]) : null;
      await actor.unsetFlag("tristat-dx", "prepared");
      await syncStatuses(actor);
      if (!message?.flags?.["tristat-dx"]?.success) {
        await postPendingHit(actor, target, attack, { title: `${actor.name}'s readied ${held.name} failed`, notes: [`${against} hits.`], defenders });
        return this.close();
      }
    }
    const typeLabel = protect ? `${PROTECT_TYPES[state.type]} for ${protect.name}` : type;
    // Margin-based defence (optional, p. 69): a success short of the attack's margin only halves the damage.
    // Needs the attack's margin (from its card); No Damage and grapple attacks are avoided as usual. Taking
    // the hit yourself isn't avoiding it: the protector takes it whatever the margin.
    let marginOn = false;
    try { marginOn = game.settings.get("tristat-dx", "marginDefence") === true; } catch { marginOn = false; }
    const partial = outcome => marginOn && state.type !== "bodyBlock" && Number.isFinite(attack.margin) && !attack.effectOnly && !attack.hit?.noDamage
      && marginDefence({ success: outcome.success, margin: outcome.margin, attackMargin: attack.margin }) === "half";
    const halved = { ...attack, hit: { ...attack.hit, half: true } };
    await rollDefence(actor, {
      title: `${typeLabel}${attrName ? `: ${attrName}` : ""}`,
      subtitle: `Against ${attack.name || "an attack"}${attack.attackerName ? ` (${attack.attackerName})` : ""} · ${COMBAT_SKILLS[state.skill]?.label ?? "DCV"}`,
      target: plan.target,
      successText: blocking || state.type === "bodyBlock" ? "Blocked" : state.type === "pushClear" ? "Pushed clear" : "Avoided", failText: "Hit",
      notes: (roll, outcome) => {
        const n = [`Target: ${plan.parts.join(", ")}.`];
        if (protect) n.push(`Defending ${protect.name} (p. 68): one of ${actor.name}'s defences this round.`);
        if (state.type === "total") n.push("Total Defence: no attacks or non-combat actions this round; lasts until this character acts next round (p. 67).");
        if (partial(outcome)) n.push(`Margin ${outcome.margin}, short of the attack's ${attack.margin}: partly avoided, half damage (p. 69).`);
        else if (outcome.success && !blocking && state.type !== "bodyBlock") n.push(protect ? `${protect.name} takes no damage.` : "No damage.");
        if (outcome.success && state.type === "bodyBlock") n.push(`${actor.name} takes the hit instead of ${protect?.name ?? "them"}.`);
        if (!outcome.success) n.push(`${target.name} is hit: take the damage, or someone else can try to defend them.`);
        return n;
      },
      flags: { pending: { attack, targetUuid: target.uuid, defenders } },
      // A failed defence: nothing's rolled yet; Take damage, or someone defends for them.
      land: async (roll, outcome) => {
        if (!outcome.success) return { notes: [], buttons: pendingButtons(target, attack) };
        // Taking the hit for them: the damage lands on the protector (through their own Armour and Force Fields).
        const half = partial(outcome);
        if (state.type === "bodyBlock") return landHit(attack, actor);
        // Partly avoided (not a block): half the damage lands on whoever was defended.
        if (half && !blocking) return landHit(halved, target);
        if (!blocking || attack.effectOnly || attack.hit?.noDamage) return null;
        // A block (p. 67): no knockback or drain; the object's Armour stops what it can, and 5 × its
        // Armour (less Penetrating) destroys it (p. 82).
        const r = await rollHitDamage({ ...attack.hit, knockback: null, drain: null, scaled: null, half });
        // The attacker's own Both Directions field takes its share first (p. 20).
        const own = await throughOwnFields(attack, r.total);
        const total = own.total;
        if (shield) {
          // A Shield Only Force Field (p. 20): it stops its rating (less Penetrating (Force Field)), and loses
          // a level when the attack is more than that. It isn't destroyed like an object.
          const stops = penetratedProtection(shield.rating, { penetrating: attack.penetratingFF, low: attack.lowPenetration });
          const through = Math.max(0, total - stops);
          const notes = [...own.notes, `${blockName} stops ${Math.min(total, stops)}${stops !== shield.rating ? ` (of ${shield.rating}, changed by the attack's penetration)` : ""}: ${through} of ${total} damage gets through.`];
          if (total > stops) {
            const lost = shield.lost + 1;
            notes.push(lost >= shield.max ? `${blockName} is knocked down and switches off to regenerate.` : `${blockName} loses a level (${shield.max - lost} of ${shield.max} left).`);
            await updateAttributes(actor, [{ _id: shield.id, "system.forceField.lost": lost }]);
          }
          const landed = { ...attack, damage: through, knockback: null, drain: null, calledShot: "" };
          return { damage: r.ctx, rolls: r.rolls, notes, buttons: through > 0 ? hitButtons(landed, target, `Apply ${through} damage`) : [], locked: true };
        }
        const through = blockResult(total, blockArmour, attack.penetrating ?? 0).through;
        const notes = [...own.notes, `${blockName} takes the blow: ${through} of ${total} damage gets through.`];
        if (blockItem) {
          const wear = blockWear(blockItem, total, attack.penetrating ?? 0);
          notes.push(wear.note);
          await blockItem.update(wear.changes);   // the blocking item keeps its damage (static object, p. 82)
        } else {
          const b = blockResult(total, blockArmour, attack.penetrating ?? 0);
          if (b.destroyed) notes.push(`${blockName} is destroyed (the damage is at least ${b.multiplier} × its Armour, p. 82).`);
        }
        const landed = { ...attack, damage: through, knockback: null, drain: null, calledShot: "" };
        // The block already wore the object or the field down: no re-roll after this.
        return { damage: r.ctx, rolls: r.rolls, notes, buttons: through > 0 ? hitButtons(landed, target, `Apply ${through} damage`) : [], locked: true };
      }
    });
    await settle(this.sourceMessage);
    this.close();
  }

  /** No defence (a critical hit, surprised, or choosing not to): the hit lands; Take damage, or someone defends for them. */
  static async #onTakeHit() {
    if (!this.attack.hit) { this.section = "attack"; this.render(); return ui.notifications.warn("Fill in the incoming attack first (Attack, below)."); }
    if (this.protect) return this.close();   // not defending them after all: their card still has its buttons
    await postPendingHit(this.actor, this.hitTarget, this.attack, { title: `${this.hitTarget.name} takes the hit`, notes: ["No defence."], defenders: [...this.defenders, this.actor.uuid] });
    this.close();
  }
}

/** Open a Defence window for each defender (selected tokens, or the user's character), filled in with the attack. */
export function openDefence(attack) {
  const actors = defendingActors({ vehicles: true });
  if (!actors.length) return ui.notifications.warn("Select the token that's being attacked (or set your character in User Configuration), then click Defend.");
  for (const actor of actors) {
    if (actor.type !== "vehicle") { new DefenceWindow(actor, attack).render(true); continue; }
    // A vehicle: its driver or pilot makes the defence check (p. 66).
    const driver = actor.system.driverActor;
    if (!driver) { ui.notifications.warn(`${actor.name} has no driver, so it can't defend. Use Apply hit on the attack card.`); continue; }
    new DefenceWindow(driver, attack, { hitTarget: actor }).render(true);
  }
}

/** A pending hit is settled (damage taken, or someone defended): its card's buttons go. */
async function settle(message) {
  if (!message?.flags?.["tristat-dx"]?.pending || message.flags["tristat-dx"].pending.settled) return;
  const changes = { "flags.tristat-dx.pending.settled": true };
  if (message.isOwner) await message.update(changes);
  else game.socket?.emit("system.tristat-dx", { type: "updateMessage", id: message.id, changes });
}

/** Take damage: the hit's damage is rolled now and Apply offered (the target's owner or the GM). */
export async function takeDamage(message, target) {
  const p = message?.flags?.["tristat-dx"]?.pending;
  if (!p || !target) return null;
  if (p.settled) return ui.notifications.warn("That hit has already been dealt with.");
  if (!target.isOwner) return ui.notifications.warn(`Only ${target.name}'s owner or the GM can take this.`);
  await settle(message);
  return postHitCard(target, target, p.attack, { title: `${target.name} takes the hit`, notes: [] });
}

/** Defend for this character: the clicker's selected token (or character) opens the Defence window for them. */
export async function defendOther(message, target) {
  const p = message?.flags?.["tristat-dx"]?.pending;
  if (!p || !target) return null;
  if (p.settled) return ui.notifications.warn("That hit has already been dealt with.");
  const protector = defendingActors().find(a => a.uuid !== target.uuid) ?? null;
  if (!protector) return ui.notifications.warn(`Select the token defending ${target.name} (not ${target.name}), or set your character in User Configuration.`);
  if ((p.defenders ?? []).includes(protector.uuid)) return ui.notifications.warn(`${protector.name} has already defended against this attack (one defence per attack, p. 67).`);
  return new DefenceWindow(protector, p.attack, { protect: target, sourceMessage: message, defenders: p.defenders ?? [] }).render(true);
}

/** Hooks: the Defend button on attack cards (posted by rolls.mjs) opens the window; pending hits' buttons. */
export function registerDefence() {
  Hooks.on("tristat.defend", attack => openDefence(attack));
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const p = message.flags?.["tristat-dx"]?.pending;
    if (!p) return;
    for (const b of html.querySelectorAll(".tristat.chat-card button.take-damage, .tristat.chat-card button.defend-other")) {
      if (p.settled) { b.disabled = true; continue; }
      b.addEventListener("click", ev => {
        ev.preventDefault(); ev.stopPropagation();
        const target = globalThis.fromUuidSync?.(b.dataset.targetUuid);
        return b.classList.contains("take-damage") ? takeDamage(message, target) : defendOther(message, target);
      });
    }
  });
}
