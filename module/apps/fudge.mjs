/**
 * The GM's Fudge rolls window (book p. 85). See fudge.mjs.
 */
import { fudgeQueue, queueFudge, removeFudge, clearFudge } from "../fudge.mjs";

const { HandlebarsApplicationMixin, ApplicationV2 } = foundry.applications.api;

export class FudgeWindow extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "tristat-fudge",
    tag: "form",
    classes: ["tristat", "fudge-rolls"],
    window: { title: "Fudge rolls", icon: "fa-solid fa-dice-d6", resizable: true },
    position: { width: 420 },
    form: { handler: FudgeWindow.#onChange, submitOnChange: true, closeOnSubmit: false },
    actions: { queue: FudgeWindow.#onQueue, remove: FudgeWindow.#onRemove, clear: FudgeWindow.#onClear }
  };

  static PARTS = { form: { template: "systems/tristat-dx/templates/apps/fudge.hbs" } };

  state_ = { count: 1, outcome: "success", min: 1, max: 3 };

  #selected() {
    const actors = (globalThis.canvas?.tokens?.controlled ?? []).map(t => t.actor).filter(Boolean);
    return [...new Map(actors.map(a => [a.uuid, { uuid: a.uuid, name: a.name }])).values()];
  }

  async _prepareContext() {
    const sel = this.#selected();
    return {
      state: this.state_, outcomes: { success: "Succeed", failure: "Fail" },
      selected: sel.map(a => a.name).join(", "),
      queue: fudgeQueue().map(e => ({ ...e, text: `Next ${e.remaining} check${e.remaining === 1 ? "" : "s"} ${e.outcome === "success" ? "succeed" : "fail"} by ${e.min === e.max ? e.min : `${e.min}–${e.max}`}`,
        who: e.actors?.length ? e.actors.map(a => a.name).join(", ") : "anyone" }))
    };
  }

  static async #onChange(event, form, formData) {
    const d = formData.object;
    const min = Math.max(0, Number(d.min) || 0), max = Math.max(0, Number(d.max) || 0);
    Object.assign(this.state_, { count: Math.max(1, Number(d.count) || 1), outcome: d.outcome === "failure" ? "failure" : "success", min: Math.min(min, max), max: Math.max(min, max) });
    this.render();
  }

  static async #onQueue() {
    const s = this.state_;
    await queueFudge({ actors: this.#selected(), remaining: s.count, outcome: s.outcome, min: s.min, max: s.max });
  }
  static async #onRemove(event, target) { await removeFudge(target.dataset.id); }
  static async #onClear() { await clearFudge(); }
}
