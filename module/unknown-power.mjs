/**
 * Unknown Superhuman Power (book). The player puts Character Points in; the GM gets them plus 50%
 * (rounded up) and fills the container with attributes the player can't see. The GM reveals them one at a time (a
 * Revealed box on each); until revealed an attribute counts for nothing. When the last one is revealed the GM is asked
 * whether to reveal the whole group: it then works as an ordinary container (renamed if the GM likes), still marked
 * as an Unknown Superhuman Power.
 */
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Ask the GM whether to reveal the whole group (and what to call it). */
export async function askRevealWhole(item) {
  const choice = await foundry.applications.api.DialogV2.confirm({
    window: { title: `Reveal ${item.name}?`, icon: "fa-solid fa-eye" },
    content: `<p>Every attribute in ${esc(item.name)} is revealed. Reveal the whole group to the player? It becomes an ordinary container, still marked as an Unknown Superhuman Power.</p>
      <label>Name <input type="text" name="name" value="${esc(item.name)}"></label>`,
    yes: { label: "Reveal the group", icon: "fa-solid fa-eye", callback: (event, button) => ({ name: button.form.elements.name.value }) },
    no: { label: "Not yet" },
    rejectClose: false
  });
  if (!choice || typeof choice !== "object") return false;
  await item.update({ name: choice.name?.trim() || item.name, "system.unknownRevealed": true });
  return true;
}
