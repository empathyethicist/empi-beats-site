#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function loadPlaywright() {
  try {
    return require('playwright');
  } catch (error) {
    const cachedPath = '/home/dylan/.npm/_npx/e41f203b7505f1fb/node_modules/playwright';
    return require(cachedPath);
  }
}

const { chromium } = loadPlaywright();

const url = process.argv[2] || 'http://127.0.0.1:1328/studio/';
const outputDir = process.argv[3] || path.resolve(__dirname, '..', 'public', 'studio-visual-smoke');
const chromiumExecutable = process.env.CHROMIUM_BIN || '/usr/bin/chromium-browser';

const viewports = [
  { name: 'desktop', width: 1440, height: 1100 },
  { name: 'mobile', width: 390, height: 1200 },
];

async function assertVisibleRegion(page, region) {
  const locator = page.locator(`[data-studio-region="${region}"]`).first();
  await locator.waitFor({ state: 'visible', timeout: 5000 });
  const box = await locator.boundingBox();
  assert.ok(box && box.width > 0 && box.height > 0, `${region} must have visible dimensions`);
}

async function assertNoHorizontalOverflow(page, viewportName) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(
    overflow.scrollWidth <= overflow.clientWidth + 2,
    `${viewportName} has horizontal overflow: ${overflow.scrollWidth} > ${overflow.clientWidth}`
  );
}

async function run() {
  fs.mkdirSync(outputDir, { recursive: true });
  const browser = await chromium.launch({
    executablePath: chromiumExecutable,
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  try {
    for (const viewport of viewports) {
      const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } });
      await page.goto(url, { waitUntil: 'networkidle' });
      for (const region of ['transport', 'workspace', 'source-browser', 'arrangement', 'inspector', 'mixer']) {
        await assertVisibleRegion(page, region);
      }
      await assertNoHorizontalOverflow(page, viewport.name);
      await page.screenshot({
        path: path.join(outputDir, `studio-${viewport.name}.png`),
        fullPage: true,
      });
      await page.close();
    }
  } finally {
    await browser.close();
  }
  console.log(`studio visual smoke ok: ${outputDir}`);
}

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
