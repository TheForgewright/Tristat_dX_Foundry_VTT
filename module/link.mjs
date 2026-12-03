/**
 * Shared costs (link): an attribute with the Feature `sharedCosts` links its user and a target. While the link lasts,
 * every Energy or Health cost either of them pays is shared: each pays half, rounded up. Its rules:
 * - Voluntary: the target's player (or the GM) accepts, no roll. Involuntary: an opposed check, the user's Stat
 *   (plus a Power Usage line and a bonus formula) against the target's; the target resists only with a greater
 *   margin, and if both fail the smaller failure wins (book pp. 58, 72). A resisted link can be tried again.
 * - Each end is a buff that carries nothing (`flags.tristat-dx.buff.link`), lasting its progression in rounds (1:1;
 *   the Duration PMV when the progression isn't a number) and
 *   counting down like any buff. Either end ending (its time, Scene over, the trash, the token's Linked icon) ends the
 *   other.
 * - It breaks when a cost is paid out of the attribute's Range, and when either side goes unconscious.
 * - Short of Energy for their half, a partner pays what they have and the other pays the rest; if the two together
 *   can't cover it, the use is refused.
 */
import { hasFeature, buffItems, buffInfo, effectValue, effectSource, progressionNumber, pmvMeaning, checkOutcome, healthCondition, exhaustion, exhaustionNote } from "./rules.mjs";
import { attributeHandles } from "./attribute-access.mjs";
import { useCheckTarget } from "./use-effects.mjs";
import { BUFF_DURATIONS } from "./config.mjs";
import { durationText } from "./buffs.mjs";
import { durationFromPmv } from "./transfer.mjs";

const SOCKET = "system.tristat-dx";
const STATS = { body: "Body", mind: "Mind", soul: "Soul" };
const n = v => Number(v) || 0;
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const newId = () => globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2, 18);
const fromUuid = uuid => { try { return uuid ? globalThis.fromUuidSync?.(uuid) ?? null : null; } catch { return null; } };

/** Whether an attribute is a shared-costs link (its Feature effect). Pure. */
export function isLink(handle) {
  return hasFeature(handle?.system, "sharedCosts");
}

/** The link's settings on the attribute: the user's Stat, the target's, the bonus formula, a Power Usage line. Pure. */
export function linkSettings(system) {
  const l = system?.link ?? {};
  return { userStat: STATS[l.userStat] ? l.userStat : "soul", resistStat: STATS[l.resistStat] ? l.resistStat : "soul",
    bonus: String(l.bonus ?? ""), powerUsageLine: String(l.powerUsageLine ?? "") };
}

/** The link's default length: its progression value in rounds (1:1), when that's a positive number. Pure. */
export function linkRounds(handle) {
  const v = progressionNumber(effectSource(handle).progression);
  return v !== null && v > 0 ? Math.max(1, Math.round(v)) : null;
}

/** A Range PMV text in metres ("touch" 2 m, "100 m", "10 km", "10 k km", "1 M km"), or Infinity. Pure. */
export function rangeMetres(text) {
  const t = String(text ?? "").trim().toLowerCase().replace(/,/g, "");
  if (!t) return Infinity;
  if (t === "touch") return 2;
  const m = t.match(/^([\d.]+)\s*(m|km|k km|m km)$/);
  if (!m) return Infinity;
  return Number(m[1]) * { m: 1, km: 1000, "k km": 1e6, "m km": 1e9 }[m[2]];
}

/**
 * The user's check: the chosen Stat, the Power Usage line's rank and the bonus formula (anything on the sheet).
 * Returns { target, parts }. Pure.
 */
