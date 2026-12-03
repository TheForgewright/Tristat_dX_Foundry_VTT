/**
 * Damage types: tags on a weapon (fire, silver...) carried with its hit, matched on Apply hit against Achilles Heel
 * (p. 50), Damage Absorption (p. 16) and Damage Conversion's specific damage (p. 16). The world setting says whether
 * tags are typed freely or picked from the GM's list. Pure helpers.
 */
import { hasFeature } from "./rules.mjs";

/** Tags from typed text ("Fire, cold") or a list: trimmed, lower case, no repeats. Pure. */
export function parseTags(input) {
  const list = Array.isArray(input) ? input : String(input ?? "").split(/[,;]/);
  return [...new Set(list.map(t => String(t ?? "").trim().toLowerCase()).filter(Boolean))];
}

/** The types Deal Damage's falls and collisions carry: always on the GM's list. */
export const PRESET_TAGS = ["falling", "collision"];

/** The GM's list of damage types, with the preset ones added when missing. Pure. */
export function gmTagList(listText) {
  return parseTags([...parseTags(listText), ...PRESET_TAGS]);
}

/** Tags for display: "fire, cold". Pure. */
export function tagText(tags) {
  return parseTags(tags).join(", ");
}

/** Whether any of `want` is among the hit's tags. Pure. */
export function tagsMatch(want = [], hit = []) {
  const h = new Set(parseTags(hit));
  return parseTags(want).some(t => h.has(t));
}

/**
 * The edit field for tags: typed text in "free" mode; in "list" mode a box per listed type (plus any tag already set
 * that isn't listed, so nothing is lost). Pure.
 */
export function tagField(mode, listText, current = []) {
  const now = parseTags(current);
  if (mode !== "list") return { free: true, text: now.join(", ") };
  const listed = gmTagList(listText);
  const all = [...listed, ...now.filter(t => !listed.includes(t))];
  return { free: false, options: all.map((t, index) => ({ index, label: t, checked: now.includes(t), unlisted: !listed.includes(t) })) };
}

/** The tags from the edit field's submitted values (the text, or the ticked boxes by index). Pure. */
export function tagsFromForm(mode, listText, current = [], { text, picks } = {}) {
  if (mode !== "list") return parseTags(text);
  const field = tagField(mode, listText, current);
  return field.options.filter(o => picks?.[o.index] === true || picks?.[o.index] === "true" || picks?.[o.index] === "on").map(o => o.label);
}

/** A Damage Conversion's specific damage: its tags (the older free-text kind when it has none). Pure. */
export function conversionTags(system) {
  const tags = parseTags(system?.damageTypes);
  return tags.length ? tags : parseTags(system?.conversionDamage);
}

/** The character's Achilles Heels: [{name, tags, points}]. Pure. */
export function achillesHeels(items = []) {
  return [...items].filter(i => i?.type === "defect" && hasFeature(i.system, "achillesHeel"))
    .map(i => ({ name: i.name, tags: parseTags(i.system.damageTypes), points: Number(i.system.points) || 0 }));
}

/**
 * Achilles Heel against a hit: "auto" when the hit's tags name its attack form, "ask" when the hit has no tags (the
 * window asks), null when the hit is tagged with something else or the heel names nothing. Pure.
 */
export function heelMode(heel, hitTags = []) {
  if (!parseTags(hitTags).length) return "ask";
  return heel.tags.length && tagsMatch(heel.tags, hitTags) ? "auto" : null;
}

/** Whether a Damage Absorption takes this hit, by tags: blank tags take any (physical) attack; an untagged hit counts. Pure. */
export function absorbsTags(absorbTags = [], hitTags = []) {
  return !parseTags(absorbTags).length || !parseTags(hitTags).length || tagsMatch(absorbTags, hitTags);
}
