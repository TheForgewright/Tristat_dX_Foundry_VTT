/**
 * Detached windows (Foundry V14). Any sheet can be opened in its own browser window, but code still
 * runs in the main window, so a dialog or window opened from a detached sheet (a delete confirmation, the skill roll
 * or Attack window, Transfer, Session reset...) would open in the main window, hidden until the popout closes. Foundry
 * opens an application in a detached window only when told its window id (`render({ window: { windowId } })`).
 *
 * So: when a new application renders for the first time without a window of its own, and the window the user is
 * working in (the one with focus) is a detached one, it opens there. Applications that say where to go keep that.
 */

/** The id of the detached window the user is working in, or null (the main window). */
export function focusedWindowId() {
  const wins = globalThis.foundry?.applications?.detached?.windows;
  if (!wins) return null;
  const entries = wins instanceof Map ? [...wins.entries()] : Object.entries(wins);
  for (const [id, w] of entries) {
    try { if ((w?.window ?? w)?.document?.hasFocus?.()) return id; } catch { /* a closed window */ }
  }
  return null;
}

/** Render options with the focused detached window filled in, for an application not rendered yet. Pure but for focus. */
export function withFocusedWindow(app, options, windowId = focusedWindowId()) {
  if (!windowId || app?.rendered) return options;
  const opts = typeof options === "boolean" ? { force: options } : { ...(options ?? {}) };
  if (opts.window?.windowId || opts.window?.detached) return options;
  if (app?.window?.windowId) return options;   // already in a window of its own
  opts.window = { ...(opts.window ?? {}), windowId };
  return opts;
}

/** Wrap ApplicationV2.render once (V14 only: needs detached windows). */
export function registerDetachedWindows() {
  const AppV2 = globalThis.foundry?.applications?.api?.ApplicationV2;
  if (!AppV2 || !globalThis.foundry?.applications?.detached || AppV2.prototype.render.__tristatWindows) return;
  const render = AppV2.prototype.render;
  const wrapped = function (options, _options) {
    let opts = options;
    try { opts = withFocusedWindow(this, typeof options === "boolean" ? { force: options, ...(_options ?? {}) } : options); } catch { opts = options; }
    return render.call(this, opts, typeof options === "boolean" && opts !== options ? undefined : _options);
  };
  wrapped.__tristatWindows = true;
  AppV2.prototype.render = wrapped;
}
