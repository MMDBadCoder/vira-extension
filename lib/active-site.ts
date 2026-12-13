import { browser } from 'wxt/browser';

export async function activeSite(): Promise<string | undefined> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (tab?.url) return /^https?:/.test(tab.url) ? new URL(tab.url).hostname : undefined;
  if (tab?.id === undefined) return;
  return browser.tabs.sendMessage(tab.id, { type: 'site-host' }, { frameId: 0 }).catch(() => undefined);
}
