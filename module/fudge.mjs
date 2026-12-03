/**
 * GM fudge rolls (book p. 85, "Cheating: Just Do It!"). Optional world rule, off by default.
 * With it on, a GM-only Token tools button opens a window to queue results: the next X checks succeed or fail
 * by a margin in a range. A queue entry made with tokens selected applies only to those characters' checks;
 * made with none selected, to anyone's. Only checks (postCheck) count, not damage rolls or initiative.
 *
 * The dice look real: a total giving the asked-for result and margin is picked at random in the range, split
 * at random into two dice that add up, and the roll is built with those faces (card, tooltip, 3D dice).
 * Naturals (2 always succeeds, 2X always fails) are only used when nothing else gives the result. A request the dice can't give
 * (fail a check of 2X or more, succeed by more than target − 2) uses the nearest possible margin; if the
 * result itself is impossible, the roll is left alone and the entry kept. Either way only the GM is told.
 *
 * Secrecy: the queue lives only on the GM's computer (a client setting, never sent to the server). A player's
 * check asks the active GM's client for its dice over the socket and waits briefly; with no GM online, or no
 * answer, it rolls normally.
 */
import { checkOutcome } from "./rules.mjs";

const SOCKET = "system.tristat-dx";
const waiting = new Map();   // request id → resolve, on the player's side

function fudgeOn() {
  try { return game.settings.get("tristat-dx", "gmFudge") === true; } catch { return false; }
}

/** The GM's queue: [{ id, actors: [{uuid, name}], remaining, outcome: "success"|"failure", min, max }]. */
export function fudgeQueue() {
  try { return foundry.utils.deepClone(game.settings.get("tristat-dx", "fudgeQueue") ?? []); } catch { return []; }
}
async function saveQueue(q) {
  await game.settings.set("tristat-dx", "fudgeQueue", q);
  foundry.applications.instances.get("tristat-fudge")?.render();
}

/**
 * A total of two dice giving the result asked for. Pure but for `rand`.
 * Picks at random among totals whose margin is in [min, max]; failing that, the possible totals with the
 * nearest margin. A natural (2 for a success, 2X for a failure) only when no other total gives the result.
 * @returns {{total:number, margin:number, exact:boolean}|null}  null when the result itself can't happen
 */
export function fudgeTotal({ target, die, outcome, min = 0, max = 0, rand = Math.random }) {
  const want = outcome === "success";
  const lo = Math.max(0, Math.min(Number(min) || 0, Number(max) || 0)), hi = Math.max(Number(min) || 0, Number(max) || 0);
  let options = [];
  for (let t = 3; t < 2 * die; t++) {
    const o = checkOutcome(t, target, die);
    if (o.success === want) options.push({ total: t, margin: o.margin });
  }
  // Only a natural can do it: 2 succeeds and 2X fails whatever the target (p. 60).
  if (!options.length) { const t = want ? 2 : 2 * die; options = [{ total: t, margin: checkOutcome(t, target, die).margin }]; }
  const inRange = options.filter(o => o.margin >= lo && o.margin <= hi);
  if (inRange.length) return { ...inRange[Math.floor(rand() * inRange.length)], exact: true };
  const dist = o => (o.margin < lo ? lo - o.margin : o.margin - hi);
  const best = Math.min(...options.map(dist));
  const near = options.filter(o => dist(o) === best);
  return { ...near[Math.floor(rand() * near.length)], exact: false };
}

/** Two die faces that add up to `total`, chosen at random. Pure but for `rand`. */
export function splitDice(total, die, rand = Math.random) {
  const first = Math.max(1, total - die), last = Math.min(die, total - 1);
  const a = first + Math.floor(rand() * (last - first + 1));
  return [a, total - a];
}

/** A Roll with these faces, as if rolled. */
export function rollWithFaces(die, faces) {
  return Roll.fromData({ class: "Roll", formula: `2d${die}`, evaluated: true, total: faces[0] + faces[1],
    terms: [{ class: "Die", number: 2, faces: die, modifiers: [], evaluated: true, results: faces.map(r => ({ result: r, active: true })) }] });
}

