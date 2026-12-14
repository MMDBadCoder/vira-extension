import { chromium, test as base, type BrowserContext } from '@playwright/test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { watchWorkerErrors } from './worker-errors';

export function observeBrowser(context: BrowserContext) {
  const log: string[] = [];
  const errors: string[] = [];
  context.on('console', (message) => {
    const entry = `[${message.type()}] ${message.location().url} ${message.text()}`;
    log.push(entry);
    if (message.type() === 'error') errors.push(entry);
  });
  context.on('weberror', (event) => {
    const error = event.error();
    const entry = `[uncaught] ${event.location().url || event.page()?.url() || ''} ${error.stack ?? error.message}`;
    log.push(entry);
    errors.push(entry);
  });
  return { log, errors };
}

export const test = base.extend<{
  extension: {
    context: BrowserContext;
    profile: string;
    extensionId: string;
    errors: string[];
  };
}>({
  extension: async ({}, use, info) => {
    const extensionPath = resolve('.output/chrome-mv3');
    const profile = await mkdtemp(join(tmpdir(), 'vira-chromium-'));
    let context: BrowserContext | undefined;
    let closeWorkerDiagnostics: (() => void) | undefined;
    try {
      await mkdir(join(profile, 'Default'));
      await writeFile(join(profile, 'Default/Preferences'),
        JSON.stringify({ extensions: { ui: { developer_mode: true } } }));
      context = await chromium.launchPersistentContext(profile, {
        channel: 'chromium',
        ignoreDefaultArgs: ['--disable-back-forward-cache'],
        headless: process.env.VIRA_HEADED !== '1',
        viewport: { width: 420, height: 360 },
        args: [
          `--disable-extensions-except=${extensionPath}`,
          `--load-extension=${extensionPath}`,
          '--remote-debugging-address=127.0.0.1',
          '--remote-debugging-port=0',
        ],
      });
      const { log, errors } = observeBrowser(context);
      closeWorkerDiagnostics = await watchWorkerErrors(profile, (entry) => {
        log.push(entry);
        errors.push(entry);
      });
      await context.tracing.start({ screenshots: true, snapshots: true, sources: true });
      try {
        const worker = context.serviceWorkers().find((worker) => worker.url().startsWith('chrome-extension://')) ??
          await context.waitForEvent('serviceworker', {
            predicate: (worker) => worker.url().startsWith('chrome-extension://'),
          });
        await use({ context, profile, extensionId: new URL(worker.url()).hostname, errors });
      } finally {
        await mkdir(info.outputDir, { recursive: true });
        const consolePath = info.outputPath('browser-console.log');
        await writeFile(consolePath, log.join('\n') + '\n');
        await info.attach('browser console', { path: consolePath, contentType: 'text/plain' });

        const failed = info.status !== info.expectedStatus || errors.length > 0;
        if (failed) {
          const tracePath = info.outputPath('trace.zip');
          await context.tracing.stop({ path: tracePath });
          await info.attach('trace', { path: tracePath, contentType: 'application/zip' });

          await Promise.all(context.pages().map(async (page, index) => {
            try {
              const screenshot = info.outputPath(`failure-page-${index}.png`);
              await page.screenshot({ path: screenshot, timeout: 3_000 });
              await info.attach(`failure-page-${index}`, { path: screenshot, contentType: 'image/png' });
            } catch (error) {
              await info.attach(`failure-page-${index}-capture-error`, { body: String(error), contentType: 'text/plain' });
            }
          }));
        } else {
          await context.tracing.stop();
        }

        if (errors.length) throw new Error(`Browser runtime errors:\n${errors.join('\n')}`);
      }
    } finally {
      try {
        closeWorkerDiagnostics?.();
        await context?.close();
      } finally {
        await rm(profile, { recursive: true, force: true, maxRetries: 3 });
      }
    }
  },
});