export function linkCheckTarget(actor, handle) {
  const s = linkSettings(handle?.system);
  const parts = [];
  let target = useCheckTarget(actor, [s.userStat]);
  parts.push(`${STATS[s.userStat]} ${target}`);
  const line = (actor?.system?.skills?.powerUsage?.lines ?? []).find(l => l.id === s.powerUsageLine);
  if (line && n(line.rank)) { target += n(line.rank); parts.push(`Power Usage${line.name ? ` (${line.name})` : ""} +${n(line.rank)}`); }
  const bonus = s.bonus.trim() ? Math.trunc(effectValue({ formula: s.bonus }, effectSource(handle), actor?.system?.formulaContext ?? {})) : 0;
  if (bonus) { target += bonus; parts.push(`bonus ${bonus > 0 ? "+" : ""}${bonus}`); }
  return { target, parts };
}

/** A check's margin as one number: positive for a success, negative for a failure. Pure. */
export function signedMargin(outcome) {
  return outcome?.success ? n(outcome.margin) : -n(outcome?.margin);
}

/** The target resists only with a greater margin; both failing, the smaller failure wins (pp. 58, 72). Pure. */
export function linkResisted(userMargin, targetMargin) {
  return n(targetMargin) > n(userMargin);
}

/** Each side's share of a cost: half, rounded up for both. Pure. */
export function shareOf(total) {
  return Math.ceil(Math.max(0, n(total)) / 2);
}

/**
 * Who pays what for a shared cost. Each owes half rounded up; a partner short of it pays what they have and the payer
 * the rest. `ok` is false when the payer can't cover their part (with `refuse`). Pure.
 */
export function sharedPayment(total, payerHave, partnerHave = Infinity) {
  const each = shareOf(total);
  const theirs = Math.min(each, Math.max(0, n(partnerHave === Infinity ? each : partnerHave)));
  const mine = each + (each - theirs);
  return { mine, theirs, ok: mine <= Math.max(0, n(payerHave)) };
}

/** A character's link buffs. Pure. */
export function linkBuffs(actor) {
  return buffItems(actor).filter(b => buffInfo(b).link?.id);
}

/** The link that shares this character's costs: the newest one. Pure. */
export function activeLink(actor) {
  return linkBuffs(actor).sort((a, b) => n(buffInfo(b).createdAt) - n(buffInfo(a).createdAt))[0] ?? null;
}

/** The buff offer for one end of a link. Pure. */
export function linkOffer({ id, user, target, attribute, duration, range, rangeText, role }) {
  const other = role === "user" ? target : user;
  return {
    kind: "link", name: `Linked to ${other.name}`, img: "icons/svg/aura.svg", source: `${attribute} (${user.name})`,
    sameKey: `link:${id}:${role}`, entries: [], duration,
    link: { id, role, partnerUuid: other.uuid, partnerName: other.name, attribute, range, rangeText }
  };
}

/** Whether a character is out on their feet: unconscious from a wound, mortally wounded, or exhausted. Pure. */
export function knockedOut(system) {
  return ["unconscious", "mortal"].includes(healthCondition(system?.health ?? {})?.key) || !!exhaustion(system?.energy);
}

/** The distance in metres between two characters' tokens on the scene, or null when it can't be measured. */
export function tokenDistance(a, b) {
  try {
    const ta = a?.getActiveTokens?.()?.[0], tb = b?.getActiveTokens?.()?.[0];
    const grid = globalThis.canvas?.grid;
    if (!ta || !tb || !grid) return null;
    const path = [ta.center, tb.center];
    const d = grid.measurePath ? grid.measurePath(path).distance : grid.measureDistance(...path);
    const units = String(globalThis.canvas?.scene?.grid?.units ?? "m").toLowerCase();
    return /^(ft|feet|foot)/.test(units) ? d * 0.3048 : d;
  } catch { return null; }
}

/** Change a character, through the GM when this user doesn't own them. False when it can't be done. */
export async function updateAs(actor, changes) {
  if (actor.isOwner) { await actor.update(changes); return true; }
  if (!game.users?.activeGM) return false;
  game.socket?.emit(SOCKET, { type: "updateActor", uuid: actor.uuid, changes });
  return true;
}

