/**
 * Multi-day rest: a GM button in the Token tools. Every character rests for the days entered:
 * the same recovery as a character's own Recovery window, spent resting (book p. 71): Health (Body per day, or per
 * hour with the GM's setting), Energy, drained Stats, healing received today. Optionally Uses per day fill back up
 * (per session uses and Re-rolls per session wait for the Session reset). One GM-only card says what changed.
 */
import { recoveryChanges } from "./recovery.mjs";
import { sessionResetChanges } from "./session-reset.mjs";
import { updateAttributes } from "./attribute-access.mjs";
import { SYSTEM_ID } from "./settings.mjs";
import { endBuffs } from "./buffs.mjs";

/** What resting `days` days changes on a character. Pure but for the setting passed in. */
export function restChanges(actor, days, { uses = true } = {}, hourly = false) {
  const rec = recoveryChanges(actor, { days, hours: 0, care: "rest" }, hourly);
  const refill = uses && days >= 1 ? sessionResetChanges(actor, { rerolls: false, session: false, day: true }) : { updates: [], lines: [] };
  return { changes: rec.changes, attributeUpdates: refill.updates,
    lines: [...rec.lines.filter(l => !l.startsWith("Incurable")), ...refill.lines.map(l => `${l} (uses back)`)] };
}

/** Every character to rest: the world's, and unlinked character tokens on the current scene. */
function restingActors() {
  const out = game.actors.filter(a => a.type === "character");
  for (const t of globalThis.canvas?.scene?.tokens ?? []) if (!t.actorLink && t.actor?.type === "character") out.push(t.actor);
  return out;
}

export async function multiDayRest() {
  if (!game.user?.isGM) return;
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: "Rest", icon: "fa-solid fa-bed" },
    content: `<p>Every character rests (book p. 71): Health, Energy and drained Stats come back as with their own Recovery, spent resting.</p>
      <div class="form-grid"><label>Days <input type="number" name="days" value="1" min="1"></label></div>
      <label class="toggle-inline"><input type="checkbox" name="uses" checked> Uses per day back to full (per session ones and re-rolls wait for Session reset)</label>`,
    buttons: [{ action: "rest", label: "Rest", icon: "fa-solid fa-bed", default: true,
      callback: (event, button) => ({ days: Math.max(1, Math.trunc(Number(button.form.elements.days.value) || 1)), uses: button.form.elements.uses.checked }) },
      { action: "cancel", label: "Cancel" }],
    rejectClose: false
  });
  if (!picked || picked === "cancel") return;
  let hourly = false;
  try { hourly = game.settings.get(SYSTEM_ID, "healthPerHour") === true; } catch { /* default */ }
  const done = [];
  for (const actor of restingActors()) {
    const r = restChanges(actor, picked.days, picked, hourly);
    if (Object.keys(r.changes).length) await actor.update(r.changes);
    if (r.attributeUpdates.length) await updateAttributes(actor, r.attributeUpdates);
    // A rest ends buffs that last until one, or a scene, or some rounds.
    const ended = await endBuffs(actor, "rest");
    if (ended.length) r.lines.push(`${ended.join(", ")} ended.`);
    if (r.lines.length) done.push(`<li><strong>${actor.name}</strong>: ${r.lines.join(" ")}</li>`);
  }
  const span = `${picked.days} day${picked.days === 1 ? "" : "s"}`;
  await ChatMessage.implementation.create({ whisper: [game.user.id], speaker: { alias: "Rest" },
    content: `<div class="tristat chat-card recovery-card"><h3>Rest: ${span}</h3>${done.length ? `<ul>${done.join("")}</ul>` : "<p>Everyone was already rested.</p>"}</div>` });
}
