/**
 * Session reset: a GM button in the Token tools, beside Deal Damage. Fills the
 * per-session uses back up on every character: Re-rolls per session (Divine Relationship), Uses per session and, if
 * ticked (a new day too), Uses per day. Attributes inside containers count as on the character.
 */
import { attributeHandles, updateAttributes, usesOf, usesPeriod } from "./attribute-access.mjs";
import { endBuffs } from "./buffs.mjs";

/** The updates that fill a character's uses back up, with a line each. Pure. */
export function sessionResetChanges(actor, { rerolls = true, session = true, day = false } = {}) {
  const updates = [], lines = [];
  const fill = { rerolls, session, day };
  for (const h of attributeHandles(actor)) {
    if (!fill[usesPeriod(h)]) continue;
    const u = usesOf(h);
    if (u.max <= 0 || u.value >= u.max) continue;
    updates.push({ _id: h.id, "system.uses.value": u.max });
    lines.push(`${h.name} ${u.value} → ${u.max}`);
  }
  return { updates, lines };
}

/** Ask what to fill, then fill it on every character in the world; a GM-only card says what changed. */
export async function sessionReset() {
  if (!game.user?.isGM) return;
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: "Session reset", icon: "fa-solid fa-rotate-left" },
    content: `<p>Fill per-session uses back up on every character.</p>
      <label class="toggle-inline"><input type="checkbox" name="rerolls" checked> Re-rolls per session (Divine Relationship)</label>
      <label class="toggle-inline"><input type="checkbox" name="session" checked> Uses per session</label>
      <label class="toggle-inline"><input type="checkbox" name="day"> Uses per day (a new day too)</label>`,
    buttons: [{ action: "reset", label: "Reset", default: true,
      callback: (event, button) => ({ rerolls: button.form.elements.rerolls.checked, session: button.form.elements.session.checked, day: button.form.elements.day.checked }) },
      { action: "cancel", label: "Cancel" }],
    rejectClose: false
  });
  if (!picked || picked === "cancel") return;
  const done = [];
  for (const actor of [...game.actors.filter(a => a.type === "character"), ...(globalThis.canvas?.scene?.tokens ?? []).filter(t => !t.actorLink && t.actor?.type === "character").map(t => t.actor)]) {
    const r = sessionResetChanges(actor, picked);
    if (r.updates.length) await updateAttributes(actor, r.updates);
    // Session reset ends every buff but those that last until removed.
    const ended = await endBuffs(actor, "session");
    if (ended.length) r.lines.push(`${ended.join(", ")} ended`);
    if (r.lines.length) done.push(`<li><strong>${actor.name}</strong>: ${r.lines.join(", ")}</li>`);
  }
  await ChatMessage.implementation.create({ whisper: [game.user.id], speaker: { alias: "Session reset" },
    content: `<div class="tristat chat-card"><h3>Session reset</h3>${done.length ? `<ul>${done.join("")}</ul>` : "<p>Everyone was already full.</p>"}</div>` });
}
