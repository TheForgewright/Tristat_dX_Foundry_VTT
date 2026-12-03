/**
 * Rolling. The numbers come from rules.mjs and the character's calculated data; this file
 * only rolls dice and posts cards. Every card uses templates/chat/roll-card.hbs, and every
 * roll result on it can be clicked to show Foundry's die icons.
 */
import { updateAttributes } from "./attribute-access.mjs";
import { feedConversions, feedFromButton, alreadyFed, feedDrainConversions } from "./conversion.mjs";
import { MUSCLE_SKILLS, SKILLS, COMBAT_SKILLS, SA_ABILITIES, SA_DISABILITIES, OPTION_NOTES, DIE_SIZES } from "./config.mjs";
import { specialAttackBoost, linkedAttack, weaponAttack, weaponBonuses, isMusclePowered, objectArmour, blockWear, weaponBreaks, penetratedProtection, drainAmount, scaledEffects, SCALED_KEYS, resolveDamage, optionLevel, checkOutcome, stunRounds, initiativeTotal, defencePenalty, knockbackDistance, forceFieldLayers, fieldPenetration, offensiveShock, linkedFollowers, linkedBonusesToo } from "./rules.mjs";
import { SYSTEM_ID } from "./settings.mjs";

/** A world setting, or undefined when settings aren't available (tests). */
function settingValue(key) {
  try { return globalThis.game?.settings?.get?.(SYSTEM_ID, key); } catch { return undefined; }
}
import { addStun, countDefence, addCriticalInjury } from "./conditions.mjs";
import { checkRoll } from "./fudge.mjs";
import { rememberCheck, lockMessage } from "./reroll.mjs";
import { burnAmount } from "./ongoing.mjs";
import { sizeDamageApplies } from "./size.mjs";

const STAT_LABELS = { body: "Body", mind: "Mind", soul: "Soul" };
const MULTIPLIER_TEXT = { 1: "full", 0.75: "¾", 0.5: "½", 0.25: "¼" };

/**
 * Chat cards show each roll's dice as Foundry's die icons, hidden until the result is clicked.
 * Clicking any `.tristat-dice` block on a Tri-Stat card toggles it.
 */
export function registerChatListeners() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    for (const block of html.querySelectorAll(".tristat.chat-card .tristat-dice")) {
      block.addEventListener("click", event => {
        event.preventDefault();
        block.classList.toggle("expanded");
      });
    }
    for (const button of html.querySelectorAll(".tristat.chat-card button.apply-hit")) {
      button.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        const kb = button.dataset.knockback;
        const w = button.dataset.weaponUuid ? { uuid: button.dataset.weaponUuid, name: button.dataset.weaponName, armour: Number(button.dataset.weaponArmour) || 0, iop: Number(button.dataset.weaponIop) || 0 } : null;
        lockMessage(message);   // the hit is applied: no re-roll of this card after this
        const g = button.dataset.grapple ? { manoeuvre: button.dataset.grapple, holderUuid: button.dataset.holderUuid, holderName: button.dataset.holderName, attackerHands: Number(button.dataset.hands) || 0 } : null;
        applyHit(Number(button.dataset.damage) || 0, { knockback: kb === undefined ? null : Number(kb), actorUuid: button.dataset.actorUuid, ignoreArmour: !!button.dataset.ignoreArmour, grapple: g, weapon: w, critical: !!button.dataset.critical,
          penetration: { armour: Number(button.dataset.pen) || 0, forceField: Number(button.dataset.penFf) || 0, low: Number(button.dataset.lowPen) || 0 },
          drain: readDrain(button.dataset), effectOnly: !!button.dataset.effectOnly,
          attackerUuid: button.dataset.attackerUuid ?? "", melee: !!button.dataset.melee, skipFields: button.dataset.skipField ? [button.dataset.skipField] : [],
          mindAttack: !!button.dataset.mindAttack, burn: Number(button.dataset.burn) || 0, burnSource: button.dataset.burnSource ?? "", lasting: button.dataset.lasting ?? "",
          abilities: String(button.dataset.abilities ?? "").split(",").filter(Boolean),
          damageTypes: String(button.dataset.damageTypes ?? "").split(",").filter(Boolean),
          calledShot: button.dataset.calledShot ?? "", critDamage: Number(button.dataset.critDamage) || 0, natural2: !!button.dataset.natural2,
          sizeDamage: button.dataset.sizeDamage === undefined ? null : button.dataset.sizeDamage === "1", linkKey: button.dataset.linkKey ?? "" });
      });
    }
    // Linked (Attack) (p. 34): the master got past Armour, so its linked attacks are rolled now.
    for (const button of html.querySelectorAll(".tristat.chat-card button.linked-roll")) {
      button.addEventListener("click", async event => {
        event.preventDefault();
        event.stopPropagation();
        const actor = globalThis.fromUuidSync?.(button.dataset.actorUuid);
        if (!actor?.isOwner) return ui.notifications.warn("Only the attacker's owner or the GM can roll this.");
        const weapon = actor.items.get(button.dataset.weaponId);
        const target = globalThis.fromUuidSync?.(button.dataset.targetUuid);
        if (!weapon || !target) return ui.notifications.warn("That attack or its target is no longer there.");
        button.disabled = true;
        const done = await rollLinkedAttack(actor, weapon, target, button.dataset.master ?? "");
        if (done === null) button.disabled = false;
      });
    }
    // Damage Conversion fuelled by a specific damage: the player says this hit was it.
    for (const button of html.querySelectorAll(".tristat.chat-card button.conversion-feed")) {
      const item = globalThis.fromUuidSync?.(button.dataset.actorUuid)?.items?.get?.(button.dataset.itemId);
      if (alreadyFed(item, message.id)) button.disabled = true;
      button.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        feedFromButton(button, message.id);
      });
    }
    // A preparation that's ready (Slow attack, Activation Time): fire it, or switch the attribute on.
    for (const button of html.querySelectorAll(".tristat.chat-card button.fire-prepared")) {
      button.addEventListener("click", async event => {
        event.preventDefault();
        event.stopPropagation();
        const actor = globalThis.fromUuidSync?.(button.dataset.actorUuid);
        if (!actor?.isOwner) return ui.notifications.warn("Only the character's owner or the GM can do this.");
        const { firePrepared } = await import("./preparing.mjs");
        await firePrepared(actor, button.dataset.prep);
      });
    }
    // Offensive Force Field shock (p. 19): a hit on the attacker, through its own protection.
    for (const button of html.querySelectorAll(".tristat.chat-card button.apply-shock")) {
      button.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        applyHit(Number(button.dataset.damage) || 0, { actorUuid: button.dataset.actorUuid, source: `Shock from ${button.dataset.source}.` });
      });
    }
    // A thrown item takes the same damage as the target (p. 64), through its Armour; it stays in the inventory.
    for (const button of html.querySelectorAll(".tristat.chat-card button.thrown-damage")) {
      button.addEventListener("click", async event => {
        event.preventDefault();
        event.stopPropagation();
        await damageThrownItem(button.dataset.itemUuid, Number(button.dataset.damage) || 0);
        button.disabled = true;
      });
    }
    // A Force Field's limitation is the GM's call: only the GM sees those buttons.
    if (!game.user?.isGM) for (const b of html.querySelectorAll(".tristat.chat-card button.gm-only")) b.remove();
    for (const button of html.querySelectorAll(".tristat.chat-card button.defend")) {
      button.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        lockMessage(message);   // defended: no Divine Relationship re-roll of the attack after this
        Hooks.callAll("tristat.defend", message.flags?.["tristat-dx"]?.attack ?? null);
      });
    }
    for (const button of html.querySelectorAll(".tristat.chat-card button.resist")) {
      button.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        const attack = message.flags?.["tristat-dx"]?.attack;
        if (!attack) return;
        const actors = defendingActors();
        if (!actors.length) return ui.notifications.warn("Select the token (or tokens) resisting, then click Resist.");
        lockMessage(message);
        for (const a of actors) rollResist(a, attack);
      });
    }
    for (const button of html.querySelectorAll(".tristat.chat-card button.critical-injury")) {
      button.addEventListener("click", async event => {
        event.preventDefault();
        event.stopPropagation();
        const actor = globalThis.fromUuidSync?.(button.dataset.actorUuid);
        if (!actor?.isOwner) return ui.notifications.warn("Only the character's owner or the GM can add its critical injury.");
        await addCriticalInjury(actor);
        button.disabled = true;
      });
    }
  });
}

/** The world's dice: { die: 8, formula: "2d8", label: "2d8" }. */
function worldDice() {
  const die = Number(game.settings.get(SYSTEM_ID, "dieSize"));
  return { die, formula: `2d${die}`, label: DIE_SIZES[die]?.label ?? `2d${die}` };
}

/**
 * Roll a check and post its card. Every roll button ends here.
 * @param {Actor} actor
 * @param {object} p
 * @param {string} p.title          card heading, e.g. "Law"
 * @param {string} p.subtitle       e.g. "Skill check"
 * @param {string} [p.img]
 * @param {number} p.target         roll at or under this to succeed
 * @param {string} [p.successText]  default "Success"
 * @param {string} [p.failText]     default "Failure"
 * @param {(roll:number, outcome:object) => string[]} [p.notes]  extra lines under the check
 * @param {object} [p.damage]       { amount, acv, source, detail } — damage before ACV (e.g. "weapon"). Not rolled
 *                                  here: a hit keeps it on the card (flags["tristat-dx"].attack.hit) and the damage is
 *                                  rolled when the hit lands (rollHitDamage), after the defence
 * @param {Function} [p.land]       async (roll, outcome) => { damage, notes, buttons, rolls }: a hit landing
 *                                  because of this check (a failed defence or resistance) — its damage roll
 * @param {object[]} [p.options]    weapon abilities / disabilities to list
 */
export async function postCheck(actor, args) {
  const dice = worldDice();
  const wound = Number(actor?.system?.wound?.penalty) || 0;
  // GM fudge rolls (optional, p. 85): a queued result comes back as ordinary-looking dice.
  const roll = await checkRoll(actor, args.target + wound, dice.die);
  const built = await buildCheck(actor, args, roll);
  const message = await ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: built.content,
    rolls: built.rolls,
    sound: CONFIG.sounds.dice,
    // A secret roll (Notice, p. 60): only the GM sees it.
    ...(args.whisper ? { whisper: args.whisper, blind: args.blind !== false } : {}),
    flags: { "tristat-dx": built.flags }
  });
  // Divine Relationship re-rolls: this client keeps what it needs to roll the card again.
  if (message?.id && built.flags.reroll?.ok) rememberCheck(message.id, actor, args);
  return message;
}

/**
 * A check card from a roll: the outcome, an attack's hit, what lands, the card and its flags. Used for the first
 * roll and for a Divine Relationship re-roll (the same check with other dice). `extraNotes` are added at the end.
 */
