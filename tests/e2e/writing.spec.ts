import { expect, type CDPSession, type ElementHandle, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from './browser';

type Recorded = { prompt: string; key?: string; model: string };

async function provider() {
  const requests: Recorded[] = [];
  let mode: 'success' | 'slow' | 'error' = 'success';
  let cancelled = false;
  let rewriteText = 'گزارش نام آزمایشی آماده است. <b>نمونه</b>';
  const server = createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'authorization,content-type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'OPTIONS') { res.end(); return; }
    if (req.url === '/v1/models') {
      res.end(JSON.stringify({ data: [{ id: 'vira-test-model' }] }));
      return;
    }
    const parts: Buffer[] = [];
    for await (const chunk of req) parts.push(chunk);
    const data = JSON.parse(Buffer.concat(parts).toString());
    const prompt = data.messages[1].content as string;
    requests.push({ prompt, key: req.headers.authorization, model: data.model });
    if (mode === 'slow') {
      res.on('close', () => { cancelled = !res.writableEnded; });
      return;
    }
    if (mode === 'error') {
      res.end(JSON.stringify({ unexpected: 'invalid response' }));
      return;
    }
    const text = prompt.endsWith('Connection test') ? 'Connection test' : rewriteText;
    res.end(JSON.stringify({ choices: [{ message: { content: text } }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/v1/`,
    requests,
    setRewriteText(text: string) { rewriteText = text; },
    setMode(next: typeof mode) { mode = next; },
    cancelled: () => cancelled,
    close() { server.closeAllConnections(); return new Promise<void>((resolve) => server.close(() => resolve())); },
  };
}

type Node = { nodeName: string; attributes?: string[]; backendNodeId: number; children?: Node[]; shadowRoots?: Node[] };

function locateHost(node: Node): Node | undefined {
  if (node.attributes?.includes('data-vira-assistant')) return node;
  for (const child of node.children ?? []) {
    const found = locateHost(child);
    if (found) return found;
  }
}

async function exposeAssistant(cdp: CDPSession) {
  await expect.poll(async () => {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const shadow = locateHost(root as Node)?.shadowRoots?.[0];
    if (!shadow) return false;
    const { object } = await cdp.send('DOM.resolveNode', { backendNodeId: shadow.backendNodeId });
    await cdp.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: 'function () { window.__viraTestRoot = this; }',
    });
    return true;
  }).toBe(true);
}

async function shadowElement(page: Page, selector: string, text?: string) {
  function find({ selector, text }: { selector: string; text?: string }) {
    const root = (window as Window & { __viraTestRoot?: ShadowRoot }).__viraTestRoot;
    return Array.from(root?.querySelectorAll(selector) ?? []).find((item) =>
      text === undefined || item.textContent?.trim().includes(text),
    ) ?? null;
  }
  await expect.poll(() => page.evaluate(find, { selector, text }).then(Boolean)).toBe(true);
  return await page.evaluateHandle(find, { selector, text }) as ElementHandle<HTMLElement>;
}

async function configure(options: Page, baseUrl: string) {
  await options.locator('nav a[href="#provider"]').click();
  await options.getByLabel('آدرس پایه API').fill(baseUrl);
  await options.getByLabel('کلید API', { exact: true }).fill('fixture-secret');
  // The dialog belongs to Chrome's permission UI. The fixture accepts consent
  // in the extension document and answers real HTTP/CORS requests.
  await options.evaluate(() => { chrome.permissions.request = async () => true; });
  await options.getByRole('button', { name: 'دریافت مدل‌ها' }).click();
  await expect(options.locator('#models option')).toHaveAttribute('value', 'vira-test-model');
  await options.getByLabel('شناسه مدل').fill('vira-test-model');
  await options.getByRole('button', { name: 'آزمایش اتصال' }).click();
  await expect(options.locator('#connection')).toHaveText('اتصال موفق');
  await options.locator('nav a[href="#confidential"]').click();
  await options.getByRole('button', { name: 'عبارت جدید' }).click();
  await options.getByLabel('عبارت اصلی', { exact: true }).fill('پروژه محرمانه');
  await options.getByLabel('عبارت جایگزین', { exact: true }).fill('نام آزمایشی');
  await options.locator('nav a[href="#general"]').click();
  await options.getByRole('checkbox', { name: 'فعال‌سازی دستیار نگارش' }).check();
  await options.getByRole('button', { name: 'ذخیره تنظیمات' }).click();
  await expect(options.locator('#save-toast')).toHaveText('تنظیمات ذخیره شد.');
}

test('rewriting masks selected text, displays final text, and safely applies or rejects a stale result', async ({ extension }, info) => {
  const api = await provider();
  const { context, extensionId } = extension;
  const options = await context.newPage();
  try {
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await configure(options, api.url);
    expect(api.requests[0]?.prompt).toContain('Connection test');

    await context.route('http://127.0.0.1/vira-editor', (route) => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><textarea dir="rtl">قبل | پروژه محرمانه | بعد</textarea><input id="single" dir="ltr" value="Alpha"><input type="password" value="sensitive"><p id="readable">پروژه محرمانه</p><div id="rich" contenteditable><strong>قبل</strong> <i>پروژه محرمانه</i> <strong>بعد</strong></div>',
    }));
    const page = await context.newPage();
    await page.goto('http://127.0.0.1/vira-editor');
    const cdp = await context.newCDPSession(page);
    const textarea = page.locator('textarea');

    async function select() {
      await textarea.focus();
      await textarea.evaluate((input) => {
        const field = input as HTMLTextAreaElement;
        const start = field.value.indexOf('پروژه محرمانه');
        field.setSelectionRange(start, start + 'پروژه محرمانه'.length);
        document.dispatchEvent(new Event('selectionchange'));
      });
      await exposeAssistant(cdp);
      await (await shadowElement(page, '.trigger')).click();
    }

    async function rewrite(count: number) {
      await select();
      expect(api.requests).toHaveLength(count);
      await (await shadowElement(page, 'button', 'لحن رسمی')).click();
      const result = await shadowElement(page, '.result');
      expect(await result.textContent()).toContain('پروژه محرمانه');
      expect(await result.$('b')).toBeNull();
      expect(await result.$('.restored')).toBeTruthy();
      expect(await result.evaluate(node => [...node.closest('section')!.querySelectorAll('button:not([role=tab])')].map(button => button.textContent))).toEqual(['جایگزینی متن', 'بازگشت']);
      if (count === 1) expect(await result.$('ins')).toBeTruthy();
      else expect(await (await shadowElement(page, '[aria-selected=true]')).textContent()).toBe('متن نهایی');
      await (await shadowElement(page, '[role=tab]', 'متن نهایی')).click();
      expect(await result.$('ins')).toBeNull();
      expect(await result.$eval('.restored', node => node.textContent)).toBe('پروژه محرمانه');
      expect(await result.textContent()).toBe('گزارش پروژه محرمانه آماده است. <b>نمونه</b>');
    }

    await rewrite(1);
    expect(api.requests[1]).toMatchObject({ key: 'Bearer fixture-secret', model: 'vira-test-model' });
    expect(api.requests[1]?.prompt).toContain('نام آزمایشی');
    expect(api.requests[1]?.prompt).not.toMatch(/پروژه محرمانه|قبل|بعد|fixture-secret/);
    await page.screenshot({ path: info.outputPath('rewrite.png') });
    await textarea.evaluate((input) => { (input as HTMLTextAreaElement).value += ' تغییر'; });
    await (await shadowElement(page, 'button', 'جایگزینی متن')).click();
    expect(await (await shadowElement(page, '[role=status]')).textContent()).toContain('متن اصلی تغییر کرده است');
    await page.keyboard.press('Escape');

    await rewrite(2);
    await (await shadowElement(page, 'button', 'جایگزینی متن')).click();
    await expect(textarea).toHaveValue('قبل | گزارش پروژه محرمانه آماده است. <b>نمونه</b> | بعد تغییر');
    await page.keyboard.press('Control+z');
    await expect(textarea).toHaveValue('قبل | پروژه محرمانه | بعد تغییر');

    const rich = page.locator('#rich');
    await rich.focus();
    await rich.locator('i').evaluate((target) => {
      const range = document.createRange();
      range.selectNodeContents(target);
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(range);
    });
    await exposeAssistant(cdp);
    await (await shadowElement(page, '.trigger')).click();
    await (await shadowElement(page, 'button', 'لحن رسمی')).click();
    await shadowElement(page, '.result');
    await (await shadowElement(page, 'button', 'جایگزینی متن')).click();
    await expect(rich).toHaveText('قبل گزارش پروژه محرمانه آماده است. <b>نمونه</b> بعد');
    await expect(rich.locator('strong')).toHaveText(['قبل', 'بعد']);

    const single = page.locator('#single');
    await single.focus();
    await page.keyboard.press('End');
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft');
    await exposeAssistant(cdp);
    await (await shadowElement(page, '.trigger')).click();
    await (await shadowElement(page, 'button', 'لحن رسمی')).click();
    await shadowElement(page, '.result');
    await (await shadowElement(page, 'button', 'جایگزینی متن')).click();
    await expect(single).toHaveValue('گزارش نام آزمایشی آماده است. <b>نمونه</b>');

    await page.locator('input[type=password]').focus();
    await page.keyboard.press('Control+a');
    await page.waitForTimeout(250); // The selection must stay ignored past the icon's appearance delay.
    await expect(page.locator('[data-vira-assistant]')).toHaveCount(0);

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await popup.getByRole('checkbox').uncheck();
    await textarea.focus();
    await textarea.evaluate((input) => { (input as HTMLTextAreaElement).select(); });
    await expect(page.locator('[data-vira-assistant]')).toHaveCount(0);
  } finally {
    await api.close();
  }
});

test('read-only selection supports custom instructions, cancellation, recovery and return to profiles', async ({ extension }) => {
  const api = await provider();
  const { context, extensionId } = extension;
  try {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await configure(options, api.url);
    await context.route('http://127.0.0.1/vira-article', (route) => route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><p>پروژه محرمانه</p>',
    }));
    const worker = context.serviceWorkers().find(worker => worker.url().includes(extensionId))!;
    await worker.evaluate(() => {
      chrome.runtime.onConnect.addListener(port => {
        if (port.name === 'vira-context') Object.assign(globalThis, { disconnectContext: () => port.disconnect() });
      });
    });
    const page = await context.newPage();
    await page.goto('http://127.0.0.1/vira-article');
    const cdp = await context.newCDPSession(page);
    await page.locator('p').evaluate((p) => {
      const range = document.createRange();
      range.selectNodeContents(p);
      document.getSelection()?.addRange(range);
    });
    await exposeAssistant(cdp);
    await (await shadowElement(page, '.trigger')).click();
    await (await shadowElement(page, 'button', 'دستور سفارشی')).click();
    await (await shadowElement(page, 'textarea')).fill('پروژه محرمانه را خلاصه کن');
    await worker.evaluate(() => (globalThis as typeof globalThis & { disconnectContext(): void }).disconnectContext());
    expect(await (await shadowElement(page, 'textarea')).inputValue()).toBe('پروژه محرمانه را خلاصه کن');
    api.setMode('slow');
    await (await shadowElement(page, 'button[type=submit]')).click();
    await expect.poll(() => api.requests.length).toBe(2);
    await (await shadowElement(page, 'button', 'لغو درخواست')).click();
    await expect.poll(() => api.cancelled()).toBe(true);
    expect(api.requests[1]?.prompt).toContain('نام آزمایشی را خلاصه کن');
    expect(api.requests[1]?.prompt).not.toContain('پروژه محرمانه');

    api.setMode('error');
    await (await shadowElement(page, 'button', 'لحن رسمی')).click();
    expect(await (await shadowElement(page, '[role=status]', 'پاسخ دریافت‌شده')).textContent()).toContain('معتبر نیست');
    api.setMode('success');
    await (await shadowElement(page, 'button', 'تلاش دوباره')).click();
    await shadowElement(page, '.result');
    expect(await page.evaluate(() => {
      const root = (window as Window & { __viraTestRoot?: ShadowRoot }).__viraTestRoot;
      return [...(root?.querySelectorAll('button') ?? [])].some((item) => item.textContent === 'جایگزینی متن');
    })).toBe(false);
    await (await shadowElement(page, 'button', 'بازگشت')).click();
    await shadowElement(page, '.profile-list');
    await expect(page.locator('p')).toHaveText('پروژه محرمانه');
  } finally {
    await api.close();
  }
});

test('settings manage profiles, exclusions and validated JSON without exporting credentials', async ({ extension }) => {
  const { context, extensionId } = extension;
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  await options.evaluate(() => { chrome.permissions.request = async () => true; });
  await options.locator('nav a[href="#profiles"]').click();
  await expect(options.getByLabel('نام پروفایل')).toHaveCount(6);
  await options.getByRole('button', { name: 'پروفایل جدید' }).click();
  const custom = options.locator('#profile-list article').last();
  await custom.getByLabel('نام پروفایل').fill('ویرایش شخصی');
  await custom.getByLabel('دستور نگارش').fill('بافت و معنا را حفظ کن.');
  await custom.locator('.grip').dragTo(options.locator('#profile-list article').nth(5));
  await expect(options.getByLabel('نام پروفایل').nth(5)).toHaveValue('ویرایش شخصی');
  const reordered = options.locator('#profile-list article').nth(5);
  await reordered.locator('summary').click();
  await reordered.getByRole('button', { name: 'تکثیر' }).click();
  await expect(options.getByLabel('نام پروفایل')).toHaveCount(8);
  await options.locator('#profile-list article').nth(6).locator('summary').click();
  await options.locator('#profile-list article').nth(6).getByRole('button', { name: 'حذف پروفایل' }).click();

  await options.locator('nav a[href="#websites"]').click();
  await options.getByLabel('دامنه مستثنا').fill('https://example.test/editor');
  await options.getByRole('button', { name: 'افزودن دامنه' }).click();
  await expect(options.locator('#domain-list')).toContainText('example.test');
  await options.locator('nav a[href="#provider"]').click();
  await options.getByLabel('آدرس پایه API').fill('https://provider.test/v1');
  await options.getByLabel('کلید API', { exact: true }).fill('never-export-this-key');
  await options.getByLabel('شناسه مدل').fill('local-model');
  await options.locator('nav a[href="#confidential"]').click();
  await options.getByRole('button', { name: 'عبارت جدید' }).click();
  await options.getByLabel('عبارت اصلی', { exact: true }).fill('never-export-this-term');
  await options.getByLabel('عبارت جایگزین', { exact: true }).fill('replacement');
  await options.getByRole('button', { name: 'ذخیره تنظیمات' }).click();
  await expect(options.locator('#save-toast')).toHaveText('تنظیمات ذخیره شد.');

  await options.locator('nav a[href="#data"]').click();
  await expect(options.locator('#data .transfer')).toHaveCount(2);
  await expect(options.locator('#data .transfer').first().getByRole('checkbox')).toHaveCount(2);
  await expect(options.locator('#apply-import')).toBeDisabled();
  const [download] = await Promise.all([
    options.waitForEvent('download'),
    options.getByRole('button', { name: 'خروجی JSON' }).click(),
  ]);
  const stream = await download.createReadStream();
  let exported = '';
  for await (const chunk of stream!) exported += chunk;
  expect(JSON.parse(exported)).toMatchObject({ excluded: ['example.test'] });
  expect(exported).not.toContain('never-export-this');
  for (const key of ['apiKey', 'model', 'baseUrl', 'mappings']) expect(JSON.parse(exported)).not.toHaveProperty(key);

  await options.getByLabel('ورود تنظیمات از JSON').setInputFiles({
    name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from('{"schemaVersion":999}'),
  });
  await expect(options.locator('#feedback')).toContainText('معتبر نیست');
  const imported = { ...JSON.parse(exported), appearance: 'dark', excluded: ['another.test'] };
  options.once('dialog', (dialog) => void dialog.accept());
  await options.getByLabel('ورود تنظیمات از JSON').setInputFiles({
    name: 'settings.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(imported)),
  });
  await options.getByRole('button', { name: 'اعمال تنظیمات فایل' }).click();
  await expect(options.locator('#feedback')).toHaveText('تنظیمات فایل اعمال شد.');
  await options.reload();
  await expect(options.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(options.locator('#domain-list')).toContainText('another.test');
  await expect(options.locator('#key')).toHaveValue('never-export-this-key');
  await expect(options.getByLabel('عبارت اصلی', { exact: true })).toHaveValue('never-export-this-term');
  await expect(options.getByLabel('کلید API', { exact: true })).toHaveAttribute('type', 'password');
  await options.evaluate(() => { chrome.permissions.request = async () => true; });

  await options.locator('nav a[href="#general"]').click();
  await options.getByRole('checkbox', { name: 'فعال‌سازی دستیار نگارش' }).check();
  await options.getByRole('button', { name: 'ذخیره تنظیمات' }).click();
  await expect(options.locator('#save-toast')).toHaveText('تنظیمات ذخیره شد.');
  for (const host of ['example.test', 'sub.another.test']) {
    await context.route(`http://${host}/editor`, (route) => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><textarea>Selected draft</textarea>',
    }));
    const page = await context.newPage();
    await page.goto(`http://${host}/editor`);
    await page.locator('textarea').evaluate((input) => { if (input instanceof HTMLTextAreaElement) { input.focus(); input.select(); } });
    if (host === 'example.test') {
      await expect(page.locator('[data-vira-assistant]')).toHaveCount(1);
    } else {
      await page.waitForTimeout(250);
      await expect(page.locator('[data-vira-assistant]')).toHaveCount(0);
    }
    await page.close();
  }
});

