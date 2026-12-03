import { usesOf } from "../attribute-access.mjs";
import { askRevealWhole } from "../unknown-power.mjs";
import { CONVERSION_SOURCES, drainChoices, usesChoices, conversionRate, unitLabel, fuelLabel, actorOf } from "../conversion.mjs";
import { vehicleSource, linkedVehicle, vehicleChoices, hasVehicleEffect } from "../vehicle-link.mjs";
import {
  PMV_KEYS, PMV_MAX, PROGRESSIONS, SA_ABILITIES, SA_DISABILITIES, ATTRIBUTE_KINDS, ATTRIBUTE_STATS,
  OPTION_CATALOGUES, OPTION_NOTES, BOOST_KINDS, LABELS, EFFECT_TARGETS, EFFECT_SCALES, NESTING_KINDS, ATTRIBUTE_BUILDERS, SA_DAMAGE_PER_SLOT, ARMOR_KINDS
} from "../config.mjs";

import { clampNumberInputs } from "./helpers.mjs";
import { weaponSkillChoices } from "../rolls.mjs";
import { isForceField, forceFieldState, forceFieldSummary, forceFieldWarnings, effectAmount, isContainer, isLinked, addNestedAttribute, addBanned, catalogueOption, slotChoices, snapSlots, hasBoosts, boostTargets, syncFormKind, isAlternateForm, linkedAttack, hasLinkedAbility, featureFields, withNestingFeature, featureMigration, hasFeature, isBanned } from "../rules.mjs";
import { SA_DESCRIPTIONS } from "../sa-descriptions.mjs";
import { MAX_NESTING_DEPTH } from "../config.mjs";
import { openNested, closeNested } from "../nested.mjs";
import { energyCosts, costText, isBurnsEnergy } from "../energy.mjs";
import { isUsable } from "../item-use.mjs";
import { isGadget, carriesGadgets, isSpecialAttackWeapon, attachedEffectText } from "../rules.mjs";
import { tidyEffects, lateFeatures } from "../effect-migration.mjs";
import { tagField, tagsFromForm, conversionTags } from "../damage-types.mjs";
import { SIZE_CHARTS } from "../size.mjs";
import { BACKLASH_KINDS, backlashThreshold } from "../linked-defects.mjs";
import { IMPAIRED_SENSES, IMPAIRMENT_LEVELS, sensoryImpairmentPoints, PHYSICAL_KINDS, BANE_CONTACT, BANE_RARITY, baneText, confinedRadius } from "../defect-states.mjs";
import { SPECIAL_DEFENCE_PICKS, KEYED_EFFECTS, SKILLS as SKILL_LIST, COMBAT_SKILLS as COMBAT_SKILL_LIST } from "../config.mjs";
import { ENERGY_COST_PER, SENSE_KINDS, SENSE_TECHNIQUES, FLARE_SENSES, FEATURES, BUFF_DURATIONS, RETIRED_EFFECTS, GADGET_VERSIONS, GADGET_KINDS, GADGET_COSTS, ATTACHED_EFFECTS } from "../config.mjs";
import { isHeightenedSenses, isSixthSense, senseLevels, effectFormula, allContentsRevealed, attributeByKey, specialAttack, levelRoom } from "../rules.mjs";

const FORMULA_HINT = "A formula (owner, 2026-10-11), e.g. @level * 10. This attribute: @level @progression @inUse @area @duration @range @targets (@points on a defect). The character: @body @mind @soul @acv @dcv @health @shock @speed @energy @armour, or any field as @system.<path>; this item as @item.<path>. Arithmetic and floor ceil round trunc min max abs sign sqrt pow.";

/** Option groups shown as "has it" boxes (Special Movement, Force Field Abilities / Disabilities). */
const TOGGLE_GROUPS = ["specialMovement", "ffAbility", "ffDisability"];
import { attributeSource, linkedWeapon, syncSpecialAttackWeapon, syncNaturalWeapons } from "../sa-weapon.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ItemSheetV2 } = foundry.applications.sheets;

/** Which parts (and tabs) each item type shows. */
const TYPE_PARTS = {
  attribute: ["details", "pmvs", "flaws", "specialAttack", "options", "effects", "contents", "linked", "description"],
  // Defects and equipment: the description sits on Details.
  defect: ["details", "effects"],
  weapon: ["details", "options", "effects"],
  attackOption: ["details", "description"],
  gear: ["details", "effects"],
  armor: ["details", "effects"]
};
/** Item types whose description is a panel on Details rather than its own tab. */
const DESCRIPTION_ON_DETAILS = ["defect", "weapon", "gear", "armor"];

/**
 * Tabs players don't see unless they switch on "Show all item tabs": the
 * less-used ones. GMs always see every tab.
 */
export const EXTRA_TABS = ["effects"];

/** Whether this user sees every item tab. */
/**
 * Whether this user designs this item: the GM always; a player for an item in the Items sidebar
 * (or inside one there) that they own, when they may create items. Designing shows the Effects tab, full Details and
 * the Progression fields. On a character sheet a player sees the plain view, so they're not edited there. Pure but for game.
 */
export function canDesign(item, user = globalThis.game?.user) {
  if (user?.isGM) return true;
  let root = item;
  while (root?.tristatContainer) root = root.tristatContainer;
  if (!root || root.parent || root.actor || root.pack || root.compendium) return false;
  return !!root.isOwner && !!user?.can?.("ITEM_CREATE");
}

/** Whether this user sets a full-powered Alternate Form's token image and portrait: the GM, or anyone who may browse files. Pure but for game. */
export function canSetFormImages(user = globalThis.game?.user) {
  return !!user?.isGM || !!user?.can?.("FILES_BROWSE");
}

export function showAllItemTabs() {
  // GM only: players don't see Effects; the player opt-in is gone.
  return !!game.user?.isGM;
}

const pick = (keys, labels) => Object.fromEntries(keys.map(k => [k, labels[k] ?? k]));

/**
 * What happens when an item is dropped on a weapon's Options tab. Pure, so it can be tested.
 * @param {{group:string,key:string,level:number}[]} current  the weapon's options
 * @param {object} dropped   the dropped Item (or plain {type, name, system})
 * @param {string} weaponName
 * @returns {{options?:object[], warn?:string, info?:string}}
 */
export function addWeaponOption(current, dropped, weaponName) {
  if (dropped?.type !== "attackOption") return { warn: "Only Special Attack abilities and disabilities can be dropped here." };
  const { group, key } = dropped.system ?? {};
  const catalogue = group === "saDisability" ? SA_DISABILITIES : SA_ABILITIES;
  if (!catalogue[key]) return { warn: `${dropped.name} isn't linked to a book ability or disability yet. Open it and choose one.` };
  if ((current ?? []).some(o => o.group === group && o.key === key)) {
    return { info: `${weaponName} already has ${catalogue[key].label}. Raise its level instead.` };
  }
  const hasValue = !!dropped.system.hasValue;
  const max = hasValue ? Math.max(1, Number(dropped.system.max) || 1) : 1;
  return { options: [...foundry.utils.deepClone(current ?? []), { group, key, hasValue, max, level: 1 }] };
}

/** Rows for a list of Special Attack abilities / disabilities (a weapon's, or an attribute's attack). */
function optionRows(list, saLevel = 0) {
  const catalogues = { saAbility: SA_ABILITIES, saDisability: SA_DISABILITIES };
  return (list ?? []).map((o, index) => {
    const cfg = catalogues[o.group]?.[o.key];
    return {
      index, label: cfg?.label ?? `(unknown: ${o.key})`, kind: o.group === "saDisability" ? "Disability" : "Ability",
      slots: cfg?.text ?? "", hasValue: o.hasValue, max: o.max, level: o.level,
      note: OPTION_NOTES[o.group]?.[o.key]?.(o.hasValue ? o.level : 1, saLevel) ?? ""
    };
  });
}

/** The Add list: every book ability and disability not already on the list. */
function optionChoices(list, { weapon = false } = {}) {
  const taken = new Set((list ?? []).map(o => `${o.group}.${o.key}`));
  // Weapon-only tags (Natural Weapon) aren't offered for an attribute's attack.
  const group = (label, g, cat) => ({ label, options: Object.entries(cat).filter(([k, e]) => !taken.has(`${g}.${k}`) && (weapon || !e.weaponOnly))
    .map(([k, e]) => ({ value: `${g}.${k}`, label: `${e.label} (${e.text})` })).sort((a, b) => a.label.localeCompare(b.label)) });
  return [group("Abilities", "saAbility", SA_ABILITIES), group("Disabilities", "saDisability", SA_DISABILITIES)];
}

/** A temporary nested item's key on the character ("rootId/entryId/..."), or the item's id. */
function nestedKey(doc) {
  return doc?.tristatContainer ? `${nestedKey(doc.tristatContainer)}/${doc.id}` : doc?.id ?? "";
}

/** The other attributes in the same container as a nested pool (level 1+; not pools), as Raised Attributes targets. */
function siblingTargets(doc) {
  const container = doc?.tristatContainer;
  if (!container) return [];
  const prefix = nestedKey(container);
  return (container._source?.system?.contents ?? [])
    .filter(e => e._id !== doc.id && !BOOST_KINDS.includes(e.system?.nesting) && (Number(e.system?.level) || 0) >= 1)
    .map(e => ({ key: `${prefix}/${e._id}`, name: e.name, baseName: e.system?.baseName ?? "", label: `${e.name} (in ${container.name})`, level: Number(e.system?.level) || 0 }));
}

/** The other attributes with uses (Divine Relationship's re-rolls, Limited Use) in the same container as a nested conversion. */
function siblingUses(doc) {
  const container = doc?.tristatContainer;
  if (!container) return [];
  const prefix = nestedKey(container);
  return (container._source?.system?.contents ?? []).filter(e => e._id !== doc.id)
    .map(e => ({ e, u: usesOf({ name: e.name, system: e.system }) })).filter(x => x.u.max > 0)
    .map(({ e, u }) => ({ value: `${prefix}/${e._id}`, label: `${e.name} (${u.max} uses, in ${container.name})` }));
}

/**
 * A Special Attack in a Raised Attributes table: what the attack is now and with the extra levels.
 * Its abilities and disabilities stay as they are (only levels and PMVs can be raised).
 */
function attackInfo(actor, key, levels) {
  const attr = attributeByKey(actor?.items, key);
  if (attr?.system?.builder !== "specialAttack") return "";
  const sys = attr.system;
  const now = specialAttack(sys).damage, raised = levels ? specialAttack({ ...sys, level: (Number(sys.level) || 0) + levels }).damage : now;
  const label = o => (o.group === "saAbility" ? SA_ABILITIES : SA_DISABILITIES)[o.key]?.label ?? o.key;
  const opts = (sys.options ?? []).filter(o => ["saAbility", "saDisability"].includes(o.group) && Number(o.level) > 0).map(label);
  return `Attack: damage ${now}${raised !== now ? ` → ${raised}` : ""}${opts.length ? `; ${opts.join(", ")} (stay as they are)` : ""}.`;
}

/**
 * Item sheet for attributes, defects, weapons and gear. Shows stored fields as inputs and
 * calculated values (from rules.mjs, via the data model) as read-only text.
 */
