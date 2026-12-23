import { fetchReleaseTag, newerRelease, releaseCheckInterval } from '../lib/releases';
import { activeSite } from '../lib/active-site';
import { browser } from 'wxt/browser';
import { defineBackground } from 'wxt/utils/define-background';
import { localizeProfiles, defaults, excluded, hostname, matchingDomains, parseSettings, type Connection, type Settings } from '../lib/settings';
import { complete, mask, maxTextLength, providerRequest, restoreResult } from '../lib/rewrite';

type State = { settings: Settings; connection: Connection; apiKey: string; revision: number };
const keys = ['settings', 'connection', 'apiKey', 'revision'] as const;
const pending = new Map<number, { controller: AbortController; urls: string[] }>();

async function read(): Promise<State> {
  const data = await browser.storage.local.get([...keys]) as Partial<State>;
  return {
    settings: localizeProfiles(data.settings ?? defaults()),
    connection: data.connection ?? { status: 'not_tested' },
    apiKey: data.apiKey ?? '',
    revision: data.revision ?? 0,
  };
}

function publicState(settings: Settings, active: boolean) {
  return {
    active,
    configured: Boolean(settings.baseUrl && settings.model),
    appearance: settings.appearance,
    profiles: settings.profiles.filter((profile) => profile.enabled)
      .map(({ id, name, icon, description }) => ({ id, name, icon, description })),
  };
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'خطایی در ویرا رخ داد.';
}

