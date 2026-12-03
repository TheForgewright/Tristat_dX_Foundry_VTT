import { bindItemDrag } from "../item-copy.mjs";
import { vehicleSource, linkedVehicle, requestVehicle, isVehicleEntry } from "../vehicle-link.mjs";
import { activeCurrency, purseRows, wealthDescriptionSetting } from "../apps/currency.mjs";
import { wealthOf, wealthText, teleportNote, overDiceLevel } from "../rules.mjs";
import { characterAudit, auditAlerts, viewedDismissals } from "../audit.mjs";
import { SKILLS, COMBAT_SKILLS, STAT_RULES, SKILL_TABS, PMV_KEYS, DIE_SIZES, ARMOR_KINDS } from "../config.mjs";
import { currentLimits, skillCost, SYSTEM_ID, setting } from "../settings.mjs";
import {
  weaponSkillChoices, resolveWeaponSkill, weaponOptionList, rollWeapon,
  rollStat, rollCombatValue, rollShock, rollSkill, rollSkillLine, rollCustomSkill, rollCombatSkill, rollInitiative
} from "../rolls.mjs";
import { healthCondition, exhaustion, weaponAttack, weaponBonuses, attachedAttack, attachedBonuses, entryAtPath, hasFeature } from "../rules.mjs";

import { bindAttributeReorder, reorderAttributes } from "./reorder.mjs";
import { needsRepair, openRepair } from "../repair.mjs";
import { mindCombatRows, contactsOf, mindAttack, withdraw, breakContact, NOT_IN_CONTACT } from "../mind-combat.mjs";
import { sustainedIds, energyCosts, costText, useCosts, payEnergy, attributeAt } from "../energy.mjs";
import { activationPreparation, startPreparing } from "../preparing.mjs";
import { isHealing, openHealing } from "../healing.mjs";
import { isTransfer, openTransfer } from "../transfer.mjs";
import { isLink, openLink } from "../link.mjs";
import { isUsable, useItem } from "../item-use.mjs";
import { isMimic, openMimic } from "../mimic.mjs";
import { isNullify, openNullify } from "../nullify.mjs";
import { isSensoryBlock, useSensoryBlock } from "../sensory-block.mjs";
import { durationText } from "../buffs.mjs";
import { isMecha, openMecha } from "../mecha.mjs";
import { hasRestrictions, useRestrictions } from "../use-effects.mjs";
import { clampNumberInputs } from "./helpers.mjs";
import { DefenceWindow } from "../apps/defence.mjs";
import { AttackWindow } from "../apps/attack.mjs";
import { SkillRollWindow } from "../apps/skill-roll.mjs";
import { openNested, syncNestedPath } from "../nested.mjs";
import { addToContentsAt, removeFromContentsAt } from "../contents-edit.mjs";
import { setTransformed, switchForms } from "../transform.mjs";
import { createLinked, openLinked, unlink, transformToForm, transformBack } from "../linked.mjs";
import { isLinked, linkedBudget, isBanned, isForceField, forceFieldState, defencePenalty, hasBoosts, allContentsRevealed, specialAttackBoost, linkedAttack, isContainer } from "../rules.mjs";
import { askRevealWhole } from "../unknown-power.mjs";
import { baneText, confinedRadius } from "../defect-states.mjs";
import { linkedDefects as defectsLinkedTo, isPermanent, maximumForceFloor } from "../linked-defects.mjs";
import { attributeHandles, updateAttributes, usesOf, raisedUsesLeft } from "../attribute-access.mjs";

const esc = s => foundry.utils.escapeHTML?.(String(s ?? "")) ?? String(s ?? "");

const { HandlebarsApplicationMixin, DialogV2 } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

const STAT_LABELS = { body: "Body", mind: "Mind", soul: "Soul" };
const RULE_LABELS = { body: "Body", mind: "Mind", soul: "Soul", average: "Average", choice: "Choice" };
const TAB_LABELS = { body: "Body", mind: "Mind", soulVariable: "Soul & Variable" };

/** Array fields on the character that the form edits by index. */
const ARRAY_PATHS = ["system.customSkills", "system.attributeGroups", "system.gearGroups"];

/**
 * Character sheet. Displays data only: every number shown here is calculated by
 * rules.mjs in the data model. The sheet never does math of its own.
 */
