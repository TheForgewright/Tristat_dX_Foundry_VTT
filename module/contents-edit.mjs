/**
 * Adding to and removing from a container's contents at any layer, from the character sheet. Works on the top-level
 * item's source data and returns its new contents, so one update of the real item saves it. Pure.
 */
import { addNestedAttribute, entryAtPath } from "./rules.mjs";

/** The contents list at `subPath` ("" = the top-level item's own) inside a copy of `contents`, or null. */
function listAt(contents, subPath) {
  let list = contents;
  for (const id of String(subPath ?? "").split("/").filter(Boolean)) {
    const entry = list.find(e => e?._id === id);
    if (!entry) return null;
    entry.system ??= {};
    entry.system.contents ??= [];
    list = entry.system.contents;
  }
  return list;
}

/**
 * An attribute dropped on a container at `subPath` inside the top-level item `root` ({name, uuid, system}).
 * @returns {{contents?:object[], warn?:string}}  the top-level item's new contents, or why it can't go in
 */
export function addToContentsAt(root, subPath, dropped, newId) {
  const ids = String(subPath ?? "").split("/").filter(Boolean);
  const at = ids.length ? entryAtPath(root.system, ids.join("/")) : { system: root.system, name: root.name };
  if (!at) return { warn: "That container is no longer on the character." };
  const container = { name: at.name, uuid: ids.length ? null : root.uuid, system: at.system };
  const result = addNestedAttribute(container, dropped, newId, ids.length + 1);
  if (result.warn) return result;
  const contents = structuredClone(root.system?.contents ?? []);
  const list = listAt(contents, ids.join("/"));
  if (!list) return { warn: "That container is no longer on the character." };
  list.push(result.contents.at(-1));
  return { contents };
}

/**
 * The top-level item's contents without the entry at `subPath` (its last id is the entry), or null when it isn't there.
 * @param {object} rootSystem  the top-level item's source system
 */
export function removeFromContentsAt(rootSystem, subPath) {
  const ids = String(subPath ?? "").split("/").filter(Boolean);
  const id = ids.pop();
  if (!id) return null;
  const contents = structuredClone(rootSystem?.contents ?? []);
  const list = listAt(contents, ids.join("/"));
  const index = list?.findIndex(e => e?._id === id) ?? -1;
  if (index < 0) return null;
  list.splice(index, 1);
  return contents;
}