export class TriStatItemSheet extends HandlebarsApplicationMixin(ItemSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["tristat", "sheet", "item"],
    position: { width: 620, height: 640 },
    window: { resizable: true },
    form: { submitOnChange: true },
    actions: {
      removeWeaponOption: TriStatItemSheet.#onRemoveWeaponOption,
      addWeaponOption: TriStatItemSheet.#onAddWeaponOption,
      addAttackOption: TriStatItemSheet.#onAddAttackOption,
      removeAttackOption: TriStatItemSheet.#onRemoveAttackOption,
      rollAttributeAttack: TriStatItemSheet.#onRollAttributeAttack,
      naturalToWeapons: TriStatItemSheet.#onNaturalToWeapons,
      addEffect: TriStatItemSheet.#onAddEffect,
      createMindCombat: TriStatItemSheet.#onCreateMindCombat,
      editNested: TriStatItemSheet.#onEditNested,
      revealNested: TriStatItemSheet.#onRevealNested,
      removeNested: TriStatItemSheet.#onRemoveNested,
      removeBanned: TriStatItemSheet.#onRemoveBanned,
      deleteEffect: TriStatItemSheet.#onDeleteEffect,
      addSense: TriStatItemSheet.#onAddSense,
      addSpecialDefence: TriStatItemSheet.#onAddSpecialDefence,
      addBacklash: TriStatItemSheet.#onAddBacklash,
      addImpairment: TriStatItemSheet.#onAddImpairment,
      deleteImpairment: TriStatItemSheet.#onDeleteImpairment,
      deleteBacklash: TriStatItemSheet.#onDeleteBacklash,
      deleteSpecialDefence: TriStatItemSheet.#onDeleteSpecialDefence,
      addAutoSpend: TriStatItemSheet.#onAddAutoSpend,
      deleteAutoSpend: TriStatItemSheet.#onDeleteAutoSpend,
      raiseAutoSpend: TriStatItemSheet.#onRaiseAutoSpend,
      deleteSense: TriStatItemSheet.#onDeleteSense,
      clearConversion: TriStatItemSheet.#onClearConversion,
      removeGrant: TriStatItemSheet.#onRemoveGrant,
      removeUseAttack: TriStatItemSheet.#onRemoveUseAttack,
      removeGadget: TriStatItemSheet.#onRemoveGadget,
      openGadgets: TriStatItemSheet.#onOpenGadgets,
      addStage: TriStatItemSheet.#onAddStage,
      removeStage: TriStatItemSheet.#onRemoveStage,
      removeStageEntry: TriStatItemSheet.#onRemoveStageEntry,
      openMecha: TriStatItemSheet.#onOpenMecha,
      saToWeapon: TriStatItemSheet.#onSaToWeapon
    }
  };

  static PARTS = {
    header: { template: "systems/tristat-dx/templates/item/header.hbs" },
    tabs: { template: "templates/generic/tab-navigation.hbs" },
    details: { template: "systems/tristat-dx/templates/item/details.hbs", scrollable: [""] },
    pmvs: { template: "systems/tristat-dx/templates/item/pmvs.hbs", scrollable: [""] },
    flaws: { template: "systems/tristat-dx/templates/item/flaws.hbs", scrollable: [""] },
    specialAttack: { template: "systems/tristat-dx/templates/item/special-attack.hbs", scrollable: [""] },
    options: { template: "systems/tristat-dx/templates/item/options.hbs", scrollable: [""] },
    effects: { template: "systems/tristat-dx/templates/item/effects.hbs", scrollable: [""] },
    contents: { template: "systems/tristat-dx/templates/item/contents.hbs", scrollable: [""] },
    linked: { template: "systems/tristat-dx/templates/item/linked.hbs", scrollable: [""] },
    description: { template: "systems/tristat-dx/templates/item/description.hbs", scrollable: [""] }
  };

  static TABS = {
    primary: {
      tabs: [
        { id: "details", label: "Details" },
        // PMVs and Progression share a tab; progression is GM-only to change.
        { id: "pmvs", label: "PMVs & Progression" },
        { id: "flaws", label: "Flaws" },
        { id: "specialAttack", label: "Special Attack" },
        { id: "options", label: "Options" },
        { id: "effects", label: "Effects" },
        { id: "contents", label: "Contents" },
        { id: "linked", label: "Linked character" },
        { id: "description", label: "Description" }
      ],
      initial: "details"
    }
  };

  get #parts() {
    const parts = TYPE_PARTS[this.document.type] ?? ["details", "description"];
    // Contents only for a container (containers can sit inside containers, up to MAX_NESTING_DEPTH layers);
    // Linked character only for a partial-powered Alternate Form, Servant, Agents or Henchmen.
    const sys = this.document._source.system;
    // Attributes: the Special Attack builder or the Options tab only when the attribute uses that builder.
    const builder = sys.builder ?? "none";
    const isAttr = this.document.type === "attribute";
    // Unknown Superhuman Power: no level, PMVs or flaws of its own; it costs the points put in.
    const unknown = sys.nesting === "unknownPower";
    return parts.filter(p => (p !== "contents" || isContainer(sys) || hasBoosts(sys)) && (p !== "linked" || isLinked(sys))
      && !(unknown && ["pmvs", "flaws"].includes(p))
      && (p !== "specialAttack" || builder === "specialAttack")
      && (p !== "options" || !isAttr || ["combatTechnique", "specialMovement"].includes(builder) || isForceField(this.document.name, sys))
      && (canDesign(this.document) || !EXTRA_TABS.includes(p)));
  }

  /** Render only the parts this item type uses. @override */
  _configureRenderParts(options) {
    const parts = super._configureRenderParts(options);
    for (const id of Object.keys(parts)) {
      if (id !== "header" && id !== "tabs" && !this.#parts.includes(id)) delete parts[id];
    }
    return parts;
  }

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const item = this.document;
    const tabs = this._prepareTabs("primary");
    for (const id of Object.keys(tabs)) if (!this.#parts.includes(id)) delete tabs[id];
    // The open tab was hidden (Show all tabs switched off): fall back to Details.
    if (!tabs[this.tabGroups?.primary ?? "details"] && tabs.details) {
      this.tabGroups.primary = "details";
      tabs.details = { ...tabs.details, active: true, cssClass: "active" };
    }
    // Power Flux / Damage Conversion: the Contents tab holds their pool.
    if (tabs.contents && hasBoosts(item._source.system)) tabs.contents = { ...tabs.contents, label: item._source.system.nesting === "powerFlux" ? "Flux" : "Conversion" };
    Object.assign(context, {
      item,
      system: item.system,
      source: item._source.system,
      type: item.type,
      typeLabel: game.i18n.localize(`TYPES.Item.${item.type}`),
      tabs,
      isAttribute: item.type === "attribute",
      isDefect: item.type === "defect",
      isWeapon: item.type === "weapon",
      isGear: item.type === "gear",
      // A vehicle item: no HP or blocking of its own; the vehicle actor keeps those.
      isVehicleItem: item.type === "gear" && !!(vehicleSource(item) || item.flags?.["tristat-dx"]?.vehicleActor || hasVehicleEffect(item)),
      // A vehicle item on a character: which vehicle it stands for (hand-me-downs).
      vehicleLink: item.type === "gear" && item.parent?.type === "character" && (vehicleSource(item) || hasVehicleEffect(item) || item.flags?.["tristat-dx"]?.vehicleActor !== undefined)
        ? { choices: vehicleChoices(item), selected: linkedVehicle(item)?.uuid ?? "" } : null,
      isArmor: item.type === "armor",
      isAttackOption: item.type === "attackOption",
      isNested: !!item.tristatContainer,
      // Players get a "Show all tabs" box; GMs always see every tab.
      nestedIn: item.tristatContainer?.name ?? ""
    });
    return context;
  }

  /** @override */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    context.tab = context.tabs[partId];
    const { system } = this.document;
    const source = this.document._source.system;
    switch (partId) {
      case "details":
        context.isGM = canDesign(this.document);   // the full Details: the GM, or a player designing in the Items sidebar
        context.kindChoices = pick(ATTRIBUTE_KINDS, LABELS.attributeKinds);
        // Usable gear: its check, count, and what it grants for how long.
        context.gearUse = this.document.type === "gear" && isUsable(this.document) ? {
          grants: (source.grants ?? []).map((g, index) => ({ index, name: g.name, level: Number(g.system?.level) || 1 })),
          attacks: (source.useAttacks ?? []).map((a, index) => ({ index, name: a.name })),
          durations: BUFF_DURATIONS, isRounds: (source.grantDuration?.kind ?? "rounds") === "rounds",
          whenChoices: { onEnd: "When the stage before wears off", afterRounds: "After some rounds" },
          stages: (source.laterStages ?? []).map((st, index) => ({ index, number: index + 2, when: st.when, afterRounds: st.when === "afterRounds", rounds: st.rounds,
            heal: st.heal, energy: st.energy, restoreDrain: st.restoreDrain, durationKind: st.grantDuration?.kind ?? "rounds",
            durationRounds: (st.grantDuration?.kind ?? "rounds") === "rounds", durationValue: st.grantDuration?.rounds ?? 10,
            grants: (st.grants ?? []).map((g, i) => ({ index: i, name: g.name, level: Number(g.system?.level) || 1 })),
            attacks: (st.attacks ?? []).map((a, i) => ({ index: i, name: a.name })) })) } : null;
        // Gadgets: the attribute's version, and the character's gadgets used against allowed.
        const gStatus = this.document.actor?.system?.gadgets;
        context.gadgetsAttr = this.document.type === "attribute" && hasFeature(source, "gadgets") ? {
          versions: GADGET_VERSIONS, version: source.gadgetVersion ?? "full", text: gStatus?.text ?? "", over: !!gStatus?.over, onActor: !!this.document.actor } : null;
        // A piece of equipment that's a Gadget: counted or not, minor or major, slots, and what's attached to it.
        // A plain Vehicle or a Special Attack weapon: not a Gadget itself, but gadgets can be attached to it.
        // Whether a Special Attack weapon counts as a Gadget itself is the GM's call; players still attach gadgets.
        context.gadgetPanel = carriesGadgets(this.document) ? {
          kinds: GADGET_KINDS, self: isGadget(this.document), lockSelf: isSpecialAttackWeapon(this.document) && !game.user?.isGM,
          vehicle: (source.effects ?? []).some(e => ["vehicleGadget", "vehicle"].includes(e?.target)),
          title: isGadget(this.document) ? ((source.effects ?? []).some(e => e?.target === "vehicleGadget") ? "Vehicle Gadget" : "Gadget")
            : isSpecialAttackWeapon(this.document) ? "Gadgets Attached" : "Vehicle (not a Gadget)",
          attached: (source.gadget?.attached ?? []).map((a, index) => ({ index, name: a.name, type: a.type, counted: a.counted !== false, kind: a.kind ?? "minor", slots: a.slots ?? 1, does: attachedEffectText(a) })),
          text: gStatus?.text ?? "", over: !!gStatus?.over } : null;
        context.statChoices = pick(ATTRIBUTE_STATS, LABELS.attributeStats);
        context.nestingChoices = NESTING_KINDS;
        // A defect's Bonus Point values, the same way.
        if (this.document.type === "defect" && (source.pointOptions ?? []).length) {
          const other = !!source.pointsOther || !source.pointOptions.some(o => o.points === source.points);
          context.pointPick = { other, options: [
            ...source.pointOptions.map(o => ({ value: String(o.points), label: `${o.points} BP`, selected: !other && o.points === source.points })),
            { value: "other", label: "Other…", selected: other }
          ] };
        }
        // The book's costs as a list, with Other for one of the player's own.
        if ((source.costOptions ?? []).length) {
          const other = !!source.costOther || !source.costOptions.some(o => o.cost === source.costPerLevel);
          context.costPick = { other, options: [
            ...source.costOptions.map(o => ({ value: String(o.cost), label: `${o.cost}${o.label ? ` — ${o.label}` : ""}`, selected: !other && o.cost === source.costPerLevel })),
            { value: "other", label: "Other…", selected: other }
          ] };
        }
        context.builderChoices = Object.fromEntries(Object.entries(ATTRIBUTE_BUILDERS).map(([k, b]) => [k, b.label]));
        context.isContainer = isContainer(source);
        context.isSwitchForm = source.nesting === "formFullPowered";
        context.formImages = context.isSwitchForm && canSetFormImages(game.user);
        // Cosmetic-only box: an Alternate Form at level 0 only; it goes as soon as the form has a level.
        context.showCosmetic = isAlternateForm(source) && Number(source.level) === 0;
        // Grants (Grow, Dynamic Powers) come free with the attribute: no points per level.
        // Any attribute but a Special Attack (which has Add to Weapons) can be used against a target (p. 71).
        context.canUseAsAttack = this.document.type === "attribute" && source.builder !== "specialAttack";
        // Heightened Senses / Sixth Sense picks: consistent data for Notice checks.
        context.senses = this.#sensePanel(source);
        // Special Defence (p. 36): what it resists, each with 1 slot (+3 to the check) or 2 (+6).
        context.specialDefence = this.document.type === "attribute" && hasFeature(source, "specialDefence") ? {
          rows: (source.specialDefences ?? []).map((r, index) => ({ ...r, index, two: Number(r.slots) === 2 })),
          picks: SPECIAL_DEFENCE_PICKS,
          used: (source.specialDefences ?? []).reduce((t, r) => t + (Number(r.slots) || 1), 0), level: Number(source.level) || 0
        } : null;
        if (context.specialDefence) context.specialDefence.over = context.specialDefence.used > context.specialDefence.level;
        // Shared costs (link.mjs): the opposed check's Stats, the user's bonus and Power Usage line.
        if (this.document.type === "attribute" && hasFeature(source, "sharedCosts")) {
          const owner = this.document.actor ?? this.document.parent;
          const lines = owner?.system?.skills?.powerUsage?.lines ?? [];
          context.linkPanel = { stats: { body: "Body", mind: "Mind", soul: "Soul" }, link: { userStat: source.link?.userStat || "soul", resistStat: source.link?.resistStat || "soul", bonus: source.link?.bonus ?? "", powerUsageLine: source.link?.powerUsageLine ?? "" },
            lines: lines.length ? { "": "None", ...Object.fromEntries(lines.map(l => [l.id, `${l.name || "Power Usage"} (rank ${Number(l.rank) || 0})`])) } : null };
        }
        // Backlash (p. 51): the agreed effects, offered on the card when a check to use the attribute fails badly.
        context.backlash = this.document.type === "defect" && hasFeature(source, "backlash") ? {
          rows: (source.backlash ?? []).map((r, index) => ({ ...r, index, isStat: r.kind === "stat", isNote: r.kind === "note", isRounds: r.kind === "stat" && r.duration === "rounds" })),
          kinds: BACKLASH_KINDS, stats: { body: "Body", mind: "Mind", soul: "Soul" }, durations: BUFF_DURATIONS,
          threshold: backlashThreshold(source.points)
        } : null;
        // Defects that describe a state: Sensory and Physical Impairment, Bane, triggered conditions.
        const isDefect = this.document.type === "defect";
        context.sensoryImpairment = isDefect && hasFeature(source, "sensoryImpairment") ? {
          rows: Object.entries(IMPAIRED_SENSES).map(([k, label]) => ({ key: k, label, value: source.senseImpairments?.[k] ?? "" })),
          levels: IMPAIRMENT_LEVELS, points: sensoryImpairmentPoints(source.senseImpairments ?? {})
        } : null;
        if (context.sensoryImpairment) context.sensoryImpairment.mismatch = context.sensoryImpairment.points > 0 && context.sensoryImpairment.points !== Number(source.points);
        context.physicalImpairment = isDefect && hasFeature(source, "physicalImpairment") ? {
          rows: (source.impairments ?? []).map((r, index) => ({ ...r, index, isHand: r.kind === "hand", isMovement: r.kind === "movement", isOther: r.kind === "other" })),
          kinds: PHYSICAL_KINDS
        } : null;
        context.bane = isDefect && hasFeature(source, "bane") ? { contacts: BANE_CONTACT, rarities: BANE_RARITY, contact: source.bane?.contact ?? "touch",
          rarity: String(source.bane?.rarity ?? 1), exposed: !!source.exposed, text: baneText(source) } : null;
        context.trigger = isDefect && hasFeature(source, "triggered") ? { stats: { body: "Body", mind: "Mind", soul: "Soul" }, durations: BUFF_DURATIONS,
          stat: source.trigger?.stat ?? "soul", mod: source.trigger?.mod ?? "", penalty: source.trigger?.penalty ?? 0, duration: source.trigger?.duration ?? "scene",
          rounds: source.trigger?.rounds ?? 1, defaultMod: -2 * (Number(source.points) || 0), isRounds: (source.trigger?.duration ?? "scene") === "rounds",
          confined: "" } : null;
        context.confined = isDefect && hasFeature(source, "confinedMovement") ? `Can't leave a ${confinedRadius(source.points)} radius (p. 51).` : "";
        // Damage types (edit window only): a weapon's, what a Damage Absorption takes, an Achilles Heel's attack form.
        const tagFor = this.document.type === "weapon" ? { label: "Damage types", hint: "What kind of damage it does (fire, silver…). Read on Apply hit by Achilles Heel, Damage Absorption and Damage Conversion." }
          : this.document.type === "attribute" && hasFeature(source, "damageAbsorption") ? { label: "Absorbs", hint: "The damage types it absorbs. Blank: any physical attack (p. 16)." }
          : this.document.type === "defect" && hasFeature(source, "achillesHeel") ? { label: "Attack form", hint: "The damage types that do double damage (p. 50)." }
          : this.document.type === "defect" && hasFeature(source, "bane") ? { label: "Damage types", hint: "What the Bane is (silver, sunlight…), named on the turn-start card." } : null;
        context.damageTypes = tagFor ? { ...tagFor, ...this.#tagField(source.damageTypes) } : null;
        if (context.damageTypes && this.document.type !== "weapon" && !context.isGM) Object.assign(context.damageTypes, { readOnly: true, text: (source.damageTypes ?? []).join(", ") });
        // Vulnerability (p. 57): exposed now; attribute levels drop by a quarter, a half or all of them.
        context.vulnerability = this.document.type === "defect" && hasFeature(source, "vulnerability")
          ? { exposed: !!source.exposed, text: Number(source.points) >= 3 ? "no attributes work" : `attribute levels drop by ${Number(source.points) >= 2 ? "half" : "a quarter"} (rounded up)` } : null;
        if (context.canUseAsAttack && source.attack?.enabled) {
          context.attackStatChoices = { linked: "Its linked Stat", body: "Body", mind: "Mind", soul: "Soul" };
          context.resistChoices = { soul: "Soul", body: "Body", mind: "Mind" };
          context.attackOptions = optionRows(source.attack.options ?? []);
          context.attackOptionChoices = optionChoices(source.attack.options ?? []);
          context.attackOnCharacter = !!attributeSource(this.document);
        }
        context.usesPointsPerLevel = (isContainer(source) && !["grantsScaled", "dynamicPowers", "unknownPower"].includes(source.nesting)) || source.nesting === "formPartialPowered";
        context.isUnknownPower = source.nesting === "unknownPower";
        if (context.isUnknownPower) context.canUseAsAttack = false;
        // Players: Details is the GM's; players see a short summary of what's in use, and the level.
        if (this.document.type === "attribute" && !context.isGM) {
          // A version to choose (the book's costs, e.g. Alternate Form's kind) stays a choice; the player's own cost is the GM's.
          context.playerCostPick = !context.isUnknownPower && context.costPick && !context.costPick.other ? context.costPick.options.filter(o => o.value !== "other") : null;
          context.playerDetails = this.#playerDetails(source, context);
        }
        if (this.document.type === "defect" && !context.isGM) {
          context.playerPointPick = context.pointPick && !context.pointPick.other ? context.pointPick.options.filter(o => o.value !== "other") : null;
          const base = String(source.baseName ?? "").trim();
          const ref = [source.book, source.page ? `p. ${source.page}` : ""].filter(Boolean).join(", ");
          context.playerDetails = [
            ...(base && base.toLowerCase() !== String(this.document.name ?? "").trim().toLowerCase() ? [{ label: "Rulebook defect", value: base }] : []),
            ...(source.notes ? [{ label: "Notes", value: source.notes }] : []),
            ...(ref ? [{ label: "Book", value: ref }] : [])
          ];
        }
        if (this.document.type === "attackOption") {
          const catalogue = source.group === "saDisability" ? SA_DISABILITIES : SA_ABILITIES;
          context.attackGroupChoices = { saAbility: "Ability", saDisability: "Disability" };
          context.attackKeyChoices = { "": "— Choose —", ...Object.fromEntries(Object.entries(catalogue).map(([k, c]) => [k, c.label])) };
          const cfg = catalogue[source.key];
          context.attackOptionInfo = cfg ? `Slots: ${cfg.text}.` : "";
        }
        if (this.document.type === "defect") {
          // "Linked to Attribute" defects name the attribute they limit (on a character only).
          const attrs = this.document.actor?.items.filter(i => i.type === "attribute") ?? [];
          context.defectOnActor = !!this.document.actor;
          // Only a "Linked to Attribute" defect asks which attribute (its Feature effect).
          context.defectLimits = context.defectOnActor && (hasFeature(source, "linkedToAttribute") || hasFeature(source, "involuntaryChange") || !source.featuresMigrated || !!source.attribute);
          context.isBurnsEnergy = isBurnsEnergy(this.document);
          // Attributes inside Items of Power and other containers too ("itemId/entryId/..."), for Burns Energy and the like.
          const inside = (list, prefix, chain) => (list ?? []).flatMap(e => [[`${prefix}/${e.id}`, `${e.name} (in ${chain})`], ...inside(e.nested, `${prefix}/${e.id}`, e.name)]);
          context.attributeChoices = { "": "— None —", ...Object.fromEntries(attrs.flatMap(a => [[a.id, a.name], ...inside(a.system.nested, a.id, a.name)])) };
        }
        if (this.document.type === "armor") context.armorKindChoices = ARMOR_KINDS;
        if (this.document.type === "weapon") {
          // On a character: its attack skills and custom skills. In the sidebar: attack skills only.
          context.weaponSkillChoices = weaponSkillChoices(this.document.actor);
          context.weaponOnActor = !!this.document.actor;
          // Made from a Special Attack: damage and abilities follow it; changed there, not here.
          const linkedTo = linkedAttack(this.document.actor, this.document);
          context.linkedAttack = linkedTo ? { name: linkedTo.name, raised: linkedTo.raisedLevels, raisedDamage: linkedTo.raisedDamage,
            total: (Number(source.damage) || 0) + linkedTo.raisedDamage } : null;
          // Linked (Attack) (p. 34): the attack it follows, picked here; shown only with the ability.
          if (this.document.actor && hasLinkedAbility(source.options)) {
            const others = this.document.actor.items.filter(i => i.type === "weapon" && i.id !== this.document.id);
            context.followsChoices = { "": "— Pick the master attack —", "combat.unarmedAttack": "Unarmed Attack", ...Object.fromEntries(others.map(i => [i.id, i.name])) };
          }
          context.weaponIncapacitating = (source.options ?? []).some(o => o.group === "saAbility" && o.key === "incapacitating");
          context.weaponFlare = (source.options ?? []).some(o => o.group === "saAbility" && o.key === "flare");
          if (context.weaponFlare) {
            context.flareSenseChoices = Object.fromEntries(Object.entries(FLARE_SENSES).map(([k, v]) => [k, v.label]));
            context.flareIsSixth = source.flareSense === "sixth";
            // Suggestions: the Sixth Sense categories characters in this world have.
            const { attributesOf, sixthSenseCategories } = await import("../senses.mjs");
            const seen = new Map();
            for (const a of game.actors ?? []) for (const c of sixthSenseCategories(attributesOf(a))) if (!seen.has(c.key)) seen.set(c.key, c.label);
            context.sixthCategories = [...seen.values()];
          }
          context.statChoices = { body: "Body", mind: "Mind", soul: "Soul" };
          // An Item of Power weapon resists breaking (+5 Armour per level, p. 83).
          const iops = (this.document.actor?.items ?? []).filter(i => i.type === "attribute" && i.system.nesting === "itemOfPower");
          context.weaponIopChoices = { "": "— No —", ...Object.fromEntries(iops.map(i => [i.id, `${i.name} (level ${i.system.level})`])) };
          context.weaponTotalDamage = ((source.options ?? []).some(o => o.group === "saDisability" && o.key === "noDamage") ? 0 : (this.document.actor?.system.acv ?? 0)) + (source.damage ?? 0);
        }
        break;
      case "pmvs":
        context.pmvRows = PMV_KEYS.map(k => ({
          key: k,
          label: LABELS.pmvs[k],
          value: source.pmvs[k],
          text: system.pmvText?.[k] ?? "",
          relevant: source.pmvs.relevant[k],
          optional: source.pmvs.optional[k],
          reversed: source.pmvs.reversed[k],
          min: source.pmvs.reversed[k] ? 1 : 0
        }));
        context.pmvMax = PMV_MAX;
        // Special Attack has no PMVs (book: Required / Optional PMVs None): reach comes from its Abilities.
        context.noPmvs = source.builder === "specialAttack";
      // falls through: the same tab shows the progression
      case "progression": {
        const type = source.progression.type;
        context.canEditProgression = canDesign(this.document);
        context.progressionLabel = LABELS.progressions[type] ?? type;
        context.progressionChoices = pick(PROGRESSIONS, LABELS.progressions);
        context.isLinear = type === "linear";
        context.usesOffset = !["none", "descriptive"].includes(type);
        context.offsetLabel = context.isLinear ? "Per level" : "Offset";
        context.progressionValue = system.progressionText ?? system.progressionValue ?? "";
        context.isDescriptive = type === "descriptive";
        break;
      }
      case "effects": {
        // Defects scale by their points (BP); only attributes have a progression.
        const isDefect = this.document.type === "defect";
        // Equipment: flat amounts on whoever carries it (armour: while worn).
        const isEquipment = ["weapon", "gear", "armor"].includes(this.document.type);
        const attr = isDefect ? { name: this.document.name, level: source.points, levelLabel: "BP", kind: "defect", item: system }
          : isEquipment ? { name: this.document.name, level: 1, tag: "carried", kind: "equipment", item: system }
          : { name: this.document.name, level: source.level, progression: system.progressionValue, pmvs: source.pmvs, inUse: system.inUseLevel, item: system, kind: "attribute" };
        // Formulas can use anything on the character: its values as last worked out.
        const fctx = this.document.actor?.system?.formulaContext ?? {};
        const kind = attr.kind;
        context.isDefectEffects = isDefect;
        context.isEquipmentEffects = isEquipment;
        context.isArmorEffects = this.document.type === "armor";
        // Features and uses per day only where they apply.
        const type = this.document.type;
        context.effectTargetChoices = Object.fromEntries(Object.entries(EFFECT_TARGETS).filter(([k]) => !RETIRED_EFFECTS.includes(k) && (
          k === "feature" ? ["attribute", "defect"].includes(type) : ["usesMax", "usesPerDay"].includes(k) ? type === "attribute"
            : k === "usable" ? type === "gear" : ["gadget", "vehicleGadget", ...ATTACHED_EFFECTS].includes(k) ? ["weapon", "gear", "armor"].includes(type) : k === "vehicle" ? type === "gear" : true)));
        context.featureChoices = { "": "— Pick a feature —", ...Object.fromEntries(Object.entries(FEATURES).filter(([, f]) => f.for === type).map(([k, f]) => [k, f.label])) };
        context.effectScaleChoices = isDefect ? { level: "Points (BP)" } : isEquipment ? { level: "Flat" } : EFFECT_SCALES;
        context.progressionText = system.progressionText ?? system.progressionValue ?? "none";
        context.effectPerChoices = ENERGY_COST_PER;
        // "Create mind combat": only on a character's attribute with the effect.
        context.mindCombatButton = this.document.type === "attribute" && !!this.document.actor && (source.effects ?? []).some(e => e.target === "mindCombat");
        // Energy cost counts only while the world uses Energy: dimmed otherwise.
        const owner = this.document.actor ?? this.document.parent;
        const energyOn = owner?.system?.energy ? !!owner.system.energy.active : !!game.settings.get("tristat-dx", "energyForAll");
        // Burns Energy linked to this attribute, shown read-only.
        context.burnsRows = this.document.type === "attribute" && owner?.items
          ? [...energyCosts(this.document, owner.items).perUse, ...energyCosts(this.document, owner.items).sustained].filter(c => !c.label.endsWith("(Energy cost)"))
            .map(c => ({ label: c.label, text: costText(c), dim: !energyOn }))
          : [];
        context.skillKeyChoices = { "": "Pick a Skill",
          ...Object.fromEntries(Object.entries(SKILL_LIST).filter(([, c]) => !c.lines).map(([k, c]) => [k, c.label])),
          ...Object.fromEntries(Object.entries(COMBAT_SKILL_LIST).map(([k, c]) => [k, c.label])) };
        context.sizeKeyChoices = { "": "Pick a chart", ...SIZE_CHARTS };
        context.effectRows = (source.effects ?? []).map((e, index) => {
          const r = effectAmount(e, attr, fctx);
          const formula = effectFormula(e, kind);
          const isEnergy = e.target === "energyCost";
          if (e.target === "feature") return { index, target: e.target, isFeature: true, feature: e.feature ?? "", usable: true,
            now: FEATURES[e.feature] ? "On" : "Pick one", formulaHint: FORMULA_HINT };
          // A switch with nothing to fill in.
          if (["usable", "gadget", "vehicleGadget", "vehicle"].includes(e.target)) return { index, target: e.target, isSwitch: true, usable: true, now: "On", formulaHint: FORMULA_HINT };
          // Add / Set a Skill or attribute: which one.
          const keyKind = KEYED_EFFECTS[e.target] ?? "";
          return {
            index, target: e.target, formula, error: !!r.error, keyKind, key: e.key ?? "", isSkillKey: keyKind === "skill", isAttributeKey: keyKind === "attribute", isSizeKey: keyKind === "size",
            now: isEnergy ? costText({ amount: r.raw ?? r.amount, per: e.per }) : e.target === "mindCombat" ? ((r.raw ?? 0) > 0 ? `level ${Math.round(r.raw)}+` : "any level") : e.target === "healTransfer" ? `${r.raw ?? 0} of what's healed` : r.amount, usable: r.usable,
            isEnergy, per: e.per ?? "use", dim: isEnergy && !energyOn, isMindCombat: e.target === "mindCombat",
            formulaHint: FORMULA_HINT
          };
        });
        break;
      }
      case "contents": {
        context.isGM = !!game.user?.isGM;
        context.pool = system.pool;
        context.poolOver = (system.pool?.remaining ?? 0) < 0;
        // Dynamic Powers: mark effects above its level or with a PMV above its own (p. 17).
        const tooHigh = new Set(system.pool?.tooHigh ?? []), pmvOver = new Set(system.pool?.pmvOver ?? []);
        context.nestedRows = (system.nested ?? []).map(n => ({ ...n,
          flag: [tooHigh.has(n.id) ? `Above level ${source.level}` : "", pmvOver.has(n.id) ? "A PMV rank above this attribute's" : ""].filter(Boolean).join("; ") }));
        // Unknown Superhuman Power: the player sees only what's revealed; the GM sees and reveals.
        context.isUnknown = source.nesting === "unknownPower";
        context.isGM = !!game.user?.isGM;
        if (context.isUnknown) {
          const hidden = !context.isGM && !source.unknownRevealed;
          context.unknownHidden = hidden;
          context.unknownWhole = !!source.unknownRevealed;
          context.nestedRows = context.nestedRows.filter(r => !(hidden && r.unrevealed))
            .map(r => ({ ...r, revealable: context.isGM && !source.unknownRevealed, revealed: !r.unrevealed }));
          context.canDropContents = context.isGM;
        } else context.canDropContents = true;
        context.isScaled = source.nesting === "grantsScaled";
        // A buff and a mecha: what it is, instead of a pool.
        context.isBuff = source.nesting === "buff";
        if (context.isBuff) {
          const b = this.document.flags?.["tristat-dx"]?.buff ?? {};
          const { durationText } = await import("../buffs.mjs");
          context.buffInfo = { source: b.source ?? "", duration: durationText(b.duration ?? {}, b.duration?.kind === "rounds" ? (b.roundsLeft ?? b.duration.rounds) : null), weaker: source.buffActive === false };
        }
        context.isMecha = source.nesting === "mecha";
        if (context.isMecha) {
          const p = system.pool ?? {};
          context.mechaHalf = { attributes: Math.ceil((p.attributes ?? 0) / 2), defects: Math.floor((p.defects ?? 0) / 2) };
          let v = null;
          try { v = globalThis.fromUuidSync?.(this.document.flags?.["tristat-dx"]?.vehicleActor) ?? null; } catch { v = null; }
          context.mechaVehicle = v?.name ?? "";
          context.mechaOnCharacter = this.document.parent?.type === "character";
        }
        context.isDynamic = source.nesting === "dynamicPowers";
        context.bannedRows = (source.banned ?? []).map((name, index) => ({ name, index }));
        context.kindLabel = NESTING_KINDS[source.nesting] ?? "";
        context.layer = this.document.tristatDepth ?? 1;
        context.full = context.layer >= MAX_NESTING_DEPTH;
        context.maxLayers = MAX_NESTING_DEPTH;
        // Power Flux / Damage Conversion (8d)
        context.isFlux = source.nesting === "powerFlux";
        context.isConversion = source.nesting === "damageConversion";
        if (context.isConversion) {
          // What fuels it; Drain choices from the character's own Special Attacks.
          const holder = actorOf(this.document);   // inside a container too
          const drains = drainChoices(holder);
          if (source.conversionDrain && !drains.some(d => d.value === source.conversionDrain)) drains.push({ value: source.conversionDrain, label: `Drain ${source.conversionDrain} (no Special Attack has it now)` });
          const uses = usesChoices(holder);
          // Inside a container: the attributes with uses in the same container too, revealed or not.
          for (const s of siblingUses(this.document)) if (!uses.some(u => u.value === s.value)) uses.push(s);
          if (source.conversionUses && !uses.some(u => u.value === source.conversionUses)) uses.push({ value: source.conversionUses, label: "(an attribute no longer on the character, or without uses)" });
          const s = source.conversionSource || "damage";
          context.conversion = { source: s, choices: CONVERSION_SOURCES, drains, uses,
            specific: s === "specific" || s === "dealtSpecific", drain: s === "drain", usesPick: s === "uses", other: s === "other",
            rate: conversionRate(system), unit: unitLabel(source), fuel: fuelLabel(source, holder) };
          if (context.conversion.specific) context.conversion.tags = this.#tagField(conversionTags(source));
        }
        context.holdsContents = isContainer(source);
        context.hasBoosts = hasBoosts(source);
        if (context.hasBoosts) {
          const actor = actorOf(this.document);
          // Every attribute it can raise, one row each, including ones inside containers that count right now.
          // Both only raise attributes the character has at level 1 or more (p. 16, for Power Flux
          // too: a new attribute goes in the Flux contents at full cost instead).
          const targets = boostTargets((actor?.items ?? []).filter(i => i.type === "attribute"),
            { exclude: this.document.id, minLevelOne: true, banned: source.banned ?? [] });
          // Inside a container: the other attributes in the same container too, revealed or not
          // (an Unknown Superhuman Power's: a raise counts once the attribute is revealed).
          targets.push(...siblingTargets(this.document).filter(s => !targets.some(t => t.key === s.key) && !isBanned(source.banned, { name: s.name, system: { baseName: s.baseName } })));
          const stored = system.pool?.boosts ?? [];
          context.boostOnActor = !!actor;
          context.boostRows = targets.map((t, index) => {
            const b = stored.find(x => x.target === t.key) ?? {};
            return { index, ...t, levels: b.levels ?? 0, cost: b.cost ?? 0,
              noPmvs: attributeByKey(actor?.items, t.key)?.system?.builder === "specialAttack",
              pmvKeys: PMV_KEYS.map(k => ({ key: k, value: b[k] ?? 0 })),
              attackInfo: attackInfo(actor, t.key, b.levels ?? 0),
              ...(room => ({ maxRaise: Number.isFinite(room) ? room : null, capped: Number.isFinite(room) }))(levelRoom(attributeByKey(actor?.items, t.key)?.system ?? { level: t.level })) };
          });
          // Boosts whose attribute is gone (or no longer counts): listed so the player knows why the pool is off.
          context.boostGone = stored.filter(b => b.target && !targets.some(t => t.key === b.target)).map(b => b.name || "(removed attribute)");
          context.pmvLabels = PMV_KEYS.map(k => LABELS.pmvs[k]);
          context.boostSpent = (system.pool?.boosts ?? []).reduce((t, b) => t + b.cost, 0);
          context.fluxInterval = context.isFlux && source.pmvs.duration > 0 ? (system.pmvText?.duration ?? "") : "";
          // Auto-spend (Damage Conversion): rows in priority order.
          if (context.isConversion) {
            const rows = source.autoSpend ?? [];
            const total = rows.reduce((t, r) => t + (Number(r.percent) || 0), 0);
            const allWhats = { levels: "Levels", ...Object.fromEntries(PMV_KEYS.map(k => [k, `${LABELS.pmvs[k]} rank`])) };
            // A Special Attack has no PMVs: only its levels can be raised.
            const isSA = key => attributeByKey(actor?.items, key)?.system?.builder === "specialAttack";
            context.autoSpend = {
              rows: rows.map((r, index) => ({ ...r, index, what: r.what || "levels", first: index === 0, gone: !!r.target && !targets.some(t => t.key === r.target),
                whats: isSA(r.target) ? { levels: "Levels" } : allWhats })),
              targets: targets.map(t => ({ value: t.key, label: t.label })),
              whats: allWhats,
              total, over: total > 100
            };
          }
        }
        break;
      }
      case "linked": {
        const b = system.budget;
        context.budget = b;
        context.kindLabel = NESTING_KINDS[source.nesting] ?? "";
        context.isAgents = source.nesting === "agents";
        context.die = Number(game.settings.get("tristat-dx", "dieSize"));
        context.linkedName = source.linkedActor ? (globalThis.fromUuidSync?.(source.linkedActor)?.name ?? "") : "";
        context.bannedRows = (source.banned ?? []).map((name, index) => ({ name, index }));
        break;
      }
      case "specialAttack": {
        const sa = system.specialAttack;
        context.sa = { ...sa, abilityDamage: sa.abilitySlots * SA_DAMAGE_PER_SLOT, disabilityDamage: sa.disabilitySlots * SA_DAMAGE_PER_SLOT, minimum: SA_DAMAGE_PER_SLOT };
        context.saLinear = source.progression.type === "linear";
        context.optionGroups = this.#prepareOptions(["saAbility", "saDisability"]);
        context.onCharacter = !!attributeSource(this.document);
        context.hasWeapon = context.onCharacter && !!linkedWeapon(this.document);
        break;
      }
      case "options":
        if (this.document.type === "weapon") {
          const linkedTo = linkedAttack(this.document.actor, this.document);   // its level, raise included
          context.linkedAttack ??= linkedTo ? { name: linkedTo.name } : null;
          context.weaponOptions = optionRows(this.document._source.system.options, linkedTo ? Math.max(0, linkedTo.level) : Math.max(0, Math.floor((Number(this.document.system.damage) || 0) / 20)));
          context.weaponOptionChoices = optionChoices(this.document._source.system.options, { weapon: true });
        }
        else {
          const builder = ATTRIBUTE_BUILDERS[source.builder] ?? ATTRIBUTE_BUILDERS.none;
          const ff = isForceField(this.document.name, source);
          context.optionGroups = this.#prepareOptions(ff ? [...builder.groups, "ffAbility", "ffDisability"] : builder.groups);
          if (ff) {
            const state = forceFieldState(source.level, source.forceField, source.options);
            context.forceField = { summary: forceFieldSummary(state), warnings: forceFieldWarnings(source, { knockback: !!game.settings.get("tristat-dx", "knockbackRule") }) };
          }
          context.isTechniques = source.builder === "combatTechnique";
          context.isMovement = source.builder === "specialMovement";
          context.isNaturalWeapons = source.builder === "naturalWeapons";
          context.naturalOnCharacter = context.isNaturalWeapons && !!attributeSource(this.document);
        }
        break;
      case "description": {
        await this.#describe(context, system);
        break;
      }
    }
    // Defects and equipment: the description is on the Details tab.
    if (partId === "details" && DESCRIPTION_ON_DETAILS.includes(this.document.type)) { await this.#describe(context, system); context.descriptionOnDetails = true; }
    return context;
  }

  /** The description editor's context. */
  async #describe(context, system) {
    {
        const TextEditor = foundry.applications.ux.TextEditor.implementation;
        context.descriptionField = system.schema.fields.description;
        context.enrichedDescription = await TextEditor.enrichHTML(system.description, {
          secrets: this.document.isOwner, relativeTo: this.document
        });
    }
  }

  static #onEditNested(event, target) {
    return openNested(this.document, target.closest("[data-nested-id]").dataset.nestedId);
  }

  /** The GM reveals (or hides) an attribute inside an Unknown Superhuman Power; the last one asks about the group. */
  static async #onRevealNested(event, target) {
    if (!game.user?.isGM) return;
    const id = target.closest("[data-nested-id]").dataset.nestedId;
    const contents = foundry.utils.deepClone(this.document._source.system.contents ?? []);
    const entry = contents.find(e => e._id === id);
    if (!entry) return;
    entry.system = { ...(entry.system ?? {}), revealed: !!target.checked };
    await this.document.update({ "system.contents": contents });
    if (target.checked && !this.document.system.unknownRevealed && allContentsRevealed({ contents })) await askRevealWhole(this.document);
  }

  static async #onRemoveNested(event, target) {
    const id = target.closest("[data-nested-id]").dataset.nestedId;
    closeNested(this.document, id);
    const contents = this.document._source.system.contents.filter(e => e._id !== id);
    await this.document.update({ "system.contents": contents });
  }

  /** An attribute dropped on a container's Contents tab goes inside it. */
  async #onDropNested(event) {
    if (this.document._source.system.nesting === "unknownPower" && !game.user?.isGM) return ui.notifications.warn("The GM picks what goes into an Unknown Superhuman Power.");
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    const data = TextEditor.getDragEventData(event);
    if (data?.type !== "Item") return;
    const dropped = await Item.implementation.fromDropData(data);
    if (!dropped) return;
    const result = addNestedAttribute(this.document, { ...dropped.toObject(), uuid: dropped.uuid }, () => foundry.utils.randomID(), this.document.tristatDepth ?? 1);
    if (result.warn) return ui.notifications.warn(result.warn);
    await this.document.update({ "system.contents": result.contents });
  }

  static async #onSaToWeapon() {
    await syncSpecialAttackWeapon(this.document);
    this.render({ parts: ["specialAttack"] });
  }

  static async #onRemoveBanned(event, target) {
    if (!game.user?.isGM) return;   // the banned list is the GM's
    const index = Number(target.closest("[data-index]").dataset.index);
    const banned = [...this.document._source.system.banned];
    banned.splice(index, 1);
    await this.document.update({ "system.banned": banned });
  }

  /** An attribute dropped on the banned list is banned by its rulebook name. */
  async #onDropBanned(event) {
    if (!game.user?.isGM) return;
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    const data = TextEditor.getDragEventData(event);
    if (data?.type !== "Item") return;
    const dropped = await Item.implementation.fromDropData(data);
    if (!dropped) return;
    const result = addBanned(this.document._source.system.banned, dropped);
    if (result.warn) return ui.notifications.warn(result.warn);
    if (result.info) return ui.notifications.info(result.info);
    await this.document.update({ "system.banned": result.banned });
  }

  static async #onAddEffect() {
    const effects = foundry.utils.deepClone(this.document._source.system.effects ?? []);
    // A new effect starts as "1 per level" (a formula); defects per point, equipment flat.
    const t = this.document.type;
    effects.push({ target: "body", scale: "level", amount: 1, formula: t === "defect" ? "@points" : ["weapon", "gear", "armor"].includes(t) ? "1" : "@level" });
    await this.document.update(this.#effectsUpdate(effects));
  }

  /** Damage Conversion: the extra points go shortly after the battle or before the next dramatic scene (book p. 16): scene over. */
  /** Own a Big Mecha: open its vehicle, or ask for it to be made. */
  static async #onOpenMecha() {
    const { openMecha } = await import("../mecha.mjs");
    return openMecha(this.document);
  }

  /** Usable gear: stop granting an attribute. */
  static async #onRemoveGrant(event, target) {
    const index = Number(target.closest("[data-index]")?.dataset.index);
    const grants = foundry.utils.deepClone(this.document._source.system.grants ?? []);
    grants.splice(index, 1);
    await this.document.update({ "system.grants": grants });
  }

  /** Usable gear: an attribute dropped on a stage is granted while it lasts (at its level); a Special Attack is applied. */
  async #onDropGrant(event, stage = null) {
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    const data = TextEditor.getDragEventData(event);
    if (data?.type !== "Item") return;
    const dropped = await Item.implementation.fromDropData(data);
    if (dropped?.type !== "attribute") return ui.notifications.warn("Only attributes (and Special Attacks) can go here.");
    const entry = { _id: foundry.utils.randomID(), name: dropped.name, type: "attribute", img: dropped.img, system: foundry.utils.deepClone(dropped.toObject().system) };
    entry.system.level = Math.max(1, Number(entry.system.level) || 1);
    const attack = entry.system.builder === "specialAttack" || hasFeature(entry.system, "specialAttack");
    const src = this.document._source.system;
    if (stage === null) {
      const key = attack ? "useAttacks" : "grants";
      return this.document.update({ [`system.${key}`]: [...foundry.utils.deepClone(src[key] ?? []), entry] });
    }
    const stages = foundry.utils.deepClone(src.laterStages ?? []);
    if (!stages[stage]) return;
    (stages[stage][attack ? "attacks" : "grants"] ??= []).push(entry);
    return this.document.update({ "system.laterStages": stages });
  }

  /** A Gadget: equipment dropped on it is attached (a scope on a rifle, a gun on a car), counted on its own. */
  async #onDropGadget(event) {
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    const data = TextEditor.getDragEventData(event);
    if (data?.type !== "Item") return;
    const dropped = await Item.implementation.fromDropData(data);
    if (!["weapon", "gear", "armor"].includes(dropped?.type)) return ui.notifications.warn("Only weapons, armour and gear can be attached.");
    if (dropped.uuid && dropped.uuid === this.document.uuid) return;
    const system = foundry.utils.deepClone(dropped.toObject().system);
    const g = system.gadget ?? {};
    const entry = { _id: foundry.utils.randomID(), name: dropped.name, type: dropped.type, img: dropped.img, system,
      counted: g.counted !== false, kind: g.kind === "major" ? "major" : "minor", slots: Math.max(1, Number(g.slots) || 1) };
    return this.document.update({ "system.gadget.attached": [...foundry.utils.deepClone(this.document._source.system.gadget?.attached ?? []), entry] });
  }

  /** Gadgets attribute on a character: label the character's equipment as Gadgets. */
  static async #onOpenGadgets() {
    const { openGadgets } = await import("../apps/gadgets.mjs");
    openGadgets(this.document.actor);
  }

  static async #onRemoveGadget(event, target) {
    const index = Number(target.closest("[data-index]")?.dataset.index);
    const list = foundry.utils.deepClone(this.document._source.system.gadget?.attached ?? []);
    list.splice(index, 1);
    await this.document.update({ "system.gadget.attached": list });
  }

  /** Usable gear: stop applying a Special Attack. */
  static async #onRemoveUseAttack(event, target) {
    const index = Number(target.closest("[data-index]")?.dataset.index);
    const list = foundry.utils.deepClone(this.document._source.system.useAttacks ?? []);
    list.splice(index, 1);
    await this.document.update({ "system.useAttacks": list });
  }

  /** Usable gear: another stage, by default when the one before wears off. */
  static async #onAddStage() {
    const stages = foundry.utils.deepClone(this.document._source.system.laterStages ?? []);
    stages.push({ when: "onEnd", rounds: 10, heal: 0, energy: 0, restoreDrain: 0, grants: [], attacks: [], grantDuration: { kind: "rounds", rounds: 10 } });
    await this.document.update({ "system.laterStages": stages });
  }

  static async #onRemoveStage(event, target) {
    const stage = Number(target.closest("[data-stage]")?.dataset.stage);
    const stages = foundry.utils.deepClone(this.document._source.system.laterStages ?? []);
    stages.splice(stage, 1);
    await this.document.update({ "system.laterStages": stages });
  }

  static async #onRemoveStageEntry(event, target) {
    const stage = Number(target.closest("[data-stage]")?.dataset.stage), index = Number(target.closest("[data-index]")?.dataset.index);
    const list = target.dataset.list === "attacks" ? "attacks" : "grants";
    const stages = foundry.utils.deepClone(this.document._source.system.laterStages ?? []);
    stages[stage]?.[list]?.splice(index, 1);
    await this.document.update({ "system.laterStages": stages });
  }

  static async #onClearConversion() {
    await this.document.update({ "system.damageTaken": 0, "system.convertedPoints": 0, "system.boosts": [] });   // scene over
  }

  /** The Senses panel: Heightened Senses picks, or Sixth Sense categories. Null for other attributes. */
  /** The damage-type field: typed tags, or a box per type on the GM's list (world setting). */
  #tagField(current) {
    const mode = game.settings.get("tristat-dx", "damageTypeMode");
    return tagField(mode, game.settings.get("tristat-dx", "damageTypeList"), current);
  }

  #sensePanel(source) {
    // Sensory Block picks what it blocks the same way (p. 30): a sense, a Sixth Sense category or a technique.
    const sb = hasFeature(source, "sensoryBlock");
    const hs = isHeightenedSenses(this.document.name, source) || sb, six = !sb && isSixthSense(this.document.name, source);
    if (!hs && !six) return null;
    const lv = senseLevels(source);
    // A Sixth Sense pick names one of the character's Sixth Sense categories.
    const categories = (this.document.actor?.items ?? []).filter(i => i.type === "attribute" && isSixthSense(i.name, i.system))
      .flatMap(i => (i.system.senses ?? []).filter(r => r.kind === "category" && r.name).map(r => r.name));
    return {
      hs, six, sb,
      rows: (source.senses ?? []).map((r, index) => ({ ...r, index, isSense: hs && !["sixth", "technique"].includes(r.kind), isSixth: r.kind === "sixth", isTechnique: r.kind === "technique",
        twice: Number(r.level) === 2, oneLevel: r.kind === "technique" && !sb })),
      kindChoices: Object.fromEntries(Object.entries(SENSE_KINDS)),
      techniques: SENSE_TECHNIQUES, categories: [...new Set(categories)],
      summary: `${lv.used} of ${lv.level} level${lv.level === 1 ? "" : "s"} used`, over: lv.over, short: lv.short
    };
  }

  static async #onAddImpairment() {
    const rows = foundry.utils.deepClone(this.document._source.system.impairments ?? []);
    rows.push({ kind: "hand", amount: 1, text: "" });
    await this.document.update({ "system.impairments": rows });
  }
  static async #onDeleteImpairment(event, target) {
    const index = Number(target.closest("[data-index]").dataset.index);
    const rows = foundry.utils.deepClone(this.document._source.system.impairments ?? []);
    rows.splice(index, 1);
    await this.document.update({ "system.impairments": rows });
  }
  static async #onAddBacklash() {
    const rows = foundry.utils.deepClone(this.document._source.system.backlash ?? []);
    rows.push({ kind: "damage", amount: 10, stat: "body", duration: "scene", rounds: 1, text: "" });
    await this.document.update({ "system.backlash": rows });
  }
  static async #onDeleteBacklash(event, target) {
    const index = Number(target.closest("[data-index]").dataset.index);
    const rows = foundry.utils.deepClone(this.document._source.system.backlash ?? []);
    rows.splice(index, 1);
    await this.document.update({ "system.backlash": rows });
  }
  static async #onAddSpecialDefence() {
    const rows = foundry.utils.deepClone(this.document._source.system.specialDefences ?? []);
    rows.push({ name: "", slots: 1 });
    await this.document.update({ "system.specialDefences": rows });
  }
  static async #onDeleteSpecialDefence(event, target) {
    const index = Number(target.closest("[data-index]").dataset.index);
    const rows = foundry.utils.deepClone(this.document._source.system.specialDefences ?? []);
    rows.splice(index, 1);
    await this.document.update({ "system.specialDefences": rows });
  }
  static async #onAddSense() {
    const rows = foundry.utils.deepClone(this.document._source.system.senses ?? []);
    rows.push(isSixthSense(this.document.name, this.document._source.system) ? { kind: "category", name: "", level: 1 } : { kind: "sight", name: "", level: 1 });
    await this.document.update({ "system.senses": rows });
  }

  /** Auto-spend rows (Damage Conversion): add, remove, move up a place (priority). */
  static async #onAddAutoSpend() {
    const rows = foundry.utils.deepClone(this.document._source.system.autoSpend ?? []);
    rows.push({ target: "", what: "levels", percent: 0 });
    await this.document.update({ "system.autoSpend": rows });
  }

  static async #onDeleteAutoSpend(event, target) {
    const index = Number(target.closest("[data-index]").dataset.index);
    const rows = foundry.utils.deepClone(this.document._source.system.autoSpend ?? []);
    rows.splice(index, 1);
    await this.document.update({ "system.autoSpend": rows });
  }

  static async #onRaiseAutoSpend(event, target) {
    const index = Number(target.closest("[data-index]").dataset.index);
    const rows = foundry.utils.deepClone(this.document._source.system.autoSpend ?? []);
    if (index < 1 || index >= rows.length) return;
    [rows[index - 1], rows[index]] = [rows[index], rows[index - 1]];
    await this.document.update({ "system.autoSpend": rows });
  }

  static async #onDeleteSense(event, target) {
    const index = Number(target.closest("[data-index]").dataset.index);
    const rows = foundry.utils.deepClone(this.document._source.system.senses ?? []);
    rows.splice(index, 1);
    await this.document.update({ "system.senses": rows });
  }

  static async #onDeleteEffect(event, target) {
    const index = Number(target.closest("[data-index]").dataset.index);
    const effects = foundry.utils.deepClone(this.document._source.system.effects);
    effects.splice(index, 1);
    await this.document.update(this.#effectsUpdate(effects));
  }

  /** Add the ability or disability picked for using this attribute against a target. */
  static async #onAddAttackOption(event, target) {
    const [group, key] = (target.closest(".option-add")?.querySelector("select")?.value ?? "").split(".");
    const option = catalogueOption(group, key);
    const options = foundry.utils.deepClone(this.document._source.system.attack?.options ?? []);
    if (!option || options.some(o => o.group === group && o.key === key)) return;
    await this.document.update({ "system.attack.options": [...options, option] });
  }

  static async #onRemoveAttackOption(event, target) {
    const options = foundry.utils.deepClone(this.document._source.system.attack?.options ?? []);
    options.splice(Number(target.closest("[data-index]").dataset.index), 1);
    await this.document.update({ "system.attack.options": options });
  }

  /** Natural Weapons → weapon entries (added, or updated when made before). */
  static async #onNaturalToWeapons() {
    await syncNaturalWeapons(this.document);
    this.render({ parts: ["options"] });
  }

  /** Roll it against a target: the Attack window, as for a weapon. */
  static async #onRollAttributeAttack() {
    const src = attributeSource(this.document);
    if (!src) return;
    const { AttackWindow } = await import("../apps/attack.mjs");
    new AttackWindow(src.actor, { attributePath: src.key }).render(true);
  }

  /** Add the ability or disability picked in the Options tab's list. */
  /** An effects change: an attribute's builder and what it holds follow its Feature effects. */
  #effectsUpdate(effects) {
    const t = this.document.type;
    if (t === "attribute") {
      const f = featureFields(effects);
      return { "system.effects": effects, "system.featuresMigrated": true, "system.builder": f.builder, "system.nesting": f.nesting };
    }
    return t === "defect" ? { "system.effects": effects, "system.featuresMigrated": true } : { "system.effects": effects };
  }

  /** The attribute's Details for a player: only fields in use, as text. Pure but for labels. */
  #playerDetails(source, context) {
    const rows = [];
    const add = (label, value, title = "") => { if (value !== "" && value !== null && value !== undefined) rows.push({ label, value, title }); };
    if (context.isUnknownPower) add("Cost", "The Character Points put in (Contents tab)");
    else if (!context.playerCostPick) add("Cost", `${source.costPerLevel} a level`);
    if (source.stat && source.stat !== "none") add("Linked stat", LABELS.attributeStats?.[source.stat] ?? source.stat);
    const usesMax = Number(this.document.system.uses?.max) || 0;
    if (usesMax > 0) add("Uses", `${usesMax} per ${(source.effects ?? []).some(e => e?.target === "usesPerDay") ? "day" : "session"}`);
    if (source.nesting && source.nesting !== "none") add("Holds", NESTING_KINDS[source.nesting] ?? source.nesting);
    if (context.usesPointsPerLevel && Number(source.pointsPerLevel) > 0) add(context.isContainer ? "Points for contents" : "Points for the form", `${source.pointsPerLevel} a level`);
    const base = String(source.baseName ?? "").trim();
    if (base && base.toLowerCase() !== String(this.document.name ?? "").trim().toLowerCase()) add("Rulebook attribute", base);
    if (source.kind && source.kind !== "special") add("Type", LABELS.attributeKinds?.[source.kind] ?? source.kind);
    const ref = [source.book, source.page ? `p. ${source.page}` : ""].filter(Boolean).join(", ");
    if (ref) add("Book", ref);
    return rows;
  }

  /** A weapon made from a Special Attack: its abilities change on the attack. */
  #lockedToAttack() {
    const linked = linkedAttack(this.document.actor, this.document);
    if (linked) ui.notifications.info(`${this.document.name} follows ${linked.name}: change its damage and abilities there.`);
    return !!linked;
  }

  static async #onAddWeaponOption(event, target) {
    if (this.#lockedToAttack()) return;
    const value = target.closest(".option-add")?.querySelector("select")?.value ?? "";
    const [group, key] = value.split(".");
    const option = catalogueOption(group, key);
    if (!option) return;
    const options = foundry.utils.deepClone(this.document._source.system.options ?? []);
    if (options.some(o => o.group === group && o.key === key)) return;
    await this.document.update({ "system.options": [...options, option] });
  }

  static async #onRemoveWeaponOption(event, target) {
    if (this.#lockedToAttack()) return;
    const index = Number(target.closest("[data-index]").dataset.index);
    const options = foundry.utils.deepClone(this.document._source.system.options);
    options.splice(index, 1);
    await this.document.update({ "system.options": options });
  }

  /** A Special Attack Option dropped on a weapon's Options tab joins the weapon at level 1. */
  async #onDropWeaponOption(event) {
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    const data = TextEditor.getDragEventData(event);
    if (data?.type !== "Item") return;
    if (this.#lockedToAttack()) return;
    const dropped = await Item.implementation.fromDropData(data);
    const result = addWeaponOption(this.document._source.system.options, dropped, this.document.name);
    if (result.warn) return ui.notifications.warn(result.warn);
    if (result.info) return ui.notifications.info(result.info);
    const options = result.options;
    await this.document.update({ "system.options": options });
  }

  /** Create mind combat: add (or refresh) the row on the character's Equipment tab. */
  static async #onCreateMindCombat() {
    const { createMindCombat } = await import("../mind-combat.mjs");
    await createMindCombat(this.document);
  }

  /**
   * The catalogue options for some groups, with their current slots / level (0 = not taken),
   * the counts they may take, the note for their level and (Special Attack) its summary.
   */
  #prepareOptions(groups) {
    const chosen = new Map(this.document._source.system.options.map(o => [`${o.group}.${o.key}`, o.level]));
    return groups.map(group => {
      const catalogue = OPTION_CATALOGUES[group] ?? {};
      const isSA = group === "saAbility" || group === "saDisability";
      return {
        group,
        label: LABELS.optionGroups[group],
        isSA,
        itemLabel: group === "saDisability" ? "Disability" : "Ability",
        isToggle: TOGGLE_GROUPS.includes(group),
        isForceField: group === "ffAbility" || group === "ffDisability",
        rows: Object.entries(catalogue).filter(([key, cfg]) => !cfg.weaponOnly
          // Full Impact only with the Knockback rule (p. 20), unless already taken.
          && (!cfg.knockbackOnly || chosen.get(`${group}.${key}`) || game.settings.get("tristat-dx", "knockbackRule"))).map(([key, cfg]) => {
          const level = chosen.get(`${group}.${key}`) ?? 0;
          const note = level > 0 ? (OPTION_NOTES[group]?.[key]?.(level, isSA ? Number(this.document.system.level) || 0 : 0) ?? "") : "";
          const choices = isSA || TOGGLE_GROUPS.includes(group) ? slotChoices(cfg) : null;
          const step = cfg.slots && cfg.slots !== "variable" && cfg.slots.length === 1 ? cfg.slots[0] : 1;
          const max = isSA || TOGGLE_GROUPS.includes(group)
            ? (choices ? Math.max(...choices) : "")
            : (cfg.max ?? "");
          return {
            key, label: cfg.label, level, taken: level > 0, note, name: `options.${group}.${key}`,
            slotsText: cfg.text ?? (cfg.slots ? cfg.slots.join(" or ") : ""),
            takesText: cfg.takes === null ? "any number of times" : cfg.takes > 1 ? `up to ${cfg.takes} times` : "",
            step, max,
            // Toggle rows (Special Movement taken once): a checkbox worth its slots; repeatable ones get a number.
            toggle: TOGGLE_GROUPS.includes(group) && cfg.takes !== null && cfg.slots?.length === 1,
            description: isSA ? (SA_DESCRIPTIONS[group]?.[key] ?? "") : ""
          };
        })
      };
    });
  }


  /**
   * An attribute inside an Item of Power isn't in any collection, so Foundry's own save
   * refuses it ("Document creation ... is not supported"). Save it through its container.
   * @override
   */
  async _processSubmitData(event, form, submitData, options = {}) {
    if (this.document.tristatContainer) return this.document.update(submitData, options);
    return super._processSubmitData(event, form, submitData, options);
  }

  /** Keep number boxes inside their limits as soon as they change. @override */
  #migrating = false;

  async _onRender(context, options) {
    await super._onRender(context, options);
    clampNumberInputs(this.element);
    // Retired effects: converted when the sheet is opened.
    const tidy = this.isEditable && !this.#migrating ? tidyEffects(this.document.type, this.document._source.system) : null;
    if (tidy) { this.#migrating = true; this.document.update(tidy).finally(() => { this.#migrating = false; }); }
    // An attribute or defect from before Features: converted when its sheet is first opened.
    const migrate = this.isEditable ? featureMigration(this.document.type, this.document.name, this.document._source.system) : null;
    if (migrate && !this.#migrating) {
      this.#migrating = true;
      const f = this.document.type === "attribute" ? featureFields(migrate.effects) : {};
      this.document.update({ "system.effects": migrate.effects, "system.featuresMigrated": true,
        ...(this.document.type === "attribute" ? { "system.builder": f.builder, "system.nesting": f.nesting } : {}) }).finally(() => { this.#migrating = false; });
    }
    // Own a Big Mecha, Gadgets, Wealth on an attribute converted before they existed.
    const late = this.isEditable && !migrate && !this.#migrating ? lateFeatures(this.document.type, this.document.name, this.document._source.system) : null;
    if (late) { this.#migrating = true; this.document.update(late).finally(() => { this.#migrating = false; }); }
    if (["attribute", "gear", "weapon", "armor"].includes(this.document.type) && this.isEditable) {
      for (const [selector, handler] of [[".contents-drop", e => this.#onDropNested(e)], [".banned-drop", e => this.#onDropBanned(e)], [".grants-drop", e => this.#onDropGrant(e)],
        [".gadget-drop", e => this.#onDropGadget(e)],
        [".stage-drop", e => this.#onDropGrant(e, Number(e.currentTarget.dataset.stage))]]) {
        for (const zone of this.element.querySelectorAll(selector)) {
          zone.addEventListener("dragover", event => event.preventDefault());
          zone.addEventListener("drop", event => {
            event.preventDefault();
            event.stopPropagation();
            handler(event);
          });
        }
      }
    }
    if (this.document.type === "weapon" && this.isEditable) {
      const zone = this.element.querySelector(".option-drop");
      if (zone) {
        zone.addEventListener("dragover", event => event.preventDefault());
        zone.addEventListener("drop", event => {
          event.preventDefault();
          event.stopPropagation();
          this.#onDropWeaponOption(event);
        });
      }
    }
  }

  /**
   * Option inputs are named options.<group>.<key> = level (or a checkbox for Special Movement).
   * Turn them back into the stored list, keeping only options with a level above 0.
   * @override
   */
  _processFormData(event, form, formData) {
    const data = super._processFormData(event, form, formData);
    // Players: Details is read-only but for the level and choosing a version or options.
    if (!canDesign(this.document) && ["attribute", "defect"].includes(this.document.type)) {
      if (data.costPick === "other") delete data.costPick;
      if (data.pointPick === "other") delete data.pointPick;
      const images = canSetFormImages(game.user) ? [] : ["formToken", "formPortrait"];
      for (const k of ["baseName", "kind", "costPerLevel", "costOther", "stat", "book", "page", "uses.max", "builder", "nesting", "pointsPerLevel", ...images, "points", "pointsOther", "notes"]) {
        const path = k.split("."), last = path.pop();
        const holder = path.reduce((o, x) => o?.[x], data.system);
        if (holder && last in holder) delete holder[last];
      }
    }
    // Damage types: typed text, or the ticked boxes of the GM's list. Replaces a conversion's older free-text kind.
    if (data.damageTypesText !== undefined || data.damageTypePick !== undefined) {
      const mode = game.settings.get("tristat-dx", "damageTypeMode");
      const current = this.document.type === "attribute" && this.document._source.system.nesting === "damageConversion" ? conversionTags(this.document._source.system) : this.document._source.system.damageTypes;
      const tags = tagsFromForm(mode, game.settings.get("tristat-dx", "damageTypeList"), current, { text: data.damageTypesText, picks: data.damageTypePick });
      foundry.utils.setProperty(data, "system.damageTypes", tags);
      if (this.document.type === "attribute") foundry.utils.setProperty(data, "system.conversionDamage", "");
      delete data.damageTypesText; delete data.damageTypePick;
    }
    // A weapon made from a Special Attack: damage and abilities come from the attack.
    if (this.document.type === "weapon" && linkedAttack(this.document.actor, this.document)) {
      delete data.weaponOptions;
      if (data.system) delete data.system.damage;
    }
    // Only the GM says whether a Special Attack weapon counts as a Gadget itself (its attachments stay editable).
    if (isSpecialAttackWeapon(this.document) && !game.user?.isGM && data.system?.gadget) {
      for (const k of ["counted", "kind", "slots"]) delete data.system.gadget[k];
    }
    // Progression is the GM's to change.
    if (!canDesign(this.document) && data.system?.progression) delete data.system.progression;
    // Effect rows arrive as { 0: {...}, 1: {...} }; merge them back into the stored list.
    const effectPatch = data.system?.effects;
    if (["attribute", "defect", "weapon", "gear", "armor"].includes(this.document.type) && effectPatch && !Array.isArray(effectPatch)) {
      const rows = foundry.utils.deepClone(this.document._source.system.effects);
      for (const [i, values] of Object.entries(effectPatch)) if (rows[i]) Object.assign(rows[i], values);
      data.system.effects = rows;
    }
    // Features: the builder and what it holds follow the Feature effects.
    if (["attribute", "defect"].includes(this.document.type) && Array.isArray(data.system?.effects)) {
      data.system.featuresMigrated = true;
      if (this.document.type === "attribute") Object.assign(data.system, featureFields(data.system.effects));
    }
    // Usable gear: later stages' fields and their granted levels (rows arrive as { 0: {...} }).
    if (this.document.type === "gear" && (data.laterStages || data.stageGrantLevels)) {
      const stages = foundry.utils.deepClone(this.document._source.system.laterStages ?? []);
      for (const [i, values] of Object.entries(data.laterStages ?? {})) if (stages[i]) stages[i] = foundry.utils.mergeObject(stages[i], values);
      for (const [i, levels] of Object.entries(data.stageGrantLevels ?? {})) for (const [j, v] of Object.entries(levels ?? {})) if (stages[i]?.grants?.[j]) stages[i].grants[j].system.level = Math.max(1, Number(v) || 1);
      delete data.laterStages; delete data.stageGrantLevels;
      foundry.utils.setProperty(data, "system.laterStages", stages);
    }
    // Usable gear: granted attributes' levels.
    if (this.document.type === "gear" && data.grantLevels) {
      const grants = foundry.utils.deepClone(this.document._source.system.grants ?? []);
      for (const [i, v] of Object.entries(data.grantLevels)) if (grants[i]) grants[i].system.level = Math.max(1, Number(v) || 1);
      delete data.grantLevels;
      foundry.utils.setProperty(data, "system.grants", grants);
    }
    // Sense rows arrive the same way.
    const sensePatch = data.system?.senses;
    if (this.document.type === "attribute" && sensePatch && !Array.isArray(sensePatch)) {
      const rows = foundry.utils.deepClone(this.document._source.system.senses ?? []);
      for (const [i, values] of Object.entries(sensePatch)) if (rows[i]) Object.assign(rows[i], values, values.level !== undefined ? { level: Math.max(1, Math.min(2, Number(values.level) || 1)) } : {});
      data.system.senses = rows;
    }
    // Auto-spend rows arrive like effect rows.
    // Special Defence picks: one form row each.
    const sdPatch = data.system?.specialDefences;
    if (this.document.type === "attribute" && sdPatch && !Array.isArray(sdPatch)) {
      const rows = foundry.utils.deepClone(this.document._source.system.specialDefences ?? []);
      for (const [i, values] of Object.entries(sdPatch)) if (rows[i]) Object.assign(rows[i], values, values.slots !== undefined ? { slots: Math.max(1, Math.min(2, Number(values.slots) || 1)) } : {});
      data.system.specialDefences = rows;
    }
    // Physical Impairment picks: one form row each.
    const piPatch = data.system?.impairments;
    if (this.document.type === "defect" && piPatch && !Array.isArray(piPatch)) {
      const rows = foundry.utils.deepClone(this.document._source.system.impairments ?? []);
      for (const [i, values] of Object.entries(piPatch)) if (rows[i]) Object.assign(rows[i], values,
        values.amount !== undefined ? { amount: Math.max(0, Math.trunc(Number(values.amount) || 0)) } : {});
      data.system.impairments = rows;
    }
    // A triggered defect's blank modifier: −2 per BP.
    if (this.document.type === "defect" && data.system?.trigger && Object.hasOwn(data.system.trigger, "mod")) {
      const m = data.system.trigger.mod;
      data.system.trigger.mod = m === "" || m === null || m === undefined || Number.isNaN(Number(m)) ? null : Math.trunc(Number(m));
    }
    // Backlash effects: one form row each.
    const blPatch = data.system?.backlash;
    if (this.document.type === "defect" && blPatch && !Array.isArray(blPatch)) {
      const rows = foundry.utils.deepClone(this.document._source.system.backlash ?? []);
      for (const [i, values] of Object.entries(blPatch)) if (rows[i]) Object.assign(rows[i], values,
        values.amount !== undefined ? { amount: Math.max(0, Math.trunc(Number(values.amount) || 0)) } : {},
        values.rounds !== undefined ? { rounds: Math.max(1, Math.trunc(Number(values.rounds) || 1)) } : {});
      data.system.backlash = rows;
    }
    const autoPatch = data.system?.autoSpend;
    if (this.document.type === "attribute" && autoPatch && !Array.isArray(autoPatch)) {
      const rows = foundry.utils.deepClone(this.document._source.system.autoSpend ?? []);
      for (const [i, values] of Object.entries(autoPatch)) if (rows[i]) Object.assign(rows[i], values, values.percent !== undefined ? { percent: Math.max(0, Math.min(100, Number(values.percent) || 0)) } : {});
      data.system.autoSpend = rows;
    }
    // Raised attributes (Power Flux, Damage Conversion): one form row per attribute; keep the ones raised at all.
    if (this.document.type === "attribute" && data.boostInputs) {
      const boosts = Object.values(data.boostInputs)
        .map(r => { const ts = attributeByKey(actorOf(this.document)?.items, r.target)?.system ?? {};
          return { target: r.target, levels: Math.min(Math.max(0, Number(r.levels) || 0), levelRoom(ts)),
            ...Object.fromEntries(PMV_KEYS.map(k => [k, ts.builder === "specialAttack" ? 0 : Math.max(0, Number(r[k]) || 0)])) }; })
        .filter(b => b.target && (b.levels || PMV_KEYS.some(k => b[k])));
      delete data.boostInputs;
      foundry.utils.setProperty(data, "system.boosts", boosts);
    }
    // A reversed PMV runs 1-10: switching Reversed on at level 0 moves it to 1.
    if (this.document.type === "attribute") {
      const src = this.document._source.system.pmvs;
      for (const k of PMV_KEYS) {
        const reversed = foundry.utils.getProperty(data, `system.pmvs.reversed.${k}`) ?? src.reversed[k];
        const level = foundry.utils.getProperty(data, `system.pmvs.${k}`) ?? src[k];
        if (reversed && Number(level) < 1) foundry.utils.setProperty(data, `system.pmvs.${k}`, 1);
      }
    }
    if (this.document.type === "weapon" && data.weaponOptions) {
      const options = foundry.utils.deepClone(this.document._source.system.options);
      for (const [i, row] of Object.entries(data.weaponOptions)) {
        const o = options[i];
        if (!o || !o.hasValue) continue;
        o.level = Math.min(Math.max(1, Number(row.level) || 1), o.max);
      }
      delete data.weaponOptions;
      foundry.utils.setProperty(data, "system.options", options);
    }
    if (this.document.type === "defect" && "pointPick" in data) {
      const pick = data.pointPick;
      delete data.pointPick;
      if (pick === "other") foundry.utils.setProperty(data, "system.pointsOther", true);
      else if (pick !== "" && pick !== undefined) {
        foundry.utils.setProperty(data, "system.pointsOther", false);
        foundry.utils.setProperty(data, "system.points", Number(pick) || 0);
      }
    }
    // Attached gadgets' rows.
    if (data.gadgetAttached) {
      const rows = data.gadgetAttached;
      delete data.gadgetAttached;
      const list = foundry.utils.deepClone(this.document._source.system.gadget?.attached ?? []);
      for (const [i, r] of Object.entries(rows)) {
        if (!list[i]) continue;
        if ("counted" in r) list[i].counted = !!r.counted;
        if ("kind" in r) list[i].kind = r.kind === "major" ? "major" : "minor";
        if ("slots" in r) list[i].slots = Math.max(1, Math.trunc(Number(r.slots) || 1));
      }
      foundry.utils.setProperty(data, "system.gadget.attached", list);
    }
    // A Gadgets version sets its cost: Full 2 a level, Reduced 1 (unless the GM set their own).
    if (this.document.type === "attribute") {
      const v = foundry.utils.getProperty(data, "system.gadgetVersion") ?? data["system.gadgetVersion"];
      const src = this.document._source.system;
      if (v && v !== src.gadgetVersion && GADGET_COSTS[v] !== undefined && !src.costOther) foundry.utils.setProperty(data, "system.costPerLevel", GADGET_COSTS[v]);
    }
    if (this.document.type === "attribute" && "costPick" in data) {
      const pick = data.costPick;
      delete data.costPick;
      if (pick === "other") foundry.utils.setProperty(data, "system.costOther", true);
      else if (pick !== "" && pick !== undefined) {
        foundry.utils.setProperty(data, "system.costOther", false);
        foundry.utils.setProperty(data, "system.costPerLevel", Number(pick) || 0);
      }
    }
    // Alternate Form: the cost (3 or 9) and the kind (partial / full-powered) follow each other.
    if (this.document.type === "attribute") {
      const src = this.document._source.system;
      const get = k => foundry.utils.getProperty(data, `system.${k}`) ?? data[`system.${k}`];
      const sync = syncFormKind(src, { nesting: get("nesting"), costPerLevel: get("costPerLevel"), costOther: get("costOther") });
      for (const [k, v] of Object.entries(sync)) {
        if (`system.${k}` in data) data[`system.${k}`] = v;
        else foundry.utils.setProperty(data, `system.${k}`, v);
      }
      // The kind picked by its cost: its Feature effect follows.
      if (sync.nesting) {
        const effects = Array.isArray(data.system?.effects) ? data.system.effects : foundry.utils.deepClone(src.effects ?? []);
        foundry.utils.setProperty(data, "system.effects", withNestingFeature(effects, sync.nesting));
        foundry.utils.setProperty(data, "system.featuresMigrated", true);
      }
    }
    if (this.document.type === "attribute" && data.attackOptions) {
      const options = foundry.utils.deepClone(this.document._source.system.attack?.options ?? []);
      for (const [i, row] of Object.entries(data.attackOptions)) {
        const o = options[i];
        if (o?.hasValue) o.level = Math.min(Math.max(1, Number(row.level) || 1), o.max);
      }
      delete data.attackOptions;
      foundry.utils.setProperty(data, "system.attack.options", options);
    }
    if (this.document.type === "attribute" && data.options) {
      // Groups on the form are rebuilt from it; options in other groups are kept as they are.
      const options = this.document._source.system.options.filter(o => !(o.group in data.options));
      for (const [group, entries] of Object.entries(data.options)) {
        const catalogue = OPTION_CATALOGUES[group] ?? {};
        for (const [key, raw] of Object.entries(entries)) {
          const cfg = catalogue[key];
          if (!cfg) continue;
          let level;
          if (raw === true || raw === false) level = raw ? (cfg.slots?.[0] ?? 1) : 0;   // toggles are worth their slots
          else level = Number(raw) || 0;
          if (cfg.slots) level = snapSlots(cfg, level);                                // book slot counts
          else if (cfg.max !== null && cfg.max !== undefined) level = Math.min(level, cfg.max);
          if (level > 0) options.push({ group, key, level });
        }
      }
      delete data.options;
      foundry.utils.setProperty(data, "system.options", options);
    }
    return data;
  }
}