export async function buildCheck(actor, { title, subtitle, img, target, successText = "Success", failText = "Failure", notes, damage, options, buttons, land, flags = {}, rerollable = true }, roll, { extraNotes = [], history = [] } = {}) {
  const dice = worldDice();
  // Wound penalties (optional rule, book p. 69) apply to every Stat, Skill and combat check.
  const wound = Number(actor?.system?.wound?.penalty) || 0;
  target += wound;
  const outcome = checkOutcome(roll.total, target, dice.die);   // naturals win (p. 60)
  const rolls = [roll];

  // A natural 2 (always succeeds) or 2X (always fails) is highlighted as a critical (book p. 60).
  const crit = roll.total === 2 ? "crit-two" : roll.total === 2 * dice.die ? "crit-max" : "";
  // An attack that hits keeps what its damage needs on the card; the damage itself is rolled when
  // the hit lands, after the defence, so the attack card shows no damage.
  const attack = damage && outcome.success ? attackSpec(actor, title, damage, { roll: roll.total, crit: crit === "crit-two", margin: outcome.margin }) : null;
  // A defence or resistance the attack got past: its damage is rolled now, after this check.
  const landed = land ? await land(roll.total, outcome) : null;
  if (landed?.rolls?.length) rolls.push(...landed.rolls);

  const content = await foundry.applications.handlebars.renderTemplate("systems/tristat-dx/templates/chat/roll-card.hbs", {
    title, subtitle, img,
    diceLabel: dice.label,
    roll: roll.total,
    rollDice: await roll.getTooltip(),
    crit,
    critText: crit === "crit-two" ? "Natural 2: critical (always succeeds)" : crit === "crit-max" ? `Natural ${2 * dice.die}: critical (always fails)` : "",
    target,
    success: outcome.success,
    outcomeText: outcome.success ? successText : failText,
    margin: outcome.margin,
    notes: [...(wound ? [`Includes ${wound} for wounds (${actor.system.wound.label}).`] : []), ...(notes?.(roll.total, outcome) ?? []), ...extraNotes],
    damage: landed?.damage ?? null,
    landNotes: landed?.notes ?? [],
    attack,
    buttons: [...(buttons?.(roll.total, outcome) ?? []), ...(landed?.buttons ?? [])],
    options: options ?? []
  });
  // Re-rollable (Divine Relationship) until the next step: not when what landed changed something already.
  const reroll = { ok: rerollable !== false && !landed?.locked, history: [...history, roll.total] };
  return { content, rolls, outcome, flags: { success: outcome.success, ...(attack ? { attack } : {}), ...flags, reroll } };
}

/**
 * An attack that hits: what its damage and the defender need, kept on the card. `crit`: a natural 2.
 * @param {{roll:number, crit:boolean, margin:number}} result
 */
export function attackSpec(actor, title, damage, { roll = 0, crit = false, margin = 0 } = {}) {
  return {
    attackerUuid: actor?.uuid ?? "", attackerName: actor?.name ?? "", name: title,
    roll, crit, margin,   // margin-based defence (p. 69)
    calledShot: damage.calledShot ?? "",   // a weak-point called shot: asked about on Apply hit (p. 57)
    hit: hitSpec(actor, damage, crit),
    effectOnly: !!damage.effectOnly && !damage.noDamage,   // No Damage weapon (p. 36)
    resist: damage.resist ?? null,
    combination: Number(damage.combination) || 0,
    awkwardThrow: Number(damage.awkwardThrow) || 0,
    burn: Number(damage.burn) || 0,                 // Burning (p. 33): damage a round for five rounds, if it gets past Armour
    lasting: damage.lasting ?? "",                  // Incurable / No Healing (pp. 34, 36): the damage is recorded apart
    timed: damage.timed ?? null,                    // Nullify / Mind Control: a timed condition the GM applies
    kind: damage.kind === "melee" ? "melee" : "ranged", undetectable: !!damage.undetectable,
    // From the Attack window: what the defender and the hit need to know.
    unaware: !!damage.unaware, ignoreArmour: !!damage.ignoreArmour, trickShot: Number(damage.trickShot) || 0,
    incapacitate: !!damage.incapacitate, disarm: damage.disarm ?? "",
    grapple: damage.grapple ?? null, penetrating: Number(damage.penetrating) || 0,
    penetratingFF: Number(damage.penetratingFF) || 0, lowPenetration: Number(damage.lowPenetration) || 0,
    mindAttack: !!damage.mindAttack,
    abilities: damage.abilities ?? [],   // its Special Attack abilities (Insubstantial, Damage Absorption on Apply hit)
    damageTypes: damage.damageTypes ?? [],   // its damage types (Achilles Heel, Damage Absorption, Damage Conversion)
    sizeDamage: typeof damage.sizeDamage === "boolean" ? damage.sizeDamage : null,   // Shrink / Diminutive size damage: the Attack window's call
    weapon: damage.weapon ?? null,   // a melee weapon that can snap on the target's Armour (p. 83)
    linkKey: damage.linkKey ?? ""    // Linked (Attack) (p. 34): the master attack's key, for the weapons that follow it
  };
}

/**
 * What an attack's hit will do, kept on its card until the hit lands. The damage roll uses the
 * world's dice then; a critical hit (natural 2) and a Vital Spot need no roll (pp. 64, 69).
 */
function hitSpec(actor, damage, critical) {
  if (damage.noDamage) return { noDamage: true };   // grab / pin: no damage (p. 64)
  const effectOnly = !!damage.effectOnly;
  const kbOn = !effectOnly && damage.knockback && actor?.system?.rules?.knockback;
  return {
    amount: Number(damage.amount) || 0, acv: effectOnly ? 0 : Number(damage.acv) || 0,
    source: damage.source ?? "damage", detail: damage.detail ?? "",
    critical: !!critical, full: !!damage.full, ranksDown: Number(damage.ranksDown) || 0,
    incapacitate: !!damage.incapacitate, woundCap: Number(damage.woundCap) || 0,
    knockback: kbOn ? damage.knockback : null, acvKnockback: Number(actor?.system?.acvKnockback) || 0,
    effectOnly, drain: damage.drain ?? null, scaled: damage.scaled ?? null
  };
}

/**
 * Roll a landed hit's damage (book p. 68): the damage roll sets the share of the damage, then ACV
 * is added. Returns the total, knockback, drain and the card's damage line.
 * @param {object} hit  an attack card's `hit` (hitSpec)
 * @returns {Promise<{total:number, effect:number|null, knockback:number|null, drain:object|null, rolls:Roll[], ctx:object|null}>}
 */
export async function rollHitDamage(hit) {
  if (!hit || hit.noDamage) return { total: 0, effect: null, knockback: null, drain: null, scaled: null, rolls: [], ctx: null };
  const dice = worldDice();
  const amount = Number(hit.amount) || 0;
  const fixed = settingValue("fixedDamage") === true;   // optional fixed damage (p. 69)
  const needsRoll = amount > 0 && !hit.critical && !hit.full && !fixed;
  const damageRoll = needsRoll ? await new Roll(dice.formula).evaluate() : null;
  const result = resolveDamage({ damage: amount, acv: hit.effectOnly ? 0 : hit.acv, die: dice.die, roll: damageRoll?.total, critical: hit.critical, full: hit.full, ranksDown: hit.ranksDown, fixed });
  const pct = result.rolled ? (MULTIPLIER_TEXT[result.multiplier] ?? `×${result.multiplier}`) : "";
  const named = `${hit.source} ${amount}${hit.detail ? ` (${hit.detail})` : ""}`;
  const diceHtml = damageRoll ? await damageRoll.getTooltip() : "";
  let ctx;
  if (hit.effectOnly) {
    // No Damage Disability (p. 36): no physical damage, no ACV or Massive Damage; the damage value
    // (still rolled for its percentage) only rates how strong the attack's effects are.
    ctx = { total: 0, effectOnly: true, effect: result.total, rolled: result.rolled, knockback: null, dice: diceHtml,
      note: (hit.critical ? `critical hit: ${named} × 2` : hit.full ? `full ${named}` : result.rolled ? `${named} × ${pct} (damage roll ${damageRoll.total})` : named)
        + "; No Damage: no physical damage, no ACV or Massive Damage (p. 36)" };
  } else {
    // Strike to incapacitate: damage ÷ 10, rounded down (p. 65). Strike to wound: no more than the cap (p. 65).
    let total = result.total;
    const adjust = [];
    if (hit.incapacitate) { total = Math.floor(total / 10); adjust.push(`÷ 10 for a strike to incapacitate = ${total}; the target makes a Body check or falls unconscious`); }
    // Margin-based defence (p. 69): a defence short of the attack's margin halves the damage, rounded down.
    if (hit.half) { total = Math.floor(total / 2); adjust.push(`halved to ${total}: partly avoided (margin-based defence, p. 69)`); }
    if (hit.woundCap) { const capped = Math.max(1, Math.min(total, hit.woundCap)); if (capped !== total) adjust.push(`held back to ${capped} (strike to wound)`); total = capped; }
    ctx = {
      total, rolled: result.rolled, dice: diceHtml,
      // Knockback (optional rule): the damage after the roll, before ACV (p. 70).
      knockback: hit.knockback ? knockbackDistance({ part: result.part, acv: hit.acv, acvKnockback: hit.acvKnockback, assignments: hit.knockback }) : null,
      note: (result.critical ? `critical hit: ${named} × 2 = ${result.part}, + ACV ${hit.acv} (p. 69)`
        : result.full ? `vital spot: full ${named}, + ACV ${hit.acv}`
        : result.rolled ? `${named} × ${pct}${hit.ranksDown ? " (two ranks down)" : ""} (damage roll ${damageRoll.total}) = ${result.part}, + ACV ${hit.acv}`
        : result.fixed ? `fixed damage: ${named}${result.multiplier !== 1 ? ` × ${MULTIPLIER_TEXT[result.multiplier] ?? result.multiplier} (two ranks down)` : ""} = ${result.part}, + ACV ${hit.acv} (p. 69)`
        : `ACV ${hit.acv}; no damage beyond ACV, so no damage roll`) + adjust.map(a => `; ${a}`).join("")
    };
  }
  // Drain Body / Mind / Soul / Energy on the weapon (p. 33): what the hit drains.
  let drain = null;
  if (hit.drain) {
    const random = settingValue("effectsByDamage") === true;
    const n = drainAmount({ damage: hit.drain.damage, part: result.part, random });
    drain = {};
    for (const s of hit.drain.stats ?? []) if (n > 0) drain[s] = n;
    // Drain Energy: the same as the Health damage taken; with No Damage, what it would have done.
    if (hit.drain.energy) drain.energy = ctx.effectOnly ? ctx.effect : "taken";
    if (!Object.keys(drain).length) drain = null;
    else ctx.drainNote = [
      ...(hit.drain.stats ?? []).filter(s => drain[s]).map(s => `${s[0].toUpperCase()}${s.slice(1)} −${drain[s]}`),
      ...(drain.energy === undefined ? [] : [drain.energy === "taken" ? "Energy −the Health damage taken" : `Energy −${drain.energy}`])
    ].join(", ") + ((hit.drain.stats ?? []).length ? (random ? ` (1 per 10 of ${result.part} damage, p. 33)` : ` (1 per Special Attack level: damage ${hit.drain.damage} ÷ 20, p. 33)`) : " (p. 33)");
  }
  // Area Effect, Spreading, Flare, Irritant, Incapacitating, Tangle (pp. 33-35): by level, or per 10 damage.
  let scaled = null;
  if (hit.scaled) {
    const random = settingValue("effectsByDamage") === true;
    const level = random ? drainAmount({ damage: hit.scaled.damage, part: result.part, random }) : (hit.scaled.level ?? drainAmount({ damage: hit.scaled.damage }));
    scaled = { level, random, name: hit.scaled.name ?? "", effects: scaledEffects(level, hit.scaled.counts, { incapacitateStat: hit.scaled.stat, flare: hit.scaled.flare }) };
    if (scaled.effects.length) {
      ctx.scopeNotes = scaled.effects.map(e => e.text);
      ctx.scopeBasis = random ? `Effects at level ${level}: 1 per 10 of ${result.part} damage (p. 33).` : hit.scaled.linked ? `Effects at Special Attack level ${level}${hit.scaled.raised ? ` (${hit.scaled.raised} raised)` : ""}.` : `Effects at Special Attack level ${level} (damage ${hit.scaled.damage} ÷ 20).`;
    } else scaled = null;
  }
  // What a critical hit would have done (a weak point hit, found on Apply hit): no roll, no halving by a defence.
  let critTotal = ctx.total;
  if (!hit.effectOnly && !result.critical) {
    critTotal = resolveDamage({ damage: amount, acv: hit.acv, critical: true }).total;
    if (hit.incapacitate) critTotal = Math.floor(critTotal / 10);
    if (hit.woundCap) critTotal = Math.max(1, Math.min(critTotal, hit.woundCap));
  }
  return { total: ctx.total, critTotal, effect: ctx.effect ?? null, knockback: ctx.knockback ?? null, drain, scaled, rolls: damageRoll ? [damageRoll] : [], ctx };
}