async function deleteAs(doc, options = {}) {
  if (doc.isOwner) return doc.delete(options);
  if (game.users?.activeGM) game.socket?.emit(SOCKET, { type: "deleteDoc", uuid: doc.uuid });
}

async function card(actor, text) {
  await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<div class="tristat chat-card"><p class="card-note">${text}</p></div>` });
}

/** End a link from one end, saying why: both buffs go. */
export async function breakLink(actor, buff, reason) {
  const link = buffInfo(buff).link;
  await card(actor, `The link between <strong>${esc(actor.name)}</strong> and <strong>${esc(link?.partnerName ?? "")}</strong> breaks: ${esc(reason)}.`);
  await deleteAs(buff, { tristatLinkQuiet: true });
}

/**
 * The partner sharing this character's costs right now: { partner, note }, or null (no link). A link whose other end
 * is out of range breaks here (the note says so, and the cost isn't shared).
 */
export async function linkShare(actor) {
  const buff = activeLink(actor);
  if (!buff) return null;
  const link = buffInfo(buff).link;
  const partner = fromUuid(link.partnerUuid);
  const theirs = partner ? linkBuffs(partner).find(b => buffInfo(b).link?.id === link.id) : null;
  if (!partner || !theirs) { await deleteAs(buff, { tristatLinkQuiet: true }); return null; }
  const d = tokenDistance(actor, partner);
  if (d !== null && d > n(link.range)) {
    const why = `${partner.name} is out of range (${Math.round(d)} m; ${link.rangeText || `${link.range} m`})`;
    await breakLink(actor, buff, why);
    return { partner: null, note: `The link breaks: ${why}; not shared.` };
  }
  return { partner, note: "" };
}

/**
 * Take Energy, shared through a link. `refuse`: refused (null) when the payer and partner together can't cover it,
 * otherwise Energy stops at 0. Returns { parts, notes } for the card, or null when refused.
 */
export async function takeEnergy(actor, amount, { refuse = true, what = "" } = {}) {
  const have = actor.system?.energy?.active ? n(actor.system.energy.value) : 0;
  const share = await linkShare(actor);
  const partner = share?.partner ?? null;
  const notes = share?.note ? [share.note] : [];
  if (!partner) {
    if (refuse && amount > have) { ui.notifications.warn(`${actor.name} needs ${amount} Energy${what ? ` (${what})` : ""} and has ${have}.`); return null; }
    const after = Math.max(0, have - amount);
    await actor.update({ "system.energy.value": after });
    const out = exhaustionNote(actor.name, have, after);
    return { parts: [`${have} → ${after}`], notes: [...notes, ...(out ? [out] : [])], shared: false };
  }
  const pHave = partner.system?.energy?.active ? n(partner.system.energy.value) : 0;
  const plan = sharedPayment(amount, have, pHave);
  if (refuse && !plan.ok) {
    ui.notifications.warn(`${actor.name} and ${partner.name} need ${plan.mine + plan.theirs} Energy${what ? ` (${what}, shared)` : " (shared)"} and have ${have + pHave}.`);
    return null;
  }
  const mineAfter = Math.max(0, have - plan.mine), theirsAfter = pHave - plan.theirs;
  await actor.update({ "system.energy.value": mineAfter });
  const parts = [`${actor.name} ${plan.mine} (${have} → ${mineAfter})`];
  if (plan.theirs) {
    if (await updateAs(partner, { "system.energy.value": theirsAfter })) parts.push(`${partner.name} ${plan.theirs} (${pHave} → ${theirsAfter})`);
    else notes.push(`A GM needs to be online to take ${partner.name}'s share.`);
  }
  for (const out of [exhaustionNote(actor.name, have, mineAfter), plan.theirs ? exhaustionNote(partner.name, pHave, theirsAfter) : ""]) if (out) notes.push(out);
  return { parts, notes, shared: true };
}

