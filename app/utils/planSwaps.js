// Passaggio di dati dall'editor di un allenamento all'editor del piano aperto sotto:
// esercizio cambiato "in tutto il piano" = alcuni allenamenti sostituiti da una versione "solo piano".
let pending = [];

export function pushPlanSwaps(copies = [], templates = []) {
  const info = new Map(templates.map((template) => [template.templateid, template]));
  copies.forEach((copy) => pending.push({ da: copy.da, a: copy.a, template: info.get(copy.a) || null }));
  templates.forEach((template) => pending.push({ da: template.templateid, a: template.templateid, template }));
}

export function takePlanSwaps() {
  const out = pending;
  pending = [];
  return out;
}
