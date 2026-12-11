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
  await sleep(1000);

  // compass center in viewport + page coords
  const geo = await page.evaluate(() => {
    const el = document.querySelector('[aria-label="Compass instrument"]');
    const r = el.getBoundingClientRect();
    return {
      vx: r.x, vy: r.y, w: r.width, h: r.height,
      sx: window.scrollX, sy: window.scrollY,
    };
  });
  const cxV = geo.vx + geo.w / 2;
  const cyV = geo.vy + geo.h / 2;
  const cxP = cxV + geo.sx;
  const cyP = cyV + geo.sy;
  const clip = { x: Math.round(cxP - 165), y: Math.round(cyP - 165), width: 330, height: 330 };
  console.log('compass viewport center', cxV, cyV, 'page center', cxP, cyP, 'scroll', geo.sx, geo.sy);

  const scan = async (tag, buf) => {
    const dataUrl = 'data:image/png;base64,' + buf.toString('base64');
    const res = await page.evaluate(async (dataUrl) => {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, img.width, img.height).data;
      const ccx = img.width / 2, ccy = img.height / 2;
      const blueHist = {}, grayHist = {};
      for (let y = 0; y < img.height; y++) {
        for (let x = 0; x < img.width; x++) {
          const i = (y * img.width + x) * 4;
          const r = d[i], g = d[i + 1], b = d[i + 2], a = d[i + 3];
          if (a < 10) continue;
          const dist = Math.round(Math.hypot(x - ccx, y - ccy));
          const isBlue = b > 130 && (b - r) > 55 && g < 200;
          const isGrayish = Math.abs(r - g) < 20 && Math.abs(g - b) < 25 && r > 60 && r < 210;
          if (isBlue) blueHist[dist] = (blueHist[dist] || 0) + 1;
          else if (isGrayish) grayHist[dist] = (grayHist[dist] || 0) + 1;
        }
      }
      const top = (h, n) => Object.entries(h).map(([k, v]) => [Number(k), v]).sort((a, b) => b[1] - a[1]).slice(0, n);
      return { blue: top(blueHist, 8), gray: top(grayHist, 8) };
    }, dataUrl);
    console.log(`\n=== ${tag} ===`);
    console.log('  BLUE radius peaks (dist:count):', res.blue.map(([r, c]) => `${r}:${c}`).join('  '));
    console.log('  GRAY radius peaks (dist:count):', res.gray.map(([r, c]) => `${r}:${c}`).join('  '));
  };

  const shot = async () => await page.screenshot({ clip, encoding: 'binary' });

  await scan('BEFORE trace (radius 110)', await shot());
} catch (e) {
  console.log('ERROR', e.stack);
} finally {
  await browser.close();
}
