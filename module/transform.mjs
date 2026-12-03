/**
 * Full-powered Alternate Form (8b): switching a form on or off.
 *
 * Only one full-powered form is active at a time; switching one on switches any other off.
 * If the form names a token image and / or a portrait, they replace the character's while
 * transformed. The originals are kept in the character's flags and put back afterwards.
 */
import { SYSTEM_ID } from "./settings.mjs";
import { fieldUpdatesAt } from "./rules.mjs";

const FLAG = "formOriginal";

/**
 * Work out every change a transform needs. Pure, so it can be tested.
 * @param {object} p
 * @param {{img:string, token:string}} p.current      the character's portrait and prototype token image now
 * @param {{img:string, token:string}|null} p.saved   originals saved by an earlier transform, if any
 * @param {{id:string, transformed:boolean, formToken:string, formPortrait:string}[]} p.forms  the character's full-powered forms
 * @param {string} p.formId  the form being switched
 * @param {boolean} p.on
 * @returns {{formUpdates:{_id:string, "system.transformed":boolean}[], img:string|null, token:string|null, saved:object|null}}
 *   img / token: what the portrait and token image should become (null = leave alone);
 *   saved: what the flag should hold afterwards (null = clear it).
 */
export function planTransform({ current, saved, forms, formId, on }) {
  const form = forms.find(f => f.id === formId);
  const formUpdates = forms
    .filter(f => (f.id === formId ? f.transformed !== on : on && f.transformed))
    .map(f => ({ _id: f.id, "system.transformed": f.id === formId ? on : false }));
  const originals = saved ?? { img: current.img, token: current.token };
  if (on) {
    return {
      formUpdates,
      img: form?.formPortrait || originals.img,
      token: form?.formToken || originals.token,
      saved: originals
    };
  }
  return { formUpdates, img: originals.img, token: originals.token, saved: null };
}

/**
 * Every full-powered form on a character, at any layer. Ids are paths: an item id, then entry ids
 * down through its contents ("scooter/suit").
 */
export function switchForms(items) {
  const out = [];
  const walk = (entries, prefix) => {
    for (const e of entries ?? []) {
      const path = `${prefix}/${e._id}`;
      if (e.system?.nesting === "formFullPowered") out.push({ id: path, transformed: !!e.system.transformed, formToken: e.system.formToken ?? "", formPortrait: e.system.formPortrait ?? "" });
      walk(e.system?.contents, path);
    }
  };
  for (const i of items) {
    if (i.type !== "attribute") continue;
    const sys = i._source?.system ?? i.system;
    if (sys.nesting === "formFullPowered") out.push({ id: i.id, transformed: !!sys.transformed, formToken: sys.formToken ?? "", formPortrait: sys.formPortrait ?? "" });
    walk(sys.contents, i.id);
  }
  return out;
}

/** Turn form switches (ids are paths) into item updates, at any layer. Pure. */
export function itemUpdatesFor(items, formUpdates) {
  return fieldUpdatesAt(items, formUpdates.map(u => ({ path: u._id, changes: { transformed: u["system.transformed"] } })));
}

/** Switch a full-powered form (by path) on or off for its character, with images. */
export async function setTransformed(actor, formId, on) {
  const items = [...actor.items];
  const plan = planTransform({
    current: { img: actor.img, token: actor.prototypeToken?.texture?.src ?? "" },
    saved: actor.getFlag(SYSTEM_ID, FLAG) ?? null,
    forms: switchForms(items), formId, on
  });
  const updates = itemUpdatesFor(items, plan.formUpdates);
  // A form inside a container: its switch-on checks run here (a top-level one's run from its item update).
  const { attributeHandles } = await import("./attribute-access.mjs");
  const handles = plan.formUpdates.some(u => String(u._id).includes("/")) ? attributeHandles(actor) : [];
  if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  if (handles.length) {
    const { onSwitch } = await import("./use-effects.mjs");
    for (const u of plan.formUpdates.filter(x => String(x._id).includes("/"))) {
      const h = handles.find(x => x.id === u._id);
      if (h) await onSwitch({ id: h.id, name: h.name, img: h.img, type: "attribute", system: h.system, parent: actor }, !!u["system.transformed"]);
    }
  }

  const actorUpdate = {};
  if (plan.img && plan.img !== actor.img) actorUpdate.img = plan.img;
  if (plan.token && plan.token !== actor.prototypeToken?.texture?.src) actorUpdate["prototypeToken.texture.src"] = plan.token;
  if (plan.saved) actorUpdate[`flags.${SYSTEM_ID}.${FLAG}`] = plan.saved;
  else actorUpdate[`flags.${SYSTEM_ID}.-=${FLAG}`] = null;
  await actor.update(actorUpdate);

  // Tokens already on the current scene.
  if (plan.token) {
    const tokens = actor.getActiveTokens(false, true).filter(t => t.texture?.src !== plan.token);
    for (const t of tokens) await t.update({ "texture.src": plan.token });
  }
}
