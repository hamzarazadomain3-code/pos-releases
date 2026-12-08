// The live check of the keep-alive fix:
//   1. the app's own bundle pings the origin (the request must appear)
//   2. after a LONG idle the POST /api/rpc still works
//   3. NO net::ERR_QUIC_PROTOCOL_ERROR in the console
const puppeteer = require('puppeteer');
const BASE = 'https://rokar-pos.bakery-saas.workers.dev';

function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

(async () => {
  const browser = await puppeteer.launch({
    headless: false,
    executablePath: 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    args: ['--no-first-run', '--no-default-browser-check'],
  });
  const page = await browser.newPage();
  const cdp = await page.target().createCDPSession();
  await cdp.send('Network.enable');

  const pings = [];
  const failures = [];
  const protocols = {};
  cdp.on('Network.requestWillBeSent', (e) => {
    if (e.request.url.includes('/app/ping.txt')) pings.push(Date.now());
  });
  cdp.on('Network.responseReceived', (e) => {
    protocols[e.response.protocol] = (protocols[e.response.protocol] || 0) + 1;
  });
  cdp.on('Network.loadingFailed', (e) => failures.push(e.errorText + ' <- ' + (e.requestId || '')));

  const consoleErrors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || /ERR_/.test(m.text())) consoleErrors.push(m.text().slice(0, 140));
  });

  console.log('loading the live app ...');
  await page.goto(BASE + '/app/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await wait(4000);

  const t0 = Date.now();
  console.log('waiting 95 s (the old idle timeout was ~60-70 s) ...');
  await wait(95000);

  const elapsed = Math.round((Date.now() - t0) / 1000);
  console.log(`pings sent by the app: ${pings.length} in ${elapsed}s`);
  if (pings.length) {
    const gaps = pings.slice(1).map((p, i) => Math.round((p - pings[i]) / 1000));
    console.log('  ping gaps (s):', gaps.join(', '));
  }

  console.log('now the POST that used to die:');
  const t1 = Date.now();
  const r = await page.evaluate(async () => {
    try {
      const res = await fetch('/api/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channel: 'settings:getAll', args: [] }),
      });
      return { ok: true, status: res.status };
    } catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) }; }
  });
  console.log(`  POST /api/rpc: ${Date.now() - t1}ms -> ${r.ok ? 'OK ' + r.status : 'FAILED (' + r.error + ')'}`);

  console.log('protocols:', JSON.stringify(protocols));
  console.log('network failures:', failures.length ? failures : '(none)');
  console.log('console errors:', consoleErrors.length ? consoleErrors : '(none)');
  const quic = consoleErrors.filter((e) => /QUIC|ERR_QUIC/i.test(e));
  console.log(quic.length ? '*** QUIC ERRORS STILL PRESENT ***' : '*** NO QUIC ERRORS ***');

  await browser.close();
})().catch((e) => { console.error('crashed:', e); process.exit(1); });