/** Take a Health cost, shared through a link (each half, rounded up). The card line. */
export async function takeHealth(actor, name, cost) {
  const before = n(actor.system?.health?.value);
  const share = await linkShare(actor);
  const partner = share?.partner ?? null;
  const pre = share?.note ? `${share.note} ` : "";
  if (!partner) {
    await actor.update({ "system.health.value": before - cost });
    return `${pre}${name} costs ${cost} Health (${before} → ${before - cost}).`;
  }
  const each = shareOf(cost), pBefore = n(partner.system?.health?.value);
  await actor.update({ "system.health.value": before - each });
  const ok = await updateAs(partner, { "system.health.value": pBefore - each });
  return `${pre}${name} costs ${cost} Health, shared: ${actor.name} ${each} (${before} → ${before - each})${ok ? `, ${partner.name} ${each} (${pBefore} → ${pBefore - each})` : `; a GM needs to be online to take ${partner.name}'s share`}.`;
}

/** Give one end of the link: the owner makes it, or the GM through the socket. */
async function giveEnd(actor, offer) {
  const { applyBuff } = await import("./buffs.mjs");
  if (actor.isOwner) return applyBuff(actor, offer);
  if (!game.users?.activeGM) return null;
  game.socket?.emit(SOCKET, { type: "applyBuff", uuid: actor.uuid, offer, from: game.user.id });
  return [];
}

/** Make the link: a buff on each side, and one card saying what it does. */
export async function makeLink(spec) {
  const user = fromUuid(spec.userUuid), target = fromUuid(spec.targetUuid);
  if (!user || !target) return ui.notifications.warn("One of the two characters can't be found.");
  if (!user.isOwner && !target.isOwner && !game.users?.activeGM) return ui.notifications.warn("A GM needs to be online to make the link.");
  const id = newId();
  const base = { id, user, target, attribute: spec.attribute, duration: spec.duration, range: spec.range, rangeText: spec.rangeText };
  await giveEnd(user, linkOffer({ ...base, role: "user" }));
  await giveEnd(target, linkOffer({ ...base, role: "target" }));
  await card(user, `<strong>${esc(user.name)}</strong> and <strong>${esc(target.name)}</strong> are linked (${esc(spec.attribute)}): every Energy and Health cost either of them pays is shared, half each, rounded up. Lasts ${esc(durationText(spec.duration))}; breaks beyond ${esc(spec.rangeText || `${spec.range} m`)} or if either is knocked out.`);
}

