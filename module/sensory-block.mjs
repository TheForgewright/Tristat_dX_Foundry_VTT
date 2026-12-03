/**
 * Sensory Block (book p. 30): a field over its Area PMV that partly blocks senses or detection techniques, picked
 * when the attribute is bought (one per level, on its Senses panel; a pick taken twice blocks twice). Checks using a
 * blocked sense take −4 for each block. Using it puts a "Senses blocked" buff on each targeted token for its Duration
 * PMV; the Notice window reads it. No check is rolled.
 */
import { hasFeature, pmvMeaning } from "./rules.mjs";
import { attributeHandles } from "./attribute-access.mjs";
import { BUFF_DURATIONS, PHYSICAL_SENSES, SENSE_KINDS } from "./config.mjs";
import { applyBuff, durationText } from "./buffs.mjs";
import { durationFromPmv } from "./transfer.mjs";
import { key6 } from "./senses.mjs";

const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const n = v => Number(v) || 0;

/** −4 for each block of a sense (p. 30). */
export const SENSE_BLOCK_PENALTY = -4;

/** Whether an attribute is Sensory Block (its Feature effect). Pure. */
export function isSensoryBlock(handle) {
  return hasFeature(handle?.system, "sensoryBlock");
}

/** A blocked sense's key: a physical sense, "sixth:<category>" (or "sixth:*"), or "technique:<name>". Pure. */
export function blockKey(row) {
  if (PHYSICAL_SENSES.includes(row?.kind)) return row.kind;
  const name = String(row?.name ?? "").trim();
  if (row?.kind === "sixth") return name ? key6(name) : "sixth:*";
  if (row?.kind === "technique" && name) return `technique:${name.toLowerCase()}`;
  return null;
}

/** "Sight", "Sixth Sense (Magic)", "Infravision". Pure. */
export function blockLabel(key) {
  if (PHYSICAL_SENSES.includes(key)) return SENSE_KINDS[key];
  if (key.startsWith("sixth:")) { const nm = key.slice(6); return nm && nm !== "*" ? `Sixth Sense (${nm})` : "Sixth Sense"; }
  if (key.startsWith("technique:")) { const nm = key.slice(10); return nm ? nm[0].toUpperCase() + nm.slice(1) : "Technique"; }
  return key;
}

/** What a Sensory Block blocks: its Senses picks, as {key: penalty} (a pick taken twice blocks twice). Pure. */
export function sensoryBlockPicks(system) {
  const out = {};
  for (const r of system?.senses ?? []) {
    const k = blockKey(r);
    if (k) out[k] = (out[k] ?? 0) + SENSE_BLOCK_PENALTY * Math.max(1, Math.min(2, n(r.level) || 1));
  }
  return out;
}

/** A character's blocked senses from the "Senses blocked" buffs on it, added up: {key: penalty}. Pure. */
export function blockedSenses(actor) {
  const out = {};
  for (const b of actor?.items ?? []) {
    if (b?.type !== "attribute" || b.system?.nesting !== "buff" || b.system?.buffActive === false) continue;
    for (const [k, v] of Object.entries(b.flags?.["tristat-dx"]?.buff?.blocksSenses ?? {})) out[k] = (out[k] ?? 0) + n(v);
  }
  return out;
}

/**
 * The penalty on a check using these senses: the character uses the least blocked of them; a "sixth:*" block covers
 * every Sixth Sense category. 0 when any of them is clear. Pure.
 */
export function sensePenalty(blocked, senses = [], label = "Sensory Block") {
  if (!senses.length) return { penalty: 0, parts: [] };
  const of = k => n(blocked[k]) + (k.startsWith("sixth:") && k !== "sixth:*" ? n(blocked["sixth:*"]) : 0);
  const penalty = Math.max(...senses.map(of));
  return { penalty: Math.min(0, penalty), parts: penalty < 0 ? [`${label} (${senses.filter(k => of(k) === penalty).map(blockLabel).join(", ")}) ${penalty}`] : [] };
}

