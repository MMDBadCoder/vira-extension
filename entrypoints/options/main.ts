import { browser } from 'wxt/browser';
import { call } from '../../lib/client';
import { connectionLabels, defaults, endpoint, hostname, parseSettings,
  type Connection, type Mapping, type Profile, type Settings } from '../../lib/settings';
import { button, element, errorText, field } from '../../lib/ui';
import '../../lib/theme.css';
import '../../lib/controls.css';
import './style.css';

type State = { settings: Settings; apiKey: string; connection: Connection; revision: number };
const input = (id: string) => document.querySelector<HTMLInputElement>('#' + id)!;
const enabled = input('enabled');
const base = input('base');
const apiKey = input('key');
const model = input('model');
const appearance = document.querySelector<HTMLSelectElement>('#appearance')!;
const fieldset = document.querySelector('fieldset')!;
const form = document.querySelector('form')!;
const feedback = document.querySelector('#feedback')!;
const indicator = document.querySelector<HTMLElement>('#connection')!;
const profiles = document.querySelector('#profile-list')!;
const mappings = document.querySelector('#mapping-list')!;
const domains = document.querySelector('#domain-list')!;
let state: State | undefined;
let draft = defaults();
let busy = false;
let dismissToast: ReturnType<typeof setTimeout>;
const toast = document.querySelector<HTMLElement>('#save-toast')!;

function edit(label: string, value: string, maxLength: number, set: (value: string) => void, multiline = false) {
  const control = multiline ? element('textarea') : element('input');
  control.value = value;
  control.maxLength = maxLength;
  control.dir = 'auto';
  control.addEventListener('input', () => set(control.value));
  return field(label, control);
}

function toggle(label: string, value: boolean, set: (checked: boolean) => void) {
  const control = element('input');
  control.type = 'checkbox';
  control.checked = value;
  control.addEventListener('change', () => set(control.checked));
  const wrapper = element('label');
  wrapper.append(control, ' ' + label);
  return wrapper;
}

function move<T>(items: T[], index: number, step: number) {
  const [item] = items.splice(index, 1);
  if (item !== undefined) items.splice(index + step, 0, item);
  renderLists();
}