test('selection panel escapes a clipped modal and a narrow embedded editor', async ({ extension }) => {
  const { context, extensionId } = extension;
  const api = await provider();
  try {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await configure(options, api.url);
    const page = await context.newPage();
    await page.route('http://127.0.0.1/modal-editor', route => route.fulfill({
      contentType: 'text/html',
      body: '<dialog style="width:140px;height:65px;transform:translateZ(0);overflow:hidden"><textarea>issue summary</textarea></dialog><iframe style="width:140px;height:65px;transform:scale(.9)" srcdoc="<div contenteditable>issue description</div>"></iframe>',
    }));
    await page.setViewportSize({ width: 900, height: 650 });
    await page.goto('http://127.0.0.1/modal-editor');
    const cdp = await context.newCDPSession(page);
    async function openPanel() {
      await expect(page.locator('[data-vira-assistant]:popover-open')).toHaveCount(1);
      await exposeAssistant(cdp);
      await (await shadowElement(page, '.trigger')).click();
      const bounds = await (await shadowElement(page, '.panel')).boundingBox();
      expect(bounds?.width).toBe(620);
      expect(bounds?.x).toBeGreaterThanOrEqual(8);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(892);
    }
    await page.locator('dialog').evaluate(dialog => (dialog as HTMLDialogElement).showModal());
    const field = page.locator('textarea');
    await field.focus();
    await field.press('Control+a');
    await openPanel();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-vira-assistant]')).toHaveCount(0);
    await page.locator('dialog').evaluate(dialog => (dialog as HTMLDialogElement).close());
    const frame = page.frameLocator('iframe');
    const editor = frame.locator('[contenteditable]');
    await editor.focus();
    await editor.press('Control+a');
    await openPanel();
    await (await shadowElement(page, 'button', 'لحن رسمی')).click();
    await shadowElement(page, '.result');
    await (await shadowElement(page, 'button', 'جایگزینی متن')).click();
    await expect(editor).toContainText('گزارش');

    await editor.focus();
    await editor.press('Control+a');
    await openPanel();
    await page.setViewportSize({ width: 320, height: 240 });
    const panel = await shadowElement(page, '.panel');
    await expect.poll(async () => (await panel.boundingBox())?.width).toBe(304);
    const bounds = await panel.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(8);
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(232);
  } finally { await api.close(); }
});