/**
 * An attack lands on `target` (a failed defence or resistance, or no defence): roll its damage and
 * offer Apply hit. For postCheck's `land`.
 */
export async function landHit(attack, target) {
  const r = await rollHitDamage(attack.hit);
  // The attacker's own Both Directions field takes its share first (p. 20).
  const own = attack.effectOnly ? { total: r.total, notes: [] } : await throughOwnFields(attack, r.total);
  const landed = { ...attack, damage: own.total, knockback: r.knockback, effect: r.effect, drain: r.drain,
    ...(attack.calledShot ? { critDamage: Math.max(0, own.total + (r.critTotal ?? r.total) - r.total) } : {}) };
  let buttons = [];
  if (attack.hit?.noDamage) buttons = attack.grapple ? [hitButton(landed, target, `Apply ${attack.grapple.label ?? "grapple"}`)] : [];
  else if (attack.effectOnly) buttons = r.drain ? [hitButton(landed, target, "Apply drain")] : [];
  else buttons = hitButtons(landed, target, `Apply ${own.total} damage`);
  // Nullify / Mind Control: the GM puts a timed condition on the target.
  if (attack.timed) buttons = [...buttons, { cls: "apply-timed gm-only", icon: "fa-solid fa-hourglass-half", label: `${attack.timed.label}: ${target.name}`,
    data: { "actor-uuid": target.uuid, name: attack.timed.name, rounds: attack.timed.rounds ?? 1, source: attack.name ?? "" }, title: "Counts down at the start of their turn; set the rounds when you apply it" }];
  if (r.scaled && !attack.hit?.noDamage) {
    const { scaledButtons } = await import("./scaled-effects.mjs");
    buttons = [...buttons, ...scaledButtons(r.scaled, target, attack)];
  }
  // The attacker's own field lost a level: no re-roll after this (Divine Relationship).
  return { ...r, total: own.total, landed, damage: r.ctx, notes: own.notes, buttons, locked: own.notes.length > 0 };
}

/** A hit card with no check of its own (no defence, or a readied defence that failed): the damage roll and Apply hit. */
export async function postHitCard(actor, target, attack, { title, notes = [] } = {}) {
  const r = await landHit(attack, target);
  const content = await foundry.applications.handlebars.renderTemplate("systems/tristat-dx/templates/chat/roll-card.hbs", {
    title, subtitle: `${attack.name || "An attack"}${attack.attackerName ? ` from ${attack.attackerName}` : ""}`, img: actor.img,
    diceLabel: worldDice().label, noCheck: true, notes, damage: r.damage, landNotes: r.notes, buttons: r.buttons, options: []
  });
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), content, rolls: r.rolls, ...(r.rolls.length ? { sound: CONFIG.sounds.dice } : {}) });
}

/* -------------------------------------------- */
/*  The rolls                                   */
/* -------------------------------------------- */

/** Body, Mind or Soul check against its total. */
export function rollStat(actor, stat, extra = {}) {
  if (!STAT_LABELS[stat]) return null;
  return postCheck(actor, { title: STAT_LABELS[stat], subtitle: "Stat check", img: actor.img, ...withModifier(statCheckTarget(actor, stat), extra, checkNotes(actor, [stat])) });
}

/** ACV or DCV check. A DCV check is a defence, so it counts toward this round's defences. */
export function rollCombatValue(actor, which, extra = {}) {
  const label = { acv: "ACV", dcv: "DCV" }[which];
  if (!label) return null;
  if (which === "dcv") return rollDefence(actor, { title: label, subtitle: "Combat value check", target: actor.system.dcv });
  return postCheck(actor, { title: label, subtitle: "Combat value check", img: actor.img, ...withModifier(actor.system[which], extra) });
}

/** Whether the character is in a running combat (defences only count up there, where rounds reset them). */
function inCombat(actor) {
  return !!game.combat?.started && !!game.combat.getCombatantsByActor?.(actor)?.length;
}

/**
 * A defence check. In a running combat, each defence after the first this round (or after the
 * Extra Defences) takes −4 more (book p. 67), and the count goes up by one.
 */
export async function rollDefence(actor, { title, subtitle, target, notes, buttons, land, successText, failText, flags = {} }) {
  const counting = inCombat(actor);
  const taken = counting ? Number(actor.system.defencesTaken) || 0 : 0;
  const penalty = counting ? defencePenalty(taken, actor.system.defences) : 0;
  const message = await postCheck(actor, {
    title, subtitle, img: actor.img, target: target + penalty, successText, failText,
    notes: (roll, outcome) => [...(penalty ? [`Defence ${taken + 1} this round: ${penalty} (p. 67).`] : []), ...(notes?.(roll, outcome) ?? [])],
    buttons, land, flags
  });
  if (counting) await countDefence(actor);
  return message;
}

/**
 * Shock: against Soul total; a failure stuns for as many rounds as the roll is over it (book p. 70),
 * added to any stun the character already has.
 * @param {Actor} actor
 * @param {object} [p]
 * @param {number} [p.taken]  damage taken, when rolled from a damage card
 */
export async function rollShock(actor, { taken } = {}) {
  const soul = statCheckTarget(actor, "soul");
  let rounds = 0;
  const message = await postCheck(actor, {
    title: "Shock", subtitle: taken ? `Took ${taken} damage (Shock ${actor.system.shock}) · against Soul total` : "Against Soul total", img: actor.img, target: soul,
    successText: "Not stunned", failText: "Stunned", rerollable: false,   // the stun is added after the card
    notes: (roll, outcome) => {
      // A natural 2X fails even at or under Soul (p. 60), which the book's formula makes 0 rounds; the
      // homebrew "Natural Shock failure stuns" setting makes it 1.
      rounds = outcome.success ? 0 : stunRounds(roll, soul + (Number(actor.system.wound?.penalty) || 0));
      if (!outcome.success && rounds < 1 && settingValue("naturalShockStun") === true) rounds = 1;
      return rounds > 0 ? [`Stunned for ${rounds} round${rounds === 1 ? "" : "s"}${actor.system.stunned ? ` (now ${actor.system.stunned + rounds} in all)` : ""}.`] : [];
    }
  });
  if (rounds > 0) await addStun(actor, rounds);
  return message;
}

/**
 * Resisting an attribute used against you (p. 71): a Soul check (or Body / Mind, as the attack
 * says). Failing it, the effect lands: the card offers Apply hit for any damage or drain.
 */
export async function rollResist(actor, attack) {
  const stat = STAT_LABELS[attack.resist] ? attack.resist : "soul";
  return postCheck(actor, {
    title: `Resist ${attack.name || "the attribute"}`, subtitle: `${STAT_LABELS[stat]} Stat check${attack.attackerName ? ` · against ${attack.attackerName}` : ""}`,
    img: actor.img, target: statCheckTarget(actor, stat), successText: "Resisted", failText: "Affected",
    notes: (roll, outcome) => [...checkNotes(actor, [stat]), outcome.success ? "The effect doesn't take hold (p. 71)." : "Affected."],
    // Failing it, the attack lands: its damage (or effect strength) is rolled now.
    land: (roll, outcome) => outcome.success ? null : landHit(attack, actor)
  });
}

/** An Apply hit button for one character, carrying everything about the attack the hit needs. */
export function hitButton(attack, actor, label, damage = attack.damage) {
  const d = attack.drain ?? {};
  return {
    cls: "apply-hit", label, icon: "fa-solid fa-burst",
    data: { damage: Number(damage) || 0, "actor-uuid": actor.uuid,
      ...(attack.knockback ? { knockback: attack.knockback } : {}), ...(attack.ignoreArmour ? { "ignore-armour": 1 } : {}),
      ...(attack.weapon ? { "weapon-uuid": attack.weapon.uuid, "weapon-name": attack.weapon.name, "weapon-armour": attack.weapon.armour, "weapon-iop": attack.weapon.iop } : {}),
      ...(attack.crit ? { critical: 1 } : {}), ...(attack.linkKey ? { "link-key": attack.linkKey } : {}),
      ...(attack.attackerUuid ? { "attacker-uuid": attack.attackerUuid } : {}), ...(attack.kind === "melee" ? { melee: 1 } : {}),
      ...(attack.mindAttack ? { "mind-attack": 1 } : {}), ...(attack.burn ? { burn: attack.burn, "burn-source": attack.name ?? "" } : {}), ...(attack.lasting ? { lasting: attack.lasting } : {}),
      ...(attack.penetrating ? { pen: attack.penetrating } : {}), ...(attack.penetratingFF ? { "pen-ff": attack.penetratingFF } : {}), ...(attack.lowPenetration ? { "low-pen": attack.lowPenetration } : {}),
      ...(attack.grapple ? { grapple: attack.grapple.manoeuvre, "holder-uuid": attack.grapple.holderUuid, "holder-name": attack.grapple.holderName, hands: attack.grapple.attackerHands } : {}),
      ...Object.fromEntries(Object.entries(d).map(([k, v]) => [`drain-${k}`, v])), ...(attack.effectOnly ? { "effect-only": 1 } : {}),
      ...(attack.abilities?.length ? { abilities: attack.abilities.join(",") } : {}),
      ...(attack.damageTypes?.length ? { "damage-types": attack.damageTypes.join(",") } : {}),
      ...(typeof attack.sizeDamage === "boolean" ? { "size-damage": attack.sizeDamage ? 1 : 0 } : {}),
      ...(attack.calledShot ? { "called-shot": attack.calledShot, "crit-damage": attack.critDamage ?? damage, ...(attack.crit ? { "natural-2": 1 } : {}) } : {}) },
    title: attack.effectOnly ? `Apply the drain to ${actor.name}` : `Apply to ${actor.name}: Force Field, then Armour, then Health`
  };
}

