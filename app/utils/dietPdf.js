// Documento stampabile della dieta (anteprima in-app -> "Salva PDF").
import { MEAL_TYPES, MEAL_COLORS, foodMacros, mealMacros, toNumber } from './nutrition';
import { MEAL_ICON_PATHS } from './mealIconPaths';

const esc = (text) => String(text ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const multiline = (text) => esc(text).replace(/\n/g, '<br>');
const r = (value) => Math.round(value || 0);
const fmtDate = (value) => (value ? new Date(`${String(value).slice(0, 10)}T12:00:00`).toLocaleDateString('it-IT', { day: '2-digit', month: 'long', year: 'numeric' }) : '—');
const DAY_LABELS = { Lunedi: 'Lunedì', Martedi: 'Martedì', Mercoledi: 'Mercoledì', Giovedi: 'Giovedì', Venerdi: 'Venerdì', Sabato: 'Sabato', Domenica: 'Domenica' };
// icona a linea del pasto, nel colore del pasto
const mealIco = (type) => `<span class="meal-ico"><svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="${MEAL_ICON_PATHS[type] || MEAL_ICON_PATHS.Cena}"/></svg></span>`;

// barra P/C/G in proporzione alle calorie di ciascun macro
function macroBar(m) {
  const p = m.proteins * 4; const c = m.carbs * 4; const f = m.fat * 9;
  const total = p + c + f;
  if (!total) return '';
  const pct = (value) => ((value / total) * 100).toFixed(1);
  return `<div class="bar"><span class="b-p" style="width:${pct(p)}%"></span><span class="b-c" style="width:${pct(c)}%"></span><span class="b-f" style="width:${pct(f)}%"></span></div>`;
}

const macroChips = (m, showKcal) => `
  <div class="chips">
    ${showKcal ? `<span class="chip chip-k"><b>${r(m.kcal)}</b> kcal</span>` : ''}
    <span class="chip chip-p"><i></i>P <b>${r(m.proteins)}</b> g</span>
    <span class="chip chip-c"><i></i>C <b>${r(m.carbs)}</b> g</span>
    <span class="chip chip-f"><i></i>G <b>${r(m.fat)}</b> g</span>
  </div>`;

export function buildDietPrint({ diet, meals, plannedDays, dayTotals, target, showKcal, hasStructured }) {
  const title = diet.nome || 'Piano alimentare';

  const overview = hasStructured && plannedDays.length > 1 ? `
    <section class="overview">
      <h3>Riepilogo settimanale</h3>
      <table>
        <thead><tr><th>Giorno</th>${showKcal ? '<th>kcal</th>' : ''}<th>Prot.</th><th>Carb.</th><th>Grassi</th></tr></thead>
        <tbody>${plannedDays.map((day) => {
          const t = dayTotals[day];
          return `<tr><td>${DAY_LABELS[day] || day}</td>${showKcal ? `<td><b>${r(t.kcal)}</b></td>` : ''}<td>${r(t.proteins)} g</td><td>${r(t.carbs)} g</td><td>${r(t.fat)} g</td></tr>`;
        }).join('')}</tbody>
      </table>
    </section>` : '';

  const days = plannedDays.map((day) => {
    const dayMeals = meals.filter((meal) => meal.giorno_settimana === day)
      .sort((a, b) => MEAL_TYPES.indexOf(a.tipopasto) - MEAL_TYPES.indexOf(b.tipopasto));
    const t = dayTotals[day];
    const mealsHtml = dayMeals.map((meal) => {
      const totals = mealMacros(meal);
      const color = MEAL_COLORS[meal.tipopasto] || '#0B3D91';
      const foods = meal.alimenti.length ? `
        <table class="foods"><tbody>${meal.alimenti.map((item) => `
          <tr><td class="f-name">${esc(item.food.product_name)}</td><td class="f-g">${toNumber(item.grams)} g</td>${showKcal ? `<td class="f-k">${r(foodMacros(item).kcal)} kcal</td>` : ''}</tr>`).join('')}
        </tbody></table>` : '';
      return `
        <div class="meal" style="--mc:${color};--mcb:${color}1F">
          <div class="meal-head">
            ${mealIco(meal.tipopasto)}
            <span class="meal-name">${esc(meal.tipopasto)}</span>
            ${meal.alimenti.length ? `<span class="meal-tot">${showKcal ? `<b>${r(totals.kcal)} kcal</b> · ` : ''}P ${r(totals.proteins)} · C ${r(totals.carbs)} · G ${r(totals.fat)}</span>` : ''}
          </div>
          ${foods}
          ${meal.manuale ? `<div class="meal-note">${multiline(meal.manuale)}</div>` : ''}
        </div>`;
    }).join('');
    return `
      <section class="day">
        <div class="day-head">
          <h2>${DAY_LABELS[day] || day}</h2>
          ${hasStructured ? macroChips(t, showKcal) : ''}
        </div>
        ${hasStructured ? macroBar(t) : ''}
        ${mealsHtml}
      </section>`;
  }).join('');

  const html = `
    <header class="hero">
      <div class="brand"><img src="/icon-192.png" alt="" onerror="this.style.display='none'"><span>LPT COACH</span></div>
      <div class="kicker">Piano alimentare</div>
      <h1>${esc(title)}</h1>
      <div class="period">${fmtDate(diet.datainizio)} → ${fmtDate(diet.datafine)}</div>
      ${target && (target.kcal || target.proteins) ? `
        <div class="targets">
          ${showKcal && target.kcal ? `<div><small>Obiettivo</small><b>${r(target.kcal)}</b><span>kcal/giorno</span></div>` : ''}
          ${target.proteins ? `<div><small>Proteine</small><b>${r(target.proteins)}</b><span>g</span></div>` : ''}
          ${target.carbs ? `<div><small>Carboidrati</small><b>${r(target.carbs)}</b><span>g</span></div>` : ''}
          ${target.fat ? `<div><small>Grassi</small><b>${r(target.fat)}</b><span>g</span></div>` : ''}
        </div>` : ''}
    </header>
    <main class="doc">
      ${diet.notegenerali ? `<section class="notes"><h3>Indicazioni del coach</h3><p>${multiline(diet.notegenerali)}</p></section>` : ''}
      ${overview}
      ${days || '<p class="empty">Nessun pasto inserito.</p>'}
      ${hasStructured ? '<div class="legend"><span class="lp"></span>Proteine <span class="lc"></span>Carboidrati <span class="lf"></span>Grassi</div>' : ''}
    </main>
    <footer class="foot">Generato con LPT Coach · ${new Date().toLocaleDateString('it-IT', { day: '2-digit', month: 'long', year: 'numeric' })}</footer>`;

  const css = `
.pv-page{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;color:#101828;-webkit-print-color-adjust:exact;print-color-adjust:exact;--p:#2563EB;--c:#F59E0B;--f:#DB2777}
.pv-page *{box-sizing:border-box}
.pv-page .hero{background:linear-gradient(135deg,#082B66 0%,#0B3D91 55%,#2563EB 100%);color:#fff;padding:26px 30px 24px}
.pv-page .brand{display:flex;align-items:center;gap:8px;font-size:11px;font-weight:800;letter-spacing:2px;opacity:.9}
.pv-page .brand img{width:26px;height:26px;border-radius:7px;background:#fff}
.pv-page .kicker{margin-top:18px;font-size:12px;text-transform:uppercase;letter-spacing:1.5px;opacity:.75;font-weight:700}
.pv-page h1{margin:4px 0 6px;font-size:28px;line-height:1.15;font-weight:800}
.pv-page .period{font-size:14px;opacity:.85}
.pv-page .targets{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}
.pv-page .targets div{background:rgba(255,255,255,.13);border:1px solid rgba(255,255,255,.22);border-radius:12px;padding:8px 14px;min-width:96px}
.pv-page .targets small{display:block;font-size:10px;text-transform:uppercase;letter-spacing:1px;opacity:.8;font-weight:700}
.pv-page .targets b{font-size:20px;font-weight:800;margin-right:3px}
.pv-page .targets span{font-size:12px;opacity:.85}
.pv-page .doc{padding:22px 30px 8px}
.pv-page h3{margin:0 0 10px;font-size:12px;text-transform:uppercase;letter-spacing:1.2px;color:#667085;font-weight:800}
.pv-page .notes{background:#FFF8EB;border:1px solid #FDE7C2;border-left:4px solid #F59E0B;border-radius:10px;padding:14px 16px;margin-bottom:20px;break-inside:avoid}
.pv-page .notes p{margin:0;font-size:14px;line-height:1.55;color:#344054}
.pv-page .overview{margin-bottom:22px;break-inside:avoid}
.pv-page .overview table{width:100%;border-collapse:separate;border-spacing:0;font-size:13px;border:1px solid #E2E6ED;border-radius:10px;overflow:hidden}
.pv-page .overview th{background:#EEF1F6;color:#475467;font-size:11px;text-transform:uppercase;letter-spacing:.6px;text-align:left;padding:8px 12px}
.pv-page .overview td{padding:8px 12px;border-top:1px solid #EEF1F6}
.pv-page .overview tr:nth-child(even) td{background:#FAFBFC}
.pv-page .day{margin-bottom:24px}
.pv-page .day-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;border-bottom:2px solid #0B3D91;padding-bottom:6px;break-after:avoid}
.pv-page h2{margin:0;font-size:20px;color:#0B3D91;font-weight:800}
.pv-page .chips{display:flex;flex-wrap:wrap;gap:6px}
.pv-page .chip{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:#344054;background:#F4F6F9;border-radius:999px;padding:3px 10px}
.pv-page .chip i{width:8px;height:8px;border-radius:50%;display:inline-block}
.pv-page .chip-k{background:#0B3D91;color:#fff}
.pv-page .chip-p i{background:var(--p)} .pv-page .chip-c i{background:var(--c)} .pv-page .chip-f i{background:var(--f)}
.pv-page .bar{display:flex;height:6px;border-radius:999px;overflow:hidden;margin:8px 0 4px;background:#EEF1F6}
.pv-page .bar span{display:block;height:100%}
.pv-page .b-p{background:var(--p)} .pv-page .b-c{background:var(--c)} .pv-page .b-f{background:var(--f)}
.pv-page .meal{margin-top:12px;border:1px solid #E2E6ED;border-left:5px solid var(--mc);border-radius:10px;padding:10px 14px;break-inside:avoid}
.pv-page .meal-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.pv-page .meal-ico{width:30px;height:30px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;color:var(--mc);background:var(--mcb);flex:none}
.pv-page .meal-ico svg{display:block}
.pv-page .meal-name{font-size:15px;font-weight:800;color:var(--mc);text-transform:uppercase;letter-spacing:.6px}
.pv-page .meal-tot{margin-left:auto;font-size:12px;color:#667085}
.pv-page .meal-tot b{color:#101828}
.pv-page .foods{width:100%;border-collapse:collapse;margin-top:6px;font-size:14px}
.pv-page .foods td{padding:6px 0;border-top:1px dashed #E2E6ED;vertical-align:top}
.pv-page .foods tr:first-child td{border-top:0}
.pv-page .f-name{color:#101828;padding-right:10px}
.pv-page .f-g{text-align:right;font-weight:800;white-space:nowrap;width:70px}
.pv-page .f-k{text-align:right;color:#667085;font-size:12px;white-space:nowrap;width:78px}
.pv-page .meal-note{margin-top:6px;font-size:13px;line-height:1.5;color:#475467;background:#F8FAFC;border-radius:8px;padding:8px 10px}
.pv-page .legend{display:flex;align-items:center;gap:6px;font-size:11px;color:#667085;margin:4px 0 0}
.pv-page .legend span{width:10px;height:10px;border-radius:3px;display:inline-block;margin-left:6px}
.pv-page .lp{background:var(--p)} .pv-page .lc{background:var(--c)} .pv-page .lf{background:var(--f)}
.pv-page .empty{color:#667085;text-align:center;padding:30px 0}
.pv-page .foot{padding:14px 30px 22px;font-size:11px;color:#98A2B3;text-align:center;border-top:1px solid #EEF1F6;margin-top:10px}
@media (max-width:520px){.pv-page .overview th,.pv-page .overview td{padding:7px 8px;font-size:12px}.pv-page .hero{padding:22px 18px}.pv-page .doc{padding:18px 16px 4px}.pv-page h1{font-size:24px}.pv-page .meal-tot{margin-left:0;width:100%}}
@media print{.pv-page .day{break-before:auto}.pv-page h2{break-after:avoid}}`;

  return { title, html, css };
}
