/**
 * Die-size limits. Pure functions (no Foundry calls) so they can be unit-tested.
 */
import { DIE_SIZES, DEFAULT_DIE } from "./config.mjs";

/** Limits for a die size; unknown sizes fall back to the default die. */
export function limitsFor(die) {
  return DIE_SIZES[die] ?? DIE_SIZES[DEFAULT_DIE];
}

/**
 * Clamp stat values and skill ranks in a (possibly partial) `system` object to the
 * die's limits. Changes `system` in place and returns a list of what was clamped.
 * @param {object} system  e.g. update data's `system`, or a full system object
 * @param {{statMax:number, skillMax:number}} limits
 * @returns {string[]} paths that were lowered
 */
export function clampToLimits(system, { statMax, skillMax }) {
  const clamped = [];
  const cap = (obj, key, max, path) => {
    if (obj && typeof obj[key] === "number" && obj[key] > max) {
      obj[key] = max;
      clamped.push(path);
    }
  };
  for (const s of ["body", "mind", "soul"]) cap(system?.stats?.[s], "value", statMax, `stats.${s}.value`);
  for (const group of ["skills", "combat"]) {
    for (const [key, row] of Object.entries(system?.[group] ?? {})) {
      cap(row, "rank", skillMax, `${group}.${key}.rank`);
      if (Array.isArray(row?.lines)) row.lines.forEach((line, i) => cap(line, "rank", skillMax, `${group}.${key}.lines.${i}.rank`));
    }
  }
  if (Array.isArray(system?.customSkills)) {
    system.customSkills.forEach((row, i) => cap(row, "rank", skillMax, `customSkills.${i}.rank`));
  }
  return clamped;
}

