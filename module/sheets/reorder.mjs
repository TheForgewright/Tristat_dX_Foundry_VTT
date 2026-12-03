/**
 * Drag to reorder attributes on the Attributes tab, within and between groups. The
 * order sets Force Field layers (outermost first) and lets players arrange their attributes.
 * Rows carry a drag handle; dropping on a row puts the attribute before or after it (and in its group);
 * dropping on a group's empty space puts it last in that group.
 */
const MIME = "application/x-tristat-attribute";
const STEP = 100000;

/**
 * The new order. `rows`: [{id, group, sort}] for every top-level attribute. Returns the updates
 * ({_id, sort, system.group when it changed}) that give the moved attribute its place, with every
 * attribute re-numbered so ties can't happen.
 * @param {object[]} rows
 * @param {string} movedId
 * @param {{targetId?:string, after?:boolean, group?:string}} where
 */
export function reorderAttributes(rows, movedId, { targetId = null, after = false, group = null } = {}) {
  const moved = rows.find(r => r.id === movedId);
  if (!moved || movedId === targetId) return [];
  const list = rows.filter(r => r.id !== movedId).sort((a, b) => a.sort - b.sort);
  const target = targetId ? list.find(r => r.id === targetId) : null;
  const newGroup = target ? target.group : (group ?? moved.group);
  let index;
  if (target) index = list.indexOf(target) + (after ? 1 : 0);
  else {
    // Last in the group: after its last attribute, or at the end.
    const inGroup = list.map((r, i) => [r, i]).filter(([r]) => r.group === newGroup);
    index = inGroup.length ? inGroup.at(-1)[1] + 1 : list.length;
  }
  list.splice(index, 0, { ...moved, group: newGroup });
  const updates = [];
  list.forEach((r, i) => {
    const original = rows.find(x => x.id === r.id);
    const sort = (i + 1) * STEP;
    const u = { _id: r.id };
    if (original.sort !== sort) u.sort = sort;
    if (r.id === movedId && original.group !== newGroup) u["system.group"] = newGroup;
    if (Object.keys(u).length > 1) updates.push(u);
  });
  return updates;
}

/** Wire the handles and drop zones on a rendered character sheet. */
export function bindAttributeReorder(sheet) {
  const root = sheet.element;
  const tab = root.querySelector('.tab[data-tab="attributes"]');
  if (!tab || !sheet.isEditable) return;
  const rows = () => sheet.document.items.filter(i => i.type === "attribute").map(i => ({ id: i.id, group: i.system.group ?? "", sort: Number(i.sort) || 0 }));
  const known = new Set((sheet.document.system.attributeGroups ?? []).map(g => g.id));
  const clear = () => tab.querySelectorAll(".drop-before, .drop-after, .drop-into").forEach(e => e.classList.remove("drop-before", "drop-after", "drop-into"));
  for (const handle of tab.querySelectorAll(".drag-handle")) {
    const row = handle.closest("tr[data-item-id]");
    handle.setAttribute("draggable", "true");
    handle.addEventListener("dragstart", event => {
      event.stopPropagation();
      event.dataTransfer.setData(MIME, row.dataset.itemId);
      event.dataTransfer.effectAllowed = "move";
      row.classList.add("dragging");
    });
    handle.addEventListener("dragend", () => { row.classList.remove("dragging"); clear(); });
  }
  const isOurs = event => Array.from(event.dataTransfer?.types ?? []).includes(MIME);
  for (const row of tab.querySelectorAll("tr[data-item-id]:not(.parts-row):not(.nested)")) {
    row.addEventListener("dragover", event => {
      if (!isOurs(event)) return;
      event.preventDefault();
      event.stopPropagation();
      clear();
      const box = row.getBoundingClientRect();
      row.classList.add(event.clientY > box.top + box.height / 2 ? "drop-after" : "drop-before");
    });
    row.addEventListener("drop", async event => {
      if (!isOurs(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const after = row.classList.contains("drop-after");
      clear();
      const updates = reorderAttributes(rows(), event.dataTransfer.getData(MIME), { targetId: row.dataset.itemId, after });
      if (updates.length) await sheet.document.updateEmbeddedDocuments("Item", updates);
    });
  }
  for (const panel of tab.querySelectorAll(".panel.group[data-group-id]")) {
    panel.addEventListener("dragover", event => {
      if (!isOurs(event)) return;
      event.preventDefault();
      clear();
      panel.classList.add("drop-into");
    });
    panel.addEventListener("drop", async event => {
      if (!isOurs(event)) return;
      event.preventDefault();
      event.stopPropagation();
      clear();
      const id = panel.dataset.groupId;
      const updates = reorderAttributes(rows(), event.dataTransfer.getData(MIME), { group: known.has(id) ? id : "" });
      if (updates.length) await sheet.document.updateEmbeddedDocuments("Item", updates);
    });
  }
}