test('site controls share exclusions and update an already-open editor', async ({ extension }) => {
  const { context, extensionId } = extension;
  const options = await context.newPage();
  const root = 'chrome-extension://' + extensionId;
  await options.goto(root + '/options.html#provider');
  await options.getByLabel('آدرس پایه API').fill('https://provider.test/v1');
  await options.getByLabel('شناسه مدل').fill('local-model');
  await options.evaluate(() => { chrome.permissions.request = async () => true; });
  await options.locator('nav a[href="#general"]').click();
  await options.locator('#enabled').check();
  await options.getByRole('button', { name: 'ذخیره تنظیمات' }).click();
  await expect(options.locator('#save-toast')).toHaveText('تنظیمات ذخیره شد.');
  await options.locator('nav a[href="#websites"]').click();
  const popup = await context.newPage();
  const page = await context.newPage();
  await page.route('http://news.example.test/editor', route => route.fulfill({
    contentType: 'text/html', body: '<textarea>Selected draft</textarea>',
  }));
  await page.goto('http://news.example.test/editor');
  await page.bringToFront();
  await page.locator('textarea').evaluate(field => { if (field instanceof HTMLTextAreaElement) { field.focus(); field.select(); } });
  const trigger = page.locator('[data-vira-assistant]');
  await expect(trigger).toHaveCount(1);
  await popup.goto(root + '/popup.html');
  const action = popup.locator('#site');
  await expect(action).toHaveText('توقف ویرا در این سایت');
  await action.evaluate(button => (button as HTMLButtonElement).click());
  await expect(options.locator('#domain-list li')).toHaveText(/news\.example\.test/);
  await expect(action).toHaveText('ازسرگیری ویرا در این سایت');
  await expect(trigger).toHaveCount(0);
  await options.locator('#domain-list button').click();
  await expect(trigger).toHaveCount(1);
  await expect(action).toHaveText('توقف ویرا در این سایت');
  await options.getByLabel('دامنه مستثنا').fill('example.test');
  await options.locator('#add-domain').click();
  await expect(action).toHaveText('ازسرگیری ویرا در این سایت');
  await page.bringToFront();
  popup.once('dialog', dialog => void dialog.accept());
  await action.evaluate(button => (button as HTMLButtonElement).click());
  await expect(options.locator('#domain-list li')).toHaveCount(0);
  await options.reload();
  await expect(options.locator('#add-domain')).toBeEnabled();
  await expect(options.locator('#domain-list li')).toHaveCount(0);
});

