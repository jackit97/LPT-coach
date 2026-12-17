// Anteprima di stampa dentro la pagina (solo web).
// Prima si apriva una nuova finestra con window.open: nella web app installata sulla Home
// (modalita' standalone su iPhone) quella finestra non ha barra ne' bottoni e non si torna
// piu' indietro. Qui invece il documento si sovrappone all'app con una barra
// "Indietro / Salva PDF"; in stampa si vede solo il documento.
// "Salva PDF" crea un vero file PDF (jsPDF + html2canvas, caricati solo quando servono) e lo condivide
// o lo scarica: window.print() nella web app installata su Android non apre nulla.

const OVERLAY_ID = 'lpt-print-view';
const STYLE_ID = 'lpt-print-view-style';

const baseCss = `
#${OVERLAY_ID}{position:fixed;inset:0;z-index:2147483000;background:#e9edf3;overflow:auto;-webkit-overflow-scrolling:touch}
#${OVERLAY_ID} .pv-bar{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:8px;padding:10px 12px;padding-top:max(10px,env(safe-area-inset-top));background:#0B3D91;color:#fff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.18)}
#${OVERLAY_ID} .pv-bar button{appearance:none;border:0;border-radius:10px;padding:9px 14px;font-size:15px;font-weight:700;cursor:pointer;white-space:nowrap;flex-shrink:0}
#${OVERLAY_ID} .pv-back{background:rgba(255,255,255,.16);color:#fff}
#${OVERLAY_ID} .pv-print{background:#fff;color:#0B3D91}
#${OVERLAY_ID} .pv-print[disabled]{opacity:.75;cursor:progress}
#${OVERLAY_ID} .pv-stampa{background:rgba(255,255,255,.16);color:#fff}
#${OVERLAY_ID} .pv-msg{position:sticky;top:58px;z-index:2;margin:8px auto 0;max-width:820px;padding:8px 12px;border-radius:8px;background:#FFF7E6;color:#7A4B00;font:600 13px -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;display:none}
#${OVERLAY_ID} .pv-render{position:absolute;left:-20000px;top:0;width:794px;background:#fff}
#${OVERLAY_ID} .pv-render .pv-page{max-width:none!important;margin:0!important;box-shadow:none!important;border-radius:0!important}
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
  // la stampa del browser resta solo dove c'e' un mouse (computer); su telefono e tablet si salva il file
  const canPrint = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;
  overlay.innerHTML = `
    <div class="pv-bar">
      <button type="button" class="pv-back" aria-label="Torna indietro">‹ Indietro</button>
      <span class="pv-title"></span>
      ${canPrint ? '<button type="button" class="pv-stampa">Stampa</button>' : ''}
      <button type="button" class="pv-print">Salva PDF</button>
    </div>
    <div class="pv-msg" role="status"></div>
    <div class="pv-page">${html}</div>`;
  overlay.querySelector('.pv-title').textContent = title;
  overlay.querySelector('.pv-back').addEventListener('click', closePrintView);
  overlay.querySelector('.pv-stampa')?.addEventListener('click', () => {
    const previousTitle = document.title;
    document.title = title; // nome proposto per il file PDF
    window.print();
    setTimeout(() => { document.title = previousTitle; }, 500);
  });
  const saveButton = overlay.querySelector('.pv-print');
  const message = overlay.querySelector('.pv-msg');
  const showMessage = (text) => { message.textContent = text || ''; message.style.display = text ? 'block' : 'none'; };
  let readyFile = null;
  saveButton.addEventListener('click', async () => {
    showMessage('');
    // file gia' pronto (la condivisione precedente e' scaduta mentre si creava il PDF): si condivide subito
    if (readyFile) {
      await deliverFile(readyFile, title, showMessage);
      return;
    }
    saveButton.disabled = true;
    saveButton.textContent = 'Preparo il PDF…';
    try {
      readyFile = await buildPdfFile(overlay, title);
      const delivered = await deliverFile(readyFile, title, showMessage);
      if (!delivered) {
        saveButton.textContent = 'Apri il PDF';
        return;
      }
    } catch (error) {
      console.error('PDF non creato', error);
      showMessage('Non sono riuscito a creare il PDF. Riprova; da computer puoi usare anche "Stampa".');
    } finally {
      saveButton.disabled = false;
      if (saveButton.textContent === 'Preparo il PDF…') saveButton.textContent = 'Salva PDF';
    }
  });
  document.body.appendChild(overlay);

  window.__lptPrintKeyHandler = (event) => { if (event.key === 'Escape') closePrintView(); };
  window.addEventListener('keydown', window.__lptPrintKeyHandler);
  return true;
}

// ---- PDF vero (file) ----
const A4_WIDTH_PX = 794; // larghezza della pagina A4 a 96 dpi
const MARGIN_MM = 12;

const safeFileName = (title) => `${String(title || 'Documento').replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim() || 'Documento'}.pdf`;

async function buildPdfFile(overlay, title) {
  const [{ jsPDF }, html2canvasModule] = await Promise.all([import('jspdf'), import('html2canvas')]);
  const html2canvas = html2canvasModule.default || html2canvasModule;

  // copia del documento larga come un foglio A4, fuori dallo schermo, con gli stessi stili
  const holder = document.createElement('div');
  holder.className = 'pv-render';
  holder.appendChild(overlay.querySelector('.pv-page').cloneNode(true));
  overlay.appendChild(holder);
  try {
    const page = holder.firstChild;
    const pageMmWidth = 210 - MARGIN_MM * 2;
    const pageMmHeight = 297 - MARGIN_MM * 2;
    const pxPerMm = A4_WIDTH_PX / pageMmWidth;
    const pagePx = Math.floor(pageMmHeight * pxPerMm);

    const scale = Math.min(2, Math.max(1.5, window.devicePixelRatio || 1));
    // punti in cui si puo' andare a capo, misurati sulla copia che html2canvas disegna (stessa larghezza A4,
    // quindi stesso impaginato): subito prima o dopo un blocco, mai dentro un blocco da tenere intero
    // (un pasto, una riga di tabella, o quanto un documento marca con la classe pv-keep)
    const KEEP = '.meal, .pv-keep, tr';
    let total = 0;
    let sortedCuts = [];
    const measure = (clonedPage) => {
      const top = clonedPage.getBoundingClientRect().top;
      total = Math.ceil(clonedPage.getBoundingClientRect().height);
      const cuts = new Set([total]);
      clonedPage.querySelectorAll('*').forEach((el) => {
        const keeper = el.parentElement?.closest(KEEP);
        if (keeper && clonedPage.contains(keeper)) return;
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0) return;
        cuts.add(Math.max(1, Math.round(rect.top - top) - 3));
        cuts.add(Math.round(rect.bottom - top));
      });
      // titoli (giorno, sezione) attaccati a quello che segue: niente tagli tra il titolo e il blocco dopo
      const glued = [];
      clonedPage.querySelectorAll('h1, h2, h3, h4, .day-head, .pv-keep-next').forEach((el) => {
        const head = el.closest('.day-head') || el;
        const rect = head.getBoundingClientRect();
        // dal titolo fino a 140 px sotto: sulla stessa pagina c'e' almeno l'inizio del primo blocco che segue
        glued.push([Math.round(rect.top - top) - 1, Math.round(rect.bottom - top) + 140]);
      });
      sortedCuts = [...cuts].filter((y) => y > 0 && y <= total && !glued.some(([from, to]) => y > from && y < to)).sort((a, b) => a - b);
    };
    const canvas = await html2canvas(page, {
      scale, backgroundColor: '#ffffff', useCORS: true, logging: false, width: A4_WIDTH_PX, windowWidth: A4_WIDTH_PX,
      onclone: (_doc, clonedPage) => measure(clonedPage),
    });
    const factor = canvas.width / A4_WIDTH_PX;
    total = Math.min(total || canvas.height / factor, canvas.height / factor);

    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    pdf.setProperties({ title });
    let start = 0;
    let first = true;
    while (start < total - 2) {
      const limit = start + pagePx;
      let end = total;
      if (limit < total) {
        const candidates = sortedCuts.filter((y) => y > start + pagePx * 0.4 && y <= limit);
        end = candidates.length ? candidates[candidates.length - 1] : limit;
      }
      const slice = document.createElement('canvas');
      slice.width = canvas.width;
      slice.height = Math.max(1, Math.round((end - start) * factor));
      const ctx = slice.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, slice.width, slice.height);
      ctx.drawImage(canvas, 0, Math.round(start * factor), canvas.width, slice.height, 0, 0, canvas.width, slice.height);
      if (!first) pdf.addPage();
      pdf.addImage(slice.toDataURL('image/jpeg', 0.92), 'JPEG', MARGIN_MM, MARGIN_MM, pageMmWidth, (end - start) / pxPerMm);
      first = false;
      start = end;
    }
    const blob = pdf.output('blob');
    return new File([blob], safeFileName(title), { type: 'application/pdf' });
  } finally {
    holder.remove();
  }
}

// telefono: foglio di condivisione (Salva su File/Drive, WhatsApp, email...); computer: download.
// false = la condivisione ha chiesto un nuovo tocco (il file e' pronto, il pulsante diventa "Apri il PDF")
async function deliverFile(file, title, showMessage) {
  const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return true;
    } catch (error) {
      if (error?.name === 'AbortError') return true; // chiuso dall'utente
      if (error?.name === 'NotAllowedError') {
        showMessage('Il PDF è pronto: tocca "Apri il PDF" per salvarlo o condividerlo.');
        return false;
      }
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  showMessage(touch ? 'PDF scaricato: lo trovi nei Download del telefono.' : '');
  return true;
}