/**
 * Apply hit, plus (for the GM) one "without [field]" button per up Force Field on the target with a
 * Limited or Internal Disability, whose limitation the GM may rule applies.
 */
export function hitButtons(attack, actor, label, damage = attack.damage) {
  const main = hitButton(attack, actor, label, damage);
  if (attack.effectOnly) return [main];
  const limited = (actor.system?.forceFields ?? []).filter(f => f.up && !f.shieldOnly && (f.has?.limited || f.has?.internal));
  return [main, ...limited.map(f => ({ ...main, cls: "apply-hit gm-only", label: `${label}, without ${f.name}`, icon: "fa-solid fa-shield-slash",
    data: { ...main.data, "skip-field": f.id }, title: `${f.name}'s limitation applies: the hit goes past it, and it doesn't lose a level` }))];
}

/**
 * Both Directions (book p. 20): an attacker's own up fields with it are in the way of their attack,
 * innermost first, and lose a level when the attack is more than they stop.
 * @returns {Promise<{total:number, notes:string[]}>}
 */
export async function throughOwnFields(attack, total) {
  const attacker = attack?.attackerUuid ? globalThis.fromUuidSync?.(attack.attackerUuid) : null;
  const own = (attacker?.system?.forceFields ?? []).filter(f => f.up && !f.shieldOnly && f.has?.bothDirections).reverse();
  if (!own.length || !(total > 0)) return { total, notes: [] };
  const r = forceFieldLayers(total, own);
  const notes = [];
  for (const l of r.layers) {
    notes.push(`${attacker.name}'s ${l.name} (Both Directions) stops ${l.stopped} of the attack.`);
    if (!l.loses) continue;
    notes.push(l.lostAfter >= l.max ? `${l.name} is knocked down and switches off to regenerate.` : `${l.name} loses a level (${l.max - l.lostAfter} of ${l.max} left).`);
    await updateAttributes(attacker, [{ _id: l.id, "system.forceField.lost": l.lostAfter }]);
  }
  return { total: r.left, notes };
}

/** A thrown item takes the throw's damage (p. 64), as a blocking object does (p. 82): Armour, then HP. */
export async function damageThrownItem(uuid, damage) {
  const item = globalThis.fromUuidSync?.(uuid);
  if (!item) return ui.notifications.warn("That item is no longer in the inventory.");
  const wear = blockWear(item, damage, 0);
  if (item.isOwner) await item.update(wear.changes);
  else if (game.users?.activeGM) game.socket?.emit("system.tristat-dx", { type: "updateItem", uuid, changes: wear.changes });
  else return ui.notifications.warn(`A GM needs to be online to damage ${item.name}.`);
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor: item.parent }),
    content: `<div class="tristat chat-card"><p>Thrown for ${damage} damage. ${wear.note}</p></div>` });
}

/** Mark a weapon destroyed (it may belong to another player: then the GM's client does it). */
async function breakWeapon(uuid) {
  const item = globalThis.fromUuidSync?.(uuid);
  if (!item) return;
  if (item.isOwner) return item.update({ "system.blockDamage.destroyed": true });
  game.socket?.emit("system.tristat-dx", { type: "updateItem", uuid, changes: { "system.blockDamage.destroyed": true } });
}

/**
 * Who a hit or a defence is for: the selected tokens the user controls (a GM controls any);
 * if none of those, the user's assigned character (User Configuration); otherwise nobody.
 * @returns {Actor[]}
 */
export function defendingActors({ vehicles = false } = {}) {
  const types = vehicles ? ["character", "vehicle"] : ["character"];
  const selected = (globalThis.canvas?.tokens?.controlled ?? []).map(t => t.actor).filter(a => a?.isOwner && types.includes(a.type));
  if (selected.length) return [...new Set(selected)];
  const own = game.user?.character;
  return own?.isOwner !== false && own?.type === "character" ? [own] : [];
}

/**
 * The Apply hit button on a damage card. Applies to the tokens the user has selected and owns
 * (a GM can select any); with none selected, a player's own character. For each: an up Force Field
 * stops what it can and loses a level if the hit gets through it (p. 19); Armour stops what it can;
 * the rest comes off Health. Then a Shock check if that's over Shock (when the GM uses Shock).
 * @param {number} damage
 * @param {object} [p]
 * @param {number} [p.knockback]  knockback distance before the target's side (Knockback rules)
 */
/**
 * Insubstantial and Damage Absorption on a hit (pp. 24, 16): one small window for the character taking it. Returns
 * { passThrough, absorb, note }, null when there's nothing to ask, or false when it's closed (hit not applied).
 */
async function askHitDefences(actor, { abilities = [], mindAttack = false, damageTypes = [], calledShot = "" } = {}) {
  const { hitQuestions, passesThrough, absorbFrom, findsWeakPoint } = await import("./hit-defences.mjs");
  const { achillesHeels, tagText } = await import("./damage-types.mjs");
  const { INSUBSTANTIAL_MATERIALS } = await import("./config.mjs");
  const q = hitQuestions(actor.system, { abilities, mindAttack, damageTypes, heels: actor.type === "character" ? achillesHeels(actor.items) : [],
    weakPoint: actor.type === "character" && findsWeakPoint(calledShot, actor.items) });
  if (!q) return null;
  const heelNote = h => `${h.name}${h.tags.length ? ` (${tagText(h.tags)})` : ""}`;
  if (!q.ask) return { passThrough: "", absorb: null, note: q.blockedNote, doubled: q.doubled.map(heelNote) };
  const esc = t => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const materials = Object.entries(INSUBSTANTIAL_MATERIALS).map(([k, m]) => `<option value="${k}">${esc(m.label)} (level ${m.level})</option>`).join("");
  const content = `<div class="tristat hit-defences">
    ${q.insubstantial ? `<p><strong>${esc(q.insubstantial.names.join(", "))}</strong> is on (level ${q.insubstantial.level}). What is the attack made of?</p>
      <label>Made of <select name="material"><option value="">Something it can't pass through</option>${materials}</select></label>` : ""}
    ${q.absorption.map(a => `<label class="toggle-inline"><span><input type="checkbox" name="absorb" value="${esc(a.id)}"${a.checked ? " checked" : ""}> ${esc(a.name)} absorbs this attack (up to ${a.cap}${a.tags?.length ? `; ${esc(tagText(a.tags))}` : ""})</span></label>`).join("")}
    ${q.weakPoint ? `<label class="toggle-inline"><span><input type="checkbox" name="weakPoint"> This hit my weak point (a critical hit, p. 57)</span></label>` : ""}
    ${q.heelsAsk.map((h, i) => `<label class="toggle-inline"><span><input type="checkbox" name="heel" value="${i}"> This attack is ${esc(heelNote(h))}: double damage (Achilles Heel)</span></label>`).join("")}
  </div>`;
  const answer = await foundry.applications.api.DialogV2.wait({
    window: { title: `Hit on ${actor.name}`, icon: "fa-solid fa-burst" }, content, rejectClose: false,
    buttons: [{ action: "apply", label: "Apply hit", icon: "fa-solid fa-burst", default: true, callback: (event, button) => ({
      material: button.form.elements.material?.value ?? "",
      absorb: [...button.form.querySelectorAll('input[name="absorb"]:checked')].map(i => i.value),
      heels: [...button.form.querySelectorAll('input[name="heel"]:checked')].map(i => Number(i.value)),
      weakHit: !!button.form.elements.weakPoint?.checked
    }) }]
  });
  if (!answer) return false;
  const level = q.insubstantial?.level ?? 0;
  const m = INSUBSTANTIAL_MATERIALS[answer.material];
  const passThrough = q.insubstantial && passesThrough(level, answer.material)
    ? `Passes through ${actor.name} (Insubstantial ${level}: ${m.label.toLowerCase()} needs level ${m.level}, p. 24).` : "";
  const doubled = [...q.doubled, ...q.heelsAsk.filter((h, i) => answer.heels.includes(i))].map(heelNote);
  return { passThrough, absorb: passThrough ? null : absorbFrom(q.absorption, answer.absorb), doubled, weakHit: !!answer.weakHit,
    note: q.insubstantial && !passThrough && m ? `Insubstantial ${level} doesn't pass ${m.label.toLowerCase()} (needs level ${m.level}).` : q.blockedNote };
}

