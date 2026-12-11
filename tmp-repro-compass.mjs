import puppeteer from 'puppeteer';
import fs from 'fs';

const log = [];
const say = (m) => { log.push(m); console.log(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  headless: 'new',
  args: ['--no-sandbox', '--disable-setuid-sandbox'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1200 });
  page.on('pageerror', (e) => say('[pageerror] ' + e.message));

  await page.goto('http://localhost:5173/', { waitUntil: 'networkidle2', timeout: 60000 });
  await sleep(3000);

  const geomBtn = await page.$('button[title="Geometry tools"]');
  await geomBtn.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await sleep(400);
  await geomBtn.click();
  await sleep(400);
  await page.evaluate(() => {
    const b = Array.from(document.querySelectorAll('button')).find((x) => x.textContent.trim() === 'Compass');
    b.click();
  });
  await sleep(800);

  const sel = '[aria-label="Compass instrument"]';
  const rect = await page.$eval(sel, (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const ring = rect.w / 2 - 50; // ~ radius (110) since zoom=1
  say('compass rect ' + JSON.stringify(rect) + ' center ' + cx + ',' + cy);

  const dumpCircles = async (tag) => {
    const info = await page.evaluate((sel) => {
      const el = document.querySelector(sel);
      const circles = Array.from(el.querySelectorAll('circle')).map((c) => ({
        cx: c.getAttribute('cx'), cy: c.getAttribute('cy'), r: c.getAttribute('r'),
        stroke: c.getAttribute('stroke'), dash: c.getAttribute('stroke-dasharray'), fill: c.getAttribute('fill'),
        sw: c.getAttribute('stroke-width'),
      }));
      const paths = Array.from(el.querySelectorAll('path')).map((p) => p.getAttribute('d'));
      return { circles, paths };
    }, sel);
    say(`--- ${tag} --- circles=${info.circles.length} paths=${info.paths.length}`);
    info.circles.forEach((c) => say('  circle ' + JSON.stringify(c)));
    info.paths.forEach((p) => say('  path ' + p));
  };

  await dumpCircles('before trace');

  // Trace along the ring: start at top (-90deg) and sweep around.
  const startAng = -Math.PI / 2;
  const pt = (a) => ({ x: cx + ring * Math.cos(a), y: cy + ring * Math.sin(a) });
  const p0 = pt(startAng);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  const N = 40;
  for (let i = 1; i <= N; i++) {
    const a = startAng + (i / N) * (Math.PI * 1.9); // ~342 deg sweep
    const p = pt(a);
    await page.mouse.move(p.x, p.y);
    if (i === Math.floor(N * 0.5)) await dumpCircles('mid trace (~171deg)');
    if (i === N) await dumpCircles('near full trace (~342deg)');
    await sleep(15);
  }
  await page.mouse.up();
  await sleep(500);
  await dumpCircles('after trace (committed)');

  await page.screenshot({ path: '/tmp/compass-trace.png' });
  say('screenshot /tmp/compass-trace.png');
} catch (e) {
  say('ERROR ' + e.stack);
} finally {
  fs.writeFileSync('/tmp/compass-dump2.txt', log.join('\n'));
  await browser.close();
}