test('restoring a cached editor reconnects Vira and refreshes exclusions', async ({ extension }) => {
  const { context, extensionId } = extension;
  const api = await provider();
  try {
    const options = await context.newPage();
    await options.goto('chrome-extension://' + extensionId + '/options.html');
    await configure(options, api.url);
    const page = await context.newPage();
    await page.route('http://editor.test/**', route => route.fulfill({
      contentType: 'text/html', body: '<textarea>Some text</textarea>',
    }));
    await page.goto('http://editor.test/first');
    const field = page.locator('textarea');
    await field.focus();
    await field.press('Control+a');
    const trigger = page.locator('[data-vira-assistant]');
    await expect(trigger).toHaveCount(1);
    const cdp = await context.newCDPSession(page);
    await exposeAssistant(cdp);
    api.setMode('slow');
    await (await shadowElement(page, '.trigger')).click();
    await (await shadowElement(page, 'button', 'لحن رسمی')).click();
    await expect.poll(() => api.requests.length).toBe(2);
    await page.evaluate(() => window.addEventListener('pageshow', event => {
      document.body.dataset.restored = String(event.persisted);
    }));
    await page.goto('http://editor.test/next');
    await expect.poll(() => api.cancelled()).toBe(true);
    await options.locator('nav a[href="#websites"]').click();
    await options.locator('#domain').fill('editor.test');
    await options.locator('#add-domain').click();
    await expect(options.locator('#domain-list button')).toBeEnabled();
    await page.evaluate(() => history.back());
    await expect(page.locator('body')).toHaveAttribute('data-restored', 'true');
    await expect(trigger).toHaveCount(0);
    await options.locator('#domain-list button').click();
    await field.focus();
    await field.press('Control+a');
    await expect(trigger).toHaveCount(1);
    const extensions = await context.newPage();
    await extensions.goto('chrome://extensions/');
    const errors = await extensions.evaluate(async id => {
      const api = (chrome as unknown as { developerPrivate: {
        getExtensionInfo(id: string): Promise<{ runtimeErrors: { message: string }[] }>;
      } }).developerPrivate;
      return (await api.getExtensionInfo(id)).runtimeErrors.map(error => error.message);
    }, extensionId);
    expect(errors).toEqual([]);
  } finally { await api.close(); }
});