export async function applyHit(damage, { knockback = null, actorUuid = null, ignoreArmour = false, grapple = null, weapon = null, critical = false, penetration = {}, drain = null, effectOnly = false, unprotected = false, source = "", attackerUuid = "", melee = false, skipFields = [], mindAttack = false, burn = 0, burnSource = "", lasting = "", abilities = [], damageTypes = [], calledShot = "", critDamage = 0, natural2 = false, sizeDamage = null, linkKey = "" } = {}) {
  const attacker = attackerUuid ? globalThis.fromUuidSync?.(attackerUuid) ?? null : null;
  // From a defence card: the defender it names. Otherwise the selected tokens (or the player's character).
  let actors;
  if (actorUuid) {
    const a = globalThis.fromUuidSync?.(actorUuid);
    if (!a?.isOwner) return ui.notifications.warn("Only the character's owner or the GM can apply this hit.");
    actors = [a];
  } else actors = defendingActors({ vehicles: true });
  if (!actors.length) return ui.notifications.warn("Select the token (or tokens) that took the hit, then click Apply hit.");
  for (const actor of actors) {
    // Grab, pin, grab a weapon: no damage, just the grapple (p. 64).
    if (grapple && ["grab", "pin", "grabWeapon"].includes(grapple.manoeuvre)) {
      const { applyGrapple } = await import("./grapple.mjs");
      const notes = await applyGrapple(actor, grapple);
      // Grabbing an Offensive Force Field shocks the grabber (p. 19).
      const shock = (actor.system?.forceFields ?? []).filter(f => f.up && !f.shieldOnly && f.has?.offensive).reduce((t, f) => t + offensiveShock(f.stops), 0);
      await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
        content: `<div class="tristat chat-card hit-card"><header class="card-header"><img src="${actor.img}" alt="" width="32" height="32"><h3>${actor.name}: ${grapple.manoeuvre === "pin" ? "pinned" : grapple.manoeuvre === "grab" ? "grabbed" : "weapon grabbed"}</h3></header>${notes.map(n => `<p class="card-note">${n}</p>`).join("")}${shockButton(shock, attacker, actor)}</div>` });
      continue;
    }
    // A No Damage attack (p. 36): no damage, only its drains.
    if (effectOnly) {
      const out = {};
      const notes = drain ? await applyDrain(actor, drain, 0, out) : [];
      notes.push(...await feedDrainConversions(attacker, out.drained, actor.name));
      if (!notes.length) continue;
      await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
        content: `<div class="tristat chat-card hit-card"><header class="card-header"><img src="${actor.img}" alt="" width="32" height="32"><h3>${actor.name} is drained</h3></header>${notes.map(n => `<p class="card-note">${n}</p>`).join("")}</div>` });
      continue;
    }
    // Insubstantial and Damage Absorption: asked in a window (what the attack is made of; which absorption counts).
    const defences = unprotected ? null : await askHitDefences(actor, { abilities, mindAttack, damageTypes, calledShot });
    // The weak point was hit (p. 57): a critical hit, double damage; a natural 2 goes straight to 0 Health, unconscious.
    const weakHit = !!defences?.weakHit && !defences.passThrough;
    const dealt = weakHit ? Math.max(damage, Number(critDamage) || 0) : damage;
    if (defences === false) continue;   // closed: this character's hit isn't applied
    const r = resolveHit(actor, dealt, { knockback, ignoreArmour, penetration, unprotected, attacker, melee, touching: melee || !!grapple, skipFields, mindAttack,
      passThrough: defences?.passThrough ?? "", absorb: defences?.absorb ?? null, doubled: defences?.doubled ?? [],
      // Size damage (Shrink, Diminutive): from a taller attacker, unless the Attack or Defence window said otherwise.
      sizeDamage: sizeDamage ?? sizeDamageApplies(attacker?.system, actor.system) });
    if (defences?.note) r.notes.push(defences.note);
    if (weakHit) r.notes.unshift(`It hit ${actor.name}'s weak point: a critical hit${dealt !== damage ? `, ${damage} → ${dealt} damage` : ""} (pp. 57, 69).`);
    const knockedOut = weakHit && natural2;
    if (knockedOut) {
      if (r.healthAfter > 0) { r.healthLost += r.healthAfter; r.healthAfter = 0; }
      r.notes.push(`A natural 2 on ${actor.name}'s weak point: 0 Health, unconscious (p. 57).`);
    }
    if (source) r.notes.unshift(source);
    // The attacker's melee weapon snaps if this character's Armour stopped 5 × its Armour (p. 83).
    if (weapon && weaponBreaks({ stopped: r.armourStopped, weaponArmour: weapon.armour, itemOfPowerLevel: weapon.iop, critical })) {
      r.notes.push(`${weapon.name} snaps on ${actor.name}'s Armour (${r.armourStopped} stopped, at least 5 × its Armour ${weapon.armour + 5 * (weapon.iop || 0)}; p. 83).`);
      await breakWeapon(weapon.uuid);
    }
    if (grapple) {
      const { applyGrapple } = await import("./grapple.mjs");
      r.notes.push(...(await applyGrapple(actor, grapple)));
    }
    if (r.fieldUpdates.length) { const { writeFieldUpdates } = await import("./mecha.mjs"); await writeFieldUpdates(actor, r.fieldUpdates); }   // fields in containers too; a vehicle's where they live
    // No Healing / Incurable damage (pp. 34, 36): recorded so healing stops short of it.
    const hpUpdate = { "system.health.value": r.healthAfter, ...(r.aboveAfter !== (Number(actor.system.health?.above) || 0) ? { "system.health.above": r.aboveAfter } : {}) };
    if (lasting && r.healthLost > 0) {
      const key = lasting === "incurable" ? "incurable" : "noHealing";
      hpUpdate[`system.health.${key}`] = (Number(actor.system.health?.[key]) || 0) + r.healthLost;
      r.notes.push(`${r.healthLost} of it is ${key === "incurable" ? "Incurable: nothing heals it until its cure" : "No Healing: Healing and Regeneration can't restore it; rest can"} (p. ${key === "incurable" ? 34 : 36}).`);
    }
    await actor.update(hpUpdate);
    if (knockedOut && !actor.statuses?.has?.("unconscious")) await actor.toggleStatusEffect?.("unconscious", { active: true });
    if (drain) {
      const out = {};
      r.notes.push(...(await applyDrain(actor, drain, r.taken, out)));
      r.notes.push(...await feedDrainConversions(attacker, out.drained, actor.name));
    }
    // Damage Conversion: damage taken (the target's) and dealt (the attacker's); any is added now,
    // a specific damage gets a button.
    // (Absorbed damage counts as received too: the book lets both happen, p. 16.)
    const conv = await feedConversions(actor, r.taken + (r.absorbed ?? 0), { attacker, armourStopped: r.armourStopped, damageTypes });
    r.notes.push(...conv.notes);
    // Burning (p. 33): got past Armour, so it keeps burning for five rounds (at the start of each of its turns).
    if (burn > 0 && r.taken > 0) {
      await actor.update({ "flags.tristat-dx.burning": [...(actor.flags?.["tristat-dx"]?.burning ?? []), { source: burnSource || "Burning", amount: burn, rounds: 5 }] });
      r.notes.push(`Burning: ${burn} more damage at the start of each of ${actor.name}'s next five turns; Armour doesn't help (p. 33).`);
    }
    const parts = [...r.notes];
    const injury = actor.system.rules?.critical && r.taken > actor.system.shock;
    const content = `<div class="tristat chat-card hit-card"><header class="card-header"><img src="${actor.img}" alt="" width="32" height="32"><h3>${actor.name} is hit</h3></header>
      <p class="card-check">Takes <strong>${r.taken}</strong> of ${dealt} damage. Health ${r.healthBefore} → <strong>${r.healthAfter}</strong>.</p>
      ${parts.map(p => `<p class="card-note">${p}</p>`).join("")}
      ${shockButton(r.shock, attacker, actor)}
      ${conv.buttons}
      ${(actor.flags?.["tristat-dx"]?.mindContacts ?? []).some(c => c.initiator) ? `<p class="card-actions"><button type="button" class="mind-break-hit gm-only" data-actor-uuid="${actor.uuid}" title="Physical damage can break a mind contact (p. 71): the GM decides"><i class="fa-solid fa-link-slash"></i> Break ${actor.name}'s mind contact</button></p>` : ""}
      ${injury ? `<p class="card-actions"><button type="button" class="critical-injury" data-actor-uuid="${actor.uuid}" title="Damage over Shock from an attack that breaks the skin (bullet, blade, arrow...) is a critical injury (book p. 70)"><i class="fa-solid fa-droplet"></i> It broke the skin: critical injury</button></p>` : ""}</div>`;
    await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), content });
    if (linkKey && attacker) await offerLinked(attacker, linkKey, actor, r.taken + (Number(r.absorbed) || 0) > 0);
    if (actor.system.rules?.shock && r.taken > actor.system.shock) await rollShock(actor, { taken: r.taken });
  }
}

/** A master attack's name for its key (a weapon id, or "combat.<skill>"). */
function masterName(attacker, key) {
  return key.startsWith("combat.") ? (COMBAT_SKILLS[key.slice(7)]?.label ?? key) : (attacker.items?.get?.(key)?.name ?? "the attack");
}

/** Card line on a master attack: what follows it if it gets past Armour (p. 34). */
function followerNote(actor, key) {
  const f = linkedFollowers(actor?.items, key);
  return f.length ? [`Linked: ${f.map(w => w.name).join(", ")} follow${f.length === 1 ? "s" : ""} if this gets past Armour (p. 34).`] : [];
}

/**
 * Linked (Attack) (p. 34): after the master's Apply hit, a card for its linked attacks. Got past Armour: a Roll button
 * for each (no defence, no Armour). Stopped: they fail.
 */
async function offerLinked(attacker, key, target, gotPast) {
  const followers = linkedFollowers(attacker.items, key);
  if (!followers.length) return;
  const master = masterName(attacker, key);
  const esc = t => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const body = gotPast
    ? `<p class="card-note">${esc(master)} got past ${esc(target.name)}'s Armour: the linked attack${followers.length === 1 ? "" : "s"} hit${followers.length === 1 ? "s" : ""} too, with no defence, and Armour doesn't stop ${followers.length === 1 ? "it" : "them"} (p. 34).</p>
      <p class="card-actions">${followers.map(w => `<button type="button" class="linked-roll" data-actor-uuid="${attacker.uuid}" data-weapon-id="${w.id}" data-target-uuid="${target.uuid}" data-master="${esc(master)}" title="Roll its damage on ${esc(target.name)}"><i class="fa-solid fa-link"></i> Roll ${esc(w.name)}</button>`).join(" ")}</p>`
    : `<p class="card-note">${esc(master)} didn't get past ${esc(target.name)}'s Armour: ${esc(followers.map(w => w.name).join(", "))} fail${followers.length === 1 ? "s" : ""} too (p. 34).</p>`;
  await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor: attacker }),
    content: `<div class="tristat chat-card"><header class="card-header"><img src="${attacker.img}" alt="" width="32" height="32"><h3>Linked attacks on ${esc(target.name)}</h3></header>${body}</div>` });
}

/**
 * Roll a linked attack (p. 34) on the target its master hit: no attack check and no defence; Apply hit ignores Armour.
 * Combat Value, Massive Damage and Superstrength only when Linked was bought as four Abilities. Its use costs are paid.
 * @returns {Promise<ChatMessage|null>} null when its costs couldn't be paid
 */
export async function rollLinkedAttack(actor, weapon, target, master = "") {
  const { payEnergy, useCosts, attributeAt } = await import("./energy.mjs");
  const vehicle = weapon.parent?.type === "vehicle" ? weapon.parent : null;
  const paid = await payEnergy(actor, useCosts(actor, { weapon }), { vehicle });
  if (paid === null) return null;
  const saKey = weapon.getFlag?.("tristat-dx", "specialAttack");
  const used = saKey ? attributeAt(actor.items, saKey) : null;
  let restricted = [];
  if (used) { const { useRestrictionsFor } = await import("./use-effects.mjs"); restricted = (await useRestrictionsFor(actor, used, {}))?.lines ?? []; }
  const all = linkedBonusesToo(weapon.system.options);
  const effectOnly = optionCount(weapon, "saDisability", "noDamage") > 0;
  const raised = specialAttackBoost(actor, weapon);
  const mechaAcv = Math.trunc(Number(vehicle?.system?.mechaBonus?.acv) || 0);
  const acv = all && !effectOnly ? (Number(actor.system.acv) || 0) + mechaAcv : 0;
  const muscleDamage = vehicle ? (Number(vehicle.system?.muscleDamage) || 0) : actor.system.muscleDamage;
  const bonuses = effectOnly ? [] : all ? weaponBonuses(weapon.system, { muscleDamage, massiveDamage: actor.system.massiveDamage, raised }) : weaponBonuses(weapon.system, { raised });
  const amount = (Number(weapon.system.damage) || 0) + bonuses.reduce((t, b) => t + (Number(b.amount) || 0), 0);
  const damage = weaponDamage(actor, weapon, { amount, acv, bonuses, effectOnly, plan: null });
  const attack = { ...attackSpec(actor, weapon.name, damage, { roll: 0, crit: false, margin: 0 }), ignoreArmour: true };
  const notes = [`Linked to ${master || "its master attack"}: hits with no defence; Armour doesn't stop it (p. 34).`,
    all ? "Bought as four Abilities: Combat Value, Massive Damage and Superstrength count on it too." : "No Combat Value, Massive Damage or Superstrength: those go on the master attack only (p. 34).",
    ...(paid ? [paid] : []), ...restricted];
  return postHitCard(actor, target, attack, { title: `${weapon.name} (linked)`, notes });
}

