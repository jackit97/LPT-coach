const fs = require('node:fs');
const path = require('node:path');

const htmlPath = path.join(__dirname, '..', 'dist', 'index.html');
let html = fs.readFileSync(htmlPath, 'utf8');

const tags = [
  ['rel="apple-touch-icon"', '<link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />'],
  ['rel="manifest"', '<link rel="manifest" href="/manifest.webmanifest" />'],
  ['rel="icon" type="image/png"', '<link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png" />'],
  ['apple-mobile-web-app-title', '<meta name="apple-mobile-web-app-title" content="LPT Coach" />'],
];

for (const [marker, tag] of tags) {
  if (html.includes(marker)) continue;
  const updated = html.replace('</head>', `  ${tag}\n</head>`);
  if (updated === html) throw new Error('Could not find </head> in the exported web HTML.');
  html = updated;
}

fs.writeFileSync(htmlPath, html);

// Identificativo univoco di questa build: finisce in sw.js, version.json e nel <meta> di index.html.
// L'app confronta il proprio con quello pubblicato e, se diverso, propone l'aggiornamento.
const BUILD_ID = process.env.CF_PAGES_COMMIT_SHA
  ? `${process.env.CF_PAGES_COMMIT_SHA.slice(0, 10)}-${Date.now().toString(36)}`
  : Date.now().toString(36);

const swSrc = path.join(__dirname, '..', 'public', 'sw.js');
const swDest = path.join(__dirname, '..', 'dist', 'sw.js');
if (fs.existsSync(swSrc)) {
  fs.writeFileSync(swDest, fs.readFileSync(swSrc, 'utf8').split('__BUILD_ID__').join(BUILD_ID));
}
fs.writeFileSync(path.join(__dirname, '..', 'dist', 'version.json'), JSON.stringify({ version: BUILD_ID, builtAt: new Date().toISOString() }));
let indexHtml = fs.readFileSync(htmlPath, 'utf8');
indexHtml = indexHtml.replace(/<meta name="app-version"[^>]*>\s*/g, '').replace('</head>', `  <meta name="app-version" content="${BUILD_ID}" />\n</head>`);
fs.writeFileSync(htmlPath, indexHtml);

// Pagina di ritorno OAuth Strava: inserisce l'URL del Worker usato dalla build.
const callbackPath = path.join(__dirname, '..', 'dist', 'strava-callback.html');
if (fs.existsSync(callbackPath)) {
  const apiBase = process.env.EXPO_PUBLIC_API_BASE || 'https://lpt-worker.gc-jack1997.workers.dev';
  fs.writeFileSync(callbackPath, fs.readFileSync(callbackPath, 'utf8').replace('__API_BASE__', apiBase));
}
// impronta (sha256) dello script dentro la pagina di ritorno da Strava, ammesso dalla Content-Security-Policy
const crypto = require('node:crypto');
const inlineHashes = [];
if (fs.existsSync(callbackPath)) {
  for (const match of fs.readFileSync(callbackPath, 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    inlineHashes.push(`'sha256-${crypto.createHash('sha256').update(match[1]).digest('base64')}'`);
  }
}

// Cloudflare Pages: niente cache per i file che decidono l'aggiornamento
const headersPath = path.join(__dirname, '..', 'dist', '_headers');
// Header di sicurezza: l'app carica script solo da se stessa, parla solo con il worker, non puo' essere
// messa dentro un iframe di altri siti (clickjacking) e il browser usa sempre HTTPS.
const apiOrigin = new URL(process.env.EXPO_PUBLIC_API_BASE || 'https://lpt-worker.gc-jack1997.workers.dev').origin;
const csp = [
  "default-src 'self'",
  `script-src 'self' ${inlineHashes.join(' ')}`.trim(),
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "font-src 'self' data:",
  `connect-src 'self' ${apiOrigin} blob: data:`,
  'frame-src https://www.youtube-nocookie.com https://www.youtube.com https://player.vimeo.com https://iframe.videodelivery.net https://iframe.mediadelivery.net',
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');
const securityHeaders = [
  `  Content-Security-Policy: ${csp}`,
  '  Strict-Transport-Security: max-age=31536000',
  '  X-Content-Type-Options: nosniff',
  '  X-Frame-Options: DENY',
  '  Referrer-Policy: strict-origin-when-cross-origin',
  '  Permissions-Policy: geolocation=(), microphone=(), payment=()',
].join('\n');
const headerRules = `/*\n${securityHeaders}\n/sw.js\n  Cache-Control: no-cache\n/version.json\n  Cache-Control: no-store\n/index.html\n  Cache-Control: no-cache\n/\n  Cache-Control: no-cache\n`;
fs.writeFileSync(headersPath, `${fs.existsSync(headersPath) ? `${fs.readFileSync(headersPath, 'utf8')}\n` : ''}${headerRules}`);
console.log(`Build PWA ${BUILD_ID}`);

// Cloudflare Pages non pubblica le cartelle chiamate "node_modules": Expo esporta li' i font delle icone
// (dist/assets/node_modules/@expo/vector-icons/...), quindi in produzione le icone diventavano rettangoli
// con la X. Sposta gli asset in "assets/vendor" e aggiorna i riferimenti nei file generati.
const distDir = path.join(__dirname, '..', 'dist');
const fromAssets = path.join(distDir, 'assets', 'node_modules');
const toAssets = path.join(distDir, 'assets', 'vendor');
if (fs.existsSync(fromAssets)) {
  fs.cpSync(fromAssets, toAssets, { recursive: true });
  fs.rmSync(fromAssets, { recursive: true, force: true });
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
  let rewritten = 0;
  for (const file of walk(distDir)) {
    if (!/\.(js|html|json|css|map)$/.test(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    if (!text.includes('/assets/node_modules/')) continue;
    fs.writeFileSync(file, text.split('/assets/node_modules/').join('/assets/vendor/'));
    rewritten += 1;
  }
  console.log(`Asset spostati in assets/vendor (${rewritten} file aggiornati)`);
}

// Informativa privacy pubblica (/privacy.html): stesso testo della schermata Privacy dell'app (privacy.json),
// richiesta anche da Garmin per l'integrazione con Garmin Connect.
const privacy = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'privacy.json'), 'utf8'));
const esc = (text) => String(text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const sectionsHtml = (list) => list.map(([heading, text]) => `<h2>${esc(heading)}</h2>\n<p>${esc(text)}</p>`).join('\n');
fs.writeFileSync(path.join(distDir, 'privacy.html'), `<!DOCTYPE html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Privacy - LPT Coach</title>
<style>body{font-family:Arial,Helvetica,sans-serif;max-width:760px;margin:0 auto;padding:24px 18px 48px;color:#101828;line-height:1.55}
h1{font-size:26px;margin-bottom:4px}h2{font-size:17px;margin-top:26px}p{margin:6px 0}.meta{color:#667085;font-size:13px}hr{margin:36px 0;border:0;border-top:1px solid #EAECF0}</style>
</head><body>
<h1>Informativa privacy e termini d'uso – LPT Coach</h1>
<p class="meta">Versione ${esc(privacy.versione)} · ai sensi del Regolamento (UE) 2016/679 (GDPR)</p>
${sectionsHtml(privacy.it)}
<hr>
<h1 lang="en">Privacy summary (English)</h1>
${sectionsHtml(privacy.en)}
</body></html>`);
console.log('privacy.html generata');
