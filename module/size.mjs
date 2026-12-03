/**
 * Size: what Grow (p. 21), Shrink (p. 31), Mass Increase (p. 25), Awkward Size (p. 51) and Diminutive (p. 52) make
 * of the character's height and mass, running speed, weapon range and lifting. Each carries a "Size" effect keyed by
 * its chart, valued at its level in use (Grow, Shrink, Mass Increase) or its Bonus Points. Levels on the same chart
 * add up before the chart is read; different charts multiply. Pure.
 */
import { formatMass } from "./config.mjs";

/** The charts a Size effect can name. */
export const SIZE_CHARTS = {
  grow: "Grow", shrink: "Shrink", massIncrease: "Mass Increase", awkwardSize: "Awkward Size", diminutive: "Diminutive"
};

/** An average human, for a character whose Height or Weight is blank. */
export const AVERAGE_HUMAN = { cm: 200, kg: 100 };

const n = v => Number(v) || 0;

// Table 3-4: height (also speed and range) and mass multipliers, levels 0-10; then ×2 height and ×10 mass a level.
const GROW_HEIGHT = [1, 2, 3, 4, 5, 6, 7, 10, 20, 40, 80];
const GROW_MASS = [1, 10, 30, 60, 100, 200, 400, 1000, 10000, 50000, 500000];
// Table 3-8 gives even levels (height, speed and range; lifting); odd levels sit between them.
const SHRINK_HEIGHT = { 0: 1, 2: 1 / 2, 4: 1 / 5, 6: 1 / 20, 8: 1 / 200, 10: 1 / 20000 };
const SHRINK_LIFT = { 0: 1, 2: 1 / 10, 4: 1 / 100, 6: 1 / 10000, 8: 1e-7, 10: 1e-13 };
// Awkward Size: the Slow chart's heights; masses as the book gives them at 1, 5 and 10 (0.8, 27,000 and a billion
// tonnes against a 100 kg human), the levels between on the same curve.
const AWKWARD_HEIGHT = [1, 2, 4, 8, 15, 30, 60, 125, 250, 500, 1000];
const AWKWARD_MASS_AT = { 0: 1, 1: 8, 5: 270000, 10: 1e10 };

/** A value between two book rows, on the same geometric curve. */
const between = (table, level) => {
  if (table[level] !== undefined) return table[level];
  const keys = Object.keys(table).map(Number).sort((a, b) => a - b);
  const lo = Math.max(...keys.filter(k => k < level)), hi = Math.min(...keys.filter(k => k > level));
  return table[lo] * (table[hi] / table[lo]) ** ((level - lo) / (hi - lo));
};

/** One chart at a level: { height, mass, speed, lift } multipliers. Pure. */
export function chartMultipliers(chart, level) {
  const L = Math.max(0, Math.trunc(n(level)));
  const none = { height: 1, mass: 1, speed: 1, lift: 1 };
  if (!L) return none;
  switch (chart) {
    case "grow": {
      const height = L <= 10 ? GROW_HEIGHT[L] : GROW_HEIGHT[10] * 2 ** (L - 10);
      const mass = L <= 10 ? GROW_MASS[L] : GROW_MASS[10] * 10 ** (L - 10);
      return { height, mass, speed: height, lift: 1 };
    }
    case "shrink":
    case "diminutive": {
      // Diminutive's 2, 4 and 6 BP are the cat, rodent and bug of Shrink 4, 6 and 8.
      const S = Math.min(10, chart === "diminutive" ? L + 2 : L);
      const height = between(SHRINK_HEIGHT, S);
      // The book gives no body mass for shrinking: the cube of the height, as Awkward Size's mass goes.
      return { height, mass: height ** 3, speed: height, lift: between(SHRINK_LIFT, S) };
    }
    case "massIncrease": return { height: 1, mass: 2 * L, speed: 1, lift: 1 };
    case "awkwardSize": {
      const height = L <= 10 ? AWKWARD_HEIGHT[L] : AWKWARD_HEIGHT[10] * 2 ** (L - 10);
      const mass = L <= 10 ? between(AWKWARD_MASS_AT, L) : AWKWARD_MASS_AT[10] * 8 ** (L - 10);
      return { height, mass, speed: 1, lift: 1 };
    }
    default: return none;
  }
}

/**
 * An older text Height or Weight as a whole number of `unit` ("cm" or "kg"): "180", "180 cm", "1.8 m", "85 kg".
 * Anything else (feet and inches, pounds, words) is null: blank. Pure.
 */
export function sizeFieldFromText(text, unit) {
  const m = String(text ?? "").trim().toLowerCase().replace(/,/g, "").match(/^(\d+(?:\.\d+)?)\s*([a-z]*)\.?$/);
  if (!m) return null;
  const v = Number(m[1]), u = m[2];
  const factor = unit === "cm" ? { "": 1, cm: 1, m: 100 }[u] : { "": 1, kg: 1, kgs: 1 }[u];
  return factor === undefined ? null : Math.round(v * factor);
}

