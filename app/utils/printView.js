// Anteprima di stampa dentro la pagina (solo web).
// Prima si apriva una nuova finestra con window.open: nella web app installata sulla Home
// (modalita' standalone su iPhone) quella finestra non ha barra ne' bottoni e non si torna
// piu' indietro. Qui invece il documento si sovrappone all'app con una barra
// "Indietro / Salva PDF"; in stampa si vede solo il documento.

const OVERLAY_ID = 'lpt-print-view';
const STYLE_ID = 'lpt-print-view-style';

const baseCss = `
#${OVERLAY_ID}{position:fixed;inset:0;z-index:2147483000;background:#e9edf3;overflow:auto;-webkit-overflow-scrolling:touch}
#${OVERLAY_ID} .pv-bar{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:8px;padding:10px 12px;padding-top:max(10px,env(safe-area-inset-top));background:#0B3D91;color:#fff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.18)}
#${OVERLAY_ID} .pv-bar button{appearance:none;border:0;border-radius:10px;padding:9px 14px;font-size:15px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0}
#${OVERLAY_ID} .pv-back{background:rgba(255,255,255,.16);color:#fff}
#${OVERLAY_ID} .pv-print{background:#fff;color:#0B3D91}
#${OVERLAY_ID} .pv-title{flex:1;font-size:14px;font-weight:600;opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
#${OVERLAY_ID} .pv-page{max-width:820px;margin:16px auto 40px;background:#fff;box-shadow:0 6px 24px rgba(16,24,40,.12);border-radius:6px;overflow:hidden}
@media (max-width:860px){#${OVERLAY_ID} .pv-page{margin:0;border-radius:0;box-shadow:none}}
@media print{
  @page{size:A4;margin:12mm}
  html,body{height:auto!important;overflow:visible!important;background:#fff!important}
  body>*:not(#${OVERLAY_ID}){display:none!important}
  #${OVERLAY_ID}{position:static!important;inset:auto;overflow:visible!important;background:#fff!important}
  #${OVERLAY_ID} .pv-bar{display:none!important}
  #${OVERLAY_ID} .pv-page{max-width:none;margin:0;box-shadow:none;border-radius:0;overflow:visible}
}`;

export function closePrintView() {
  if (typeof document === 'undefined') return;
  document.getElementById(OVERLAY_ID)?.remove();
  document.getElementById(STYLE_ID)?.remove();
  if (typeof window !== 'undefined' && window.__lptPrintKeyHandler) {
    window.removeEventListener('keydown', window.__lptPrintKeyHandler);
    window.__lptPrintKeyHandler = null;
  }
}

// html: corpo del documento; css: stili del documento (scrivili con il prefisso .pv-page)
export function openPrintView({ title = 'Documento', html, css = '' }) {
  if (typeof document === 'undefined') return false;
  closePrintView();

  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = baseCss + css;
  document.head.appendChild(style);

  const overlay = document.createElement('div');
  overlay.id = OVERLAY_ID;
  overlay.innerHTML = `
    <div class="pv-bar">
      <button type="button" class="pv-back" aria-label="Torna indietro">‹ Indietro</button>
      <span class="pv-title"></span>
      <button type="button" class="pv-print">Salva PDF</button>
    </div>
    <div class="pv-page">${html}</div>`;
  overlay.querySelector('.pv-title').textContent = title;
  overlay.querySelector('.pv-back').addEventListener('click', closePrintView);
  overlay.querySelector('.pv-print').addEventListener('click', () => {
    const previousTitle = document.title;
    document.title = title; // nome proposto per il file PDF
    window.print();
    setTimeout(() => { document.title = previousTitle; }, 500);
  });
  document.body.appendChild(overlay);

  window.__lptPrintKeyHandler = (event) => { if (event.key === 'Escape') closePrintView(); };
  window.addEventListener('keydown', window.__lptPrintKeyHandler);
  return true;
}
