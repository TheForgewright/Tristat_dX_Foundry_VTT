/**
 * Scene over: a GM button in the Token tools. Ends buffs that last some rounds or until Scene over
 * on every character (the world's and unlinked character tokens on the current scene), and, if ticked, clears every
 * Damage Conversion's points and raises (as each one's own "Scene over: clear" does), and if ticked, Health above
 * maximum (Damage Absorption's lasts an hour in the book; Scene over stands in for it). Before that, if ticked,
 * round-by-round effects run the rounds they have left (a potion of Regeneration heals for its rounds), and Regeneration
 * still going after them heals to full (short of No Healing and Incurable damage). One GM-only
 * card says what ended. "A round passes" runs one round for characters outside combat.
 */
import { endBuffs } from "./buffs.mjs";
import { roundsLeftOn, passRounds, syncStatuses } from "./conditions.mjs";
import { regenerationAtSceneEnd } from "./ongoing.mjs";
import { clearConversions } from "./conversion.mjs";

/** Every character the GM's tools reach. */
export function everyCharacter() {
  const out = game.actors.filter(a => a.type === "character");
  for (const t of globalThis.canvas?.scene?.tokens ?? []) if (!t.actorLink && t.actor?.type === "character") out.push(t.actor);
  return out;
}

export async function sceneOver() {
  if (!game.user?.isGM) return;
  const picked = await foundry.applications.api.DialogV2.wait({
    window: { title: "Scene over", icon: "fa-solid fa-flag-checkered" },
    content: `<p>The scene ends for every character.</p>
      <label class="toggle-inline"><input type="checkbox" name="rounds" checked> Round-by-round effects run the rounds they have left first (Regeneration, burns, buffs counting down); Regeneration still going heals to full</label>
      <label class="toggle-inline"><input type="checkbox" name="buffs" checked> Buffs that last some rounds or until Scene over end</label>
      <label class="toggle-inline"><input type="checkbox" name="conversions" checked> Damage Conversion points and raises clear</label>
      <label class="toggle-inline"><input type="checkbox" name="above" checked> Health above maximum goes (Damage Absorption, Vampiric)</label>`,
    buttons: [{ action: "end", label: "End the scene", default: true,
      callback: (event, button) => ({ rounds: button.form.elements.rounds.checked, buffs: button.form.elements.buffs.checked, conversions: button.form.elements.conversions.checked, above: button.form.elements.above.checked }) },
      { action: "cancel", label: "Cancel" }],
    rejectClose: false
  });
  if (!picked || picked === "cancel") return;
  const done = [];
  for (const actor of everyCharacter()) {
    const lines = [];
    const rounds = picked.rounds ? roundsLeftOn(actor) : 0;
    if (rounds) { const notes = await passRounds(actor, rounds); lines.push(`${rounds} round${rounds === 1 ? "" : "s"} run${notes.length ? `: ${notes.join("; ")}` : ""}`); }
    // Regeneration still going after those rounds: the rest of the scene heals as far as it can.
    const healed = picked.rounds ? regenerationAtSceneEnd(actor) : null;
    if (healed !== null) {
      const from = Number(actor.system?.health?.value) || 0;
      await actor.update({ "system.health.value": healed });
      await syncStatuses(actor);
      lines.push(`regenerates to ${healed} Health (from ${from})`);
    }
    if (picked.buffs) { const ended = await endBuffs(actor, "scene"); if (ended.length) lines.push(`${ended.join(", ")} ended`); }
    if (picked.conversions) { const cleared = await clearConversions(actor); if (cleared.length) lines.push(`${cleared.join(", ")} cleared`); }
    const above = Number(actor.system?.health?.above) || 0;
    if (picked.above && above > 0) { await actor.update({ "system.health.above": 0 }); lines.push(`${above} Health above maximum gone`); }
    if (lines.length) done.push(`<li><strong>${actor.name}</strong>: ${lines.join("; ")}</li>`);
  }
  await ChatMessage.implementation.create({ whisper: [game.user.id], speaker: { alias: "Scene over" },
    content: `<div class="tristat chat-card"><h3>Scene over</h3>${done.length ? `<ul>${done.join("")}</ul>` : "<p>Nothing to end.</p>"}</div>` });
}

/** Whether a character is in a combat that has started (its rounds run there). */
function inCombat(actor) {
  return (game.combats ?? []).some(c => c.started && (c.combatants ?? []).some(t => t.actor === actor));
}

/** A round passes outside combat: for the selected characters, or every character when none is selected. */
export async function aRoundPasses() {
  if (!game.user?.isGM) return;
  const selected = [...new Set((globalThis.canvas?.tokens?.controlled ?? []).map(t => t.actor).filter(a => a?.type === "character"))];
  const actors = (selected.length ? selected : everyCharacter()).filter(a => !inCombat(a));
  const done = [];
  for (const actor of actors) {
    const notes = await passRounds(actor, 1);
    if (notes.length) done.push(`<li><strong>${actor.name}</strong>: ${notes.join("; ")}</li>`);
  }
  await ChatMessage.implementation.create({ whisper: [game.user.id], speaker: { alias: "A round passes" },
    content: `<div class="tristat chat-card"><h3>A round passes</h3><p class="hint">${selected.length ? "Selected characters" : "Every character"} outside combat.</p>${done.length ? `<ul>${done.join("")}</ul>` : "<p>Nothing changed.</p>"}</div>` });
}