/** A multiplier for display: "×4", "×1/5", "×1.4". Pure. */
export function multiplierText(m) {
  if (!(m > 0) || m === 1) return "×1";
  if (m >= 1) return `×${Number(m.toPrecision(3)).toLocaleString("en")}`;
  const inv = 1 / m;
  return Math.abs(inv - Math.round(inv)) < 0.05 * inv ? `×1/${Math.round(inv).toLocaleString("en")}` : `×${Number(m.toPrecision(2))}`;
}

/** A height in centimetres for display: "4 mm", "40 cm", "2.5 m", "2 km". Pure. */
export function formatHeight(cm) {
  const v = Math.max(0, n(cm));
  if (v < 1) return `${Number((v * 10).toPrecision(2))} mm`;
  if (v < 100) return `${Number(v.toPrecision(2))} cm`;
  if (v < 100000) return `${Number((v / 100).toPrecision(3)).toLocaleString("en")} m`;
  return `${Number((v / 100000).toPrecision(3)).toLocaleString("en")} km`;
}

/** A mass in kilograms for display, down to milligrams. Pure. */
export function formatBodyMass(kg) {
  const v = Math.max(0, n(kg));
  if (v >= 1) return formatMass(Number(v.toPrecision(3)));
  if (v >= 0.001) return `${Number((v * 1000).toPrecision(2))} g`;
  return `${Number((v * 1e6).toPrecision(2))} mg`;
}

/**
 * The character's size from its Height (cm) and Weight (kg) and its Size effects ([{key, value, name}] from
 * collectEffects' settings). An entered Height or Weight already includes Awkward Size and Diminutive; a blank one
 * starts from an average human and they change it. Grow, Shrink and Mass Increase change both. Running speed and
 * weapon range follow Grow, Shrink and Diminutive; lifting follows Shrink and Diminutive. Pure.
 * @returns {{shown:boolean, heightCm:number, massKg:number, speed:number, lift:number, text:string, hover:string}}
 */
export function characterSize(details = {}, effects = []) {
  const ownCm = Math.max(0, n(details?.height)), ownKg = Math.max(0, n(details?.weight));
  // Levels on the same chart add up; the names that gave them, for the hover.
  const charts = {};
  for (const e of effects ?? []) {
    if (!SIZE_CHARTS[e?.key]) continue;
    const c = (charts[e.key] ??= { level: 0, names: [] });
    c.level += Math.trunc(n(e.value));
    if (e.name && !c.names.includes(e.name)) c.names.push(e.name);
  }
  let height = 1, mass = 1, speed = 1, lift = 1;
  const lines = [];
  for (const [key, c] of Object.entries(charts)) {
    if (c.level <= 0) continue;
    const m = chartMultipliers(key, c.level);
    const defect = key === "awkwardSize" || key === "diminutive";
    const h = defect && ownCm ? 1 : m.height, w = defect && ownKg ? 1 : m.mass;
    height *= h; mass *= w; speed *= m.speed; lift *= m.lift;
    const what = defect ? `${c.level} BP` : `level ${c.level}`;
    const parts = [m.height !== 1 ? `height ${multiplierText(m.height)}${defect && ownCm ? " (in the entered Height)" : ""}` : "",
      m.mass !== 1 ? `mass ${multiplierText(m.mass)}${defect && ownKg ? " (in the entered Weight)" : ""}` : ""].filter(Boolean);
    lines.push(`${c.names.join(", ") || SIZE_CHARTS[key]} ${what}: ${parts.join(", ") || "no change"}`);
  }
  const heightCm = (ownCm || AVERAGE_HUMAN.cm) * height, massKg = (ownKg || AVERAGE_HUMAN.kg) * mass;
  const text = `${formatHeight(heightCm)} · ${formatBodyMass(massKg)}`;
  const hover = [`Height ${formatHeight(heightCm)}, mass ${formatBodyMass(massKg)}`,
    `From ${ownCm ? `Height ${formatHeight(ownCm)}` : `an average human's ${formatHeight(AVERAGE_HUMAN.cm)}`} and ${ownKg ? `Weight ${formatBodyMass(ownKg)}` : `${formatBodyMass(AVERAGE_HUMAN.kg)}`}`,
    ...lines,
    ...(speed !== 1 ? [`Running speed and weapon range ${multiplierText(speed)}`] : []),
    ...(lift !== 1 ? [`Lifting ${multiplierText(lift)}`] : [])].join("\n");
  return { shown: lines.length > 0, heightCm, massKg, speed, lift, text, hover };
}

/**
 * Whether size damage (Shrink, Diminutive: "attacks from human-sized enemies") counts for this attacker: when the
 * attacker is taller than the target. Without an attacker (or a size for it), it counts. Pure.
 */
export function sizeDamageApplies(attackerSystem, targetSystem) {
  const a = n(attackerSystem?.size?.heightCm), t = n(targetSystem?.size?.heightCm);
  if (!a || !t) return true;
  return a > t;
}
