/**
 * Usable items: gear with the "Can be used on someone" Feature (a potion, a stim, a scroll).
 * Using one: on the selected target (or yourself), it counts down if it's consumable, and:
 * - its check value: 0 or blank, it just works; anything above, it's rolled against like a Stat (2dX, roll under),
 *   so it can always critically fail. The item is the source: no user's Stat or wounds.
 * - its "When used" effects restore the target's Health (as healing received today), Energy or drained points;
 * - its granted attributes become a buff on the target for its duration (the same item twice: the strongest counts).
 * Items need no willing target: used on yourself or a token you own it applies at once; otherwise the card has an
 * Apply button for whoever owns the target (or the GM).
 */
import { hasFeature, ownEffectTotal } from "./rules.mjs";
import { applyBuff, offerButton, offerButtonHtml, durationText } from "./buffs.mjs";

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const newId = () => globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2, 18);

/** Whether an item can be used on someone. Pure. */
export function isUsable(item) {
  // Its "Can be used on someone" effect; the older Feature form still counts until converted.
  return item?.type === "gear" && ((item.system?.effects ?? []).some(e => e?.target === "usable") || hasFeature(item.system, "usable"));
}

/** What using it does: "When used" amounts and the buff it grants (the offer the card carries). Pure. */
export function itemOffer(actor, item, target) {
  const sys = item.system ?? {};
  const handle = { name: item.name, system: sys };
  // The panel's numbers, plus any older "When used" effects.
  const instant = { heal: (Number(sys.useHeal) || 0) + ownEffectTotal(handle, "onUseHeal"), energy: (Number(sys.useEnergy) || 0) + ownEffectTotal(handle, "onUseEnergy"),
    drain: (Number(sys.useRestoreDrain) || 0) + ownEffectTotal(handle, "onUseDrain") };
  const entries = (sys.grants ?? []).map(e => ({ ...structuredClone(e), _id: newId() }));
  return { kind: "item", name: `${item.name}`, img: item.img, source: item.name, sameKey: `item:${String(item.name ?? "").trim().toLowerCase()}`,
    instant, entries, duration: { kind: sys.grantDuration?.kind ?? "rounds", rounds: Number(sys.grantDuration?.rounds) || 10 },
    // Special Attacks it applies, and later stages.
    attacks: structuredClone(sys.useAttacks ?? []), later: structuredClone(sys.laterStages ?? []),
    targetUuid: target?.uuid ?? "", targetName: target?.name ?? "" };
}

/** What the card says it does. Pure. */
export function offerSummary(offer) {
  const parts = [];
  if (offer.instant?.heal) parts.push(`heals ${offer.instant.heal} Health`);
  if (offer.instant?.energy) parts.push(`restores ${offer.instant.energy} Energy`);
  if (offer.instant?.drain) parts.push(`restores ${offer.instant.drain} drained point${offer.instant.drain === 1 ? "" : "s"} of each Stat`);
  if (offer.entries?.length) parts.push(`grants ${offer.entries.map(e => `${e.name} ${e.system?.level ?? 1}`).join(", ")} for ${durationText(offer.duration)}`);
  if (offer.attacks?.length) parts.push(`hits them with ${offer.attacks.map(a => a.name).join(", ")}`);
  (offer.later ?? []).forEach((st, i) => {
    const what = [st.heal ? `heals ${st.heal}` : "", st.energy ? `restores ${st.energy} Energy` : "", st.restoreDrain ? `restores ${st.restoreDrain} drained` : "",
      st.grants?.length ? `grants ${st.grants.map(e => `${e.name} ${e.system?.level ?? 1}`).join(", ")} for ${durationText(st.grantDuration ?? {})}` : "",
      st.attacks?.length ? `hits them with ${st.attacks.map(a => a.name).join(", ")}` : ""].filter(Boolean).join(", ");
    parts.push(`then ${st.when === "onEnd" ? "when that wears off" : `after ${st.rounds} round${st.rounds === 1 ? "" : "s"}`}: ${what || "nothing"}`);
  });
  return parts.join("; ") || "does nothing yet (no When used effects or granted attributes)";
}

/** Use it: on the target (or yourself), counting it down, with its check if it has one. */
export async function useItem(actor, item) {
  if (!isUsable(item)) return;
  const sys = item.system;
  if (sys.consumable && (Number(sys.quantity) || 0) <= 0) return ui.notifications.warn(`No ${item.name} left.`);
  const target = [...(game.user?.targets ?? [])].map(t => t.actor).find(Boolean) ?? actor;
  const offer = itemOffer(actor, item, target);
  if (sys.consumable) await item.update({ "system.quantity": Math.max(0, (Number(sys.quantity) || 0) - 1) });
  const left = sys.consumable ? ` (${Math.max(0, (Number(sys.quantity) || 0) - 1)} left)` : "";
  const what = `${actor.name} uses ${item.name}${target !== actor ? ` on ${target.name}` : ""}${left}: ${offerSummary(offer)}.`;
  const check = Number(sys.useCheck) || 0;
  if (check > 0) {
    // The item's own value: the user's wounds don't count (postCheck adds them, so they're taken back off).
    const wound = Number(actor.system?.wound?.penalty) || 0;
    const { postCheck } = await import("./rolls.mjs");
    return postCheck(actor, { title: item.name, subtitle: `Item check (${check})`, img: item.img, target: check - wound,
      successText: "Works", failText: "Fails", notes: () => [what],
      buttons: (total, outcome) => (outcome.success ? [offerButton(`Apply to ${target.name}`)] : []), flags: { buffOffer: offer } });
  }
  if (target.isOwner) {
    const lines = await applyBuff(target, offer);
    return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
      content: `<div class="tristat chat-card"><p class="card-note">${esc(what)}</p><p class="card-note">${esc(target.name)}: ${lines.map(esc).join("; ") || "nothing changes"}.</p></div>` });
  }
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }), flags: { "tristat-dx": { buffOffer: offer } },
    content: `<div class="tristat chat-card"><p class="card-note">${esc(what)}</p><p class="card-actions">${offerButtonHtml(`Apply to ${target.name}`)}</p></div>` });
}
