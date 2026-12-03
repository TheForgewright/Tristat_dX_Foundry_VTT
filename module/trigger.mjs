/**
 * The GM's trigger for Phobia, Blind Fury, Easily Distracted, Involuntary Change and Recurring Nightmares: a window
 * that starts from the defect's stored check, penalty and duration (changeable for this time), then a check card. On
 * a failure the character gets the condition (a buff carrying the penalty, ending with its duration), and Involuntary
 * Change switches its Alternate Form.
 */
import { triggerValues, triggerOffer, triggerNotes } from "./defect-states.mjs";
import { useCheckTarget } from "./use-effects.mjs";
import { hasFeature } from "./rules.mjs";
import { BUFF_DURATIONS } from "./config.mjs";

const STAT_LABEL = { body: "Body", mind: "Mind", soul: "Soul" };
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const options = (table, selected) => Object.entries(table).map(([k, v]) => `<option value="${k}"${k === selected ? " selected" : ""}>${esc(v)}</option>`).join("");

/** Involuntary Change: switch the linked Alternate Form (not a Permanent one that's on). Card lines. */
async function involuntaryChange(actor, defect) {
  const { switchForms, setTransformed } = await import("./transform.mjs");
  const form = switchForms([...actor.items]).find(f => f.id === defect.system?.attribute);
  if (!form) return [`${defect.name} names no Alternate Form with a Transformed switch: the GM changes it by hand.`];
  const name = actor.items.get?.(form.id)?.name ?? "Alternate Form";
  const { isPermanent } = await import("./linked-defects.mjs");
  if (form.transformed && isPermanent(actor.items, form.id)) return [`${name} is Permanent: it stays on.`];
  await setTransformed(actor, form.id, !form.transformed);
  return [`${actor.name} ${form.transformed ? "changes back" : "transforms"} (${name}).`];
}

/** Roll the trigger check with these values; on a failure, the condition. */
export async function rollTrigger(actor, defect, values) {
  const target = useCheckTarget(actor, [values.stat], values.mod);
  const { postCheck } = await import("./rolls.mjs");
  return postCheck(actor, {
    title: defect.name, subtitle: `${STAT_LABEL[values.stat]} check (${values.mod > 0 ? "+" : ""}${values.mod}) to resist`,
    img: defect.img ?? actor.img, target, successText: "Resists", failText: "It takes hold",
    notes: (roll, outcome) => triggerNotes(defect, values, outcome),
    land: async (roll, outcome) => {
      if (outcome.success) return null;
      const { applyBuff } = await import("./buffs.mjs");
      await applyBuff(actor, triggerOffer(defect, values));
      const notes = hasFeature(defect.system, "involuntaryChange") ? await involuntaryChange(actor, defect) : [];
      return { notes, locked: true };
    }
  });
}

/** The window: the stored values, changeable for this trigger. */
export async function openTrigger(actor, defect) {
  if (!game.user?.isGM) return ui.notifications.warn("Only the GM triggers a defect.");
  const v = triggerValues(defect.system);
  const content = `<div class="standard-form">
    <p class="hint">The book gives no numbers for ${esc(defect.name)}: these start from the defect's own (its edit window).</p>
    <label>Check <select name="stat">${options(STAT_LABEL, v.stat)}</select></label>
    <label>Modifier <input type="number" name="mod" value="${v.mod}"></label>
    <label>Penalty while it lasts (every check) <input type="number" name="penalty" value="${v.penalty}" max="0"></label>
    <label>Lasts <select name="duration">${options(BUFF_DURATIONS, v.duration.kind)}</select></label>
    <label>Rounds (when it lasts rounds) <input type="number" name="rounds" value="${v.duration.rounds}" min="1"></label>
  </div>`;
  const picked = await foundry.applications.api.DialogV2.prompt({
    window: { title: `Trigger ${defect.name}: ${actor.name}` }, content, rejectClose: false,
    ok: { label: "Roll", icon: "fa-solid fa-dice", callback: (event, button) => {
      const f = button.form.elements;
      return { stat: f.stat.value, mod: Math.trunc(Number(f.mod.value) || 0), penalty: Math.min(0, Math.trunc(Number(f.penalty.value) || 0)),
        duration: { kind: f.duration.value, rounds: Math.max(1, Math.trunc(Number(f.rounds.value) || 1)) } };
    } }
  });
  if (picked) return rollTrigger(actor, defect, picked);
}
