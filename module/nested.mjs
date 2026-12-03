/**
 * Editing an attribute stored inside another attribute (an Item of Power's contents).
 *
 * The entry isn't a real item, so we build a temporary Item from its data and open it in the
 * normal attribute sheet. Anything the sheet saves goes into the temporary item and is then
 * written back into the container's contents list. The temporary item takes its permissions
 * from the container, so whoever can edit the container can edit what's inside it.
 */

/** Temporary items already open, by "<container uuid>.<entry id>", so one entry opens one sheet. */
const open = new Map();

/**
 * @param {Item} container  the attribute holding the entry
 * @param {string} entryId  the entry's _id in container.system.contents
 * @returns {Item|null}
 */
export function nestedDocument(container, entryId) {
  const key = `${container.uuid}.${entryId}`;
  if (open.has(key)) return open.get(key);
  const entry = container._source.system.contents.find(e => e._id === entryId);
  if (!entry) return null;

  const doc = new Item.implementation(foundry.utils.deepClone(entry));
  doc.tristatContainer = container;                     // the item sheet shows "Inside X" and saves through us
  doc.tristatDepth = (container.tristatDepth ?? 1) + 1;  // layer: 1 = on the character
  Object.defineProperty(doc, "isOwner", { get: () => container.isOwner });
  doc.testUserPermission = (...args) => container.testUserPermission(...args);
  doc.canUserModify = (...args) => container.canUserModify(...args);
  doc.reset();   // again, now it knows its container (Damage Conversion / Power Flux pools look up the character)
  doc.update = async changes => {
    // Damage Conversion inside a container: points typed in are auto-spent as on the character.
    changes = foundry.utils.expandObject(changes ?? {});
    let spent = [];
    if (doc._source.system?.nesting === "damageConversion") {
      const { autoSpendOnUpdate } = await import("./conversion.mjs");
      spent = autoSpendOnUpdate(doc, changes);
    }
    doc.updateSource(changes);
    const contents = foundry.utils.deepClone(container._source.system.contents);
    const index = contents.findIndex(e => e._id === entryId);
    if (index < 0) return doc;                          // removed from the container meanwhile
    const data = doc.toObject();
    contents[index] = { _id: entryId, name: data.name, type: "attribute", img: data.img, system: data.system };
    await container.update({ "system.contents": contents });
    doc.reset();                                        // re-run its calculated values
    doc.sheet?.render();
    // Not for an Unknown Superhuman Power's attribute the player hasn't been shown.
    const hidden = container._source.system?.nesting === "unknownPower" && !container._source.system.unknownRevealed && !data.system?.revealed;
    const actor = container.actor ?? null;
    if (spent.length && !hidden) ChatMessage.implementation.create({ speaker: ChatMessage.implementation.getSpeaker({ actor }),
      content: `<div class="tristat chat-card"><p class="card-note">${doc.name} auto-spends: ${spent.join(", ")}.</p></div>` });
    return doc;
  };
  open.set(key, doc);
  return doc;
}

/**
 * Open a nested attribute in the attribute sheet. `path` is one entry id, or ids from the
 * container down ("suit/armour") for an attribute inside a container inside a container.
 * Each layer's saves write back into the layer above, up to the real item.
 */
export function openNested(container, path) {
  let doc = container;
  for (const id of String(path).split("/")) {
    doc = nestedDocument(doc, id);
    if (!doc) return ui.notifications.warn("That attribute is no longer inside this item.");
  }
  return doc.sheet.render(true);
}

/** Close and forget a nested attribute's sheet (when it's removed from its container). */
export function closeNested(container, entryId) {
  const key = `${container.uuid}.${entryId}`;
  open.get(key)?.sheet?.close();
  open.delete(key);
}

/**
 * After a top-level item's contents were changed from outside its nested sheets (the character sheet's drop or delete),
 * bring the open nested sheets on `path` ("entryId/…" below the item) up to date: each layer takes its contents from
 * the item again, and the last one is closed when `removed`.
 */
export function syncNestedPath(root, path, { removed = false } = {}) {
  const ids = String(path ?? "").split("/").filter(Boolean);
  let doc = root, source = root._source.system;
  for (const [i, id] of ids.entries()) {
    const key = `${doc.uuid}.${id}`;
    const next = open.get(key);
    const entry = (source?.contents ?? []).find(e => e._id === id);
    if (i === ids.length - 1 && removed) { next?.sheet?.close(); open.delete(key); return; }
    if (!next) return;
    if (!entry) { next.sheet?.close(); open.delete(key); return; }
    next.updateSource({ system: { contents: foundry.utils.deepClone(entry.system?.contents ?? []) } });
    next.reset();
    next.sheet?.rendered && next.sheet.render();
    doc = next; source = entry.system;
  }
}