/** The Offensive Force Field button on a hit card: the shock goes to the attacker who touched it (p. 19). */
function shockButton(shock, attacker, actor) {
  if (!shock || !attacker) return "";
  return `<p class="card-actions"><button type="button" class="apply-shock" data-damage="${shock}" data-actor-uuid="${attacker.uuid}" data-source="${actor.name}'s Offensive Force Field" title="${attacker.name} touched an Offensive Force Field: 10 damage per 20 it stops (book p. 19)"><i class="fa-solid fa-bolt"></i> Apply ${shock} shock to ${attacker.name}</button></p>`;
}

/**
 * Drain Body / Mind / Soul / Energy from a hit (p. 33): stat points go on the stat's Drained
 * box (back at 1 per hour of rest); Energy comes off current Energy. `taken` is the Health damage
 * taken, for Drain Energy without No Damage. Returns the card lines.
 */
export async function applyDrain(actor, drain, taken = 0, out = {}) {
  const changes = {}, notes = [];
  out.drained = {};   // what was actually drained, by stat (and energy), for the attacker's Damage Conversion
  for (const s of ["body", "mind", "soul"]) {
    const amount = Number(drain[s]) || 0;
    if (!amount) continue;
    const before = Number(actor.system.stats?.[s]?.drained) || 0;
    changes[`system.stats.${s}.drained`] = before + amount;
    out.drained[s] = amount;
    notes.push(`${s[0].toUpperCase()}${s.slice(1)} drained by ${amount} (now −${before + amount}; back at 1 per hour of rest, p. 33).`);
  }
  if (drain.energy !== undefined && drain.energy !== null && drain.energy !== "") {
    const amount = drain.energy === "taken" ? (Number(taken) || 0) : (Number(drain.energy) || 0);
    if (!actor.system.energy?.active) notes.push(`${actor.name} has no Energy Points to drain.`);
    else if (amount > 0) {
      const before = Number(actor.system.energy.value) || 0;
      changes["system.energy.value"] = Math.max(0, before - amount);
      out.drained.energy = before - changes["system.energy.value"];
      notes.push(`Energy drained by ${amount}: ${before} → ${changes["system.energy.value"]} (p. 33).`);
    }
  }
  if (Object.keys(changes).length) await actor.update(changes);
  return notes;
}

/**
 * What a hit does to one character. Pure except for reading the actor.
 * @returns {{taken:number, healthBefore:number, healthAfter:number, notes:string[], fieldUpdate:object|null}}
 */
