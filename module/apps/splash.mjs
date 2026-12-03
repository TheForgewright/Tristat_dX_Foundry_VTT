/**
 * Welcome screen shown when a world loads: the system's name and version and, in an
 * expandable section, the copyright and trademark notice. No Emporium logo, at Dyskami's
 * request: this isn't an Emporium product. Each user can hide it until the system's version changes; it can be
 * reopened from the system settings ("Legal and credits").
 */
const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

/**
 * The copyright and trademark notice Dyskami's terms call for: Tri-Stat System® marked as
 * registered, credit to Mark MacKinnon and Dyskami, and a link to the Tri-Stat dX core rules.
 */
export const LEGAL_LINES = [
  "Tri-Stat System® is a registered trademark of Dyskami Publishing Company.",
  "Tri-Stat System created and written by Mark MacKinnon. Tri-Stat System games are published by Dyskami Publishing Company.",
  "Tri-Stat System text © 2026 Dyskami Publishing Company. All rights reserved under international law.",
  "This is a free, fan-made system for Foundry VTT, released with Dyskami's permission. Play it with the Tri-Stat dX core rules."
];
export const LEGAL_LINKS = [
  { label: "Tri-Stat dX core rules on DriveThruRPG", url: "https://www.drivethrurpg.com/en/product/368/tri-stat-dx-core-system-role-playing-game-goo-18-001" },
  { label: "Dyskami Publishing Company", url: "https://dyskami.ca" }
];

export class SplashScreen extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tristat-splash",
    classes: ["tristat", "tristat-splash"],
    window: { title: "Tri-Stat dX", icon: "fa-solid fa-dice", resizable: false },
    position: { width: 520, height: "auto" },
    actions: { dismiss: SplashScreen.#onDismiss }
  };

  static PARTS = { body: { template: "systems/tristat-dx/templates/apps/splash.hbs" } };

  async _prepareContext() {
    return {
      version: game.system.version,
      legal: LEGAL_LINES,
      links: LEGAL_LINKS,
      hidden: game.settings.get("tristat-dx", "splashHiddenFor") === game.system.version
    };
  }

  /** "Don't show again until the next version": saved as soon as it's ticked. @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    this.element.querySelector('input[name="hide"]')?.addEventListener("change", event =>
      game.settings.set("tristat-dx", "splashHiddenFor", event.target.checked ? game.system.version : ""));
  }

  static #onDismiss() {
    this.close();
  }
}

/** Settings, the reopen button, and showing it once the world is ready. */
export function registerSplash() {
  game.settings.register("tristat-dx", "splashHiddenFor", { scope: "client", config: false, type: String, default: "" });
  game.settings.registerMenu("tristat-dx", "legalMenu", {
    name: "Legal and credits",
    label: "Show",
    hint: "The copyright and trademark notice.",
    icon: "fa-solid fa-scale-balanced",
    type: SplashScreen,
    restricted: false
  });
  Hooks.once("ready", () => {
    if (game.settings.get("tristat-dx", "splashHiddenFor") === game.system.version) return;
    new SplashScreen().render(true);
  });
}
