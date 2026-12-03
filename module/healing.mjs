/**
 * The Healing attribute (book p. 21). A Heal button on its row opens a window:
 * - the healer picks Body or Soul for the Stat check (the book's Relevant Stat; healer's choice); a
 *   failure heals nothing;
 * - the targets are the user's targeted tokens; more than its Targets PMV allows is warned about, not stopped
 *   (Targets level 0 = self only, so with nothing targeted it heals the healer);
 * - per target: how much to restore, starting at the most allowed: what's left of today's amount (20 × the
 *   highest Healing level used on them today, p. 21) and no further than their "Heals to" (No Healing and
 *   Incurable damage can't be restored);
 * - on a success each target gets the Health, Healing received today goes up, and the highest level used today
 *   is kept (`health.healCap`), so a lower-level healer can't push past it. A day's rest clears both (Recovery).
 * Energy costs (Uses Energy, Burns Energy per use) are paid as for Use. Revival at levels 3 / 5 / 7 is a note.
 * How much: its "Heals others: Health per target a day" effect (20 per level), which also
 * gives the attribute its Heal button.
 * Restriction "character suffers damage when Healing others": an effect on the Healing
 * attribute, "Healing others costs the healer Health", amount = the share of what's healed into others
 * (1 = all, 0.5 = half, rounded up). After healing, the healer loses that much Health, straight off (no Armour).
 */
import { statCheckTarget, postCheck } from "./rolls.mjs";
import { pmvMeaning, effectValue, hasEffect, ownEffectTotal, raisedSystem } from "./rules.mjs";
import { useRestrictions } from "./use-effects.mjs";
import { useCosts, payEnergy } from "./energy.mjs";

/** Whether an attribute heals others: it has a "Heals others" effect (Healing: 20 per level). */
export function isHealing(name, system) {
  return hasEffect(system, "healPerDay");
}

/** Health per target a day from an attribute's "Heals others" effects. */
export function healPerDay(item, ctx = {}) {
  return Math.max(0, Math.trunc(ownEffectTotal(item, "healPerDay", ctx)));
}

/** How many targets a Targets PMV text allows ("self" = 0: the healer only; "5 People / 100 kg" = 5). Pure. */
export function targetsAllowed(text) {
  const t = String(text ?? "").trim().toLowerCase();
  if (!t || t === "self") return 0;
  const m = t.match(/^([\d,.]+)\s*([km])?/);
  if (!m) return Infinity;
  return Number(m[1].replace(/,/g, "")) * ({ k: 1e3, m: 1e6 }[m[2]] ?? 1);
}

/** The healer's cost for Health healed into others: the attribute's healTransfer effect share (p. 21's restriction). Pure. */
export function healTransferShare(item) {
  const sys = item?.system ?? item ?? {};
  return (sys.effects ?? []).filter(e => e?.target === "healTransfer").reduce((t, e) => t + effectValue(e, { level: sys.level, pmvs: sys.pmvs, item: sys }), 0);
}

/** What Healing may restore to a target now: `perDay` is the healer's Health per target a day (p. 21). Pure. */
export function healAllowance(target, perDay) {
  const h = target.system?.health ?? {};
  const cap = Math.max(Number(h.healCap) || 0, Math.max(0, Number(perDay) || 0));
  const left = Math.max(0, cap - (Number(h.healedToday) || 0));
  const room = Math.max(0, (Number(h.healLimit ?? h.max) || 0) - (Number(h.value) || 0));
  return { cap, left, room, most: Math.min(left, room) };
}

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Update a character, through the GM when the user doesn't own it. */
async function updateActor(actor, changes) {
  if (actor.isOwner) { await actor.update(changes); return true; }
  if (!game.users?.activeGM) { ui.notifications.warn(`A GM needs to be online to heal ${actor.name}.`); return null; }
  game.socket?.emit("system.tristat-dx", { type: "updateActor", uuid: actor.uuid, changes });
  return true;
}

