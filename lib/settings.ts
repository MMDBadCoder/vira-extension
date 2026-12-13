export interface Profile {
  id: string;
  name: string;
  icon: string;
  description: string;
  instruction: string;
  enabled: boolean;
}

export interface Mapping {
  id: string;
  original: string;
  replacement: string;
  enabled: boolean;
}

export interface Provider {
  baseUrl: string;
  model: string;
}

export interface Settings extends Provider {
  schemaVersion: 1;
  enabled: boolean;
  appearance: 'light' | 'dark' | 'system';
  profiles: Profile[];
  mappings: Mapping[];
  excluded: string[];
}

export interface Connection {
  status: 'not_tested' | 'connected' | 'failed';
  message?: string;
  testedAt?: number;
}

export const connectionLabels = {
  not_tested: 'آزمایش نشده',
  connected: 'اتصال موفق',
  failed: 'اتصال ناموفق',
};

const presets = [
  ['proofread', 'اصلاح نگارشی و املایی', '✓', 'اصلاح املا، دستور زبان و نشانه‌گذاری', 'املا، دستور زبان و نشانه‌گذاری را اصلاح کن. معنا، زبان، لحن و ساختار متن را حفظ کن و از بازنویسی غیرضروری بپرهیز.'],
  ['friendly', 'لحن دوستانه', '☻', 'بازنویسی با لحنی طبیعی و صمیمی', 'متن را با لحنی طبیعی، دوستانه و صمیمی بازنویسی کن. هدف نویسنده و جزئیات مهم را حفظ کن.'],
  ['formal', 'لحن رسمی', '◇', 'بازنویسی برای مکاتبات رسمی', 'متن را رسمی، روشن و محترمانه و مناسب مکاتبات حرفه‌ای بازنویسی کن. معنا و جزئیات مهم را حفظ کن.'],
  ['technical', 'بازنویسی فنی', '⌘', 'بیان دقیق و ساختاریافته', 'متن را با بیانی دقیق، فنی و ساختاریافته بازنویسی کن. اصطلاحات، شناسه‌ها و حقایق را حفظ کن و اطلاعات تازه اضافه نکن.'],
  ['readability', 'بهبود خوانایی', '≡', 'روان‌سازی متن و جمله‌ها', 'خوانایی، ساختار جمله‌ها و پیوستگی متن را بهبود بده و معنا و جزئیات اصلی را حفظ کن.'],
  ['concise', 'کوتاه‌سازی متن', '↔', 'حذف واژه‌ها و عبارت‌های تکراری', 'واژه‌ها و عبارت‌های تکراری یا غیرضروری را حذف کن. پیام اصلی و اطلاعات ضروری را حفظ کن.'],
] as const;

export function defaults(): Settings {
  return {
    schemaVersion: 1, enabled: false, appearance: 'system', baseUrl: '', model: '',
    profiles: presets.map(([id, name, icon, description, instruction]) =>
      ({ id, name, icon, description, instruction, enabled: true })),
    mappings: [], excluded: [],
  };
}

export function endpoint(base: string, route: 'models' | 'chat/completions'): URL {
  let url: URL;
  try {
    url = new URL(base.trim());
  } catch {
    throw new Error('آدرس سرویس هوش مصنوعی معتبر نیست.');
  }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('آدرس سرویس هوش مصنوعی معتبر نیست.');
  }
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/(chat\/completions|models)$/, '') + '/' + route;
  return url;
}

export function hostname(value: string) {
  const url = new URL(value.includes('://') ? value.trim() : 'https://' + value.trim());
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || !url.hostname) {
    throw new Error('دامنه معتبر نیست.');
  }
  return url.hostname.replace(/\.$/, '');
}

export function matchingDomains(settings: Settings, url: string) {
  const host = new URL(url).hostname.replace(/\.$/, '');
  return settings.excluded.filter((domain) => host === domain || host.endsWith('.' + domain));
}

export function excluded(settings: Settings, url: string) {
  return matchingDomains(settings, url).length > 0;
}

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const string = (value: unknown, length = 4000): value is string =>
  typeof value === 'string' && value.length <= length;
const nonempty = (value: unknown, length = 4000): value is string =>
  string(value, length) && Boolean(value.trim());

