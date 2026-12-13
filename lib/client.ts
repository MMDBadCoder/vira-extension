import { browser } from 'wxt/browser';

export async function call<T>(type: string, payload: object = {}): Promise<T> {
  const response = await browser.runtime.sendMessage({ type, ...payload });
  if (!response?.ok) throw new Error(response?.error ?? 'ارتباط با ویرا برقرار نشد.');
  return response.value as T;
}

export const configured = (settings: { baseUrl: string; model: string }) =>
  Boolean(settings.baseUrl && settings.model);
