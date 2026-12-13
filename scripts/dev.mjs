import { chromium } from '@playwright/test';
import { createServer } from 'wxt';
import { rmSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const server = await createServer({ browser: 'chrome', manifestVersion: 3 });
const profile = await mkdtemp(join(tmpdir(), 'vira-dev-'));
let context;

// Vite can exit the process on SIGTERM before asynchronous teardown finishes.
process.once('exit', () => rmSync(profile, { recursive: true, force: true, maxRetries: 3 }));

async function stop() {
  try {
    try {
      await context?.close();
    } finally {
      await server.stop();
    }
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  }
}

try {
  await mkdir(join(profile, 'Default'));
  await writeFile(join(profile, 'Default/Preferences'),
    JSON.stringify({ extensions: { ui: { developer_mode: true } } }));
  await server.start();
  const extension = resolve('.output/chrome-mv3-dev');
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    handleSIGINT: false,
    handleSIGTERM: false,
    args: [
      `--disable-extensions-except=${extension}`,
      `--load-extension=${extension}`,
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=9222',
    ],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout: 10_000 });
  const popup = await context.newPage();
  await popup.goto(new URL('popup.html', worker.url()).href);
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  console.log(`Vira installed. DevTools MCP endpoint http://127.0.0.1:9222 (${popup.url()})`);
} catch (error) {
  await stop();
  throw error;
}
