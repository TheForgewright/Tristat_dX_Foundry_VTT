/**
 * Force Fields on the canvas (book pp. 19-20).
 *  - An up field shows as a ring around the token, for its owners and the GM only: the book says an up
 *    field is invisible, unless the Detectable Defect is linked to it (then everyone sees the ring).
 *  - Static: moving the token while that field is up gives a warning (not blocked).
 */
const RING = "tristatForceField";

/** Up layer fields on an actor, and whether anyone can see them (Detectable). */
export function fieldVisibility(actor) {
  const up = (actor?.system?.forceFields ?? []).filter(f => f.up && !f.shieldOnly);
  const detectable = up.some(f => (actor.items ?? []).some(d => d.type === "defect" && d.system?.attribute === f.id && /^\s*detectable\b/i.test(d.system.baseName || d.name)));
  return { up: up.length > 0, detectable };
}

/** Whether this user sees the ring on a token. */
export function seesRing(actor, user) {
  const v = fieldVisibility(actor);
  return v.up && (v.detectable || !!user?.isGM || !!actor?.testUserPermission?.(user, "OWNER"));
}

/** Up Static fields on an actor (by name). */
export function staticFields(actor) {
  return (actor?.system?.forceFields ?? []).filter(f => f.up && f.has?.static).map(f => f.name);
}

function drawRing(token) {
  const show = seesRing(token.actor, game.user);
  let ring = token[RING];
  if (!show) { if (ring) ring.visible = false; return; }
  if (!ring || ring.destroyed) {
    ring = token[RING] = new PIXI.Graphics();
    token.addChildAt?.(ring, 0) ?? token.addChild(ring);
  }
  const { width, height } = token.document.getSize?.() ?? { width: token.w, height: token.h };
  const r = Math.max(width, height) / 2 + 4;
  ring.clear();
  ring.lineStyle(3, 0x66ccff, 0.8);
  ring.beginFill(0x66ccff, 0.08);
  ring.drawCircle(width / 2, height / 2, r);
  ring.endFill();
  ring.visible = true;
}

export function registerForceFieldUi() {
  Hooks.on("refreshToken", token => { try { drawRing(token); } catch (e) { console.warn("Tri-Stat | Force Field ring", e); } });
  // Fields switched up or down, knocked down, or a Detectable defect linked: redraw that actor's tokens.
  const redraw = actor => { for (const t of actor?.getActiveTokens?.() ?? []) t.renderFlags?.set({ refresh: true }); };
  for (const hook of ["updateItem", "createItem", "deleteItem"]) Hooks.on(hook, item => { if (item.parent?.documentName === "Actor") redraw(item.parent); });
  // Static (p. 20): a warning when the token moves while that field is up.
  Hooks.on("preUpdateToken", (doc, changes, options, userId) => {
    if (userId !== game.user?.id || !("x" in changes || "y" in changes)) return;
    const names = staticFields(doc.actor);
    if (names.length) ui.notifications.warn(`${doc.actor.name} can't move while ${names.join(" and ")} ${names.length === 1 ? "is" : "are"} up (Static).`);
  });
}