export function resolveHit(actor, damage, { knockback = null, ignoreArmour = false, penetration = {}, unprotected = false, attacker = null, melee = false, touching = melee, skipFields = [], mindAttack = false, passThrough = "", absorb = null, doubled = [], sizeDamage = true } = {}) {
  const sys = actor.system;
  const notes = [];
  // Insubstantial (p. 24): the attack's matter passes through; nothing else happens.
  if (passThrough) {
    const h = Number(sys.health?.value) || 0, above = Number(sys.health?.above) || 0;
    return { taken: 0, healthBefore: h, healthAfter: h, aboveAfter: above, healthLost: 0, absorbed: 0, notes: [passThrough], fieldUpdate: null, fieldUpdates: [], armourStopped: 0, shock: 0 };
  }
  // Shrink, Diminutive: attacks from bigger foes do more to a small character (pp. 31, 52), before Force Field and Armour.
  const extra = sizeDamage === false ? 0 : Number(sys.incomingDamage) || 0;
  if (extra) notes.push(`${extra > 0 ? "+" : ""}${extra} damage for size.`);
  let left = Math.max(0, (Number(damage) || 0) + extra);
  const incoming = left;
  const fieldUpdates = [];
  // Falls and crashes the GM rules Armour and Force Fields don't stop (pp. 69-70): straight to Health.
  if (unprotected) { ignoreArmour = true; notes.push("Armour and Force Fields don't protect against this."); }
  // A Mind or Soul Attack (p. 34) goes past Armour and Force Fields; Mind Armour (Mind Shield, p. 26) stops it.
  if (mindAttack) {
    ignoreArmour = true;
    notes.push("Mind or Soul Attack: Armour and Force Fields don't stop it.");
    const mindArmour = Number(sys.mindCombat?.armour) || 0;
    if (mindArmour && left > 0) { const stopped = Math.min(left, mindArmour); left -= stopped; notes.push(`Mind Armour stops ${stopped}.`); }
  }
  const fields = unprotected || mindAttack ? [] : (sys.forceFields ?? []);
  // Field-Penetrating (p. 19): a melee attacker whose own field out-stops this one's; and fields the GM
  // ruled out for this hit (a Limited or Internal field's limitation).
  const skip = {};
  if (melee && attacker) Object.assign(skip, fieldPenetration(attacker.system?.forceFields, fields));
  for (const id of skipFields ?? []) skip[id] = "its limitation: doesn't apply to this attack";
  const layered = forceFieldLayers(left, fields, { penetration, skip });
  left = layered.left;
  for (const l of layered.layers) {
    if (l.skipped) { notes.push(`${l.name} gives no protection (${l.skipped}).`); continue; }
    notes.push(`${l.name} stops ${l.stopped}${l.stops !== l.base ? ` (of ${l.base}, changed by the attack's penetration)` : ""}.`);
    if (!l.loses) continue;
    fieldUpdates.push({ _id: l.id, "system.forceField.lost": l.lostAfter });
    notes.push(l.lostAfter >= l.max ? `${l.name} is knocked down and switches off to regenerate.` : `${l.name} loses a level (${l.max - l.lostAfter} of ${l.max} left).`);
  }
  const fieldUpdate = fieldUpdates[0] ?? null;
  // Offensive fields (p. 19): touching one (a melee or unarmed attack, or a grapple) shocks the attacker,
  // 10 per 20 it stops before this hit.
  const shock = touching ? fields.filter(f => f.up && !f.shieldOnly && f.has?.offensive).reduce((t, f) => t + offensiveShock(f.stops), 0) : 0;
  // Called shot to partial armour (p. 64): the hit goes past the Armour.
  // Penetrating (Armour) / Low Penetration change what Armour stops (pp. 34, 36); the weapon-breaking check uses the result.
  const armourValue = penetratedProtection(sys.armour, { penetrating: penetration.armour, low: penetration.low });
  if (!ignoreArmour && armourValue !== (Number(sys.armour) || 0)) notes.push(`Armour ${Number(sys.armour) || 0} counts as ${armourValue} against this attack's penetration.`);
  const armour = ignoreArmour ? 0 : Math.min(left, armourValue);
  if (ignoreArmour && !unprotected && !mindAttack && Number(sys.armour)) notes.push("Called shot past the Armour.");
  if (armour) { left -= armour; notes.push(`Armour stops ${armour}.`); }
  // Damage Absorption (p. 16): what got past Armour and Force Fields, up to its amount, becomes Health instead.
  const absorbed = absorb ? Math.min(Math.max(0, left), Math.max(0, Number(absorb.cap) || 0)) : 0;
  left -= absorbed;
  // Achilles Heel (p. 50): what gets through does double.
  if (doubled.length && left > 0) { notes.push(`${doubled.join(", ")} (Achilles Heel): double damage, ${left} → ${2 * left} (p. 50).`); left *= 2; }
  if (knockback !== null && sys.rules?.knockback) {
    // "Knockback resisted" effects (Immovable: 20 per level).
    const immovable = Math.max(0, Number(sys.effectBonus?.knockbackResist) || 0);
    // Up fields cut knockback by what they stop (p. 70), except Full Impact ones (p. 20).
    const fieldCut = layered.layers.filter(l => !l.skipped && !fields.find(f => f.id === l.id)?.has?.fullImpact).reduce((t, l) => t + l.stops, 0);
    const metres = Math.max(0, knockback - (sys.totals?.body ?? 0) - immovable - fieldCut);
    notes.push(metres > 0 ? `Knocked back ${metres} m (${knockback} − Body ${sys.totals?.body ?? 0}${immovable ? ` − resisted ${immovable}` : ""}${fieldCut ? ` − Force Field ${fieldCut}` : ""}).` : "Not knocked back.");
  }
  const healthBefore = Number(sys.health?.value) || 0;
  // Health above maximum (Vampiric, p. 36; Damage Absorption) goes first.
  const aboveBefore = Number(sys.health?.above) || 0;
  const fromAbove = Math.min(aboveBefore, left);
  if (fromAbove) notes.push(`${fromAbove} comes off Health above maximum (${aboveBefore} → ${aboveBefore - fromAbove}).`);
  let healthAfter = healthBefore - (left - fromAbove);
  let aboveAfter = aboveBefore - fromAbove;
  const max = Number(sys.health?.max) || 0;
  if (absorbed) {
    // Up to maximum Health; past it, 10 Points/Level goes on to twice maximum (Above maximum, until Scene over);
    // 8 Points/Level loses the rest.
    const heal = Math.min(absorbed, Math.max(0, max - healthAfter));
    const over = absorb.overMax ? Math.min(absorbed - heal, Math.max(0, max - aboveAfter)) : 0;
    healthAfter += heal;
    aboveAfter += over;
    const lost = absorbed - heal - over;
    notes.push(`${absorb.names?.join(", ") || "Damage Absorption"} absorbs ${absorbed}: +${heal} Health${over ? `, +${over} above maximum (until Scene over)` : ""}${lost ? `, ${lost} lost (${absorb.overMax ? "already twice maximum" : "no higher than maximum"})` : ""}.`);
  }
  if (healthAfter < 0) notes.push(max > 0 && healthAfter <= -max ? "Mortal wound: dies (or falls into a coma) without immediate medical attention (p. 69)." : "Unconscious (p. 69).");
  return { taken: left, healthBefore, healthAfter, aboveAfter, healthLost: left - fromAbove, absorbed, notes, fieldUpdate, fieldUpdates, armourStopped: armour, shock };
}

/**
 * A skill's target with the skill roll window's modifiers (difficulty, situation) and a card line saying so.
 * @param {number} target
 * @param {{mod?:number, parts?:string[]}} extra
 */
function withModifier(target, { mod = 0, parts = [] } = {}, checkNote = []) {
  const m = Number(mod) || 0;
  return { target: (Number(target) || 0) + m, notes: () => [...checkNote, ...(m ? [`Includes ${parts.join(", ")}.`] : [])] };
}

/** Card lines for "<stat>-related checks" modifiers already in a target (armour weight and the like). */
export function checkNotes(actor, stats) {
  const out = [];
  for (const s of stats) {
    const mod = Number(actor.system.checkMods?.[s]) || 0;
    if (!mod) continue;
    const from = (actor.system.checkModSources?.[s] ?? []).map(x => x.label.replace(/ \(.*\)$/, "")).join(", ");
    out.push(`Includes ${mod > 0 ? "+" : ""}${mod} on ${s === "combat" ? "combat" : `${STAT_LABELS[s]}-related`} checks${from ? ` (${from})` : ""}.`);
  }
  return out;
}

/** A Stat check's target: the total plus "<stat>-related checks" modifiers. */
export function statCheckTarget(actor, stat) {
  return (Number(actor.system.totals?.[stat]) || 0) + (Number(actor.system.checkMods?.[stat]) || 0);
}

/** The stats a skill rule uses (for the check-modifier notes). */
function ruleStats(rule, choice, averages = ["body", "mind", "soul"]) {
  return ["body", "mind", "soul"].includes(rule) ? [rule] : rule === "choice" ? (STAT_LABELS[choice] ? [choice] : []) : rule === "average" ? averages : [];
}

/** A built-in skill check against its Total. */
export function rollSkill(actor, key, extra = {}) {
  const cfg = SKILLS[key];
  if (!cfg) return null;
  return postCheck(actor, { title: cfg.label, subtitle: "Skill check", img: actor.img, ...withModifier(actor.system.skills[key].target, extra, checkNotes(actor, ruleStats(cfg.stat, actor.system.skills[key].choice, cfg.averages))) });
}

/**
 * A vehicle control check (p. 78): the driver's Driving / Piloting / Boating skill (from the vehicle's
 * "Drive with" text), less a negative Manoeuvre Bonus (a positive one only helps Initiative).
 */
export async function rollVehicleControl(vehicle) {
  const driver = vehicle.system.driverActor;
  if (!driver) { ui.notifications.warn(`${vehicle.name} has no driver. Drop a character on its sheet first.`); return null; }
  const key = ["driving", "piloting", "boating"].find(k => String(vehicle.system.skill ?? "").toLowerCase().startsWith(k)) ?? "driving";
  const { ensureSkillStat } = await import("./apps/skill-roll.mjs");
  if (!(await ensureSkillStat(driver, key))) return null;
  const mb = Math.min(0, Number(vehicle.system.baseManoeuvre ?? vehicle.system.manoeuvre) || 0);
  const base = driver.system.skills?.[key]?.target ?? 0;
  return postCheck(driver, {
    title: `${SKILLS[key]?.label ?? "Driving"}: ${vehicle.name}`, subtitle: vehicle.system.skill || "Control check", img: vehicle.img,
    target: base + mb, notes: () => (mb ? [`Includes ${mb} for the ${vehicle.name}'s Manoeuvre Bonus (p. 78).`] : [])
  });
}

/** One line of a skill taken per area / Attribute (Area Knowledge, Power Usage), found by its id. */
export function rollSkillLine(actor, key, id, extra = {}) {
  const cfg = SKILLS[key];
  const index = actor.system.skills[key]?.lines?.findIndex(l => l.id === id) ?? -1;
  if (!cfg || index < 0) return null;
  const line = actor.system.skills[key].lines[index];
  return postCheck(actor, { title: `${cfg.label}: ${line.name || `(unnamed ${cfg.lines.label.toLowerCase()})`}`, subtitle: "Skill check", img: actor.img, ...withModifier(line.target, extra, checkNotes(actor, ruleStats(cfg.stat, line.choice, cfg.averages))) });
}

/** A custom skill check, found by its id. */
export function rollCustomSkill(actor, id, extra = {}) {
  const row = actor.system.customSkills.find(r => r.id === id);
  if (!row) {
    ui.notifications.warn("That custom skill has no id. Delete it and add it again.");
    return null;
  }
  return postCheck(actor, { title: row.name || "Custom skill", subtitle: "Skill check", img: actor.img, ...withModifier(row.target, extra, checkNotes(actor, ruleStats(row.stat, row.choice))) });
}

/** A combat skill: attacks roll against their Total and add a damage roll (ACV + the skill's mod); defences don't. */
export async function rollCombatSkill(actor, key, plan = null) {
  const cfg = COMBAT_SKILLS[key];
  if (!cfg) return null;
  const s = actor.system.combat[key];
  if (cfg.kind === "attack") {
    // Punches, kicks and melee are Muscle-Powered: Superstrength / Grow add to the damage (p. 37).
    const muscle = MUSCLE_SKILLS.includes(key) ? Number(actor.system.muscleDamage) || 0 : 0;
    const mod = Number(s.mod) || 0;
    // A plain punch or kick can be the master of Linked (Attack) weapons (p. 34); a throw or grapple isn't.
    const linkKey = key === "unarmedAttack" && !plan?.damageOverride && !plan?.grapple ? `combat.${key}` : "";
    const message = await postCheck(actor, {
      title: cfg.label, subtitle: "Attack", img: actor.img, target: s.target + (plan?.mod ?? 0), successText: "Hit", failText: "Miss",
      notes: () => [...planNotes(plan), ...checkNotes(actor, ["combat"]), ...followerNote(actor, linkKey)],
      buttons: plan?.cardButtons ? () => plan.cardButtons : undefined,
      damage: { amount: plan?.damageOverride?.amount ?? (mod + muscle), acv: plan?.noAcv ? 0 : actor.system.acv, source: plan?.damageOverride?.source ?? (muscle ? "damage" : "bonus damage"),
        detail: plan?.damageOverride?.detail ?? (!plan?.damageOverride && muscle ? `bonus damage ${mod} + Muscle-Powered ${muscle}` : ""), knockback: plan?.heavyThrow ? 0 : key === "unarmedAttack" ? 1 : 0,
        kind: MUSCLE_SKILLS.includes(key) ? "melee" : "ranged", linkKey, ...planDamage(plan) }
    });
    await afterAttack(actor, plan);
    return message;
  }
  return rollDefence(actor, { title: cfg.label, subtitle: "Defence", target: s.target });
}

/**
 * Initiative: two game dice + ACV + initiative (mod + attribute effects). In an active combat the combat
 * tracker rolls it (formula set in CONFIG.Combat.initiative).
 * Outside combat, post a card with the total.
 */
export async function rollInitiative(actor) {
  if (game.combat?.getCombatantsByActor?.(actor)?.length) return actor.rollInitiative({ rerollInitiative: true });
  const dice = worldDice();
  const roll = await new Roll(dice.formula).evaluate();
  const mb = Number(actor.system.manoeuvre) || 0;   // driving a vehicle: its Manoeuvre Bonus (p. 78)
  const total = initiativeTotal(roll.total, actor.system.acv, actor.system.initiative, mb);
  const content = await foundry.applications.handlebars.renderTemplate("systems/tristat-dx/templates/chat/roll-card.hbs", {
    title: "Initiative", subtitle: "Not in a combat", img: actor.img, diceLabel: dice.label,
    noTarget: true, roll: total, rollDice: await roll.getTooltip(),
    notes: [`Dice ${roll.total} + ACV ${actor.system.acv} + initiative ${actor.system.initiative}${mb ? ` ${mb > 0 ? "+" : "−"} ${Math.abs(mb)} Manoeuvre Bonus (${actor.system.drivenVehicle?.name ?? "vehicle"})` : ""}`],
    options: []
  });
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), content, rolls: [roll], sound: CONFIG.sounds.dice });
}

/* -------------------------------------------- */
/*  Weapons                                     */
/* -------------------------------------------- */

/** Skills a weapon can roll with: attack combat skills plus the character's custom skills. */
export function weaponSkillChoices(actor) {
  const choices = { "": "— Choose skill —" };
  for (const [key, cfg] of Object.entries(COMBAT_SKILLS)) {
    if (cfg.kind === "attack") choices[`combat.${key}`] = cfg.label;
  }
  for (const row of actor?.system.customSkills ?? []) {
    if (row.id) choices[`custom.${row.id}`] = row.name || "(unnamed custom skill)";
  }
  return choices;
}

/** The skill a weapon points at, with its label and Total, or null. */
export function resolveWeaponSkill(actor, ref) {
  const [kind, key] = String(ref ?? "").split(".");
  if (kind === "combat" && COMBAT_SKILLS[key]) {
    return { label: COMBAT_SKILLS[key].label, target: actor.system.combat[key]?.target ?? 0 };
  }
  if (kind === "custom") {
    const row = actor.system.customSkills.find(r => r.id === key);
    if (row) return { label: row.name || "Custom skill", target: row.target ?? 0 };
  }
  if (kind === "stat" && STAT_LABELS[key]) return { label: `${STAT_LABELS[key]} Stat check`, target: statCheckTarget(actor, key), stat: key };
  return null;
}

/** How many times a weapon has an ability or disability (its level when it has one). */
function optionCount(weapon, group, key) {
  return (weapon.system.options ?? []).filter(o => o.group === group && o.key === key).reduce((t, o) => t + optionLevel(o), 0);
}

/** Melee for defences (p. 67): the Melee disability, or rolled with Melee or Unarmed Attack. Otherwise ranged. */
export function weaponIsMelee(weapon) {
  if ((weapon.system.options ?? []).some(o => o.group === "saDisability" && o.key === "melee")) return true;
  return ["combat.meleeAttack", "combat.unarmedAttack"].includes(weapon.system.skill);
}

/** Knockback assignments on a weapon (its Knockback ability), or 1 when it rolls with Unarmed Attack; 0 = none. */
function weaponKnockback(weapon) {
  const o = (weapon.system.options ?? []).find(x => x.group === "saAbility" && x.key === "knockback");
  if (o) return optionLevel(o);
  return weapon.system.skill === "combat.unarmedAttack" ? 1 : 0;
}