export default defineBackground(() => {
  const ready = browser.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  const controlPorts = new Set<{ port: Parameters<Parameters<typeof browser.runtime.onConnect.addListener>[0]>[0]; urls: string[] }>();
  let queue: Promise<unknown> = Promise.resolve();
  function write<T>(operation: () => Promise<T>): Promise<T> {
    const next = queue.then(operation);
    queue = next.catch(() => {});
    return next;
  }

  async function notify(targets = [...controlPorts]) {
    try {
      const { settings } = await read();
      await Promise.all(targets.map(async (item) => {
        const active = settings.enabled && !item.urls.some(url => excluded(settings, url));
        if (!controlPorts.has(item)) return;
        try {
          item.port.postMessage(publicState(settings, active));
        } catch {
          controlPorts.delete(item);
        }
      }));
    } catch {
      // The next connection will read the current state from storage.
    }
  }

  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings) {
      void notify();
      void browser.tabs.query({}).then(tabs => Promise.all(tabs.map(tab =>
        tab.id === undefined ? undefined : browser.tabs.sendMessage(tab.id, { type: 'refresh-context' }).catch(() => {}),
      )));
    }
  });

  let updateCheck: Promise<ReturnType<typeof newerRelease>> | undefined;
  async function checkUpdate() {
    const { releaseCheck } = await browser.storage.local.get('releaseCheck') as {
      releaseCheck?: { checkedAt: number; tag: string | null };
    };
    const installed = browser.runtime.getManifest().version;
    if (releaseCheck && Date.now() - releaseCheck.checkedAt < releaseCheckInterval) {
      return newerRelease(installed, releaseCheck.tag);
    }
    let tag = releaseCheck?.tag;
    try {
      tag = (await fetchReleaseTag()) ?? null;
    } catch {
      // Retain the last known release when GitHub is unavailable.
    }
    await browser.storage.local.set({ releaseCheck: { checkedAt: Date.now(), tag: tag ?? null } });
    return newerRelease(installed, tag);
  }

  async function handle(message: Record<string, unknown>, senderUrl: string) {
    await ready;
    const origin = browser.runtime.getURL('');
    const fromOptions = senderUrl === origin + 'options.html' || senderUrl.startsWith(origin + 'options.html#');
    const fromPopup = senderUrl === origin + 'popup.html';
    if (!fromOptions && !fromPopup) {
      if (message.type === 'result-view' && /^https?:/.test(senderUrl) &&
          (message.value === 'diff' || message.value === 'final')) {
        return write(() => browser.storage.local.set({ resultView: message.value }));
      }
      if (message.type === 'open-options') return browser.runtime.openOptionsPage();
      throw new Error('عملیات مجاز نیست.');
    }
    const current = await read();
    switch (message.type) {
      case 'check-update':
        if (!fromPopup) break;
        updateCheck ??= checkUpdate().finally(() => { updateCheck = undefined; });
        return updateCheck;
      case 'settings':
        return fromOptions ? current : {
          enabled: current.settings.enabled,
          configured: Boolean(current.settings.baseUrl && current.settings.model),
          appearance: current.settings.appearance,
          connection: current.connection,
        };
      case 'save': {
        if (!fromOptions || typeof message.apiKey !== 'string' || message.apiKey.length > 4096 ||
            /[\r\n]/.test(message.apiKey)) break;
        const settings = parseSettings(message.settings);
        const apiKey = message.apiKey.trim();
        return write(async () => {
          const latest = await read();
          if (message.revision !== latest.revision) {
            throw new Error('تنظیمات در پنجره دیگری تغییر کرده است. صفحه را دوباره باز کنید.');
          }
          if (!message.importDomains) settings.excluded = latest.settings.excluded;
          const changed = latest.settings.baseUrl !== settings.baseUrl ||
            latest.settings.model !== settings.model || latest.apiKey !== apiKey;
          const revision = latest.revision + 1;
          const connection = changed ? { status: 'not_tested' as const } : latest.connection;
          await browser.storage.local.set({ settings, apiKey, revision, connection });
          for (const operation of pending.values()) {
            if (changed || !settings.enabled || operation.urls.some(url => excluded(settings, url))) operation.controller.abort();
          }
          return { settings, apiKey, revision, connection };
        });
      }
      case 'toggle':
        return write(async () => {
          const latest = await read();
          const enabled = message.enabled === true;
          const settings = parseSettings({ ...latest.settings, enabled });
          await browser.storage.local.set({ settings, revision: latest.revision + 1 });
          if (!enabled) for (const { controller } of pending.values()) controller.abort();
        });
      case 'site': {
        if (typeof message.host !== 'string') break;
        const host = hostname(message.host);
        const url = 'https://' + host;
        if (fromPopup) {
          const active = await activeSite();
          if (!active || hostname(active) !== host) break;
        }
        if (typeof message.blocked !== 'boolean') return matchingDomains(current.settings, url);
        return write(async () => {
          const latest = await read();
          const domains = latest.settings.excluded;
          const matches = matchingDomains(latest.settings, url);
          const remove = fromOptions ? [host] : matches;
          if (fromPopup && !message.blocked && JSON.stringify(message.matches) !== JSON.stringify(matches)) {
            throw new Error('فهرست دامنه‌ها تغییر کرده است. دوباره تلاش کنید.');
          }
          const next = message.blocked ? [...new Set([...domains, host])] : domains.filter(domain => !remove.includes(domain));
          const settings = parseSettings({ ...latest.settings, excluded: next });
          await browser.storage.local.set({ settings });
          for (const operation of pending.values()) {
            if (operation.urls.some(url => excluded(settings, url))) operation.controller.abort();
          }
          return fromOptions ? next : matchingDomains(settings, url);
        });
      }
      case 'models': {
        if (!fromOptions || typeof message.baseUrl !== 'string' || typeof message.apiKey !== 'string') break;
        const data = await providerRequest({ baseUrl: message.baseUrl, model: '' },
          message.apiKey.trim(), 'models', AbortSignal.timeout(15_000)) as { data?: { id?: unknown }[] } | null;
        if (!Array.isArray(data?.data)) throw new Error('فهرست مدل‌ها در دسترس نیست. شناسه مدل را وارد کنید.');
        return [...new Set(data.data.flatMap((item) => typeof item?.id === 'string' ? [item.id] : []))].slice(0, 1000);
      }
      case 'test': {
        if (!fromOptions || !current.settings.baseUrl || !current.settings.model) break;
        let connection: Connection;
        try {
          await complete(current.settings, current.apiKey, 'Repeat the source text verbatim.',
            'Connection test', AbortSignal.timeout(25_000));
          connection = { status: 'connected', testedAt: Date.now() };
        } catch (error) {
          connection = { status: 'failed', message: errorMessage(error), testedAt: Date.now() };
        }
        return write(async () => {
          const latest = await read();
          if (latest.settings.baseUrl !== current.settings.baseUrl ||
              latest.settings.model !== current.settings.model || latest.apiKey !== current.apiKey) {
            throw new Error('مشخصات اتصال تغییر کرده است. دوباره آزمایش کنید.');
          }
          await browser.storage.local.set({ connection });
          return connection;
        });
      }
      default:
        break;
    }
    throw new Error('عملیات مجاز نیست یا تنظیمات کامل نشده است.');
  }

  browser.runtime.onMessage.addListener((message, sender, respond) => {
    if (typeof message !== 'object' || message === null || typeof message.type !== 'string') return;
    handle(message, sender.url?.startsWith('about:') ? sender.origin ?? '' : sender.url ?? '').then(
      (value) => respond({ ok: true, value }),
      (error: unknown) => respond({ ok: false, error: errorMessage(error) }),
    );
    return true;
  });

  browser.runtime.onConnect.addListener((port) => {
    const tabId = port.sender?.tab?.id;
    const sender = port.sender;
    const rawUrl = sender?.url?.startsWith('about:') ? sender.origin : sender?.url;
    if (tabId === undefined || !rawUrl || !/^https?:\/\//.test(rawUrl)) return;
    const urls = [rawUrl];
    if (sender?.tab?.url && /^https?:/.test(sender.tab.url)) urls.push(sender.tab.url);
    const [channel, topOrigin] = port.name.split(' ');
    if (topOrigin && URL.canParse(topOrigin) && /^https?:/.test(topOrigin)) urls.push(topOrigin);
    if (channel === 'vira-context') {
      const item = { port, urls };
      controlPorts.add(item);
      port.onDisconnect.addListener(() => {
        // Chrome reports cached-page port closures through this callback only.
        void browser.runtime.lastError;
        controlPorts.delete(item);
      });
      void notify([item]);
      return;
    }
    if (channel !== 'vira-rewrite') return;
    const controller = new AbortController();
    const operation = { controller, urls };
    port.onDisconnect.addListener(() => {
      void browser.runtime.lastError;
      controller.abort();
      if (pending.get(tabId) === operation) pending.delete(tabId);
    });
    let started = false;
    port.onMessage.addListener(async (message: unknown) => {
      if (started) return;
      started = true;
      function reply(value: object) {
        if (!controller.signal.aborted) {
          try { port.postMessage(value); } catch { controller.abort(); }
        }
      }
      try {
        if (pending.has(tabId)) throw new Error('درخواست دیگری در این صفحه در حال اجراست.');
        pending.set(tabId, operation);
        await ready;
        const { settings, apiKey } = await read();
        if (!settings.enabled || urls.some(url => excluded(settings, url))) {
          throw new Error('ویرا در این صفحه غیرفعال است.');
        }
        if (!settings.baseUrl || !settings.model) throw new Error('ابتدا تنظیمات اتصال را تکمیل کنید.');
        if (!message || typeof message !== 'object' || !('text' in message) ||
            typeof message.text !== 'string' || !message.text.trim() || message.text.length > maxTextLength) {
          throw new Error('حجم متن انتخاب‌شده نامعتبر است یا بیش از حد مجاز است.');
        }
        const profile = 'profileId' in message
          ? settings.profiles.find((item) => item.enabled && item.id === message.profileId) : undefined;
        const custom = 'custom' in message && typeof message.custom === 'string' && message.custom.length <= 4000
          ? message.custom.trim() : '';
        const instruction = profile?.instruction ?? custom;
        if (!instruction) throw new Error('پروفایل یا دستور معتبر نیست.');
        if (controller.signal.aborted) return;
        const source = message.text;
        const mappings = settings.mappings.filter((mapping) => mapping.enabled);
        const used: typeof mappings = [];
        const masked = mask(source, mappings, used);
        const output = await complete(settings, apiKey, mask(instruction, mappings), masked,
          AbortSignal.any([controller.signal, AbortSignal.timeout(27_000)]));
        const latest = (await read()).settings;
        if (!latest.enabled || urls.some(url => excluded(latest, url))) {
          throw new Error('ویرا در این صفحه غیرفعال است.');
        }
        const result = restoreResult(output, used);
        const { resultView } = await browser.storage.local.get('resultView');
        reply({ ok: true, ...result, finalView: resultView === 'final' });
      } catch (error) {
        reply({ ok: false, error: errorMessage(error) });
      } finally {
        if (pending.get(tabId) === operation) pending.delete(tabId);
        port.disconnect();
      }
    });
  });

  browser.commands.onCommand.addListener((command, tab) => {
    if (command === 'open-assistant' && tab?.id !== undefined) {
      void browser.tabs.sendMessage(tab.id, { type: 'shortcut' }).catch(() => {});
    }
  });
});