/** The GM's side: take the next matching entry and work out the dice (or null to roll normally). */
async function answer({ actorUuid, target, die }) {
  const q = fudgeQueue();
  const i = q.findIndex(e => !e.actors?.length || e.actors.some(a => a.uuid === actorUuid));
  if (i < 0) return null;
  const e = q[i];
  const pick = fudgeTotal({ target, die, outcome: e.outcome, min: e.min, max: e.max });
  const who = globalThis.fromUuidSync?.(actorUuid)?.name ?? "someone";
  if (!pick) {
    ui.notifications.warn(`Fudge: ${who}'s check (target ${target}) can't ${e.outcome === "success" ? "succeed" : "fail"} on ${2}d${die}; rolled normally, queue kept.`);
    return null;
  }
  if (!pick.exact) ui.notifications.info(`Fudge: ${who}'s check (target ${target}) can't ${e.outcome === "success" ? "succeed" : "fail"} by ${e.min}–${e.max}; used ${pick.margin}.`);
  e.remaining -= 1;
  if (e.remaining <= 0) q.splice(i, 1);
  await saveQueue(q);
  return splitDice(pick.total, die);
}

/**
 * The roll for a check: fudged when the rule is on and the queue has an entry for this check, else a normal roll.
 * Called by postCheck.
 */
export async function checkRoll(actor, target, die) {
  if (fudgeOn()) {
    const req = { actorUuid: actor?.uuid ?? "", target, die };
    let faces = null;
    if (game.user?.isGM && (game.users?.activeGM?.isSelf ?? true)) faces = await answer(req);
    else if (game.users?.activeGM) faces = await ask(req);
    if (faces) return rollWithFaces(die, faces);
  }
  return new Roll(`2d${die}`).evaluate();
}

/** A player's client asks the GM's client, and waits up to a second. */
function ask(req) {
  const id = foundry.utils.randomID();
  return new Promise(resolve => {
    const timer = setTimeout(() => { waiting.delete(id); resolve(null); }, 1000);
    waiting.set(id, faces => { clearTimeout(timer); waiting.delete(id); resolve(faces); });
    game.socket.emit(SOCKET, { type: "fudgeAsk", id, user: game.user.id, ...req });
  });
}

/** Settings, the socket, and the GM's button. */
export function registerFudge() {
  game.settings.register("tristat-dx", "gmFudge", {
    name: "GM fudge rolls (book p. 85)",
    hint: "The book's \"Cheating: Just Do It!\" advice. Adds a Fudge rolls button to the GM's Token tools: queue the next checks to succeed or fail by a margin. Their dice look like ordinary rolls. Damage and initiative are never fudged.",
    scope: "world", config: true, type: Boolean, default: false,
    onChange: () => ui.controls?.render?.()
  });
  // Client scope: kept on the GM's own computer only.
  game.settings.register("tristat-dx", "fudgeQueue", { scope: "client", config: false, type: Array, default: [] });
  game.socket?.on(SOCKET, async msg => {
    if (msg?.type === "fudgeAsk" && game.users.activeGM?.isSelf) {
      const faces = await answer(msg);
      game.socket.emit(SOCKET, { type: "fudgeAnswer", id: msg.id, user: msg.user, faces });
    } else if (msg?.type === "fudgeAnswer" && msg.user === game.user.id) waiting.get(msg.id)?.(msg.faces ?? null);
  });
  Hooks.on("getSceneControlButtons", controls => {
    const tokens = controls.tokens ?? controls.token;
    if (!tokens?.tools) return;
    tokens.tools.tristatFudge = {
      name: "tristatFudge", title: "Fudge rolls", icon: "fa-solid fa-dice-d6",
      order: Object.keys(tokens.tools).length + 1, button: true, visible: !!game.user?.isGM && fudgeOn(),
      onChange: async () => { const { FudgeWindow } = await import("./apps/fudge.mjs"); new FudgeWindow().render(true); }
    };
  });
  Hooks.on("controlToken", () => foundry.applications.instances.get("tristat-fudge")?.render());
}

/** Add an entry (the window). */
export async function queueFudge(entry) {
  const q = fudgeQueue();
  q.push({ id: foundry.utils.randomID(), ...entry });
  await saveQueue(q);
}
export async function removeFudge(id) { await saveQueue(fudgeQueue().filter(e => e.id !== id)); }
export async function clearFudge() { await saveQueue([]); }
