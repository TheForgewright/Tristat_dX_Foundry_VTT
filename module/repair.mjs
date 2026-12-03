/**
 * Repairing equipment (book p. 71). Any weapon, armour or gear with HP below its maximum gets a
 * hammer on its row. The window asks: repair it yourself (your Mind-based Mechanics check), or present it for
 * repair (a chat card anyone can answer with their own Mechanics check). Each success repairs 10 HP and takes
 * about a day of work (six to ten hours).
 */
import { postCheck } from "./rolls.mjs";

const SOCKET = "system.tristat-dx";
const n = v => Number(v) || 0;
export const REPAIR_PER_SUCCESS = 10;

/** Whether an item needs repair: it has HP and they're below the maximum (vehicle items keep no HP). */
export function needsRepair(item) {
  const hp = item?.system?.hp;
  if (!hp || n(hp.max) <= 0 || item.flags?.["tristat-dx"]?.vehicleSource || item.flags?.["tristat-dx"]?.vehicleActor) return false;
  return n(hp.value) < n(hp.max);
}

/**
 * A character's Mind-based Mechanics check value (p. 71: repairs use Mind): Mind plus their Mechanics
 * bonus, whichever stat they normally pick for it.
 */
export function mechanicsTarget(actor) {
  const sys = actor?.system ?? {};
  const skill = sys.skills?.mechanics;
  const mind = n(sys.totals?.mind) + n(sys.checkMods?.mind);
  if (!skill) return mind;
  const stat = ["body", "mind", "soul"].includes(skill.choice) ? skill.choice : "mind";
  const statPart = n(sys.totals?.[stat]) + n(sys.checkMods?.[stat]);
  return mind + (n(skill.target) - statPart);
}

/** HP after a repair. */
export function repairedHp(hp, successes = 1) {
  return Math.min(n(hp?.max), n(hp?.value) + REPAIR_PER_SUCCESS * n(successes));
}

/** The repairer rolls Mechanics; a success adds 10 HP to the item (its owner's client, or the GM's). */
export async function rollRepair(repairer, item) {
  if (!repairer) return ui.notifications.warn("Select the token doing the repair (or set your character in User Configuration).");
  if (!item || !needsRepair(item)) return ui.notifications.info(`${item?.name ?? "That item"} doesn't need repairing.`);
  let fixed = null;
  const message = await postCheck(repairer, {
    title: `Repair: ${item.name}`, subtitle: `Mechanics (Mind)${item.actor && item.actor !== repairer ? ` · ${item.actor.name}'s` : ""}`, img: item.img,
    target: mechanicsTarget(repairer), successText: "Repaired", failText: "No progress", rerollable: false,
    notes: (roll, outcome) => {
      if (outcome.success) fixed = repairedHp(item.system.hp, 1);
      return [outcome.success ? `+${REPAIR_PER_SUCCESS} HP: ${item.system.hp.value} → ${fixed} of ${item.system.hp.max}.` : "No HP repaired.",
        "About a day of work (six to ten hours) (p. 71)."];
    }
  });
  if (fixed !== null) {
    const changes = { "system.hp.value": fixed };
    if (item.isOwner) await item.update(changes);
    else game.socket?.emit(SOCKET, { type: "updateItem", uuid: item.uuid, changes });
  }
  return message;
}

/** Present it for repair: a card anyone can answer with their own Mechanics check. */
export function presentForRepair(item) {
  const hp = item.system.hp;
  return ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor: item.actor }),
    content: `<div class="tristat chat-card"><header class="card-header"><img src="${item.img}" alt="" width="32" height="32"><h3>${item.name} needs repair</h3></header>
      <p class="card-note">HP ${hp.value} of ${hp.max}${item.actor ? ` (${item.actor.name})` : ""}. Each successful Mechanics (Mind) check repairs ${REPAIR_PER_SUCCESS} HP and takes about a day.</p>
      <p class="card-actions"><button type="button" class="repair-item" data-item-uuid="${item.uuid}" title="Your selected token (or your character) makes the Mechanics check"><i class="fa-solid fa-hammer"></i> Repair (Mechanics)</button></p></div>` });
}

/** The hammer's window: yourself, or present it. */
export async function openRepair(item) {
  if (!needsRepair(item)) return ui.notifications.info(`${item.name} doesn't need repairing.`);
  const { DialogV2 } = foundry.applications.api;
  const choice = await DialogV2.wait({
    window: { title: `Repair: ${item.name}` },
    content: `<p>HP ${item.system.hp.value} of ${item.system.hp.max}. Each successful Mechanics (Mind) check repairs ${REPAIR_PER_SUCCESS} HP.</p>
      <p class="repair-time"><i class="fa-solid fa-clock"></i> <strong>Each attempt takes about a day of work</strong> (six to ten hours), whether you do it or someone else does.</p>`,
    buttons: [
      { action: "self", label: "Repair it yourself", icon: "fa-solid fa-hammer", default: true },
      { action: "present", label: "Present it for repair", icon: "fa-solid fa-comment" }
    ],
    rejectClose: false
  });
  if (choice === "self") return rollRepair(item.actor, item);
  if (choice === "present") return presentForRepair(item);
  return null;
}

/** The card's button: whoever clicks rolls for their selected token or their character. */
export function registerRepair() {
  Hooks.on("renderChatMessageHTML", (message, html) => {
    for (const b of html.querySelectorAll(".tristat.chat-card button.repair-item")) {
      b.addEventListener("click", async ev => {
        ev.preventDefault(); ev.stopPropagation();
        const item = globalThis.fromUuidSync?.(b.dataset.itemUuid);
        if (!item) return ui.notifications.warn("That item is gone.");
        const { defendingActors } = await import("./rolls.mjs");
        return rollRepair(defendingActors()[0] ?? null, item);
      });
    }
  });
}
