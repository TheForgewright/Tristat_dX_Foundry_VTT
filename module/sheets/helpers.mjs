/**
 * Keep number inputs inside their min / max as soon as they change, before the form saves.
 *
 * Why: when a too-high value is lowered on save and the stored value doesn't change,
 * Foundry skips the update and doesn't redraw, so the box would keep showing the bad number.
 * Clamping in the box first means what you see is always what is saved.
 *
 * One capture-phase listener on the sheet element runs before Foundry's own change handler.
 * @param {HTMLElement} root  the sheet element (kept across re-renders)
 */
export function clampNumberInputs(root) {
  if (root.dataset.tristatClamp) return;
  root.dataset.tristatClamp = "1";
  root.addEventListener("change", event => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== "number" || input.value === "") return;
    const value = Number(input.value);
    const min = input.min === "" ? -Infinity : Number(input.min);
    const max = input.max === "" ? Infinity : Number(input.max);
    if (value > max) {
      input.value = String(max);
      ui.notifications.warn(`The highest allowed value here is ${max}.`);
    } else if (value < min) {
      input.value = String(min);
      ui.notifications.warn(`The lowest allowed value here is ${min}.`);
    }
  }, { capture: true });
}

