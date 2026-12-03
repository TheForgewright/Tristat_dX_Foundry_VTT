/**
 * Tri-Stat system entry point.
 * Foundry loads this file because system.json lists it under "esmodules".
 */
import { weaponDurabilityDefaults, isNaturalWeapon } from "./module/rules.mjs";
import * as models from "./module/data/_module.mjs";
import { INITIATIVE_FORMULA } from "./module/config.mjs";
import { registerSettings } from "./module/settings.mjs";
import { registerIdMigration, migrateFromOldId } from "./module/id-migration.mjs";
import { CharacterSheet } from "./module/sheets/character-sheet.mjs";
import { TriStatItemSheet } from "./module/sheets/item-sheet.mjs";
import { VehicleSheet } from "./module/sheets/vehicle-sheet.mjs";
import { SkillCostConfig } from "./module/apps/skill-costs.mjs";
import { registerChatListeners } from "./module/rolls.mjs";
import { registerScaledListeners } from "./module/scaled-effects.mjs";
import { refreshLinked } from "./module/linked.mjs";
import { registerConditionHooks, registerStatuses } from "./module/conditions.mjs";
import { registerUseEffectHooks } from "./module/use-effects.mjs";
import { registerLinkedDefects } from "./module/linked-defects.mjs";
import { registerConversionHooks } from "./module/conversion.mjs";
import { registerRerolls } from "./module/reroll.mjs";
import { registerRaisedUses } from "./module/attribute-access.mjs";
import { registerWeaponSync } from "./module/sa-weapon.mjs";
import { registerBuffs } from "./module/buffs.mjs";
import { registerLinks } from "./module/link.mjs";
import { registerItemCopy } from "./module/item-copy.mjs";
import { registerMecha } from "./module/mecha.mjs";
import { registerDetachedWindows } from "./module/detached-windows.mjs";
import { migrateNamedEffects, lateFeatures } from "./module/effect-migration.mjs";
import { registerDefence } from "./module/apps/defence.mjs";
import { registerGrapple } from "./module/grapple.mjs";
import { registerCombination } from "./module/combination.mjs";
import { registerVehicleLinks } from "./module/vehicle-link.mjs";
import { registerEnvironment } from "./module/apps/environment.mjs";
import { registerNotice } from "./module/apps/notice.mjs";
import { registerCurrency } from "./module/apps/currency.mjs";
import { registerFudge } from "./module/fudge.mjs";
import { registerOngoing } from "./module/ongoing.mjs";
import { registerRoundStart } from "./module/round-start.mjs";
import { registerSplash } from "./module/apps/splash.mjs";
import { registerMindCombat } from "./module/mind-combat.mjs";
import { registerRepair } from "./module/repair.mjs";
import { registerForceFieldUi } from "./module/force-field-ui.mjs";

