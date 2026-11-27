const { chromium } = require('playwright');
const path = require('path');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  await page.goto('file://' + path.resolve(__dirname, '..', 'reports', 'functional.html').replace(/\\/g, '/'));
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: path.resolve(__dirname, '..', 'docs', 'htmlextra-report.png') });
  await browser.close();
})();
