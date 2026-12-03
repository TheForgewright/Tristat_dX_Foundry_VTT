/**
 * Recovery (book p. 71): click the maximum Health (or Energy) on the sheet header.
 * Enter how long passes and how the character spends it; Apply brings back Health (Body per day of rest,
 * or per hour with the GM's setting; ×2 with Medical care, ×½ without rest), Energy (average of Mind and
 * Soul, rounded up, per hour) and drained Stat points (1 per hour of rest, p. 33), each up to its maximum.
 */
import { recoveryAmounts, RECOVERY_CARE } from "./rules.mjs";
import { SYSTEM_ID } from "./settings.mjs";

const STATS = ["body", "mind", "soul"];
const cap = s => s[0].toUpperCase() + s.slice(1);

function perHour() {
  try { return game.settings.get(SYSTEM_ID, "healthPerHour") === true; } catch { return false; }
}

/** What applying recovery changes on the character, and the card's lines. Pure but for the setting passed in. */
export function recoveryChanges(actor, { days = 0, hours = 0, care = "rest" } = {}, hourly = false) {
  const sys = actor.system ?? {};
  const t = sys.totals ?? {};
  const r = recoveryAmounts({ body: t.body, mind: t.mind, soul: t.soul, days, hours, care, perHour: hourly });
  const changes = {}, lines = [];
  // Rest heals up to maximum − Incurable; healing past maximum − No Healing − Incurable clears No Healing damage.
  const hv = Number(sys.health?.value) || 0, max = Number(sys.health?.max) || 0;
  const inc = Number(sys.health?.incurable) || 0, noh = Number(sys.health?.noHealing) || 0;
  const hm = Math.max(0, max - inc);
  if (hv < hm && r.health > 0) {
    const to = Math.min(hm, hv + r.health);
    changes["system.health.value"] = to;
    lines.push(`Health ${hv} → ${to} (+${to - hv}; Body ${r.healthRate} per ${hourly ? "hour" : "day"}${r.factor !== 1 ? ` × ${r.factor === 0.5 ? "½" : r.factor}` : ""}).`);
    const cleared = Math.min(noh, Math.max(0, to - Math.max(hv, max - inc - noh)));
    if (cleared) { changes["system.health.noHealing"] = noh - cleared; lines.push(`No Healing damage ${noh} → ${noh - cleared}.`); }
  }
  if (inc) lines.push(`Incurable damage ${inc} stays until its cure.`);
  // Healing received today (p. 21): a full day's rest before more.
  if (r.rests && (Number(days) || 0) >= 1 && (Number(sys.health?.healedToday) > 0 || Number(sys.health?.healCap) > 0)) {
    changes["system.health.healedToday"] = 0; changes["system.health.healCap"] = 0;
    lines.push("Healing received today resets after a day's rest.");
  }
  if (sys.energy?.active) {
    const ev = Number(sys.energy.value) || 0, em = Number(sys.energy.max) || 0;
    if (ev < em && r.energy > 0) {
      const to = Math.min(em, ev + r.energy);
      changes["system.energy.value"] = to;
      lines.push(`Energy ${ev} → ${to} (+${to - ev}; ${r.energyRate} per hour).`);
    }
  }
  for (const s of STATS) {
    const d = Number(sys.stats?.[s]?.drained) || 0;
    if (!d) continue;
    if (!r.drain) { lines.push(`${cap(s)} stays drained by ${d}: it only comes back with rest.`); continue; }
    const left = Math.max(0, d - r.drain);
    changes[`system.stats.${s}.drained`] = left;
    lines.push(left ? `${cap(s)} drain ${d} → ${left}.` : `${cap(s)} is no longer drained.`);
  }
  return { changes, lines, amounts: r };
}

/** The Recovery dialog. */
export async function openRecovery(actor) {
  if (!actor?.isOwner) return;
  const { DialogV2 } = foundry.applications.api;
  const sys = actor.system;
  const t = sys.totals ?? {};
  const hourly = perHour();
  const energyRate = Math.ceil(((Number(t.mind) || 0) + (Number(t.soul) || 0)) / 2);
  const drained = STATS.filter(s => Number(sys.stats?.[s]?.drained) > 0).map(s => `${cap(s)} −${sys.stats[s].drained}`);
  const careOptions = Object.entries(RECOVERY_CARE).map(([k, c]) => `<option value="${k}">${c.label}</option>`).join("");
  const content = `<div class="tristat recovery">
    <p>Health ${sys.health.value} of ${sys.health.max}: back ${t.body ?? 0} (Body) per ${hourly ? "hour" : "day"} of rest.</p>
    ${sys.energy?.active ? `<p>Energy ${sys.energy.value} of ${sys.energy.max}: back ${energyRate} per hour, resting or not.</p>` : ""}
    ${drained.length ? `<p>Drained: ${drained.join(", ")}. 1 point back per hour of rest.</p>` : ""}
    <div class="form-grid">
      <label>Days <input type="number" name="days" value="${hourly ? 0 : 1}" min="0"></label>
      <label>Hours <input type="number" name="hours" value="${hourly ? 1 : 0}" min="0"></label>
      <label>Spent <select name="care">${careOptions}</select></label>
    </div>
    <p class="hint">Days count as 24 hours for Energy and Drain. Mechanical characters usually don't heal and must be repaired instead (p. 71).</p>
  </div>`;
  const data = await DialogV2.prompt({
    window: { title: `Recovery: ${actor.name}`, icon: "fa-solid fa-bed" },
    content,
    ok: { label: "Apply", icon: "fa-solid fa-heart-pulse",
      callback: (event, button) => ({ days: Number(button.form.elements.days.value) || 0, hours: Number(button.form.elements.hours.value) || 0, care: button.form.elements.care.value }) },
    rejectClose: false
  });
  if (!data) return null;
  return applyRecovery(actor, data, hourly);
}

/** Apply recovery and post what came back. */
export async function applyRecovery(actor, choice, hourly = perHour()) {
  const { changes, lines } = recoveryChanges(actor, choice, hourly);
  if (Object.keys(changes).length) await actor.update(changes);
  const span = [choice.days ? `${choice.days} day${choice.days === 1 ? "" : "s"}` : "", choice.hours ? `${choice.hours} hour${choice.hours === 1 ? "" : "s"}` : ""].filter(Boolean).join(" and ") || "no time";
  return ChatMessage.implementation.create({
    speaker: ChatMessage.implementation.getSpeaker({ actor }),
    content: `<div class="tristat chat-card recovery-card"><header class="card-header"><img src="${actor.img}" alt="" width="32" height="32"><h3>${actor.name} recovers</h3></header>`
      + `<p class="card-note">${span}, ${(RECOVERY_CARE[choice.care] ?? RECOVERY_CARE.rest).label.toLowerCase()} (p. 71).</p>`
      + (lines.length ? lines.map(l => `<p class="card-note">${l}</p>`).join("") : `<p class="card-note">Nothing to recover.</p>`) + `</div>`
  });
}
