import type { Release } from '../../lib/releases';
import { activeSite } from '../../lib/active-site';
import { browser } from 'wxt/browser';
import { call } from '../../lib/client';
import { matchingDomains, connectionLabels, type Connection, type Settings } from '../../lib/settings';
import { errorText } from '../../lib/ui';
import '../../lib/theme.css';
import '../../lib/controls.css';
import './style.css';

type Summary = { enabled: boolean; configured: boolean; appearance: Settings['appearance']; connection: Connection };

const toggle = document.querySelector<HTMLInputElement>('#enabled')!;
const status = document.querySelector<HTMLElement>('#connection')!;
const site = document.querySelector<HTMLButtonElement>('#site')!;
const feedback = document.querySelector('#feedback')!;

async function refresh() {
  const { enabled, configured, appearance, connection } = await call<Summary>('settings');
  toggle.checked = enabled;
  toggle.disabled = false;
  status.textContent = connectionLabels[connection.status];
  status.dataset.state = connection.status;
  document.documentElement.dataset.theme = appearance;
  feedback.textContent = configured ? '' : 'پاک‌سازی فارسی آفلاین است. برای بازنویسی هوشمند، سرویس و مدل را تنظیم کنید.';
}

toggle.onchange = async () => {
  const enabled = toggle.checked;
  toggle.disabled = true;
  try {
    await call('toggle', { enabled });
    await refresh();
  } catch (error) {
    toggle.checked = !enabled;
    toggle.disabled = false;
    feedback.textContent = errorText(error);
  }
};

document.querySelector<HTMLButtonElement>('#settings')!.onclick = () => {
  void browser.runtime.openOptionsPage().catch((error: unknown) => { feedback.textContent = errorText(error); });
};

async function initializeSite() {
  const host = await activeSite();
  if (!host) return;
  const card = document.querySelector<HTMLElement>('#site-menu')!;
  document.querySelector('#site-host')!.textContent = host;
  let matches: string[] = [];
  function render(next: string[]) {
    matches = next;
    card.hidden = false;
    card.dataset.blocked = String(matches.length > 0);
    site.textContent = matches.length ? 'ازسرگیری ویرا در این سایت' : 'توقف ویرا در این سایت';
  }
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.settings?.newValue) {
      render(matchingDomains(changes.settings.newValue as Settings, 'https://' + host));
    }
  });
  render(await call<string[]>('site', { host }));
  site.onclick = async () => {
    if (matches.some(domain => domain !== host) &&
        !confirm('با حذف این دامنه‌ها، ویرا در زیردامنه‌های آن‌ها نیز از سر گرفته می‌شود: ' + matches.join('، '))) return;
    site.disabled = true;
    try {
      render(await call<string[]>('site', { host, blocked: !matches.length, matches }));
    } catch (error) {
      feedback.textContent = errorText(error);
    } finally {
      site.disabled = false;
    }
  };
}

void refresh().then(initializeSite).catch((error: unknown) => { feedback.textContent = errorText(error); });

async function showUpdate() {
  const update = await call<Release | undefined>('check-update');
  if (!update) return;
  const { dismissedRelease } = await browser.storage.local.get('dismissedRelease');
  if (dismissedRelease === update.version) return;
  const card = document.querySelector<HTMLElement>('#update')!;
  document.querySelector('#update-version')!.textContent = update.version;
  document.querySelector<HTMLAnchorElement>('#update-download')!.href = update.download;
  document.querySelector<HTMLButtonElement>('#update-dismiss')!.onclick = async () => {
    await browser.storage.local.set({ dismissedRelease: update.version });
    card.hidden = true;
  };
  card.hidden = false;
}

void showUpdate().catch(() => { /* An unavailable update check should not interrupt the popup. */ });