/** The Heal window, the check, and the healing. `item` is the Healing attribute (or a nested entry with `system`). */
export async function openHealing(healer, item) {
  // Raised by Power Flux / Damage Conversion: the raise is part of it.
  if (item?.id) item = { ...item, system: raisedSystem(item.system ?? item, healer.system?.boosts?.[item.id]) };
  const sys = item.system ?? item;
  const level = Number(sys.level) || 0;
  const perDay = healPerDay(item, healer.system?.formulaContext);
  const targetsText = pmvMeaning("targets", sys.pmvs?.targets, !!sys.pmvs?.reversed?.targets);
  const allowed = targetsAllowed(targetsText);
  let targets = [...(game.user?.targets ?? [])].map(t => t.actor).filter(a => a?.type === "character");
  targets = [...new Set(targets)];
  if (!targets.length) targets = [healer];
  const warn = allowed === 0 && targets.some(t => t !== healer) ? `${item.name} only heals ${healer.name} (Targets: self).`
    : targets.length > allowed ? `${targets.length} targets, more than ${item.name}'s Targets allow (${targetsText}).` : "";
  const rows = targets.map(t => ({ t, a: healAllowance(t, perDay) }));
  const content = `<div class="tristat healing">
    <p>${esc(item.name)} level ${level}: up to ${perDay} Health per target a day (book p. 21). Stat check first; a failure heals nothing.</p>
    ${warn ? `<p class="warning"><i class="fa-solid fa-triangle-exclamation"></i> ${esc(warn)}</p>` : ""}
    <label>Check with <select name="stat"><option value="body">Body (${statCheckTarget(healer, "body")})</option><option value="soul">Soul (${statCheckTarget(healer, "soul")})</option></select></label>
    <table class="tristat-table"><thead><tr><th>Target</th><th>Health</th><th>Today</th><th>Restore</th></tr></thead><tbody>
    ${rows.map(({ t, a }, i) => `<tr><th>${esc(t.name)}</th><td>${t.system.health.value} / heals to ${t.system.health.healLimit ?? t.system.health.max}</td>
      <td>${Number(t.system.health.healedToday) || 0} of ${a.cap}</td>
      <td><input type="number" name="amount${i}" value="${a.most}" min="0" max="${a.most}"></td></tr>`).join("")}
    </tbody></table>
    <p class="hint">Healing can't restore No Healing or Incurable damage. A target then needs a full day's rest before more Healing.</p></div>`;
  const choice = await foundry.applications.api.DialogV2.prompt({
    window: { title: `Heal: ${healer.name}`, icon: "fa-solid fa-hand-holding-medical" }, content,
    ok: { label: "Roll and heal", icon: "fa-solid fa-dice", callback: (event, button) => ({ stat: button.form.elements.stat.value,
      amounts: rows.map((r, i) => Math.max(0, Math.min(r.a.most, Number(button.form.elements[`amount${i}`].value) || 0))) }) },
    rejectClose: false
  });
  if (!choice) return null;
  const paid = await payEnergy(healer, useCosts(healer, { attribute: item }));
  if (paid === null) return null;
  const restricted = await useRestrictions(healer, item);
  return postCheck(healer, {
    title: `${item.name}`, subtitle: `Healing · ${choice.stat === "soul" ? "Soul" : "Body"} Stat check`, img: item.img ?? healer.img,
    target: statCheckTarget(healer, choice.stat), successText: "Heals", failText: "No healing",
    notes: () => [...(paid ? [paid] : []), ...restricted, ...(warn ? [warn] : [])],
    land: async (roll, outcome) => {
      if (!outcome.success) return { notes: ["Nothing is healed."], buttons: [] };
      const notes = [];
      let toOthers = 0;
      for (const [i, { t, a }] of rows.entries()) {
        const amount = choice.amounts[i];
        const h = t.system.health;
        if (!(amount > 0)) { notes.push(`${t.name}: nothing to restore${a.left <= 0 ? " (today's Healing is used up; a full day's rest first)" : ""}.`); continue; }
        const to = (Number(h.value) || 0) + amount;
        const ok = await updateActor(t, { "system.health.value": to, "system.health.healedToday": (Number(h.healedToday) || 0) + amount, "system.health.healCap": a.cap });
        if (!ok) continue;
        notes.push(`${t.name} +${amount} Health (${h.value} → ${to}); ${(Number(h.healedToday) || 0) + amount} of ${a.cap} today.`);
        if (t !== healer) toOthers += amount;
        if ((Number(h.value) || 0) < 0) notes.push(`${t.name} was below 0: at level 3+ Healing can revive someone clinically dead, 5+ repair lost limbs or organs, 7+ restore someone cut in two; not someone blown apart or dead more than a few minutes (GM's call, p. 21).`);
      }
      // The healer pays for healing others (the restriction, as an effect): a Health transfer.
      const share = healTransferShare(item);
      if (share > 0 && toOthers > 0) {
        const cost = Math.ceil(toOthers * share);
        const { takeHealth } = await import("./link.mjs");
        notes.push(await takeHealth(healer, `Healing others (${healer.name})`, cost));
      }
      return { notes, buttons: [], locked: true };   // healed: no re-roll after this
    }
  });
}