/** The offer: a "Senses blocked" buff for one target. Pure. */
export function sensoryBlockOffer(actor, attr, target, duration) {
  const blocks = sensoryBlockPicks(attr.system);
  return {
    kind: "sensoryBlock", name: `Senses blocked: ${Object.entries(blocks).map(([k, v]) => `${blockLabel(k)} ${v}`).join(", ")} (by ${actor.name})`,
    img: "icons/svg/silenced.svg", source: actor.name, sameKey: `sensoryBlock:${actor.uuid}:${attr.id}`,
    entries: [], blocksSenses: blocks, duration, targetUuid: target?.uuid ?? "", targetName: target?.name ?? ""
  };
}

/** Use it: on every targeted token, for its Duration (asked, starting from the Duration PMV). */
export async function useSensoryBlock(actor, key) {
  const attr = attributeHandles(actor).find(h => h.id === key);
  if (!attr) return;
  const blocks = sensoryBlockPicks(attr.system);
  if (!Object.keys(blocks).length) return ui.notifications.warn(`Pick what ${attr.name} blocks first (its Senses panel).`);
  const targets = [...(game.user?.targets ?? [])].map(t => t.actor).filter(Boolean);
  if (!targets.length) return ui.notifications.warn("Target the tokens inside the field first.");
  let spr = 5;
  try { spr = Number(game.settings.get("tristat-dx", "secondsPerRound")) || 5; } catch { /* default */ }
  const rank = n(attr.system?.pmvs?.duration);
  const def = durationFromPmv(rank, spr);
  const kinds = Object.entries(BUFF_DURATIONS).map(([k, l]) => `<option value="${k}"${k === def.kind ? " selected" : ""}>${l}</option>`).join("");
  const content = `<div class="tristat transfer">
    <p>${esc(attr.name)}: ${Object.entries(blocks).map(([k, v]) => `${esc(blockLabel(k))} ${v}`).join(", ")} on checks using it, for everyone in its area (Area PMV: ${esc(pmvMeaning("area", attr.system?.pmvs?.area) || "none")}).</p>
    <p>On ${targets.map(t => `<strong>${esc(t.name)}</strong>`).join(", ")} (your targets).</p>
    <div class="form-grid"><label title="Duration PMV: ${esc(pmvMeaning("duration", rank) || "none")}">Lasts <select name="kind">${kinds}</select></label>
      <label>Rounds <input type="number" name="rounds" value="${def.rounds}" min="1"></label></div>
  </div>`;
  const duration = await foundry.applications.api.DialogV2.wait({
    window: { title: `Sensory Block: ${attr.name}`, icon: "fa-solid fa-eye-slash" }, content, rejectClose: false,
    buttons: [{ action: "go", label: "Block", icon: "fa-solid fa-eye-slash", default: true, callback: (event, button) => {
      const f = button.form.elements;
      return { kind: f.kind.value, rounds: Math.max(1, Number(f.rounds.value) || 1) };
    } }, { action: "cancel", label: "Cancel" }]
  });
  if (!duration || duration === "cancel") return;
  const done = [];
  for (const t of targets) {
    const offer = sensoryBlockOffer(actor, attr, t, duration);
    if (t.isOwner) { await applyBuff(t, offer); done.push(t.name); }
    else if (game.users?.activeGM) { game.socket?.emit("system.tristat-dx", { type: "applyBuff", uuid: t.uuid, offer, from: game.user.id }); done.push(t.name); }
  }
  const missed = targets.map(t => t.name).filter(nm => !done.includes(nm));
  await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<div class="tristat chat-card"><h3>${esc(attr.name)}</h3><p class="card-note">Senses blocked (${Object.entries(blocks).map(([k, v]) => `${esc(blockLabel(k))} ${v}`).join(", ")}) on ${done.map(esc).join(", ") || "nobody"} for ${esc(durationText(duration))}.${missed.length ? ` A GM needs to be online for ${missed.map(esc).join(", ")}.` : ""}</p></div>` });
}
