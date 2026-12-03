/**
 * The round-start window: one per user, for all the actors they control in the
 * combat. Initiative table on top; below, each actor's decisions (open by default); Ready applies them,
 * rolls initiative and posts one card. It stays on top, and comes back if closed while still needed.
 * The logic lives in round-start.mjs.
 */
import { entriesForUser, decisionsFor, readyRound, reportReady, windowNeeded, roundState, readied } from "../round-start.mjs";
import { startPreparing } from "../preparing.mjs";
import { isForceField } from "../rules.mjs";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;
const n = v => Number(v) || 0;

export class RoundStartWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tristat-round-start",
    classes: ["tristat", "round-start"],
    window: { title: "Round start", icon: "fa-solid fa-hourglass-start", resizable: true, minimizable: false },
    position: { width: 560, height: "auto" },
    tag: "form",
    form: { handler: RoundStartWindow.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: { ready: RoundStartWindow.#onReady, toggleActor: RoundStartWindow.#onToggleActor, track: RoundStartWindow.#onTrack, stopConcentrating: RoundStartWindow.#onStop }
  };

  static PARTS = { form: { template: "systems/tristat-dx/templates/apps/round-start.hbs" } };

  /** Open this user's window for a combat (or bring it up). */
  static async open(combat) {
    const existing = foundry.applications.instances.get("tristat-round-start");
    if (existing) {
      if (existing.combat === combat && existing.round === combat.round) { existing.bringToFront?.(); return existing; }
      existing.submitted = true;
      await existing.close();
    }
    return new RoundStartWindow(combat).render(true);
  }

  /** Close the window for a combat (the round moved on without it). */
  static closeFor(combat) {
    const w = foundry.applications.instances.get("tristat-round-start");
    if (w && (!combat || w.combat === combat)) { w.submitted = true; w.close(); }
  }

  constructor(combat, options = {}) {
    super(options);
    this.combat = combat;
    this.round = combat.round;
    this.submitted = false;
    this.collapsed = new Set();
    this.state_ = {};      // combatant id → choices, filled from the actors' current state
  }

  get title() { return `Round ${this.round}: ${game.user.isGM ? "GM" : game.user.name}`; }

  /** The user's actors, with their choices (current state until changed here). */
  #entries() {
    return entriesForUser(this.combat, game.user);
  }

  #choicesFor(key, d) {
    const s = (this.state_[key] ??= {
      continued: Object.fromEntries(d.preparing.map(p => [p.id, true])),
      fields: Object.fromEntries(d.fields.map(f => [f.id, f.up])),
      energy: Object.fromEntries(d.energy.map(e => [e.id, e.active])),
      size: Object.fromEntries(d.size.map(z => [z.id, z.value])),
      using: Object.fromEntries((d.using ?? []).map(u => [u.id, false])),
      phase: Object.fromEntries((d.phase ?? []).map(z => [z.id, z.on])),
      exposed: Object.fromEntries((d.exposed ?? []).map(z => [z.id, z.on])),
      delay: false
    });
    return s;
  }

  /** @override */
  async _prepareContext() {
    const once = !!game.settings.get("tristat-dx", "initiativeOncePerCombat");
    const showInitiative = !once || this.round <= 1;
    const actors = this.#entries().map(({ combatant, actor }) => {
      const d = decisionsFor(actor);
      const c = this.#choicesFor(combatant.id, d);
      const sys = actor.system ?? {};
      // Energy this round: what's ticked (and up fields with a cost) against what the character has.
      const have = n(sys.energy?.value);
      const spend = d.energy.filter(e => c.energy[e.id]).reduce((t, e) => t + e.charge, 0) + d.fields.filter(f => c.fields[f.id]).reduce((t, f) => t + f.cost, 0);
      const left = have - spend;
      return {
        id: combatant.id, name: combatant.name ?? actor.name, img: combatant.img ?? actor.img, open: !this.collapsed.has(combatant.id),
        initiative: { parts: `2 dice + ACV ${n(sys.acv)}${n(sys.initiative) ? ` + ${sys.initiative}` : ""}${n(sys.manoeuvre) ? ` ${n(sys.manoeuvre) > 0 ? "+" : "−"} ${Math.abs(n(sys.manoeuvre))} MB` : ""}`, last: combatant.initiative ?? "—" },
        energyText: sys.energy?.active && (d.energy.length || d.fields.some(f => f.cost)) ? `Energy ${have}${spend ? ` (−${spend} this round)` : ""}` : "",
        preparing: d.preparing.map(p => ({ ...p, on: c.continued[p.id] !== false })),
        fields: d.fields.map(f => ({ ...f, on: !!c.fields[f.id], canUp: f.current > 0, short: !c.fields[f.id] && f.cost > left })),
        energy: d.energy.map(e => ({ ...e, on: !!c.energy[e.id], short: !c.energy[e.id] && e.charge > left })),
        size: d.size.map(z => ({ ...z, value: c.size[z.id] ?? z.value })),
        using: (d.using ?? []).map(u => ({ ...u, on: !!c.using?.[u.id] })),
        phase: (d.phase ?? []).map(z => ({ ...z, on: !!c.phase?.[z.id] })),
        exposed: (d.exposed ?? []).map(z => ({ ...z, on: !!c.exposed?.[z.id] })),
        delay: !!c.delay,
        reminders: d.reminders, concentrating: d.concentrating,
        has: d.has || d.reminders.length > 0
      };
    });
    return { actors, showInitiative, round: this.round };
  }

  /** Keep it on top. @override */
  async _onRender(context, options) {
    await super._onRender(context, options);
    this.bringToFront?.();
  }

  /** Closed while still needed: it comes back. @override */
  async close(options = {}) {
    const result = await super.close(options);
    if (!this.submitted && windowNeeded(this.combat, game.user.id) && !readied.has(`${this.combat.id}:${this.round}`)) setTimeout(() => RoundStartWindow.open(this.combat), 300);
    return result;
  }

  static async #onChange(event, form, formData) {
    const d = foundry.utils.expandObject(formData.object);
    for (const [actorId, v] of Object.entries(d.a ?? {})) {
      const s = this.state_[actorId];
      if (!s) continue;
      for (const k of ["continued", "fields", "energy", "using", "phase", "exposed"]) for (const [id, on] of Object.entries(v[k] ?? {})) s[k][id] = !!on;
      for (const [id, level] of Object.entries(v.size ?? {})) s.size[id] = n(level);
      if ("delay" in v) s.delay = !!v.delay;
    }
    // Unticked boxes don't come through the form: read them from it.
    for (const box of form.querySelectorAll('input[type="checkbox"][data-actor]')) {
      const s = this.state_[box.dataset.actor];
      if (!s) continue;
      if (box.dataset.kind === "delay") s.delay = box.checked;
      else (s[box.dataset.kind] ??= {})[box.dataset.id] = box.checked;
    }
    this.render();
  }

  static #onToggleActor(event, target) {
    const id = target.dataset.actor;
    if (this.collapsed.has(id)) this.collapsed.delete(id); else this.collapsed.add(id);
    this.render();
  }

  /** "Start concentrating…": anything else to count down (a name and a count). */
  static async #onTrack(event, target) {
    const actor = this.#entries().find(e => e.combatant.id === target.dataset.actor)?.actor;
    if (!actor) return;
    const { DialogV2 } = foundry.applications.api;
    const result = await DialogV2.prompt({
      window: { title: `Start concentrating: ${actor.name}` },
      content: '<label>What <input type="text" name="what" autofocus></label><label>Actions it takes <input type="number" name="count" value="1" min="1"></label>',
      ok: { label: "Start", callback: (e, button) => ({ name: button.form.elements.what.value || "Concentrating", count: n(button.form.elements.count.value) || 1 }) },
      rejectClose: false
    });
    if (!result) return;
    await startPreparing(actor, { name: result.name, kind: "custom", count: result.count, ref: { custom: foundry.utils.randomID(6) } });
    delete this.state_[target.dataset.actor];
    this.render();
  }

  /** Concentration broken: stop the attribute (switch it off, or the Force Field down). */
  static async #onStop(event, target) {
    const actor = this.#entries().find(e => e.combatant.id === target.dataset.actor)?.actor;
    const item = actor?.items.get(target.dataset.id);
    if (!item) return;
    await item.update(isForceField(item.name, item.system) ? { "system.forceField.up": false } : { "system.energyActive": false });
    await ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
      content: `<div class="tristat chat-card"><p class="card-note">${actor.name} stops concentrating: ${item.name} ends.</p></div>` });
    delete this.state_[target.dataset.actor];
    this.render();
  }

  static async #onReady() {
    const state = roundState(this.combat);
    if (!state || state.closed || state.round !== this.round) { this.submitted = true; return this.close(); }
    this.submitted = true;
    readied.add(`${this.combat.id}:${this.round}`);
    const entries = this.#entries();
    const once = !!game.settings.get("tristat-dx", "initiativeOncePerCombat");
    await this.close();
    const done = await readyRound(this.combat, game.user, entries, this.state_, { rollInitiative: !once || this.round <= 1 });
    if (done !== false) await reportReady(this.combat);
  }
}