let editingMapping = '';
const search = input('mapping-search');
function filterMappings() {
  const query = search.value.trim();
  for (const [index, row] of [...mappings.children].entries()) {
    const item = draft.mappings[index];
    (row as HTMLElement).hidden = Boolean(item && !item.original.includes(query) && !item.replacement.includes(query));
  }
}
search.oninput = filterMappings;
function renderLists() {
  profiles.replaceChildren(...draft.profiles.map((profile, index) => {
    const row = element('article');
    const actions = element('div', '', 'row');
    actions.append(

      button('تکثیر', () => {
        if (draft.profiles.length >= 200) return;
        draft.profiles.splice(index + 1, 0, { ...profile, id: crypto.randomUUID() });
        renderLists();
      }),
      button('حذف پروفایل', () => { draft.profiles.splice(index, 1); renderLists(); }),
    );
    const details = element('details');
    details.open = !profile.name;
    const summary = element('summary', profile.icon + '  ' + (profile.name || 'پروفایل جدید'));
    details.append(summary);
    const grip = element('span', '⠿', 'grip');
    grip.tabIndex = 0;
    grip.draggable = true;
    grip.title = 'برای جابه‌جایی بکشید یا از کلیدهای بالا و پایین استفاده کنید';
    grip.setAttribute('aria-label', grip.title);
    grip.ondragstart = event => event.dataTransfer?.setData('application/x-vira-profile', profile.id);
    row.ondragover = event => { if (event.dataTransfer?.types.includes('application/x-vira-profile')) event.preventDefault(); };
    row.ondrop = event => {
      event.preventDefault();
      const from = draft.profiles.findIndex(item => item.id === event.dataTransfer?.getData('application/x-vira-profile'));
      if (from >= 0) move(draft.profiles, from, index - from);
    };
    grip.onkeydown = event => {
      const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
      if (!step || !draft.profiles[index + step]) return;
      event.preventDefault();
      move(draft.profiles, index, step);
      profiles.querySelectorAll<HTMLElement>('.grip')[index + step]?.focus();
    };
    const enabledSwitch = toggle('فعال', profile.enabled, value => { profile.enabled = value; });
    enabledSwitch.className = 'profile-switch';
    row.append(grip, details, enabledSwitch);
    details.append(edit('نام پروفایل', profile.name, 120, (value) => { profile.name = value; summary.textContent = profile.icon + '  ' + value; }),
      edit('نماد', profile.icon, 20, (value) => { profile.icon = value; }),
      edit('توضیح کوتاه', profile.description, 300, (value) => { profile.description = value; }),
      edit('دستور نگارش', profile.instruction, 4000, (value) => { profile.instruction = value; }, true),
      actions);
    return row;
  }));
  mappings.replaceChildren(...draft.mappings.map((mapping, index) => {
    const row = element('article');
    const actions = element('div', '', 'row');
    actions.append(toggle('فعال', mapping.enabled, (value) => { mapping.enabled = value; }),
      button('حذف عبارت', () => { draft.mappings.splice(index, 1); renderLists(); }));
    const details = element('details');
    details.name = 'mapping-editor';
    details.open = mapping.id === editingMapping;
    const summary = element('summary');
    function title() {
      summary.replaceChildren(element('bdi', mapping.original || 'عبارت جدید'), element('span', '←'),
        element('bdi', mapping.replacement || 'عبارت جایگزین'));
    }
    title();
    details.ontoggle = () => {
      if (details.open) editingMapping = mapping.id;
      else if (editingMapping === mapping.id) editingMapping = '';
    };
    const pair = element('div', '', 'pair');
    pair.append(edit('عبارت اصلی', mapping.original, 500, value => { mapping.original = value; title(); }),
      edit('عبارت جایگزین', mapping.replacement, 500, value => { mapping.replacement = value; title(); }));
    details.append(summary, pair, actions);
    row.append(details);
    return row;
  }));
  filterMappings();
  renderDomains();
}

function renderDomains() {
  domains.replaceChildren(...draft.excluded.map(domain => {
    const row = element('li');
    row.append(element('bdi', domain), ' ', button('حذف', () => {
      void run(() => changeDomain(domain, false));
    }));
    return row;
  }));
}

function showConnection(connection: Connection) {
  indicator.dataset.state = connection.status;
  indicator.textContent = connectionLabels[connection.status] + (connection.message ? ' — ' + connection.message : '');
}

function fill(settings: Settings) {
  draft = structuredClone(settings);
  enabled.checked = draft.enabled;
  base.value = draft.baseUrl;
  model.value = draft.model;
  appearance.value = document.documentElement.dataset.theme = draft.appearance;
  document.querySelector<HTMLElement>('#http-warning')!.hidden = !base.value.startsWith('http:');
  renderLists();
}

function currentDraft() {
  return parseSettings({ ...draft, enabled: enabled.checked, baseUrl: base.value,
    model: model.value, appearance: appearance.value });
}

async function grant(url: string) {
  if (!url) return;
  const target = endpoint(url, 'models');
  const ok = await browser.permissions.request({ origins: [target.protocol + '//' + target.hostname + '/*'] });
  if (!ok) throw new Error('برای اتصال، دسترسی به نشانی سرویس را تأیید کنید.');
}

async function run(action: () => Promise<void>) {
  if (busy || !state) return;
  busy = true;
  clearTimeout(dismissToast);
  toast.textContent = '';
  feedback.textContent = '';
  try {
    // Invoke immediately so permission prompts retain the initiating user gesture.
    const result = action();
    fieldset.disabled = true;
    await result;
  } catch (error) {
    feedback.textContent = errorText(error);
  } finally {
    fieldset.disabled = false;
    busy = false;
  }
}