export class CharacterSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    classes: ["tristat", "sheet", "actor", "character"],
    position: { width: 820, height: 760 },
    window: { resizable: true },
    form: { submitOnChange: true },
    actions: {
      addCustomSkill: CharacterSheet.#onAddCustomSkill,
      deleteCustomSkill: CharacterSheet.#onDeleteCustomSkill,
      addSkillLine: CharacterSheet.#onAddSkillLine,
      deleteSkillLine: CharacterSheet.#onDeleteSkillLine,
      rollSkillLine: CharacterSheet.#onRollSkillLine,
      addGroup: CharacterSheet.#onAddGroup,
      deleteGroup: CharacterSheet.#onDeleteGroup,
      createItem: CharacterSheet.#onCreateItem,
      editItem: CharacterSheet.#onEditItem,
      toggleMovement: CharacterSheet.#onToggleMovement,
      openGadgets: CharacterSheet.#onOpenGadgets,
      openVehicle: CharacterSheet.#onOpenVehicle,
      deleteItem: CharacterSheet.#onDeleteItem,
      pickArt: CharacterSheet.#onPickArt,
      rollWeapon: CharacterSheet.#onRollWeapon,
      throwObject: CharacterSheet.#onThrowObject,
      openRecovery: CharacterSheet.#onOpenRecovery,
      rollAttributeAttack: CharacterSheet.#onRollAttributeAttack,
      rollStat: CharacterSheet.#onRollStat,
      rollCombatValue: CharacterSheet.#onRollCombatValue,
      rollShock: CharacterSheet.#onRollShock,
      rollSkill: CharacterSheet.#onRollSkill,
      rollCustomSkill: CharacterSheet.#onRollCustomSkill,
      rollCombatSkill: CharacterSheet.#onRollCombatSkill,
      rollInitiative: CharacterSheet.#onRollInitiative,
      editNested: CharacterSheet.#onEditNested,
      removeNested: CharacterSheet.#onRemoveNested,
      revealUnknown: CharacterSheet.#onRevealUnknown,
      toggleTransform: CharacterSheet.#onToggleTransform,
      createLinked: CharacterSheet.#onCreateLinked,
      openLinked: CharacterSheet.#onOpenLinked,
      transformFull: CharacterSheet.#onTransformFull,
      transformBack: CharacterSheet.#onTransformBack,
      openOwner: CharacterSheet.#onOpenOwner,
      unlink: CharacterSheet.#onUnlink,
      toggleParts: CharacterSheet.#onToggleParts,
      auditDismiss: CharacterSheet.#onAuditDismiss,
      toggleSecondWind: CharacterSheet.#onToggleSecondWind,
      useAttribute: CharacterSheet.#onUseAttribute,
      mindAttack: CharacterSheet.#onMindAttack,
      repairItem: CharacterSheet.#onRepairItem,
      mindWithdraw: CharacterSheet.#onMindContact,
      mindBreak: CharacterSheet.#onMindContact,
      removeMindCombat: CharacterSheet.#onRemoveMindCombat,
      regenerateField: CharacterSheet.#onRegenerateField,
      startActivating: CharacterSheet.#onStartActivating,
      healWith: CharacterSheet.#onHealWith,
      transferWith: CharacterSheet.#onTransferWith,
      linkWith: CharacterSheet.#onLinkWith,
      mimicWith: CharacterSheet.#onMimicWith,
      toggleInsubstantial: CharacterSheet.#onToggleInsubstantial,
      toggleSwitchedOff: CharacterSheet.#onToggleSwitchedOff,
      toggleExposed: CharacterSheet.#onToggleExposed,
      triggerDefect: CharacterSheet.#onTriggerDefect,
      setOffBacklash: CharacterSheet.#onSetOffBacklash,
      nullifyWith: CharacterSheet.#onNullifyWith,
      sensoryBlockWith: CharacterSheet.#onSensoryBlockWith,
      openMecha: CharacterSheet.#onOpenMecha,
      useGear: CharacterSheet.#onUseGear
    }
  };

  /** Which "parts" rows (a total's fields laid out side by side) are open; kept across re-renders. */
  #openParts = new Set();

  static PARTS = {
    header: { template: "systems/tristat-dx/templates/actor/header.hbs" },
    tabs: { template: "templates/generic/tab-navigation.hbs" },
    stats: { template: "systems/tristat-dx/templates/actor/stats.hbs", scrollable: [""] },
    skills: { template: "systems/tristat-dx/templates/actor/skills.hbs", scrollable: [""] },
    attributes: { template: "systems/tristat-dx/templates/actor/attributes.hbs", scrollable: [""] },
    defects: { template: "systems/tristat-dx/templates/actor/defects.hbs", scrollable: [""] },
    weapons: { template: "systems/tristat-dx/templates/actor/weapons.hbs", scrollable: [""] },
    bio: { template: "systems/tristat-dx/templates/actor/bio.hbs", scrollable: [""] }
  };

  static TABS = {
    primary: {
      tabs: [
        { id: "stats", label: "Stats" },
        { id: "skills", label: "Skills" },
        { id: "attributes", label: "Attributes" },
        { id: "defects", label: "Defects" },
        { id: "weapons", label: "Equipment" },
        { id: "bio", label: "Bio" }
      ],
      initial: "stats"
    },
    skills: {
      tabs: [
        { id: "trained", label: "Trained" },
        { id: "body", label: "Body" },
        { id: "mind", label: "Mind" },
        { id: "soulVariable", label: "Soul & Variable" },
        { id: "combat", label: "Combat" }
      ],
      initial: "trained"
    }
  };

  /* -------------------------------------------- */
  /*  Context                                     */
  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.document;
    const die = game.settings.get(SYSTEM_ID, "dieSize");
    Object.assign(context, {
      actor,
      system: actor.system,
      source: actor._source.system,
      limits: currentLimits(),
      dieLabel: DIE_SIZES[die]?.label ?? `2d${die}`,
      // Movement pace (book p. 66, Table 8-2): metres per point of Body (plus Speed) per round.
      paceChoices: paceChoices(actor._source.system.speedMeters),
      // At or below 0 Health (p. 69): what it means, shown under the header; nothing is blocked.
      healthState: healthCondition({ value: actor.system.health?.value, max: actor.system.health?.max, above: actor.system.health?.above }),
      energyState: exhaustion(actor.system.energy),
      tabs: this._prepareTabs("primary"),
      customTabChoices: TAB_LABELS,
      openParts: Object.fromEntries([...this.#openParts].map(k => [k, true])),
      // Character check: what's left to spend or fill in, for whoever can edit the character.
      audit: this.isEditable ? this.#audit(Number(die)) : null,
      fieldPill: CharacterSheet.#fieldPill(actor.system.forceFields ?? []),
      armorKindChoices: ARMOR_KINDS,
      // Second wind box: only with the wound penalty rule, while wounded or after taking one.
      showSecondWind: !!setting("woundPenalties", false) && (actor.system.wound?.tier > 0 || actor._source.system.secondWind > 0),
      armourFromAttributes: actor.system.effectBonus?.armour ?? 0,
      nextDefencePenalty: defencePenalty(actor._source.system.defencesTaken, actor.system.defences) || "no penalty",
      showCritical: !!actor.system.rules?.critical && ((actor._source.system.criticalInjuries?.untreated ?? 0) + (actor._source.system.criticalInjuries?.treated ?? 0)) > 0,
      armourSources: actor.system.breakdown?.armour ?? ""
    });
    return context;
  }

  /** @override */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    context.tab = context.tabs[partId];
    switch (partId) {
      case "stats": {
        context.stats = this.#prepareStats();
        const link = this.document.system.linkInfo;
        context.budget = link && !link.broken ? link.budget : null;
        context.budgetSkills = context.budget?.skillPoints !== null && context.budget?.skillPoints !== undefined;
        context.isNewBodyFormLink = link?.kind === "formPartialPowered";
        break;
      }
      case "skills":
        context.skillTabs = this._prepareTabs("skills");
        context.skillGroups = this.#prepareSkills(context.skillTabs);
        context.combat = this.#prepareCombat();
        context.combatTab = context.skillTabs.combat;
        context.trainedTab = context.skillTabs.trained;
        context.trained = trainedSkills(context.skillGroups, context.combat);
        context.trainedPrefix = `trained-${this.document.id ?? this.document.uuid ?? ""}`;   // radio groups unique per sheet
        break;
      case "attributes":
        context.attributes = this.#prepareAttributes();
        context.pushing = setting("pushingAttributes", false) === true;   // optional rule, p. 72
        break;
      case "defects": context.defects = this.#itemRows("defect"); break;
      case "weapons":
        context.weapons = this.#prepareWeapons();
        // Mind combat: rows made from attributes, and the contacts in progress.
        context.mindCombat = { rows: mindCombatRows(this.document), contacts: contactsOf(this.document),
          defence: this.document.system.mindCombat?.defence ?? 0, armour: this.document.system.mindCombat?.armour ?? 0 };
        context.mindCombat.show = context.mindCombat.rows.length > 0 || context.mindCombat.contacts.length > 0;
        // Homebrew weapon hit points: Armour and HP columns while the rule is on.
        context.weaponDurability = setting("weaponHitPoints", false) === true;
        context.armour = this.#itemRows("armor");
        // Gear sits under the weapons and armour: one list, in the character's groups.
        context.equipment = this.#prepareGear();
        // Homebrew currency: an amount of each unit, while the rule is on.
        { const cur = activeCurrency(); context.purse = cur ? purseRows(cur.units, this.document._source.system.currency) : null;
          // Wealth under the money: its level, or the GM's description for it (homebrew).
          const w = cur ? wealthOf(this.document.items) : null;
          context.wealthNote = w ? { name: w.name, text: wealthText(w, wealthDescriptionSetting()), title: `${w.name} level ${w.level}${w.amount ? `: ${w.amount}` : ""}` } : null; }
        break;
      case "bio": await this.#prepareBio(context); break;
    }
    return context;
  }

  #prepareStats() {
    const { system } = this.document;
    const source = this.document._source.system;
    return ["body", "mind", "soul"].map(s => ({
      key: s,
      label: STAT_LABELS[s],
      value: source.stats[s].value,
      // Talent Threshold (Table 2-4): above it needs the GM's approval.
      overTalent: Number(source.stats[s].value) > (currentLimits().talent ?? Infinity),
      mod: source.stats[s].mod,
      drained: source.stats[s].drained ?? 0,
      modTotal: (source.stats[s].mod ?? 0) - (source.stats[s].drained ?? 0),
      open: this.#openParts.has(s),
      total: system.totals[s],
      breakdown: system.breakdown?.[s] ?? ""
    }));
  }

  /** One row per skill, grouped by sheet tab, with custom skills at the end of their tab. */
  #prepareSkills(skillTabs) {
    const { system } = this.document;
    const source = this.document._source.system;
    const groups = [];
    for (const tab of SKILL_TABS) {
      const rows = Object.entries(SKILLS).filter(([, cfg]) => cfg.tab === tab).map(([key, cfg]) => ({
        key,
        label: cfg.label,
        path: `system.skills.${key}`,
        rule: cfg.averages ? `Avg ${cfg.averages.map(s => STAT_LABELS[s]).join("/")}` : RULE_LABELS[cfg.stat],
        cost: skillCost("skills", key) ?? "—",   // "—": not available in this world's skill cost genre (Table 4-3)
        unavailable: skillCost("skills", key) === null,
        noBonus: !!cfg.noBonus,
        ...source.skills[key],
        choices: cfg.choices.map(s => ({ stat: s, label: STAT_LABELS[s][0], checked: source.skills[key].choice === s })),
        spent: system.skills[key].spent,
        target: system.skills[key].target,
        adjusted: system.skills[key].adjusted ?? "",
        // Taken once per area / Attribute (Area Knowledge, Power Usage): a header with its own lines.
        ...(cfg.lines ? {
          hasLines: true,
          lineLabel: cfg.lines.label,
          lineLabelLower: cfg.lines.label.toLowerCase(),
          placeholder: cfg.lines.placeholder,
          extraCost: cfg.lines.extraCost,
          lines: (source.skills[key].lines ?? []).map((line, index) => ({
            ...line,
            index,
            path: `system.skills.${key}.lines.${index}`,
            choices: cfg.stat === "choice" ? cfg.choices.map(s => ({ stat: s, label: STAT_LABELS[s][0], checked: line.choice === s })) : [],
            cost: system.skills[key].lines?.[index]?.cost ?? "—",
            spent: system.skills[key].lines?.[index]?.spent ?? 0,
            target: system.skills[key].lines?.[index]?.target ?? 0
          }))
        } : {})
      }));
      const custom = source.customSkills
        .map((row, index) => ({ row, index }))
        .filter(({ row }) => row.tab === tab)
        .map(({ row, index }) => ({
          index,
          path: `system.customSkills.${index}`,
          ...row,
          ruleOptions: Object.fromEntries(STAT_RULES.map(r => [r, RULE_LABELS[r]])),
          isChoice: row.stat === "choice",
          choices: ["body", "mind", "soul"].map(s => ({ stat: s, label: STAT_LABELS[s][0], checked: row.choice === s })),
          spent: system.customSkills[index]?.spent ?? 0,
          target: system.customSkills[index]?.target ?? 0
        }));
      groups.push({ id: tab, label: TAB_LABELS[tab], tab: skillTabs[tab], rows, custom });
    }
    return groups;
  }

  #prepareCombat() {
    const { system } = this.document;
    const source = this.document._source.system;
    return Object.entries(COMBAT_SKILLS).map(([key, cfg]) => ({
      key,
      label: cfg.label,
      kind: cfg.kind === "attack" ? "ACV" : "DCV",
      isAttack: cfg.kind === "attack",
      path: `system.combat.${key}`,
      cost: skillCost("combat", key) ?? "—",
      unavailable: skillCost("combat", key) === null,
      ...source.combat[key],
      spent: system.combat[key].spent,
      target: system.combat[key].target,
      adjusted: system.combat[key].adjusted ?? "",
      damage: system.combat[key].damage
    }));
  }

  /** Attributes grouped by the character's attribute groups; unknown or blank group = Ungrouped. */
  #prepareAttributes() {
    const source = this.document._source.system;
    const attrs = this.document.items.filter(i => i.type === "attribute").sort((a, b) => a.sort - b.sort);
    const linkedDefects = this.document.items.filter(i => i.type === "defect" && i.system.attribute);
    const groupChoices = { "": "Ungrouped", ...Object.fromEntries(source.attributeGroups.map(g => [g.id, g.name || "(unnamed)"])) };
    // Energy: sustained attributes have an Active switch and are dimmed while off;
    // per-use ones that aren't rolled get a Use button. Activation Time gets Start activating.
    const energyOn = !!this.document.system.energy?.active;
    // In containers too: handles keyed by path.
    const handles = attributeHandles(this.document);
    const sustained = sustainedIds(handles, { energyOn, items: this.document.items });
    const activations = this.document.items.filter(i => i.type === "defect" && i.system.attribute && /^\s*activation time\b/i.test(i.system.baseName || i.name));
    // In a running combat, Up / Active are set in the round-start window; the GM can still change them here.
    const locked = !game.user?.isGM && !!game.combat?.started && !!game.combat.getCombatantsByActor?.(this.document)?.length;
    const row = item => ({
      locked,
      sustained: sustained.has(item.id) ? { active: !!item.system.energyActive, text: energyCosts(item, this.document.items).sustained.map(costText).join(" + ") } : null,
      inactive: !!item.system.switchedOff || (sustained.has(item.id) && !item.system.energyActive),
      switchedOff: !!item.system.switchedOff,
      isHealing: isHealing(item.name, item.system),
      canTransfer: isTransfer({ system: item.system }),
      canLink: isLink({ system: item.system }),
      insubstantial: hasFeature(item.system, "insubstantial") ? { on: !!item.system.insubstantialOn } : null,
      canMimic: isMimic({ system: item.system }), canNullify: isNullify({ system: item.system }), canSensoryBlock: isSensoryBlock({ system: item.system }),
      // A buff received: where it's from and how long it lasts.
      buff: item.system.nesting === "buff" ? CharacterSheet.#buffRow(item) : null,
      // Own a Big Mecha: its vehicle, or a button to make it.
      mecha: isMecha(item.system) ? { vehicle: (() => { try { return globalThis.fromUuidSync?.(item.flags?.["tristat-dx"]?.vehicleActor)?.name ?? ""; } catch { return ""; } })() } : null,
      // Gadgets: the character's gadgets used against allowed, on every version.
      gadgets: hasFeature(item.system, "gadgets") && this.document.system.gadgets ? (g => ({ text: `Major ${g.major.used}/${g.major.max} · Minor ${g.minor.used}/${g.minor.max}`,
        title: `${g.text}. Counted from equipment with the Gadget effect.`, over: g.over }))(this.document.system.gadgets) : null,
      maxLevel: item.system.maxLevel ?? null,
      overDice: overDiceLevel(item.system, Number(game.settings.get(SYSTEM_ID, "dieSize"))),
      useCost: !isHealing(item.name, item.system) && energyOn && !(item.system.attack?.enabled) && item.system.builder !== "specialAttack" && !sustained.has(item.id)
        ? energyCosts(item, this.document.items).perUse.reduce((t, c) => t + c.amount, 0) : 0,
      // Restrictions (Health cost, a check, a duration...) also give it a Use button.
      restricted: !isHealing(item.name, item.system) && !(item.system.attack?.enabled) && item.system.builder !== "specialAttack" && !sustained.has(item.id)
        && !isForceField(item.name, item.system) && (hasRestrictions(item) || defectsLinkedTo(this.document.items, item.id, "unreliablePower").length > 0),
      // Permanent: once on, its switch stays on (locked while on).
      permanent: isPermanent(this.document.items, item.id),
      activation: activations.some(d => d.system.attribute === item.id),
      id: item.id,
      name: item.name,
      img: item.img,
      level: item._source.system.level,
      pushed: item._source.system.pushed ?? 0,
      total: item.system.total,
      pmvs: PMV_KEYS.filter(k => item.system.pmvs[k] > 0).map(k => k[0].toUpperCase()).join(""),
      // Flaws: reductions, restrictions, and defects linked to this attribute (Burns Energy 3 BP, ...).
      flaws: [item.system.reductions.summary, item.system.restrictions.summary,
        ...linkedDefects.filter(d => d.system.attribute === item.id).map(d => `${d.name} (${d.system.points} BP)`)].filter(Boolean).join("; "),
      // Force Field: up / down and levels left (book p. 19).
      forceField: isForceField(item.name, item.system) ? {
        // With any raised levels (Power Flux / Damage Conversion) folded in.
        ...forceFieldState(handles.find(h => h.id === item.id)?.system.level ?? item.system.level, item.system.forceField, item.system.options),
        switchedOn: !!item.system.forceField?.up,
        // Small tags for the options that change how it's used.
        tags: [["shieldOnly", "Shield Only"], ["static", "Static"], ["bothDirections", "Both Directions"], ["fieldPenetrating", "Field-Penetrating"]]
          .filter(([k]) => (item.system.options ?? []).some(o => o.key === k && o.level > 0 && (o.group === "ffAbility" || o.group === "ffDisability"))).map(([, l]) => l),
        // Regenerating (p. 19): a non-combat action regains a level while up.
        regenerate: !!item.system.forceField?.up && (Number(item._source.system.forceField?.lost) || 0) > 0
          && (item.system.options ?? []).some(o => o.group === "ffAbility" && o.key === "regenerating" && o.level > 0),
        lostInput: item._source.system.forceField?.lost ?? 0,
        open: this.#openParts.has(`ff-${item.id}`)
      } : null,
      // Raised by Power Flux / Damage Conversion (8d); and the pool on the flux / conversion itself.
      boost: this.document.system.boosts?.[item.id]?.levels ?? 0,
      boostText: (this.document.system.boosts?.[item.id]?.sources ?? []).join("; "),
      boostPool: (hasBoosts(item.system) || item.system.nesting === "dynamicPowers") && item.system.pool ? `${item.system.pool.spent} / ${item.system.pool.granted}${item.system.nesting === "dynamicPowers" ? " levels" : ""}` : "",
      boostPoolOver: (hasBoosts(item.system) || item.system.nesting === "dynamicPowers") && ((item.system.pool?.remaining ?? 0) < 0 || (item.system.pool?.tooHigh?.length ?? 0) > 0 || (item.system.pool?.pmvOver?.length ?? 0) > 0),
      // Grow / Mass Increase: the level in use, set during play.
      inUse: item.system.nesting === "grantsScaled" ? CharacterSheet.#inUseRow(item, this.document.items) : null,
      uses: item._source.system.uses?.value ?? 0,
      usesMax: usesOf(handles.find(h => h.id === item.id) ?? item).max,   // a raised Divine Relationship has more
      usesTitle: CharacterSheet.#usesTitle(this.document, item.id),
      group: item.system.group,
      canAttack: !!item.system.attack?.enabled && item.system.builder !== "specialAttack",
      // Containers: their contents at every layer, indented under them.
      // Unknown Superhuman Power: the player puts the points in and sees only what's revealed;
      // the GM sees everything, with a Revealed box on each attribute inside.
      unknown: item.system.nesting === "unknownPower" ? CharacterSheet.#unknownRow(item) : null,
      nested: CharacterSheet.#nestedRows(item.system.nested, item.id, 1, !item.system.contentsApply, this.document.system.boosts ?? {},
        { hideUnrevealed: !game.user?.isGM, revealable: !!game.user?.isGM && item.system.nesting === "unknownPower" && !item.system.unknownRevealed })
        .map(r => {
          const canAttack = !!entryAtPath(item._source.system, r.path.split("/").slice(1).join("/"))?.system?.attack?.enabled;
          // Per-use Energy inside a container: a Use button, as on the character's own attributes.
          const at = energyOn && !canAttack ? attributeAt(this.document.items, r.path) : null;
          const useCost = at && at.system?.builder !== "specialAttack" ? energyCosts(at, this.document.items).perUse.reduce((t, c) => t + c.amount, 0) : 0;
          const own = !canAttack ? attributeAt(this.document.items, r.path) : null;
          const restricted = !!own && own.system?.builder !== "specialAttack" && hasRestrictions(own);
          const isHeal = !!own && isHealing(own.name, own.system);
          // Unrevealed (Unknown Superhuman Power): it does nothing, so no Use, Heal or attack buttons (no chat cards).
          const canRemove = item.system.nesting !== "unknownPower" || !!game.user?.isGM;
          if (r.unrevealed) return { ...r, canAttack: false, useCost: 0, restricted: false, isHealing: false, canRemove };
          // Working as on the character: uses, a Force Field's Up, an Energy attribute's Active.
          const h = handles.find(x => x.id === r.path);
          const uses = h ? usesOf(h) : { value: 0, max: 0 };
          const ff = h && isForceField(h.name, h.system) ? forceFieldState(h.system.level, h.system.forceField, h.system.options) : null;
          const sus = sustained.has(r.path) ? { active: !!h?.system?.energyActive, text: energyCosts(h, this.document.items).sustained.map(costText).join(" + ") } : null;
          return { ...r, canAttack, useCost: isHeal || sus ? 0 : useCost, restricted: restricted && !isHeal && !sus && !ff, isHealing: isHeal,
            canTransfer: !!h && isTransfer(h), canLink: !!h && isLink(h), canMimic: !!h && isMimic(h), canNullify: !!h && isNullify(h), canSensoryBlock: !!h && isSensoryBlock(h), insubstantial: h && hasFeature(h.system, "insubstantial") ? { on: !!h.system.insubstantialOn } : null, rowNote: h ? teleportNote(h.system, this.document.system) : "",
            uses: uses.value, usesMax: uses.max, usesTitle: CharacterSheet.#usesTitle(this.document, r.path), locked,
            forceField: ff ? { current: ff.current, max: ff.max, switchedOn: !!h.system.forceField?.up } : null,
            sustained: sus, inactive: r.inactive || (sus && !sus.active), canRemove };
        }),
      pool: !item.system.pool ? "" : item.system.nesting === "unknownPower" && !game.user?.isGM && !item.system.unknownRevealed
        ? `${item.system.pool.revealedSpent} revealed of ${item.system.pool.granted}` : `${item.system.pool.spent} / ${item.system.pool.granted}`,
      poolOver: (item.system.pool?.remaining ?? 0) < 0 && (game.user?.isGM || item.system.nesting !== "unknownPower" || !!item.system.unknownRevealed),
      // Full-powered Alternate Form: a Transformed switch; its contents only count while on.
      isSwitchForm: item.system.nesting === "formFullPowered",
      transformed: !!item.system.transformed,
      contentsInactive: item.system.nesting === "formFullPowered" && !item.system.transformed,
      rowNote: teleportNote(item.system, this.document.system),
      ...CharacterSheet.#linkedRow(item._source.system)
    });
    const known = new Set(source.attributeGroups.map(g => g.id));
    const groups = source.attributeGroups.map((g, index) => ({
      ...g,
      index,
      path: `system.attributeGroups.${index}`,
      items: attrs.filter(a => a.system.group === g.id).map(row),
      total: attrs.filter(a => a.system.group === g.id).reduce((t, a) => t + (a.system.total ?? 0), 0)
    }));
    const ungrouped = { id: "", name: "Ungrouped", isGroup: false, items: attrs.filter(a => !known.has(a.system.group)).map(row) };
    return { sections: [...groups.map(g => ({ ...g, isGroup: true })), ungrouped], groupChoices };
  }

  #prepareGear() {
    const source = this.document._source.system;
    const gear = this.document.items.filter(i => i.type === "gear").sort((a, b) => a.sort - b.sort);
    const groupChoices = { "": "Ungrouped", ...Object.fromEntries(source.gearGroups.map(g => [g.id, g.name || "(unnamed)"])) };
    const row = item => ({ id: item.id, name: item.name, img: item.img, cost: item._source.system.cost, group: item.system.group,
      hp: item._source.system.hp ?? { value: 0, max: 0 }, hpOpen: this.#openParts.has(`hp-${item.id}`), repair: needsRepair(item),
      // A vehicle item: a link to its vehicle, or a button to make it (vehicle-link.mjs).
      isVehicle: isVehicleEntry(item), vehicle: linkedVehicle(item)?.name ?? "",
      // Usable on someone: a Use button, with how many are left.
      usable: isUsable(item), consumable: !!item.system.consumable, quantity: Number(item.system.quantity) || 0 });
    const known = new Set(source.gearGroups.map(g => g.id));
    const groups = source.gearGroups.map((g, index) => ({
      ...g,
      index,
      path: `system.gearGroups.${index}`,
      items: gear.filter(i => i.system.group === g.id).map(row)
    }));
    const ungrouped = { id: "", name: "Ungrouped", isGroup: false, items: gear.filter(i => !known.has(i.system.group)).map(row) };
    return { sections: [...groups.map(g => ({ ...g, isGroup: true })), ungrouped], groupChoices };
  }

  /** Weapon rows: chosen skill, the attack check it rolls against, and ACV + damage. */
  #prepareWeapons() {
    const actor = this.document;
    const skillChoices = weaponSkillChoices(actor);
    return actor.items.filter(i => i.type === "weapon").sort((a, b) => a.sort - b.sort).map(item => {
      const skill = resolveWeaponSkill(actor, item.system.skill);
      // No Damage (p. 36): no ACV or bonuses; the value only rates the effects.
      const effectOnly = (item.system.options ?? []).some(o => o.group === "saDisability" && o.key === "noDamage");
      const bonuses = effectOnly ? [] : weaponBonuses(item.system, { muscleDamage: actor.system.muscleDamage, massiveDamage: actor.system.massiveDamage, raised: specialAttackBoost(actor, item) });
      const attack = weaponAttack({ skillTarget: skill?.target ?? 0, acv: effectOnly ? 0 : actor.system.acv, weapon: item.system, bonuses });
      // Attached gadgets (a laser sight): counted in the Total, which the Attack window can switch off per attack.
      const att = attachedAttack(item.system);
      const attDamage = attachedBonuses(item.system, "itemDamage");
      const counted = new Set(item.system.massiveDamage ?? []);
      return {
        id: item.id,
        name: item.name,
        img: item.img,
        skill: item._source.system.skill,
        skillChoices,
        hasSkill: !!skill,
        target: attack.target + att.mod,
        targetNote: att.parts.length ? `Includes ${att.parts.join(", ")} (attached; untick in the Attack window when it can't be used)` : "",
        damageNote: attDamage.length && !effectOnly ? `Plus ${attDamage.map(b => `${b.label} ${b.amount > 0 ? "+" : ""}${b.amount}`).join(", ")} (attached)` : "",
        damage: item._source.system.damage,
        // Made from a Special Attack: follows it, with any raise shown, not stored.
        linked: (() => { const l = linkedAttack(actor, item); if (!l) return null;
          const base = Number(item._source.system.damage) || 0;
          return { total: base + l.raisedDamage, text: l.raisedLevels ? `${base} + ${l.raisedDamage} raised (${l.raisedLevels} level${l.raisedLevels === 1 ? "" : "s"})` : "", name: l.name }; })(),
        // A box per Massive Damage attribute: whether this weapon counts it.
        massiveDamage: (actor.system.massiveDamage ?? []).map(md => ({ ...md, counted: counted.has(md.id) })),
        armor: item._source.system.armor,
        hp: item._source.system.hp,
        hpOpen: this.#openParts.has(`hp-${item.id}`), repair: needsRepair(item),
        shots: item._source.system.shots,
        shotsMax: item.system.shotsMax,
        options: weaponOptionList(item).map(o => `${o.label}${o.level !== null ? ` ${o.level}` : ""}`).join(", ")
      };
    });
  }

  #itemRows(type) {
    return this.document.items.filter(i => i.type === type).sort((a, b) => a.sort - b.sort).map(item => ({
      id: item.id, name: item.name, img: item.img, ...item._source.system, derived: item.system,
      hpOpen: this.#openParts.has(`hp-${item.id}`), repair: needsRepair(item),
      // Vulnerability (p. 57): its exposed switch on the row.
      vulnerability: type === "defect" && hasFeature(item.system, "vulnerability") ? { on: !!item.system.exposed,
        text: Number(item.system.points) >= 3 ? "no attributes work" : `attribute levels drop by ${Number(item.system.points) >= 2 ? "half" : "a quarter"}, rounded up` } : null,
      // Bane (p. 51): its exposed switch; damage at the start of each turn while on.
      bane: type === "defect" && hasFeature(item.system, "bane") ? { on: !!item.system.exposed, text: baneText(item.system) } : null,
      // Confined Movement (p. 51): the area it keeps the character in.
      confined: type === "defect" && hasFeature(item.system, "confinedMovement") ? `Can't leave a ${confinedRadius(item.system.points)} radius` : "",
      // Phobia, Blind Fury...: the GM's trigger.
      triggered: type === "defect" && hasFeature(item.system, "triggered") && !!game.user?.isGM,
      // Backlash (p. 51): the GM can set it off by hand.
      backlash: type === "defect" && hasFeature(item.system, "backlash") && !!game.user?.isGM
    }));
  }

  async #prepareBio(context) {
    const TextEditor = foundry.applications.ux.TextEditor.implementation;
    const opts = { secrets: this.document.isOwner, relativeTo: this.document };
    const fields = this.document.system.schema.fields;
    context.bioField = fields.biography;
    context.notesField = fields.notes;
    context.enrichedBiography = await TextEditor.enrichHTML(this.document.system.biography, opts);
    context.enrichedNotes = await TextEditor.enrichHTML(this.document.system.notes, opts);
  }

  /* -------------------------------------------- */
  /*  Form handling                               */
  /* -------------------------------------------- */

  /**
   * The form sends array rows as { "0": {...}, "2": {...} }. Merge them into the stored
   * arrays so a partial edit never drops or reshapes the other rows.
   * @override
   */
  _processFormData(event, form, formData) {
    const data = super._processFormData(event, form, formData);
    // A stat radio group with nothing picked yet submits no value; leave the stored blank alone.
    const rows = [...Object.values(data.system?.skills ?? {}), ...Object.values(data.system?.customSkills ?? {})];
    for (const row of rows) if (row && typeof row === "object" && "choice" in row && row.choice == null) delete row.choice;
    // Skill lines (Area Knowledge, Power Usage) arrive as { 0: {...} }; merge into their arrays.
    const linePaths = Object.entries(SKILLS).filter(([, cfg]) => cfg.lines).map(([key]) => `system.skills.${key}.lines`);
    for (const path of [...ARRAY_PATHS, ...linePaths]) {
      const patch = foundry.utils.getProperty(data, path);
      if (!patch || Array.isArray(patch)) continue;
      const rows = foundry.utils.deepClone(foundry.utils.getProperty(this.document._source, path) ?? []);
      for (const [i, values] of Object.entries(patch)) {
        if (rows[i]) rows[i] = foundry.utils.mergeObject(rows[i], values, { inplace: false });
      }
      foundry.utils.setProperty(data, path, rows);
    }
    return data;
  }

  /**
   * Special Attack Options belong on weapons, not on the character.
   * @override
   */
  async _onDropItem(event, item, ...rest) {
    // Its own item dragged (to copy it to the Items sidebar) and let go on the sheet: nothing to do here.
    if (item?.parent === this.document) return null;
    if (item?.type === "attackOption") {
      ui.notifications.warn(`${item.name} is a weapon ability or disability. Open a weapon and drop it on its Options tab.`);
      return null;
    }
    // A linked character (Servant, form, lackeys) can't take attributes its owner's attribute bans.
    const link = this.document.system.linkInfo;
    if (item?.type === "attribute" && link && !link.broken && isBanned(link.banned, item)) {
      ui.notifications.warn(`${item.name} is banned for ${link.attributeName}.`);
      return null;
    }
    // Let go on a container's row (an Item of Power, Alternate Form, mecha…): it goes inside.
    const into = this.#dropContainer(event);
    if (into && item) return this.#addToContainer(into, item);
    const place = this.#dropPlace(event, item?.type);
    const result = await super._onDropItem(event, item, ...rest);
    if (place) {
      for (const made of [result].flat().filter(d => d?.id && d.parent === this.document)) {
        const rows = this.document.items.filter(i => i.type === made.type).map(i => ({ id: i.id, group: i.system.group ?? "", sort: Number(i.sort) || 0 }));
        const updates = reorderAttributes(rows, made.id, place);
        if (updates.length) await this.document.updateEmbeddedDocuments("Item", updates);
      }
    }
    return result;
  }

  /** The container row an item was let go on, as {root, subPath}, or null. */
  #dropContainer(event) {
    const target = typeof event?.target?.closest === "function" ? event.target : null;
    const row = target?.closest('.tab[data-tab="attributes"] tr[data-item-id]:not(.parts-row)');
    const root = row ? this.document.items.get(row.dataset.itemId) : null;
    if (!root || root.type !== "attribute") return null;
    const subPath = (row.dataset.nestedPath ?? "").split("/").slice(1).join("/");
    const system = subPath ? entryAtPath(root._source.system, subPath)?.system : root._source.system;
    return isContainer(system) ? { root, subPath } : null;
  }

  /** Put a dropped attribute inside a container at any layer, with the same limits as its Contents tab. */
  async #addToContainer({ root, subPath }, item) {
    const nesting = subPath ? entryAtPath(root._source.system, subPath)?.system?.nesting : root._source.system.nesting;
    if (nesting === "unknownPower" && !game.user?.isGM) return ui.notifications.warn("The GM picks what goes into an Unknown Superhuman Power.");
    const result = addToContentsAt({ name: root.name, uuid: root.uuid, system: root._source.system }, subPath, { ...item.toObject(), uuid: item.uuid }, () => foundry.utils.randomID());
    if (result.warn) return ui.notifications.warn(result.warn);
    await root.update({ "system.contents": result.contents });
    syncNestedPath(root, subPath);
    return null;
  }

  /** Remove an attribute from the container it's in (any layer), after asking. */
  static async #onRemoveNested(event, target) {
    const [rootId, ...ids] = target.closest("[data-nested-path]").dataset.nestedPath.split("/");
    const root = this.document.items.get(rootId);
    if (!root) return;
    const subPath = ids.join("/");
    const entry = entryAtPath(root._source.system, subPath);
    const parent = ids.length > 1 ? entryAtPath(root._source.system, ids.slice(0, -1).join("/"))?.name : root.name;
    if (!entry) return;
    const ok = await DialogV2.confirm({ window: { title: `Delete ${entry.name}` },
      content: `<p>Remove <strong>${esc(entry.name)}</strong> from ${esc(parent)}?</p>` });
    if (!ok) return;
    const contents = removeFromContentsAt(root._source.system, subPath);
    if (!contents) return;
    syncNestedPath(root, subPath, { removed: true });
    await root.update({ "system.contents": contents });
    if (ids.length > 1) syncNestedPath(root, ids.slice(0, -1).join("/"));
  }

  /**
   * Where a new attribute or gear item let go on its tab goes: before or after the row it landed on, or last in the
   * group panel it landed in. Null when it didn't land in a group panel of its own kind.
   */
  #dropPlace(event, type) {
    const tabId = { attribute: "attributes", gear: "weapons" }[type];
    const target = typeof event?.target?.closest === "function" ? event.target : null;   // not instanceof: detached windows have their own Element
    const panel = tabId ? target?.closest(`.tab[data-tab="${tabId}"] .panel.group[data-group-id]`) : null;
    if (!panel) return null;
    const groups = this.document._source.system[type === "gear" ? "gearGroups" : "attributeGroups"] ?? [];
    const group = groups.some(g => g.id === panel.dataset.groupId) ? panel.dataset.groupId : "";
    const row = target.closest("tr[data-item-id]:not(.parts-row):not(.nested)");
    if (row && panel.contains(row) && this.document.items.has(row.dataset.itemId)) {
      const box = row.getBoundingClientRect();
      return { targetId: row.dataset.itemId, after: event.clientY > box.top + box.height / 2 };
    }
    return { group };
  }

  /** Inputs marked data-item-field edit the embedded item on that row, not the character. */
  async _onRender(context, options) {
    await super._onRender(context, options);
    clampNumberInputs(this.element);
    bindAttributeReorder(this);
    bindItemDrag(this);
    for (const input of this.element.querySelectorAll("[data-item-field]")) {
      input.addEventListener("change", event => {
        event.stopPropagation();   // keep the character's own form from submitting
        const value = input.type === "checkbox" ? input.checked
          : input.type === "number" ? Number(input.value) : input.value;
        // An attribute inside a container: written into its container.
        const path = input.closest("[data-nested-path]")?.dataset.nestedPath;
        if (path) return updateAttributes(this.document, [{ _id: path, [input.dataset.itemField]: value }]);
        const item = this.document.items.get(input.closest("[data-item-id]")?.dataset.itemId);
        if (!item) return;
        item.update({ [input.dataset.itemField]: value });
      });
    }
    // A second copy of a character field (the Trained tab's Stat pick): outside the sheet's form (form= an id no form has
    // attribute), so it can't clash with the original input; it updates the character directly.
    for (const input of this.element.querySelectorAll("[data-actor-field]")) {
      input.addEventListener("change", event => {
        event.stopPropagation();
        const value = input.type === "checkbox" ? input.checked : input.type === "number" ? Number(input.value) || 0 : input.value;
        const changes = actorFieldUpdate(this.document._source, input.dataset.actorField, value);
        if (changes) this.document.update(changes);
      });
    }
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  /**
   * Force Fields in the header: "60 ▲" when up, "2/3 ▼" when down; with layers,
   * outer to inner ("40 / 20 ▲"). Shield Only fields aren't layers and aren't shown here.
   */
  static #fieldPill(fields) {
    const layers = fields.filter(f => !f.shieldOnly && f.max > 0);
    if (!layers.length) return null;
    const up = layers.filter(f => f.up);
    const text = up.length ? `${up.map(f => f.stops).join(" / ")} ▲` : layers.map(f => `${f.current}/${f.max}`).join(" / ") + " ▼";
    const title = layers.map((f, i) => `${i + 1}. ${f.name}: ${f.up ? `up, stops ${f.stops}` : `down, ${f.current}/${f.max} levels`}`).join("\n");
    return { label: layers.length > 1 ? "Fields" : "Field", text, title: `${layers.length > 1 ? "Outer to inner:\n" : ""}${title}` };
  }

  /**
   * Regenerating Force Field (p. 19): one non-combat action regains a level while it's up. In combat, once
   * per action (1 + Extra Attacks a round); the count starts again each round.
   */
  static async #onRegenerateField(event, target) {
    const actor = this.document;
    const item = actor.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    const lost = Number(item?._source.system.forceField?.lost) || 0;
    if (!item || lost <= 0) return;
    const combat = game.combat?.started && game.combat.getCombatantsByActor?.(actor)?.length ? game.combat : null;
    if (combat) {
      const used = actor.getFlag("tristat-dx", "regenerated");
      const count = used?.round === combat.round && used?.combat === combat.id ? used.count : 0;
      const per = Math.max(1, Number(actor.system.attacks) || 1);
      if (count >= per) return ui.notifications.warn(`${actor.name} has used all ${per} action${per === 1 ? "" : "s"} this round.`);
      await actor.setFlag("tristat-dx", "regenerated", { combat: combat.id, round: combat.round, count: count + 1 });
    }
    await item.update({ "system.forceField.lost": lost - 1 });
    await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
      content: `<div class="tristat chat-card"><p class="card-note">${actor.name} regenerates ${item.name} (a non-combat action): ${item.system.level - lost + 1} of ${item.system.level} levels.</p></div>` });
  }

  /** The hammer: repair it yourself, or present it for repair (p. 71). */
  static #onRepairItem(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (item) return openRepair(item);
  }

  /** Mind combat attack from its row. */
  static #onMindAttack(event, target) {
    return mindAttack(this.document, target.closest("[data-item-id]")?.dataset.itemId);
  }

  /** Withdraw / Break contact; anyone not in that mind combat is told so. */
  static #onMindContact(event, target) {
    const id = Number(target.dataset.contact) || 0;
    if (!contactsOf(this.document).some(c => c.id === id)) return ui.notifications.warn(NOT_IN_CONTACT);
    return target.dataset.action === "mindWithdraw" ? withdraw(this.document, id) : breakContact(this.document, id);
  }

  /** Take a mind combat row off the Equipment tab (the attribute stays). */
  static async #onRemoveMindCombat(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (item) await item.unsetFlag("tristat-dx", "mindCombat");
  }

  /** Use: pay an attribute's per-use Energy, with a chat line. */
  static async #onUseAttribute(event, target) {
    const row = target.closest("[data-item-id]");
    const key = row?.dataset.nestedPath ?? row?.dataset.itemId;
    const item = key ? attributeAt(this.document.items, key) : null;
    if (!item) return;
    const line = await payEnergy(this.document, useCosts(this.document, { attribute: item }));
    if (line === null) return;
    const lines = [...(line ? [line] : []), ...await useRestrictions(this.document, item)];
    await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor: this.document }),
      content: `<div class="tristat chat-card"><p class="card-note">${this.document.name} uses ${item.name}${lines.length ? `: ${lines.join(" ")}` : "."}</p></div>` });
  }

  /** Healing (p. 21): the Heal window for this attribute. */
  /** A buff row's tag: from where, how long, and whether a stronger copy counts instead. */
  static #buffRow(item) {
    const b = item.flags?.["tristat-dx"]?.buff ?? {};
    const left = b.duration?.kind === "rounds" ? (b.roundsLeft ?? b.duration.rounds) : null;
    return { text: `${b.source ? `from ${b.source}, ` : ""}${durationText(b.duration ?? {}, left)}`,
      weaker: item.system.buffActive === false };
  }

  /** Transfer (p. 40): the window to pick what to give, then the Soul check card. */
  static async #onTransferWith(event, target) {
    const row = target.closest("[data-item-id]");
    const key = row?.dataset.nestedPath ?? row?.dataset.itemId;
    if (key) return openTransfer(this.document, key);
  }

  /** Phobia, Blind Fury, Easily Distracted, Involuntary Change, Recurring Nightmares: the GM's trigger. */
  static async #onTriggerDefect(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (item) return (await import("../trigger.mjs")).openTrigger(this.document, item);
  }

  /** Backlash (p. 51): the GM sets it off by hand; the card offers its effects. */
  static async #onSetOffBacklash(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (item) return (await import("../linked-defects.mjs")).offerBacklash(this.document, item);
  }

  /** Vulnerability (p. 57) and Bane (p. 51): exposed to it now, or not. */
  static async #onToggleExposed(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (item) return item.update({ "system.exposed": !item.system.exposed });
  }

  /** Insubstantial (p. 24): switch it on or off. */
  /** Grow / Mass Increase's level in use; Maximum Force (p. 53) marks a level at or below its BP. */
  static #inUseRow(item, items) {
    const value = item._source.system.inUse ?? 0, floor = maximumForceFloor(items, item.id);
    return { value, max: item.system.level ?? 0, floor, low: floor > 0 && value > 0 && value < floor };
  }

  static async #onToggleInsubstantial(event, target) {
    const row = target.closest("[data-item-id]");
    const key = row?.dataset.nestedPath ?? row?.dataset.itemId;
    const h = key ? attributeHandles(this.document).find(x => x.id === key) : null;
    if (h?.system?.insubstantialOn && isPermanent(this.document.items, key)) return ui.notifications.info(`${h.name} is Permanent: it stays on.`);
    if (h) return updateAttributes(this.document, [{ _id: key, "system.insubstantialOn": !h.system.insubstantialOn }]);
  }

  /** Switch an attribute off by hand (or back on): still bought, but it and its contents count for nothing. */
  static async #onToggleSwitchedOff(event, target) {
    const row = target.closest("[data-item-id]");
    const key = row?.dataset.nestedPath ?? row?.dataset.itemId;
    const h = key ? attributeHandles(this.document, { all: true }).find(x => x.id === key) : null;
    if (h) return updateAttributes(this.document, [{ _id: key, "system.switchedOff": !h.baseSystem?.switchedOff }]);
  }

  /** Shared costs: link with the targeted character (willing, or an opposed check). */
  static async #onLinkWith(event, target) {
    const row = target.closest("[data-item-id]");
    const key = row?.dataset.nestedPath ?? row?.dataset.itemId;
    if (key) return openLink(this.document, key);
  }

  /** Mimic Powers (p. 26): the window to pick what to copy from the target, then the Mind check card. */
  static async #onMimicWith(event, target) {
    const row = target.closest("[data-item-id]");
    const key = row?.dataset.nestedPath ?? row?.dataset.itemId;
    if (key) return openMimic(this.document, key);
  }

  /** Nullify (p. 27): the window to pick the target's attributes, then the Soul check card. */
  static async #onNullifyWith(event, target) {
    const row = target.closest("[data-item-id]");
    const key = row?.dataset.nestedPath ?? row?.dataset.itemId;
    if (key) return openNullify(this.document, key);
  }

  /** Sensory Block (p. 30): block its senses on the targeted tokens. */
  static async #onSensoryBlockWith(event, target) {
    const row = target.closest("[data-item-id]");
    const key = row?.dataset.nestedPath ?? row?.dataset.itemId;
    if (key) return useSensoryBlock(this.document, key);
  }

  /** Own a Big Mecha: open its vehicle, or ask for it to be made. */
  static async #onOpenMecha(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (item) return openMecha(item);
  }

  /** Use a usable item on the target (or yourself). */
  static async #onUseGear(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    if (item) return useItem(this.document, item);
  }

  static async #onHealWith(event, target) {
    const row = target.closest("[data-item-id]");
    const key = row?.dataset.nestedPath ?? row?.dataset.itemId;
    const item = key ? attributeAt(this.document.items, key) : null;
    if (item) return openHealing(this.document, item);
  }

  /** Start activating an attribute with Activation Time (p. 50): a countdown on the character. */
  static async #onStartActivating(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]")?.dataset.itemId);
    const defect = this.document.items.find(i => i.type === "defect" && i.system.attribute === item?.id && /^\s*activation time\b/i.test(i.system.baseName || i.name));
    if (!item || !defect) return;
    const t = activationPreparation(defect.system.points, game.settings.get("tristat-dx", "secondsPerRound"));
    await startPreparing(this.document, { name: item.name, kind: "activation", count: t.count, long: t.long, ref: { attributeId: item.id } });
  }

  static async #onAddCustomSkill(event, target) {
    const rows = foundry.utils.deepClone(this.document._source.system.customSkills);
    rows.push({ id: foundry.utils.randomID(), name: "New skill", tab: target.dataset.tab ?? "soulVariable" });
    await this.document.update({ "system.customSkills": rows });
  }

  static async #onAddSkillLine(event, target) {
    const key = target.dataset.key;
    const lines = foundry.utils.deepClone(this.document._source.system.skills[key].lines ?? []);
    lines.push({ id: foundry.utils.randomID(), name: "" });
    await this.document.update({ [`system.skills.${key}.lines`]: lines });
  }

  static async #onDeleteSkillLine(event, target) {
    const row = target.closest("[data-key][data-index]");
    const key = row.dataset.key;
    const lines = foundry.utils.deepClone(this.document._source.system.skills[key].lines ?? []);
    lines.splice(Number(row.dataset.index), 1);
    await this.document.update({ [`system.skills.${key}.lines`]: lines });
  }

  /** Skill dice open the skill roll window (difficulty and other modifiers; shows what it rolls against). */
  static #onRollSkillLine(event, target) { return new SkillRollWindow(this.document, { kind: "line", key: target.dataset.key, id: target.dataset.id }).render(true); }

  static async #onDeleteCustomSkill(event, target) {
    const index = Number(target.closest("[data-index]").dataset.index);
    const rows = foundry.utils.deepClone(this.document._source.system.customSkills);
    const name = rows[index]?.name || "this skill";
    if (!(await DialogV2.confirm({ window: { title: "Delete custom skill" }, content: `<p>Delete ${Handlebars.escapeExpression(name)}?</p>` }))) return;
    rows.splice(index, 1);
    await this.document.update({ "system.customSkills": rows });
  }

  /** data-kind = "attribute" or "gear". */
  static async #onAddGroup(event, target) {
    const path = `system.${target.dataset.kind}Groups`;
    const rows = foundry.utils.deepClone(foundry.utils.getProperty(this.document._source, path));
    rows.push({ name: "New group" });
    await this.document.update({ [path]: rows });
  }

  /** Deleting a group leaves its items ungrouped; nothing else is deleted. */
  static async #onDeleteGroup(event, target) {
    const path = `system.${target.dataset.kind}Groups`;
    const id = target.closest("[data-group-id]").dataset.groupId;
    const rows = foundry.utils.getProperty(this.document._source, path);
    const group = rows.find(g => g.id === id);
    const ok = await DialogV2.confirm({
      window: { title: "Delete group" },
      content: `<p>Delete the group ${Handlebars.escapeExpression(group?.name || "")}? Its items stay on the character, ungrouped.</p>`
    });
    if (!ok) return;
    await this.document.update({ [path]: rows.filter(g => g.id !== id) });
    const orphans = this.document.items.filter(i => i.system.group === id).map(i => ({ _id: i.id, "system.group": "" }));
    if (orphans.length) await this.document.updateEmbeddedDocuments("Item", orphans);
  }

  /** data-type = item type; data-group = group id to put it in (optional). */
  static async #onCreateItem(event, target) {
    const { type, group } = target.dataset;
    const names = { attribute: "New attribute", defect: "New defect", weapon: "New weapon", gear: "New gear", armor: "New armour" };
    const data = { name: names[type] ?? "New item", type, system: {} };
    if (group) data.system.group = group;
    const [item] = await this.document.createEmbeddedDocuments("Item", [data]);
    item?.sheet.render(true);
  }

  /** A vehicle item's line: open its vehicle, or ask for it to be made. */
  static #onOpenVehicle(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]").dataset.itemId);
    const vehicle = linkedVehicle(item);
    // Handed over and not shared yet (no GM was on): ask for it.
    if (vehicle && (game.user?.isGM || vehicle.testUserPermission?.(game.user, "OBSERVER") !== false)) return vehicle.sheet.render(true);
    if (item) requestVehicle(item);
  }

  /** Label the character's gear as Gadgets: from a Gadgets attribute's row. */
  static async #onOpenGadgets() {
    const { openGadgets } = await import("../apps/gadgets.mjs");
    openGadgets(this.document);
  }

  /** Ground, air (Flight), water (Water Speed): moves to the next way the character has. */
  static async #onToggleMovement() {
    const next = this.document.system.moving?.next;
    if (next) await this.document.update({ "system.movement": next });
  }

  static #onEditItem(event, target) {
    this.document.items.get(target.closest("[data-item-id]").dataset.itemId)?.sheet.render(true);
  }

  /** Show or hide the fields that add up to a total (a stat's mod, Armour). No re-render. */
  static #onToggleParts(event, target) {
    const key = target.dataset.parts;
    if (this.#openParts.has(key)) this.#openParts.delete(key); else this.#openParts.add(key);
    for (const el of this.element.querySelectorAll(`.parts-row[data-parts="${key}"], .parts[data-parts="${key}"]`)) {
      el.classList.toggle("open", this.#openParts.has(key));
    }
    // Under "viewed", opening the character check stops unspent points counting until they change.
    if (key === "audit" && this.#openParts.has(key) && setting("pointsAlert", "toggle") === "viewed") {
      const changes = viewedDismissals(this.#auditLines ?? [], this.#auditDismissed());
      if (changes) this.#saveAuditDismissed(changes);
    }
  }

  /** The character check for this viewer: lines, how many count toward the icon. */
  #audit(die) {
    const lines = characterAudit(this.document, { die, isGM: !!game.user?.isGM,
      vehicleExists: uuid => { try { return !!globalThis.fromUuidSync?.(uuid); } catch { return false; } } });
    this.#auditLines = lines;
    const { lines: shown, count } = auditAlerts(lines, setting("pointsAlert", "toggle"), this.#auditDismissed());
    return { lines: shown, count, single: count === 1 };
  }

  #auditLines = null;

  /** This viewer's dismissed character check lines for this character: { lineId: sig }. */
  #auditDismissed() {
    return game.user?.getFlag?.(SYSTEM_ID, "auditDismissed")?.[this.document.id] ?? {};
  }

  async #saveAuditDismissed(changes) {
    await game.user?.update?.({ [`flags.${SYSTEM_ID}.auditDismissed.${this.document.id}`]: changes });
    this.render();
  }

  /** Stop counting an unspent-points line until the points change, or count it again. */
  static #onAuditDismiss(event, target) {
    const line = (this.#auditLines ?? []).find(l => l.id === target.dataset.auditId);
    if (!line?.soft) return;
    const dismissed = this.#auditDismissed()[line.id] === line.sig;
    this.#saveAuditDismissed({ [line.id]: dismissed ? null : line.sig });
  }

  /** Second wind: remembers the wound step it was taken at; unticking clears it. */
  static async #onToggleSecondWind(event, target) {
    const tier = target.checked ? Math.max(1, this.document.system.wound?.tier ?? 0) : 0;
    await this.document.update({ "system.secondWind": tier });
  }


  static #onRollStat(event, target) { return new SkillRollWindow(this.document, { kind: "stat", key: target.dataset.stat }).render(true); }
  /** DCV opens the Defence window (defences always go through it); ACV opens a roll window for a modifier. */
  static #onRollCombatValue(event, target) {
    if (target.dataset.which === "dcv") return new DefenceWindow(this.document, null).render(true);
    return new SkillRollWindow(this.document, { kind: "acv" }).render(true);
  }
  static #onRollShock() { return rollShock(this.document); }
  static #onRollSkill(event, target) { return new SkillRollWindow(this.document, { kind: "skill", key: target.dataset.key }).render(true); }
  static #onRollCustomSkill(event, target) { return new SkillRollWindow(this.document, { kind: "custom", id: target.dataset.id }).render(true); }
  /** Attack skills roll; defence skills open the Defence window with that skill picked. */
  static #onRollCombatSkill(event, target) {
    const key = target.dataset.key;
    if (COMBAT_SKILLS[key]?.kind !== "attack") return new DefenceWindow(this.document, null, { skill: key }).render(true);
    return new AttackWindow(this.document, { skill: key }).render(true);
  }
  static #onRollInitiative() { return rollInitiative(this.document); }

  /**
   * A container's contents as flat rows, deepest last, with a path for editing / transforming
   * ("itemId/entryId/..."), an indent per layer, and whether they count right now.
   */
  static #nestedRows(nested, prefix, depth, inactive, boosts = {}, { hideUnrevealed = false, revealable = false, hiddenAbove = false } = {}) {
    const rows = [];
    for (const e of nested ?? []) {
      if (e.unrevealed && hideUnrevealed) continue;   // the player doesn't see what the GM hasn't revealed
      const path = `${prefix}/${e.id}`;
      const hidden = hiddenAbove || !!e.unrevealed;
      rows.push({
        ...e, unrevealed: hidden, path, depth, indent: 1 + depth * 1.2, inactive: inactive || hidden || e.switchedOff,
        offAbove: inactive,
        revealable, revealed: !e.unrevealed,
        overDice: overDiceLevel(e, Number(game.settings.get(SYSTEM_ID, "dieSize"))),
        isSwitchForm: e.nesting === "formFullPowered",
        pool: e.pool ? `${e.pool.spent} / ${e.pool.granted}` : "",
        boost: inactive || e.switchedOff ? 0 : (boosts[path]?.levels ?? 0),
        boostText: (boosts[path]?.sources ?? []).join("; "),
        ...CharacterSheet.#linkedRow({ nesting: e.nesting, level: e.level, pointsPerLevel: e.pointsPerLevel, linkedActor: e.linkedActor })
      });
      rows.push(...CharacterSheet.#nestedRows(e.nested, path, depth + 1, inactive || hidden || e.switchedOff || !e.contentsApply, boosts, { hideUnrevealed, hiddenAbove: hidden }));
    }
    return rows;
  }

  /** Unknown Superhuman Power's row: points put in (the player's), and what the player / GM may see of the pool. */
  /** The uses box's tooltip: how many of the uses left are raised (spent first, gone when the raise ends). */
  static #usesTitle(actor, key) {
    const raised = raisedUsesLeft(actor, key);
    return `Uses left (you count these down)${raised ? `. ${raised} of them raised: spent first, gone when the raise ends` : ""}`;
  }

  static #unknownRow(item) {
    const p = item.system.pool ?? {};
    const gm = !!game.user?.isGM;
    const whole = !!item.system.unknownRevealed;
    return {
      invested: item._source.system.investedPoints ?? 0,
      tag: whole ? (item.name.trim().toLowerCase() === "unknown superhuman power" ? "" : "Unknown Superhuman Power")
        : gm ? `GM: ${p.spent ?? 0} / ${p.granted ?? 0} spent; ${p.revealed ?? 0} of ${p.count ?? 0} revealed`
        : `Revealed: ${p.revealedSpent ?? 0} of ${p.granted ?? 0} points`,
      title: whole ? "Revealed in full: an ordinary container now (it was an Unknown Superhuman Power)"
        : `The GM gets the points put in plus 50% (${p.granted ?? 0}) and picks the attributes; they show here as they're revealed. Only revealed ones count.`
    };
  }

  /** The GM reveals (or hides again) an attribute inside an Unknown Superhuman Power; the last one asks about the whole group. */
  static async #onRevealUnknown(event, target) {
    if (!game.user?.isGM) return;
    const [rootId, entryId] = target.closest("[data-nested-path]").dataset.nestedPath.split("/");
    const item = this.document.items.get(rootId);
    if (!item) return;
    const contents = foundry.utils.deepClone(item._source.system.contents ?? []);
    const entry = contents.find(e => e._id === entryId);
    if (!entry) return;
    entry.system = { ...(entry.system ?? {}), revealed: !!target.checked };
    await item.update({ "system.contents": contents });
    if (target.checked && !item.system.unknownRevealed && allContentsRevealed({ contents })) await askRevealWhole(item);
  }

  /** Linked kinds (partial-powered form, Servant, Agents, Henchmen): the linked character, budget text and buttons. */
  static #linkedRow(sys) {
    if (!isLinked(sys)) return { isLinkedKind: false };
    const die = Number(game.settings.get("tristat-dx", "dieSize"));
    const b = linkedBudget(sys, die);
    const linked = sys.linkedActor ? globalThis.fromUuidSync?.(sys.linkedActor) : null;
    const parts = [`${b.characterPoints} Character Points`];
    if (b.skillPoints !== null) parts.push(`${b.skillPoints} Skill Points`);
    const budgetText = b.count !== null
      ? `${b.label} rank ${sys.level}: ${b.count} lackeys, each ${parts.join(" and ")}`
      : `${b.label} level ${sys.level}: ${parts.join(" and ")}`;
    return { isLinkedKind: true, isNewBodyForm: sys.nesting === "formPartialPowered", linkedName: linked?.name ?? "", budgetText, count: b.count };
  }

  /** The path of the attribute on a row: "itemId", or "itemId/entry/..." for one inside a container. */
  static #rowPath(target) {
    const row = target.closest("[data-nested-path], [data-item-id]");
    return row.dataset.nestedPath ?? row.dataset.itemId;
  }

  static #onCreateLinked(event, target) { return createLinked(this.document, CharacterSheet.#rowPath(target)); }
  static #onOpenLinked(event, target) { return openLinked(this.document, CharacterSheet.#rowPath(target)); }
  static #onTransformFull(event, target) { return transformToForm(this.document, CharacterSheet.#rowPath(target)); }
  static #onTransformBack() { return transformBack(this.document); }
  static #onOpenOwner() {
    const owner = globalThis.fromUuidSync?.(this.document.system.link.owner);
    return owner ? owner.sheet.render(true) : ui.notifications.warn("The owning character no longer exists.");
  }
  static async #onUnlink() {
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: "Unlink character" },
      content: "<p>This character stops taking its budget from its owner's attribute and keeps its own points. Unlink?</p>"
    });
    if (ok) await unlink(this.document);
  }

  /** Switch a full-powered Alternate Form on or off (one at a time, any layer), with its token image / portrait. */
  static async #onToggleTransform(event, target) {
    const row = target.closest("[data-nested-path], [data-item-id]");
    const path = row.dataset.nestedPath ?? row.dataset.itemId;
    const form = switchForms([...this.document.items]).find(f => f.id === path);
    if (form?.transformed && isPermanent(this.document.items, path)) return ui.notifications.info(`${form.name ?? "This form"} is Permanent: it stays on.`);
    if (form) await setTransformed(this.document, path, !form.transformed);
  }

  /** Open an attribute inside an Item of Power. */
  static #onEditNested(event, target) {
    const [rootId, ...path] = target.closest("[data-nested-path]").dataset.nestedPath.split("/");
    const container = this.document.items.get(rootId);
    if (container) return openNested(container, path.join("/"));
  }

  /** An attribute used against a target (p. 71): the Attack window, as for a weapon. */
  static #onRollAttributeAttack(event, target) {
    const row = target.closest("[data-item-id]");
    return new AttackWindow(this.document, { attributePath: row.dataset.nestedPath || row.dataset.itemId }).render(true);
  }

  /** Recovery (p. 71): Health, Energy and Drain back over time. */
  static async #onOpenRecovery(event) {
    event.preventDefault();
    const { openRecovery } = await import("../recovery.mjs");
    return openRecovery(this.document);
  }

  /** Throwing a heavy object (p. 64): the Attack window with an Object panel. */
  static #onThrowObject() {
    return new AttackWindow(this.document, { throwObject: {} }).render(true);
  }

  static async #onRollWeapon(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]").dataset.itemId);
    // Attacks go through the Attack window (called shots, Total Attack, situation...).
    if (item) return new AttackWindow(this.document, { weaponId: item.id }).render(true);
  }

  static async #onDeleteItem(event, target) {
    const item = this.document.items.get(target.closest("[data-item-id]").dataset.itemId);
    if (!item) return;
    await item.deleteDialog();
  }

  /**
   * Choose the Bio tab's second image. A custom action rather than core "editImage",
   * because an element with data-edit is read back into the form on every submit.
   */
  static async #onPickArt(event, target) {
    if (!this.isEditable) return;
    const FilePicker = foundry.applications.apps.FilePicker.implementation;
    const picker = new FilePicker({
      type: "image",
      current: this.document._source.system.artAlt,
      callback: path => this.document.update({ "system.artAlt": path })
    });
    return picker.browse();
  }
}


