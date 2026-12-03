/**
 * Copying a character's items to the Items sidebar by dragging their row picture (the grip on attributes).
 * A top-level item goes as itself (Foundry makes the world copy); an attribute inside a container goes as its own
 * attribute, with everything nested inside it. A world copy drops what pointed at the character it came from.
 */

/** Drag data type for an attribute inside a container. */
export const ENTRY_MIME = "application/x-tristat-entry";

/** One entry's actor ties cleared, and its contents' (all the way down). Pure; changes `entry` in place. */
function cleanEntry(entry) {
  if (!entry || typeof entry !== "object") return entry;
  const sys = entry.system;
  if (sys && typeof sys === "object") {
    if (sys.follows !== undefined) sys.follows = "";
    if (sys.itemOfPower !== undefined) sys.itemOfPower = "";
    if (Array.isArray(sys.massiveDamage)) sys.massiveDamage = [];
    if (sys.switchedOff !== undefined) sys.switchedOff = false;
    if (Array.isArray(sys.contents)) sys.contents.forEach(cleanEntry);
  }
  const t = entry.flags?.["tristat-dx"];
  if (t) { delete t.buff; delete t.specialAttack; }
  return entry;
}

/**
 * An item's data as a world item: no id, and nothing that points at the character it came from (a linked weapon's
 * master, Item of Power and Massive Damage links, the Special Attack it was made from, switched off, buff data),
 * in it and everything nested inside it. Pure.
 */
export function worldCopy(data) {
  const copy = cleanEntry(structuredClone(data ?? {}));
  delete copy._id;
  delete copy.sort;
  delete copy.ownership;
  delete copy.folder;
  return copy;
}

/**
 * The changes that make an item about to be created in the world a clean copy, or null when it already is. Pure.
 * @param {object} source  the item's source data
 */
export function worldCopyChanges(source) {
  const clean = worldCopy(source);
  const changes = {};
  for (const key of ["follows", "itemOfPower", "massiveDamage", "switchedOff", "contents"]) {
    if (source?.system?.[key] === undefined) continue;
    if (JSON.stringify(source.system[key]) !== JSON.stringify(clean.system[key])) changes[`system.${key}`] = clean.system[key];
  }
  for (const flag of ["buff", "specialAttack"]) if (source?.flags?.["tristat-dx"]?.[flag] !== undefined) changes[`flags.tristat-dx.-=${flag}`] = null;
  return Object.keys(changes).length ? changes : null;
}

/** The entry at a nested path ("itemId/entryId/…") in an actor's items, or null. Pure. */
export function entryAtPath(items, path) {
  const [itemId, ...rest] = String(path ?? "").split("/");
  let entry = [...(items ?? [])].find(i => (i.id ?? i._id) === itemId);
  entry = entry?._source ?? entry;
  for (const id of rest) {
    entry = (entry?.system?.contents ?? []).find(e => e?._id === id);
    if (!entry) return null;
  }
  return rest.length ? entry : null;
}

/** Make a rendered character sheet's item rows draggable to the Items sidebar. */
export function bindItemDrag(sheet) {
  const root = sheet.element;
  for (const row of root.querySelectorAll("tr[data-item-id]:not(.parts-row)")) {
    const nested = row.dataset.nestedPath;
    const handle = row.querySelector(".drag-handle") ?? row.querySelector("td.img img");
    if (!handle) continue;
    handle.setAttribute("draggable", "true");
    if (!handle.title) handle.title = "Drag to the Items sidebar to copy it there";
    handle.addEventListener("dragstart", event => {
      if (nested) {
        const entry = entryAtPath(sheet.document.items, nested);
        if (!entry) return;
        event.stopPropagation();
        event.dataTransfer.setData(ENTRY_MIME, JSON.stringify(worldCopy(entry)));
        event.dataTransfer.effectAllowed = "copy";
        return;
      }
      const item = sheet.document.items.get(row.dataset.itemId);
      if (!item) return;
      event.dataTransfer.setData("text/plain", JSON.stringify(item.toDragData()));
      event.dataTransfer.effectAllowed = "copyMove";
    });
  }
}

/** The Items sidebar takes an attribute dragged from inside a container: a new world attribute, contents included. */
export function registerItemCopy() {
  Hooks.on("preCreateItem", item => {
    if (item.parent) return;
    const changes = worldCopyChanges(item._source);
    if (changes) item.updateSource(changes);
  });
  Hooks.on("renderItemDirectory", (app, html) => {
    const el = html instanceof HTMLElement ? html : html?.[0];
    if (!el || el.dataset.tristatEntryDrop) return;
    el.dataset.tristatEntryDrop = "1";
    const ours = event => Array.from(event.dataTransfer?.types ?? []).includes(ENTRY_MIME);
    el.addEventListener("dragover", event => { if (ours(event)) event.preventDefault(); }, true);
    el.addEventListener("drop", async event => {
      if (!ours(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!game.user?.can?.("ITEM_CREATE")) return ui.notifications.warn("You don't have permission to make items.");
      let data;
      try { data = JSON.parse(event.dataTransfer.getData(ENTRY_MIME)); } catch { return; }
      const folder = event.target.closest?.("[data-folder-id]")?.dataset.folderId ?? null;
      const made = await Item.implementation.create({ ...data, ...(folder ? { folder } : {}) });
      if (made) ui.notifications.info(`${made.name} copied to the Items sidebar.`);
    }, true);
  });
}