/** The link window, then the card: Accept for a willing target, or the user's check with a Resist button. */
export async function openLink(actor, key) {
  const handle = attributeHandles(actor).find(h => h.id === key);
  if (!handle) return;
  const target = [...(game.user?.targets ?? [])].map(t => t.actor).find(a => a && a !== actor) ?? null;
  if (!target) return ui.notifications.warn("Target the character to link with first.");
  const s = linkSettings(handle.system);
  let spr = 5;
  try { spr = Number(game.settings.get("tristat-dx", "secondsPerRound")) || 5; } catch { /* default */ }
  const rank = n(handle.system?.pmvs?.duration);
  const fromProgression = linkRounds(handle);
  const def = fromProgression ? { kind: "rounds", rounds: fromProgression } : durationFromPmv(rank, spr);
  const rangeText = pmvMeaning("range", handle.system?.pmvs?.range, handle.system?.pmvs?.reversed?.range);
  const kinds = Object.entries(BUFF_DURATIONS).map(([k, l]) => `<option value="${k}"${k === def.kind ? " selected" : ""}>${l}</option>`).join("");
  const content = `<div class="tristat transfer">
    <p>Link with <strong>${esc(target.name)}</strong> (your target). While it lasts, every Energy and Health cost either of you pays is shared, half each, rounded up. Range ${esc(rangeText || "not set")}.</p>
    <label class="toggle-inline"><input type="radio" name="how" value="voluntary" checked> Willing: they accept, no roll</label>
    <label class="toggle-inline"><input type="radio" name="how" value="involuntary"> Unwilling: your ${STATS[s.userStat]} check against their ${STATS[s.resistStat]}</label>
    <div class="form-grid"><label title="${fromProgression ? `From the progression: ${fromProgression} round${fromProgression === 1 ? "" : "s"}` : `Duration PMV: ${esc(pmvMeaning("duration", rank) || "none")}`}">Lasts <select name="kind">${kinds}</select></label>
      <label>Rounds <input type="number" name="rounds" value="${def.rounds}" min="1"></label></div>
  </div>`;
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: `Link: ${handle.name}`, icon: "fa-solid fa-link" }, content, rejectClose: false,
    buttons: [{ action: "go", label: "Link", icon: "fa-solid fa-link", default: true, callback: (event, button) => {
      const f = button.form.elements;
      return { how: button.form.querySelector('input[name="how"]:checked')?.value ?? "voluntary", duration: { kind: f.kind.value, rounds: Math.max(1, Number(f.rounds.value) || 1) } };
    } }, { action: "cancel", label: "Cancel" }]
  });
  if (!picked || picked === "cancel") return;
  const { useRestrictions } = await import("./use-effects.mjs");
  const { payEnergy, useCosts } = await import("./energy.mjs");
  const paid = await payEnergy(actor, useCosts(actor, { attribute: handle }));
  if (paid === null) return;
  const restricted = await useRestrictions(actor, handle);
  const spec = { userUuid: actor.uuid, targetUuid: target.uuid, targetName: target.name, attribute: handle.name,
    duration: picked.duration, range: rangeMetres(rangeText), rangeText, resistStat: s.resistStat };
  if (spec.range === Infinity) spec.range = 1e12;
  const costs = [...(paid ? [paid] : []), ...restricted];
  if (picked.how === "voluntary") {
    return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
      content: `<div class="tristat chat-card"><h3>${esc(handle.name)}</h3><p class="card-note">${esc(actor.name)} offers ${esc(target.name)} a link: Energy and Health costs shared, half each. Lasts ${esc(durationText(picked.duration))}.</p>${costs.map(c => `<p class="card-note">${esc(c)}</p>`).join("")}
        <button type="button" class="link-accept" title="${esc(target.name)}'s player or the GM: accept the link"><i class="fa-solid fa-link"></i> ${esc(target.name)} accepts</button></div>`,
      flags: { "tristat-dx": { linkOffer: spec } } });
  }
  const { target: rollTarget, parts } = linkCheckTarget(actor, handle);
  const { postCheck } = await import("./rolls.mjs");
  return postCheck(actor, {
    title: handle.name, subtitle: `Link ${target.name}: ${STATS[s.userStat]} check, opposed`, img: handle.img ?? actor.img,
    target: rollTarget, successText: "Succeeds", failText: "Fails",
    notes: () => [`${parts.join(", ")}.`, ...costs, `${target.name} resists with ${STATS[s.resistStat]}: a greater margin breaks free; if both fail, the smaller failure wins.`],
    buttons: (total, outcome) => [{ cls: "link-resist", icon: "fa-solid fa-shield-halved", label: `${target.name} resists`,
      title: `${target.name}'s player or the GM: roll ${STATS[s.resistStat]} against this`, data: { margin: signedMargin(outcome) } }],
    flags: { linkOffer: spec }
  });
}