/**
 * The Trained tab (players' feedback): a read-only summary of the skills with a rank above 0,
 * in sections that follow the other skill tabs, with their Totals. Rolls work as on those tabs. The one
 * thing that can be changed here is the Stat of a skill that has a choice (one pick, as the book says,
 * p. 60); everything else is edited on the other tabs. Exported for tests.
 */
export function trainedSkills(groups, combat) {
  const pick = (choices, path, fixed) => (choices?.length > 1
    ? { choices: choices.map(c => ({ ...c, name: c.stat[0].toUpperCase() + c.stat.slice(1) })), field: `${path}.choice` }
    : { stat: fixed });
  const sections = groups.map(g => {
    const rows = [];
    for (const r of g.rows) {
      if (r.hasLines) {
        for (const l of r.lines ?? []) if (Number(l.rank) > 0) rows.push({ action: "rollSkillLine", key: r.key, id: l.id, label: `${r.label}: ${l.name || r.lineLabel}`, ...pick(l.choices, l.path, r.rule), rank: l.rank, path: l.path, bonus: !!l.bonus, noBonus: !!r.noBonus, specialties: l.specialties, target: l.target });
      } else if (Number(r.rank) > 0 || r.adjusted) rows.push({ action: "rollSkill", key: r.key, label: r.label, ...pick(r.choices, r.path, r.rule), rank: r.rank, path: r.path, bonus: !!r.bonus, noBonus: !!r.noBonus, specialties: r.specialties, target: r.target, adjusted: r.adjusted ?? "" });
    }
    for (const c of g.custom ?? []) if (Number(c.rank) > 0) rows.push({ action: "rollCustomSkill", id: c.id, label: c.name || "Custom skill",
      ...(c.isChoice ? pick(c.choices, c.path, "") : { stat: c.ruleOptions?.[c.stat] ?? "" }), rank: c.rank, path: c.path, bonus: !!c.bonus, specialties: c.specialties, target: c.target });
    return { id: g.id, label: g.label, rows };
  });
  const combatRows = (combat ?? []).filter(r => Number(r.rank) > 0 || r.adjusted).map(r => ({ action: "rollCombatSkill", key: r.key, label: r.label, stat: r.kind, rank: r.rank, path: r.path, bonus: !!r.bonus, specialties: r.specialties, target: r.target, adjusted: r.adjusted ?? "",
    damage: r.isAttack ? r.damage : null, isAttack: r.isAttack, isDefence: !r.isAttack }));
  sections.push({ id: "combat", label: "Combat", rows: combatRows, isCombat: true });
  const shown = sections.filter(s => s.rows.length);
  return { sections: shown, empty: !shown.length };
}

/**
 * Update one character field by its path, including a field inside an array row
 * ("system.skills.powerUsage.lines.1.choice", "system.customSkills.0.choice"): the whole array is
 * written back, as the sheet's own form does.
 */
export function actorFieldUpdate(source, path, value) {
  const parts = path.split(".");
  const i = parts.findIndex(p => /^\d+$/.test(p));
  if (i < 0) return { [path]: value };
  const arrayPath = parts.slice(0, i).join(".");
  const rows = foundry.utils.deepClone(foundry.utils.getProperty(source, arrayPath) ?? []);
  if (!rows[Number(parts[i])]) return null;
  foundry.utils.setProperty(rows[Number(parts[i])], parts.slice(i + 1).join("."), value);
  return { [arrayPath]: rows };
}


/** The Speed box's pace list (Table 8-2, p. 66), plus the character's own multiplier if it's something else. */
export function paceChoices(current) {
  const out = { 1: "x1 (swim/crawl)", 4: "x4 Jog", 5: "x5 Run (-2)", 6: "x6 Sprint (-4)" };
  const c = Number(current);
  if (c && !out[c]) out[c] = `x${c} (own)`;
  return out;
}