async function save(settings: Settings, key = apiKey.value, importDomains = false) {
  const latest = await call<State>('save', { settings, apiKey: key, importDomains, revision: state!.revision });
  state = latest;
  apiKey.value = latest.apiKey;
  fill(latest.settings);
  showConnection(latest.connection);
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  void run(async () => {
    const settings = currentDraft();
    await grant(settings.baseUrl);
    await save(settings);
    clearTimeout(dismissToast);
    toast.textContent = 'تنظیمات ذخیره شد.';
    dismissToast = setTimeout(() => { toast.textContent = ''; }, 3000);
  });
});
for (const control of [base, model, apiKey]) {
  control.addEventListener('input', () => {
    if (control === base && state?.settings.baseUrl && apiKey.value === state.apiKey) {
      try {
        if (endpoint(base.value, 'models').origin !== endpoint(state.settings.baseUrl, 'models').origin) apiKey.value = '';
      } catch {
        apiKey.value = '';
      }
    }
    showConnection({ status: 'not_tested' });
    document.querySelector<HTMLElement>('#http-warning')!.hidden = !base.value.startsWith('http:');
    if (control !== model) document.querySelector('#models')!.replaceChildren();
  });
}
appearance.addEventListener('change', () => { document.documentElement.dataset.theme = appearance.value; });

const reveal = document.querySelector<HTMLButtonElement>('#reveal')!;
reveal.onclick = () => {
  const visible = apiKey.type === 'password';
  apiKey.type = visible ? 'text' : 'password';
  reveal.textContent = visible ? 'پنهان کردن کلید' : 'نمایش کلید';
  reveal.setAttribute('aria-pressed', String(visible));
};

document.querySelector<HTMLButtonElement>('#discover')!.onclick = () => void run(async () => {
  if (!base.value.trim()) throw new Error('ابتدا آدرس پایه را وارد کنید.');
  await grant(base.value);
  const items = await call<string[]>('models', { baseUrl: base.value, apiKey: apiKey.value });
  document.querySelector('#models')!.replaceChildren(...items.map((id) => {
    const option = element('option');
    option.value = id;
    return option;
  }));
  feedback.textContent = items.length ? 'مدل را از فهرست انتخاب کنید یا شناسه را وارد کنید.' : 'فهرست خالی است. شناسه مدل را دستی وارد کنید.';
});
document.querySelector<HTMLButtonElement>('#test')!.onclick = () => void run(async () => {
  const settings = currentDraft();
  if (!settings.baseUrl || !settings.model) throw new Error('آدرس پایه و شناسه مدل را وارد کنید.');
  await grant(settings.baseUrl);
  await save(settings);
  indicator.textContent = 'در حال آزمایش اتصال…';
  try {
    showConnection(await call<Connection>('test'));
  } catch (error) {
    showConnection({ status: 'failed', message: errorText(error) });
  }
});
document.querySelector<HTMLButtonElement>('#add-profile')!.onclick = () => {
  if (draft.profiles.length >= 200) return;
  const profile: Profile = { id: crypto.randomUUID(), name: '', icon: '', description: '', instruction: '', enabled: true };
  draft.profiles.push(profile);
  renderLists();
  profiles.lastElementChild?.querySelector('input')?.focus();
};
document.querySelector<HTMLButtonElement>('#add-mapping')!.onclick = () => {
  if (draft.mappings.length >= 300) return;
  const mapping: Mapping = { id: crypto.randomUUID(), original: '', replacement: '', enabled: true };
  const unfinished = draft.mappings.find(item => !item.original.trim() || !item.replacement.trim());
  editingMapping = unfinished?.id ?? mapping.id;
  search.value = '';
  if (!unfinished) draft.mappings.push(mapping);
  renderLists();
  mappings.querySelector<HTMLInputElement>('details[open] .pair input')?.focus();
};
input('domain').onkeydown = event => {
  if (event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    document.querySelector<HTMLButtonElement>('#add-domain')!.click();
  }
};

