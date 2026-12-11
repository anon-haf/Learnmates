import puppeteer from 'puppeteer';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  headless: 'new',
  args: ['--no-sandbox', '--disable-setuid-sandbox'],
});
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 1200 });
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

  const count = await page.evaluate(() => {
    const els = document.querySelectorAll('[aria-label="Compass instrument"]');
    return {
      compassCount: els.length,
      parentInfo: Array.from(els).map((el) => {
        const r = el.getBoundingClientRect();
        const cc = el.querySelectorAll('circle').length;
        return { x: Math.round(r.x), y: Math.round(r.y), w: r.width, h: r.height, circles: cc };
      }),
      allGroupLabels: Array.from(document.querySelectorAll('[role="group"]')).map((g) => g.getAttribute('aria-label')),
    };
  });
  console.log(JSON.stringify(count, null, 2));

  // Now drag radius handle far out to increase radius, then re-count.
  const rect = await page.$eval('[aria-label="Compass instrument"]', (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const handle = await page.$('[aria-label="Drag to change the compass radius"]');
  const hb = await handle.boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
  await page.mouse.down();
  await page.mouse.move(cx + 145, cy, { steps: 10 });
  await page.mouse.up();
  await sleep(400);
  const after = await page.evaluate(() => {
    const els = document.querySelectorAll('[aria-label="Compass instrument"]');
    return Array.from(els).map((el) => {
      const circles = Array.from(el.querySelectorAll('circle')).map((c) => c.getAttribute('r'));
      return { circles };
    });
  });
  console.log('after radius drag:', JSON.stringify(after));
} catch (e) {
  console.log('ERROR', e.message);
} finally {
  await browser.close();
}