/** The target's opposed check against the user's margin; the link is made unless they beat it. */
export async function resistLink(message, userMargin) {
  const spec = message?.flags?.["tristat-dx"]?.linkOffer;
  const target = fromUuid(spec?.targetUuid);
  if (!spec || !target) return;
  if (!target.isOwner) return ui.notifications.warn(`Only ${target.name}'s player or the GM can resist.`);
  const die = Number(game.settings.get("tristat-dx", "dieSize")) || 8;
  const roll = await new Roll(`2d${die}`).evaluate();
  const goal = useCheckTarget(target, [spec.resistStat]) + n(target.system?.wound?.penalty);
  const mine = signedMargin(checkOutcome(roll.total, goal, die));
  const resisted = linkResisted(userMargin, mine);
  const fmt = m => (m >= 0 ? `by ${m}` : `missed by ${-m}`);
  await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor: target }), rolls: [roll], sound: CONFIG.sounds.dice,
    content: `<div class="tristat chat-card"><h3>Resist ${esc(spec.attribute)}</h3><p class="card-note">${esc(target.name)}: ${STATS[spec.resistStat] ?? "Soul"} ${goal}, rolled <strong>${roll.total}</strong> (${fmt(mine)}) against ${fmt(n(userMargin))}.</p>
      <p class="card-check">${resisted ? `${esc(target.name)} resists the link.` : `${esc(target.name)} is linked.`}</p></div>` });
  const mark = { "flags.tristat-dx.linkDone": true, "flags.tristat-dx.locked": true };
  if (message.isOwner) await message.update(mark); else game.socket?.emit(SOCKET, { type: "updateMessage", id: message.id, changes: mark });
  if (!resisted) await makeLink(spec);
}

/** Hooks: the card buttons, either end ending the other, knocked out breaking it, the token icon. */
export function registerLinks() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const spec = message.flags?.["tristat-dx"]?.linkOffer;
    if (!spec) return;
    for (const button of html.querySelectorAll?.(".tristat.chat-card button.link-accept, .tristat.chat-card button.link-resist") ?? []) {
      if (message.flags?.["tristat-dx"]?.linkDone) { button.disabled = true; continue; }
      button.addEventListener("click", async event => {
        event.preventDefault();
        const target = fromUuid(spec.targetUuid);
        if (!target?.isOwner) return ui.notifications.warn(`Only ${spec.targetName}'s player or the GM can answer this.`);
        button.disabled = true;
        if (button.classList.contains("link-resist")) return resistLink(message, Number(button.dataset.margin) || 0);
        const mark = { "flags.tristat-dx.linkDone": true };
        if (message.isOwner) await message.update(mark); else game.socket?.emit(SOCKET, { type: "updateMessage", id: message.id, changes: mark });
        await makeLink(spec);
      });
    }
  });
  // Either end gone: the other goes too.
  Hooks.on("deleteItem", async (item, options, userId) => {
    const link = item.flags?.["tristat-dx"]?.buff?.link;
    if (userId !== game.user.id || !link?.id || !item.parent) return;
    const { syncStatuses } = await import("./conditions.mjs");
    await syncStatuses(item.parent);
    const partner = fromUuid(link.partnerUuid);
    const theirs = partner ? linkBuffs(partner).find(b => buffInfo(b).link?.id === link.id) : null;
    if (!theirs) return;
    if (!options?.tristatLinkQuiet) await card(item.parent, `The link between <strong>${esc(item.parent.name)}</strong> and <strong>${esc(partner.name)}</strong> ends.`);
    await deleteAs(theirs, { tristatLinkQuiet: true });
  });
  Hooks.on("createItem", async (item, options, userId) => {
    if (userId !== game.user.id || !item.flags?.["tristat-dx"]?.buff?.link?.id || !item.parent) return;
    const { syncStatuses } = await import("./conditions.mjs");
    await syncStatuses(item.parent);
  });
  // Knocked out (a wound or 0 Energy): the link breaks.
  Hooks.on("updateActor", async (actor, changes) => {
    if (!game.users?.activeGM?.isSelf || (changes.system?.health === undefined && changes.system?.energy === undefined)) return;
    if (!knockedOut(actor.system)) return;
    for (const b of linkBuffs(actor)) await breakLink(actor, b, `${actor.name} is unconscious`);
  });
  // The Linked icon taken off the token: the links end.
  Hooks.on("deleteActiveEffect", async (effect, options, userId) => {
    if (userId !== game.user.id || !effect.statuses?.has?.("tristat-linked")) return;
    for (const b of linkBuffs(effect.parent)) await deleteAs(b);
  });
}