test('offline Persian cleanup previews and applies text without a provider', async ({ extension }) => {
  const { context, extensionId } = extension;
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.locator('#enabled').check();
  await expect(popup.locator('#enabled')).toBeEnabled();
  const page = await context.newPage();
  await page.route('http://editor.test/offline', route => route.fulfill({
    contentType: 'text/html; charset=utf-8', body: '<textarea>مي روم ،خوب؟بله 👩🏽‍💻</textarea>',
  }));
  await page.goto('http://editor.test/offline');
  const field = page.locator('textarea');
  await field.press('Control+a');
  const cdp = await context.newCDPSession(page);
  await exposeAssistant(cdp);
  await (await shadowElement(page, '.trigger')).click();
  await (await shadowElement(page, 'button', 'پاک‌سازی نگارشی فارسی')).click();
  await (await shadowElement(page, '[role=tab]', 'متن نهایی')).click();
  const expected = 'می‌روم، خوب؟ بله 👩🏽‍💻';
  expect(await (await shadowElement(page, '.result')).textContent()).toBe(expected);
  await (await shadowElement(page, 'button', 'جایگزینی متن')).click();
  await expect(field).toHaveValue(expected);
});

test('emoji round-trip through the provider and missing emoji receive a warning', async ({ extension }) => {
  const { context, extensionId } = extension;
  const api = await provider();
  const emoji = '👩🏽‍💻 🇮🇷 1️⃣ ❤️ 🙂🙂';
  try {
    const options = await context.newPage();
    await options.goto(`chrome-extension://${extensionId}/options.html`);
    await configure(options, api.url);
    const page = await context.newPage();
    await page.route('http://editor.test/emoji', route => route.fulfill({
      contentType: 'text/html; charset=utf-8', body: '<textarea>متن ' + emoji + '</textarea>',
    }));
    await page.goto('http://editor.test/emoji');
    const field = page.locator('textarea');
    const cdp = await context.newCDPSession(page);
    async function rewrite(result: string) {
      api.setRewriteText(result);
      await field.press('Control+a');
      await exposeAssistant(cdp);
      await (await shadowElement(page, '.trigger')).click();
      await (await shadowElement(page, 'button', 'لحن رسمی')).click();
      await (await shadowElement(page, '[role=tab]', 'متن نهایی')).click();
      expect(await (await shadowElement(page, '.result')).textContent()).toBe(result);
      expect(api.requests.at(-1)?.prompt).toContain(emoji);
    }
    await rewrite('متن بهتر ' + emoji);
    await (await shadowElement(page, 'button', 'جایگزینی متن')).click();
    await expect(field).toHaveValue('متن بهتر ' + emoji);
    await rewrite('متن بهتر 🙂');
    expect(await (await shadowElement(page, '.warning')).textContent()).toContain('ایموجی');
  } finally { await api.close(); }
});

test('the popup offers current release downloads and remembers dismissal per version', async ({ extension }) => {
  const { context, extensionId } = extension;
  const worker = context.serviceWorkers()[0]!;
  const cache = (tag: string) => worker.evaluate(tag =>
    chrome.storage.local.set({ releaseCheck: { checkedAt: Date.now(), tag } }), tag);
  await cache('v2.0.0');
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await expect(popup.getByRole('link', { name: 'دانلود از گیت‌هاب' })).toHaveAttribute('href',
    'https://github.com/MMDBadCoder/vira-extension/releases/download/v2.0.0/vira-extension-2.0.0-chrome.zip');
  await popup.getByRole('button', { name: 'بعداً' }).click();
  await expect(popup.locator('#update')).toBeHidden();
  await popup.reload();
  await expect(popup.locator('#update')).toBeHidden();
  await cache('v2.0.1');
  await popup.reload();
  await expect(popup.locator('#update-version')).toHaveText('2.0.1');
  await expect(popup.locator('#update')).toBeVisible();
});