export function parseSettings(value: unknown): Settings {
  const invalid = () => new Error('ساختار یا مقادیر تنظیمات معتبر نیست.');
  if (!record(value) || value.schemaVersion !== 1 || typeof value.enabled !== 'boolean' ||
      (value.appearance !== 'light' && value.appearance !== 'dark' && value.appearance !== 'system') ||
      !string(value.baseUrl, 2048) || !string(value.model, 500) ||
      !Array.isArray(value.profiles) || value.profiles.length > 200 ||
      !Array.isArray(value.mappings) || value.mappings.length > 300 ||
      !Array.isArray(value.excluded) || value.excluded.length > 500) throw invalid();

  const baseUrl = value.baseUrl.trim();
  const model = value.model.trim();
  if (baseUrl) endpoint(baseUrl, 'models');
  if (value.enabled && (!baseUrl || !model)) throw new Error('ابتدا تنظیمات اتصال به هوش مصنوعی را تکمیل کنید.');

  const profiles = value.profiles.map((profile: unknown): Profile => {
    if (!record(profile) || !nonempty(profile.id, 100) || !nonempty(profile.name, 120) ||
        !string(profile.icon, 20) || !string(profile.description, 300) ||
        !nonempty(profile.instruction) || typeof profile.enabled !== 'boolean') throw invalid();
    const { id, name, icon, description, instruction, enabled } = profile;
    return { id, name, icon, description, instruction, enabled };
  });
  const mappings = value.mappings.map((mapping: unknown): Mapping => {
    if (!record(mapping) || !nonempty(mapping.id, 100) || !nonempty(mapping.original, 500) ||
        !nonempty(mapping.replacement, 500) || typeof mapping.enabled !== 'boolean') throw invalid();
    const { id, original, replacement, enabled } = mapping;
    return { id, original, replacement, enabled };
  });
  if (new Set(profiles.map(({ id }) => id)).size !== profiles.length ||
      new Set(mappings.map(({ id }) => id)).size !== mappings.length) throw invalid();

  const domains = value.excluded.map((domain: unknown) => {
    if (!nonempty(domain, 253)) throw invalid();
    return hostname(domain);
  });
  return { schemaVersion: 1, enabled: value.enabled, appearance: value.appearance,
    baseUrl, model, profiles, mappings, excluded: [...new Set(domains)] };
}

const legacyInstructions: Record<string, string> = {'Correct spelling, grammar, punctuation, and typographical errors. Preserve meaning, tone, structure, and language as much as possible. Avoid unnecessary rewriting.': 'املا، دستور زبان و نشانه\u200cگذاری را اصلاح کن. معنا، زبان، لحن و ساختار متن را حفظ کن و از بازنویسی غیرضروری بپرهیز.', 'Use a friendly, natural, approachable conversational tone. Preserve intent and important information. Avoid excessive informality.': 'متن را با لحنی طبیعی، دوستانه و صمیمی بازنویسی کن. هدف نویسنده و جزئیات مهم را حفظ کن.', 'Use formal, respectful, clear, professional language suitable for official correspondence. Preserve meaning and important details.': 'متن را رسمی، روشن و محترمانه و مناسب مکاتبات حرفه\u200cای بازنویسی کن. معنا و جزئیات مهم را حفظ کن.', 'Use precise, clear, structured professional technical language. Preserve facts, terminology, identifiers and meaning. Do not introduce unsupported information.': 'متن را با بیانی دقیق، فنی و ساختاریافته بازنویسی کن. اصطلاحات، شناسه\u200cها و حقایق را حفظ کن و اطلاعات تازه اضافه نکن.', 'Improve clarity, readability, sentence structure and flow while preserving meaning and essential details.': 'خوانایی، ساختار جمله\u200cها و پیوستگی متن را بهبود بده و معنا و جزئیات اصلی را حفظ کن.', 'Remove unnecessary words, repetitions and redundant details. Preserve the message and all essential information.': 'واژه\u200cها و عبارت\u200cهای تکراری یا غیرضروری را حذف کن. پیام اصلی و اطلاعات ضروری را حفظ کن.'};

export function localizeProfiles(settings: Settings): Settings {
  return { ...settings, profiles: settings.profiles.map(profile => ({ ...profile, instruction: Object.hasOwn(legacyInstructions, profile.instruction) ? legacyInstructions[profile.instruction]! : profile.instruction })) };
}