Hooks.once("init", () => {
  console.log("Tri-Stat | Initialising system");

  registerSettings();
  registerIdMigration();
  registerChatListeners();
  registerRerolls();         // Divine Relationship re-rolls on check cards
  registerScaledListeners();
  registerConditionHooks();
  registerUseEffectHooks();   // restriction effects: switching an attribute on
  registerLinkedDefects();    // Backlash card buttons; Permanent keeps attributes on
  registerConversionHooks();  // Damage Conversion fuelled by an attribute's uses
  registerWeaponSync();       // weapons made from Special Attacks follow them
  registerBuffs();            // temporary attributes: Transfer, usable items
  registerLinks();            // shared costs: links between two characters
  registerItemCopy();         // drag a character's items (nested ones too) to the Items sidebar
  registerMecha();            // Own a Big Mecha: its vehicle reads the attribute
  registerDetachedWindows();  // V14 detached windows: dialogs open where the user is working
  // New characters: linked tokens by default (player characters and named NPCs). Whatever the data
  // already says (an imported or copied actor, a linked lackey template) is kept; untick Link Actor Data for minions.
  Hooks.on("preCreateActor", (actor, data) => {
    if (actor.type !== "character" || foundry.utils.hasProperty(data, "prototypeToken.actorLink")) return;
    actor.updateSource({ "prototypeToken.actorLink": true });
  });
  registerRaisedUses();       // a raised Divine Relationship's extra re-rolls
  registerDefence();
  registerCombination();
  registerVehicleLinks();   // vehicle items on a character make and link its vehicle
  // A copy of Own a Big Mecha, Gadgets or Wealth (from the compendium or another sheet) gets its Feature as it's made
  // (an older compendium copy stayed a plain attribute).
  Hooks.on("preCreateItem", (item, data, options, userId) => {
    if (userId !== game.user?.id || !["attribute", "defect"].includes(item.type)) return;
    const late = lateFeatures(item.type, item.name, item._source.system);
    if (late) item.updateSource(late);
  });
  // Homebrew weapon hit points: a weapon dropped on a character with no Armour / HP gets defaults.
  Hooks.on("preCreateItem", (item, data, options, userId) => {
    if (userId !== game.user?.id || item.type !== "weapon" || item.parent?.type !== "character") return;
    if (game.settings.get("tristat-dx", "weaponHitPoints") !== true) return;
    // Not for Special Attacks or Natural Weapons turned into weapon entries: they aren't objects.
    if (item._source.flags?.["tristat-dx"]?.specialAttack || isNaturalWeapon({ system: item._source.system, flags: item._source.flags })) return;
    const d = weaponDurabilityDefaults(item._source.system);
    if (d) item.updateSource({ "system.armor": d.armor, "system.hp": d.hp });
  });
  registerEnvironment();
  registerNotice();
  registerCurrency();         // homebrew currency (off by default)
  registerFudge();           // GM fudge rolls (optional, p. 85)
  registerOngoing();         // round-by-round effects: timed conditions' card button
  registerStatuses();
  registerRoundStart();      // the round-start window
  registerSplash();          // welcome screen with the legal notice
  registerMindCombat();      // mind combat cards
  registerRepair();          // repairing equipment
  registerForceFieldUi();    // Force Field up ring on tokens, Static warning
  game.settings.registerMenu("tristat-dx", "skillCostsMenu", {
    name: "Skill costs",
    label: "Edit skill costs",
    hint: "See the chosen genre's cost per rank for every skill, or set your own when Skill cost genre is Custom.",
    icon: "fa-solid fa-coins",
    type: SkillCostConfig,
    restricted: true
  });

  // Connect each document type declared in system.json to its data model.
  CONFIG.Actor.dataModels = {
    character: models.CharacterData,
    vehicle: models.VehicleData
  };
  // Token bars. Health's maximum is calculated (Body and Soul), not stored, so Foundry can't
  // find the pair on its own; naming it here lets a token show health as a current / max bar.
  CONFIG.Actor.trackableAttributes = {
    character: { bar: ["health", "energy"], value: [] },
    vehicle: { bar: ["health"], value: ["armour", "speed"] }
  };
  CONFIG.Item.dataModels = {
    attribute: models.AttributeData,
    defect: models.DefectData,
    weapon: models.WeaponData,
    gear: models.GearData,
    armor: models.ArmorData,
    attackOption: models.AttackOptionData
  };

  // Initiative: two game dice + ACV + initiative mod and bonuses (book p. 61; the mod never includes ACV).
  CONFIG.Combat.initiative = { formula: INITIATIVE_FORMULA, decimals: 0 };

  // Sheets
  const { DocumentSheetConfig } = foundry.applications.apps;
  DocumentSheetConfig.registerSheet(Actor, "tristat-dx", CharacterSheet, {
    types: ["character"],
    makeDefault: true,
    label: "Tri-Stat Character Sheet"
  });
  DocumentSheetConfig.registerSheet(Actor, "tristat-dx", VehicleSheet, {
    types: ["vehicle"],
    makeDefault: true,
    label: "Tri-Stat Vehicle Sheet"
  });
  DocumentSheetConfig.registerSheet(Item, "tristat-dx", TriStatItemSheet, {
    types: ["attribute", "defect", "weapon", "gear", "armor", "attackOption"],
    makeDefault: true,
    label: "Tri-Stat Item Sheet"
  });
});

// Linked characters (8c) re-work their budget when the owner's attributes change.
for (const hook of ["createItem", "updateItem", "deleteItem"]) Hooks.on(hook, item => refreshLinked(item.parent));

Hooks.once("ready", async () => {
  registerGrapple();   // socket relay + grapple icons (game.socket is ready here)
  // A world made under the old system ID: move its flags and settings first.
  await migrateFromOldId();
  // Worlds that set their own skill costs before the genre setting existed keep them: switch to Custom.
  if (game.user?.isGM) {
    const stored = game.settings.storage?.get("world")?.getSetting?.("tristat-dx.skillCostPreset");
    const own = game.settings.get("tristat-dx", "skillCosts") ?? {};
    if (!stored && (Object.keys(own.skills ?? {}).length || Object.keys(own.combat ?? {}).length)) game.settings.set("tristat-dx", "skillCostPreset", "custom");
  }
  // Linked characters may have been prepared before their owners loaded; work their budgets out again.
  for (const a of game.actors) if (a.system?.link?.owner) { a.reset(); }
  // Attributes from before effects carried Regeneration, Healing...: add those effects.
  migrateNamedEffects();
  console.log("Tri-Stat | Ready");
});
