import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from './browser';

test('toolbar popup, options and persistent activation across extension reload', async ({ extension }, info) => {
  const { context, extensionId } = extension;
  const popupUrl = `chrome-extension://${extensionId}/popup.html`;
  const popup = await context.newPage();
  await popup.goto(popupUrl);
  const manifest = await popup.evaluate(() => chrome.runtime.getManifest());
  expect(manifest).toMatchObject({
    manifest_version: 3,
    name: 'ویرا — دستیار هوشمند نگارش',
    action: { default_popup: 'popup.html' },
    options_ui: { page: 'options.html' },
  });
  await expect(popup.getByRole('heading', { name: 'ویرا' })).toBeVisible();
  await expect(popup.locator('html')).toHaveAttribute('dir', 'rtl');
  const toggle = popup.getByRole('checkbox', { name: 'فعال‌سازی دستیار نگارش' });
  await expect(toggle).not.toBeChecked();
  const optionsOpened = context.waitForEvent('page');
  await popup.getByRole('button', { name: 'تنظیمات', exact: true }).click();
  const options = await optionsOpened;
  await expect(options.getByRole('heading', { name: 'تنظیمات ویرا' })).toBeVisible();
  await options.locator('nav a[href="#provider"]').click();
  await options.getByLabel('آدرس پایه API').fill('https://example.test/v1');
  await options.getByLabel('شناسه مدل').fill('available-model');
  // Simulate consent in this separate offline test. The provider test independently uses an HTTP fixture.
  await options.evaluate(() => { chrome.permissions.request = async () => true; });
  await options.getByRole('button', { name: 'ذخیره تنظیمات' }).click();
  await expect(options.locator('#save-toast')).toHaveText('تنظیمات ذخیره شد.');
  await expect(options.locator('#save-toast')).toBeEmpty({ timeout: 5000 });
  await toggle.check();
  await expect(toggle).toBeChecked();
  const screenshot = await popup.screenshot({ path: info.outputPath('popup.png') });
  expect(screenshot.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  await info.attach('popup', { path: info.outputPath('popup.png'), contentType: 'image/png' });

  const previousWorker = context.serviceWorkers().find((worker) => new URL(worker.url()).hostname === extensionId)!;
  await Promise.all([
    previousWorker.waitForEvent('close'),
    previousWorker.evaluate(() => { setTimeout(() => chrome.runtime.reload(), 0); }),
  ]);
  const reopened = await context.newPage();
  await expect(async () => {
    await reopened.goto(popupUrl, { timeout: 2_000 });
  }).toPass({ timeout: 8_000 });
  await expect(reopened.getByRole('checkbox', { name: 'فعال‌سازی دستیار نگارش' })).toBeChecked();
});

test('Chrome DevTools MCP inspects the actual extension page and its console', async ({ extension }) => {
  const popup = await extension.context.newPage();
  await popup.goto(`chrome-extension://${extension.extensionId}/popup.html`);
  const [port] = (await readFile(join(extension.profile, 'DevToolsActivePort'), 'utf8')).split('\n');
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [
      'node_modules/chrome-devtools-mcp/out/Default/gen/src/bin/chrome-devtools-mcp.js',
      `--browser-url=http://127.0.0.1:${port}`,
      '--category-extensions',
      '--no-usage-statistics',
      '--no-performance-crux',
    ],
  });
  const client = new Client({ name: 'vira-smoke', version: '1.0.0' });
  try {
    await client.connect(transport);
    async function call(name: string, args: Record<string, unknown> = {}) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError, JSON.stringify(result)).not.toBe(true);
      return result;
    }

    const pages = await call('list_pages');
    const pageList = Array.isArray(pages.content)
      ? pages.content.flatMap((item) => item.type === 'text' ? item.text.split('\n') : [])
      : [];
    const popupLine = pageList.find((line) => line.includes(popup.url()));
    expect(popupLine, pageList.join('\n')).toMatch(/^\d+:/);
    const pageId = Number(popupLine?.split(':', 1)[0]);
    await call('select_page', { pageId });
    await popup.evaluate(() => console.info('vira-mcp-console-probe'));
    await expect.poll(async () => JSON.stringify(await call('list_console_messages', { pageId })))
      .toContain('vira-mcp-console-probe');
  } finally {
    await client.close();
  }
});


const runtimeProbe = process.env.VIRA_RUNTIME_PROBE === '1' ? test : test.skip;
runtimeProbe('runtime error failure probe', async ({ extension }) => {
  const popup = await extension.context.newPage();
  await popup.goto(`chrome-extension://${extension.extensionId}/popup.html`);
  await popup.evaluate(() => {
    console.error('vira-intentional-console-error');
    setTimeout(() => { throw new Error('vira-intentional-runtime-error'); }, 0);
  });
  const worker = extension.context.serviceWorkers().find((candidate) =>
    new URL(candidate.url()).hostname === extension.extensionId,
  )!;
  await worker.evaluate(() => {
    console.error('vira-intentional-worker-console-error');
    setTimeout(() => { throw new Error('vira-intentional-worker-runtime-error'); }, 0);
  });
  await expect.poll(() => extension.errors.join('\n')).toContain('vira-intentional-runtime-error');
  await expect.poll(() => extension.errors.join('\n')).toContain('vira-intentional-worker-runtime-error');
});