async function changeDomain(host: string, blocked: boolean) {
  draft.excluded = await call<string[]>('site', { host, blocked });
  renderDomains();
}

browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings?.newValue && state) {
    draft.excluded = (changes.settings.newValue as Settings).excluded;
    renderDomains();
  }
});

document.querySelector<HTMLButtonElement>('#add-domain')!.onclick = () => void run(async () => {
  let domain: string;
  try { domain = hostname(input('domain').value); }
  catch { throw new Error('دامنه معتبر نیست.'); }
  await changeDomain(domain, true);
  input('domain').value = '';
});
document.querySelector<HTMLButtonElement>('#export')!.onclick = () => {
  try {
    const { baseUrl, model, mappings, ...data } = currentDraft();
    const includeConnection = input('include-connection').checked;
    const exported = { ...data, ...(input('include-mappings').checked ? { mappings } : {}),
      ...(includeConnection ? { baseUrl, model, apiKey: apiKey.value } : {}) };
    if (includeConnection && !confirm('اطلاعات اتصال و کلید API به فایل افزوده می‌شوند. ادامه می‌دهید؟')) return;
    if (input('include-mappings').checked && !confirm('این فایل شامل عبارت‌های محرمانه است. خروجی تهیه شود؟')) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' }));
    const anchor = element('a');
    anchor.download = 'vira-settings.json';
    anchor.href = url;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    feedback.textContent = errorText(error);
  }
};
const applyImport = document.querySelector<HTMLButtonElement>('#apply-import')!;
let importData: Record<string, unknown> | undefined;
input('import').addEventListener('change', () => void run(async () => {
  importData = undefined;
  applyImport.disabled = true;
  const file = input('import').files?.[0];
  if (!file) return;
  if (file.size > 2_000_000) throw new Error('حجم فایل تنظیمات بیش از حد مجاز است.');
  const raw = JSON.parse(await file.text());
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('فایل تنظیمات معتبر نیست.');
  prepareImport(raw);
  importData = raw;
  applyImport.disabled = false;
}));

function prepareImport(raw: Record<string, unknown>) {
  const hasConnection = 'baseUrl' in raw || 'model' in raw || 'apiKey' in raw;
  const key = hasConnection ? (raw.apiKey ?? '') : apiKey.value;
  if (typeof key !== 'string' || key.length > 4096 || /[\r\n]/.test(key)) throw new Error('کلید API معتبر نیست.');
  const settings = parseSettings({ ...raw, mappings: 'mappings' in raw ? raw.mappings : draft.mappings,
    ...(hasConnection ? {} : { baseUrl: base.value, model: model.value,
      enabled: base.value && model.value ? raw.enabled : false }) });
  return { settings, key, hasConnection };
}

applyImport.onclick = () => void run(async () => {
  if (!importData) return;
  const { settings, key, hasConnection } = prepareImport(importData);
  const warning = hasConnection ? ' اطلاعات اتصال نیز جایگزین می‌شوند.' : '';
  if (!confirm('تنظیمات فایل اعمال شوند؟' + warning)) return;
  await grant(settings.baseUrl);
  await save(settings, key, true);
  input('import').value = '';
  importData = undefined;
  applyImport.disabled = true;
  feedback.textContent = 'تنظیمات فایل اعمال شد.';
});

void call<State>('settings').then((latest) => {
  state = latest;
  fill(latest.settings);
  apiKey.value = latest.apiKey;
  showConnection(latest.connection);
  document.querySelector('#version')!.textContent = 'نسخه ' + browser.runtime.getManifest().version;
  fieldset.disabled = false;
}).catch((error: unknown) => { feedback.textContent = errorText(error); });

function navigate() {
  const links = [...document.querySelectorAll<HTMLAnchorElement>('nav a')];
  const selected = links.find(link => link.hash === location.hash) ?? links[0]!;
  for (const link of links) {
    document.getElementById(link.hash.slice(1))!.hidden = link !== selected;
    if (link === selected) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', navigate);
navigate();