/** A weapon's Special Attack abilities and disabilities, with labels and notes, for display. */
export function weaponOptionList(weapon) {
  const catalogues = { saAbility: SA_ABILITIES, saDisability: SA_DISABILITIES };
  // Area Effect's radius and Spreading's extra targets are needed before anyone defends: by level, or
  // with "Effects based on damage inflicted" only known when the damage is rolled (p. 33).
  const scaled = weaponScaled(weapon);
  const random = settingValue("effectsByDamage") === true;
  const scope = scaled ? Object.fromEntries(scaledEffects(scaled.level, scaled.counts).map(e => [e.key, e])) : {};
  const scopeNote = key => !["areaEffect", "spreading"].includes(key) || !scope[key] ? ""
    : random ? (key === "areaEffect" ? "Radius set by the damage roll" : "Extra targets set by the damage roll")
    : key === "areaEffect" ? "" : `Up to ${scope[key].extra} extra target${scope[key].extra === 1 ? "" : "s"}`;
  // Area Effect's note is the radius itself (by level), unless the damage roll sets it.
  const saLevel = scaled && !random ? scaled.level : 0;
  return (weapon.system.options ?? [])
    .filter(o => catalogues[o.group]?.[o.key])
    .map(o => ({
      group: o.group,
      label: catalogues[o.group][o.key].label,
      level: o.hasValue ? optionLevel(o) : null,
      note: [OPTION_NOTES[o.group]?.[o.key]?.(optionLevel(o), saLevel) ?? "", o.group === "saAbility" ? scopeNote(o.key) : ""].filter(Boolean).join("; "),
      isDisability: o.group === "saDisability"
    }));
}

/**
 * Weapon attack: two game dice against the chosen skill's Total (± Accurate / Inaccurate),
 * A hit's damage is rolled when it lands, after the defence (rollHitDamage).
 */
export async function rollWeapon(actor, weapon, plan = null) {
  const skill = resolveWeaponSkill(actor, weapon.system.skill);
  if (!skill) {
    ui.notifications.warn(`Choose which skill ${weapon.name} rolls with first.`);
    return null;
  }
  const effectOnly = optionCount(weapon, "saDisability", "noDamage") > 0;   // No Damage (p. 36): no ACV, Massive Damage or other bonuses
  const raised = specialAttackBoost(actor, weapon);
  // A vehicle's weapon: Muscle-Powered damage is the vehicle's (a mecha's Superstrength), not the
  // pilot's; a mecha's own Attack Combat Mastery adds to its pilot's ACV. Massive Damage stays the pilot's.
  const vehicle = weapon.parent?.type === "vehicle" ? weapon.parent : null;
  const mechaAcv = Math.trunc(Number(vehicle?.system?.mechaBonus?.acv) || 0);
  const acv = (Number(actor.system.acv) || 0) + mechaAcv;
  const muscleDamage = vehicle ? (Number(vehicle.system?.muscleDamage) || 0) : actor.system.muscleDamage;
  const bonuses = effectOnly ? [] : weaponBonuses(weapon.system, { muscleDamage, massiveDamage: actor.system.massiveDamage, raised });
  const { target, checkModifier, damage } = weaponAttack({ skillTarget: skill.target + mechaAcv, acv, weapon: weapon.system, bonuses });
  const message = await postCheck(actor, {
    title: weapon.name, subtitle: skill.label, img: weapon.img, target: target + (plan?.mod ?? 0), successText: "Hit", failText: "Miss",
    notes: () => [
      ...planNotes(plan),
      ...(String(weapon.system.skill).startsWith("stat.") ? checkNotes(actor, [String(weapon.system.skill).slice(5)]) : String(weapon.system.skill).startsWith("combat.") ? checkNotes(actor, ["combat"]) : []),
      ...(checkModifier ? [`Target includes ${checkModifier > 0 ? "+" : ""}${checkModifier} from Accurate / Inaccurate.`] : []),
      ...(mechaAcv ? [`Includes ${mechaAcv > 0 ? "+" : ""}${mechaAcv} ACV from ${vehicle.name}'s Attack Combat Mastery.`] : []),
      ...followerNote(actor, weapon.id),
      ...(raised?.pmvs?.length ? [`Raised (${raised.from}): ${raised.pmvs.map(p => `${p.key[0].toUpperCase()}${p.key.slice(1)} rank ${p.from} → ${p.to}${p.text ? ` (${p.text})` : ""}`).join("; ")}.`] : [])
    ],
    damage: weaponDamage(actor, weapon, { amount: damage, acv, bonuses, effectOnly, plan }),
    options: weaponOptionList(weapon)
  });
  await afterAttack(actor, plan);
  return message;
}

/** A weapon attack's damage spec (for postCheck's `damage`, or a linked attack's hit). */
function weaponDamage(actor, weapon, { amount, acv, bonuses, effectOnly, plan }) {
  const skill = resolveWeaponSkill(actor, weapon.system.skill);
  return { amount: plan?.damageOverride?.amount ?? amount, acv, source: plan?.damageOverride?.source ?? (bonuses.length ? "damage" : "weapon"),
    detail: !plan?.damageOverride && bonuses.length ? `weapon ${Number(weapon.system.damage) || 0}${bonuses.map(b => ` + ${b.label} ${b.amount}`).join("")}` : "", knockback: effectOnly ? null : weaponKnockback(weapon), effectOnly, drain: weaponDrain(weapon), scaled: weaponScaled(weapon),
    burn: !effectOnly && optionCount(weapon, "saAbility", "burning") > 0 ? burnAmount(plan?.damageOverride?.amount ?? amount) : 0,
    lasting: optionCount(weapon, "saAbility", "incurable") > 0 ? "incurable" : optionCount(weapon, "saAbility", "noHealing") > 0 ? "noHealing" : "",
    kind: weaponIsMelee(weapon) ? "melee" : "ranged",
    // An attribute used against a target (p. 71): no defence; the target resists with a Stat check.
    resist: skill?.stat ? (STAT_LABELS[weapon.system.resistStat] ? weapon.system.resistStat : "soul") : null,
    undetectable: (weapon.system.options ?? []).some(o => o.group === "saAbility" && o.key === "undetectable"),
    // Penetrating (Armour): each lowers the ×5 needed to destroy a blocking object (p. 83).
    penetrating: optionCount(weapon, "saAbility", "penetrating"),
    penetratingFF: optionCount(weapon, "saAbility", "penetratingForceField"),
    lowPenetration: optionCount(weapon, "saDisability", "lowPenetration"),
    // Mind or Soul Attack (p. 34): past Armour and Force Fields; Mind Shield's Mind Armour stops it (p. 26).
    mindAttack: (weapon.system.options ?? []).some(o => o.group === "saAbility" && o.key === "mindOrSoulAttack"),
    // Its abilities, for the defences asked on Apply hit (Insubstantial, Damage Absorption).
    abilities: [...new Set((weapon.system.options ?? []).filter(o => o.group === "saAbility" && (Number(o.level) || 0) > 0).map(o => o.key))],
    damageTypes: [...(weapon.system.damageTypes ?? [])],
    // Muscle-Powered weapons can break on armour (p. 83, only those): what the hit needs to check it.
    weapon: !effectOnly && isMusclePowered(weapon.system) && weapon.uuid ? { uuid: weapon.uuid, name: weapon.name, armour: objectArmour(weapon),
      iop: Number(actor.items?.get?.(weapon.system.itemOfPower)?.system?.level) || 0 } : null,
    linkKey: weapon.id ?? "",   // Linked (Attack): weapons that follow this one are offered after its Apply hit (p. 34)
    ...planDamage(plan) };
}

/** Drain from an Apply hit button's data (data-drain-body, -mind, -soul, -energy). */
function readDrain(ds) {
  const d = {};
  for (const s of ["body", "mind", "soul"]) { const v = Number(ds[`drain${s[0].toUpperCase()}${s.slice(1)}`]) || 0; if (v) d[s] = v; }
  if (ds.drainEnergy !== undefined) d.energy = ds.drainEnergy === "taken" ? "taken" : Number(ds.drainEnergy) || 0;
  return Object.keys(d).length ? d : null;
}

/** A weapon's Drain abilities (p. 33): which stats, Energy, and its damage (effective level × 20). */
function weaponDrain(weapon, actor = weapon?.parent ?? weapon?.actor) {
  const has = key => (weapon.system.options ?? []).some(o => o.group === "saAbility" && o.key === key);
  const stats = ["body", "mind", "soul"].filter(s => has(`drain${s[0].toUpperCase()}${s.slice(1)}`));
  const energy = has("drainEnergy");
  // A raised Special Attack drains by its raised damage.
  const raised = linkedAttack(actor, weapon)?.raisedDamage ?? 0;
  return stats.length || energy ? { stats, energy, damage: (Number(weapon.system.damage) || 0) + raised } : null;
}

/** A weapon's level-scaled abilities (pp. 33-35): how many of each, its damage (level × 20) and Incapacitating's Stat. */
export function weaponScaled(weapon, actor = weapon?.parent ?? weapon?.actor) {
  const counts = {};
  for (const k of SCALED_KEYS) { const c = optionCount(weapon, "saAbility", k); if (c) counts[k] = c; }
  if (!Object.keys(counts).length) return null;
  const sys = weapon.system ?? {};
  // By Special Attack level (book), raise included; a weapon not made from one: damage ÷ 20.
  const linked = linkedAttack(actor, weapon);
  const damage = (Number(sys.damage) || 0) + (linked?.raisedDamage ?? 0);
  return { counts, damage, level: linked ? Math.max(0, linked.level) : Math.max(0, Math.floor(damage / 20)), linked: !!linked, raised: linked?.raisedLevels ?? 0, name: weapon.name ?? "", stat: sys.incapacitateStat || (["body", "mind", "soul"].includes(sys.resistStat) ? sys.resistStat : "body"),
    flare: { sense: sys.flareSense || "sight", name: sys.flareSixth || "" } };
}

/** Card lines for the Attack window's choices. */
function planNotes(plan) {
  if (!plan) return [];
  return [...(plan.parts.length ? [`Attack options: ${plan.parts.join(", ")}.`] : []), ...plan.notes];
}

/** What the Attack window's choices do to the damage and tell the defender. */
function planDamage(plan) {
  if (!plan) return {};
  return { full: plan.full || !!plan.damageOverride, ranksDown: plan.ranksDown, incapacitate: plan.incapacitate, woundCap: plan.woundCap,
    unaware: plan.unaware, ignoreArmour: plan.ignoreArmour, trickShot: plan.trickShot, disarm: plan.disarm,
    grapple: plan.grapple ?? null, noDamage: !!plan.noDamage, awkwardThrow: plan.awkwardThrow ?? 0, timed: plan.timed ?? null, calledShot: plan.calledShot ?? "",
    ...(typeof plan.sizeDamage === "boolean" ? { sizeDamage: plan.sizeDamage } : {}) };
}

/** Total Attack gives up a defence this round (p. 66): counted like one already made. */
async function afterAttack(actor, plan) {
  if (plan?.totalAttack && inCombat(actor)) await countDefence(actor);
}
