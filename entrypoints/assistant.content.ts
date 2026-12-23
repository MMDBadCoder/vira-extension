import { cleanupPersian } from '../lib/persian-cleanup';
import { lostEmoji } from '../lib/emoji';
import { diffArrays } from 'diff';
import persianFont from '@fontsource-variable/vazirmatn/files/vazirmatn-arabic-wght-normal.woff2?inline';
import { browser } from 'wxt/browser';
import { defineContentScript } from 'wxt/utils/define-content-script';
import { call } from '../lib/client';
import { maxTextLength } from '../lib/rewrite';
import { captureSelection, editable, replaceSelection, sameSelection, selectionRect, type TextSelection } from '../lib/selection';
import type { Profile, Settings } from '../lib/settings';
import { button, element, errorText, field } from '../lib/ui';
import theme from '../lib/theme.css?inline';
import controls from '../lib/controls.css?inline';
import styles from '../lib/assistant.css?inline';

type PublicProfile = Pick<Profile, 'id' | 'name' | 'icon' | 'description'>;
type Context = { active: boolean; configured: boolean; appearance: Settings['appearance']; profiles: PublicProfile[] };
type Rewrite = { name: string; profileId?: string; custom?: string };
type View = 'closed' | 'trigger' | 'profiles' | 'custom' | 'loading' | 'result' | 'error';

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  allFrames: true,
  matchAboutBlank: true,
  main(ctx) {
    // Embedded editors inherit the site's controls only within its own origin.
    if (window !== window.top) {
      try {
        if (window.origin !== window.top!.location.origin) return;
      } catch { return; }
    }
    const topWindow = window.top!;
    const overlayDocument = topWindow.document;
    const frameElements: Element[] = [];
    for (let frameWindow: Window = window; frameWindow !== topWindow; frameWindow = frameWindow.parent) {
      if (!frameWindow.frameElement) return;
      frameElements.push(frameWindow.frameElement);
    }
    const face = new FontFace('Vira Vazirmatn', 'url(' + persianFont + ')', { weight: '100 900' });
    const lifecycle = new AbortController();
    const host = element('div');
    host.dataset.viraAssistant = '';
    host.lang = 'fa';
    host.popover = 'manual';
    const shadow = host.attachShadow({ mode: 'closed' });
    const css = element('style', theme + '\n' + controls + '\n' + styles);
    const shell = element('div', '', 'shell');
    shadow.append(css, shell);

    let state: Context = { active: false, configured: false, appearance: 'system', profiles: [] };
    const ancestors = location.ancestorOrigins;
    const topOrigin = ancestors.item(ancestors.length - 1);
    const frameSuffix = topOrigin && /^https?:/.test(topOrigin) ? ' ' + topOrigin : '';
    let control: ReturnType<typeof browser.runtime.connect> | undefined;
    let request: ReturnType<typeof browser.runtime.connect> | undefined;
    let snapshot: TextSelection | undefined;
    let view: View = 'closed';
    let timer: ReturnType<typeof setTimeout>;
    let epoch = 0;

    function cancel() {
      epoch++;
      const pending = request;
      request = undefined;
      pending?.disconnect();
    }

    function close(refocus = false) {
      clearTimeout(timer);
      cancel();
      if (refocus && snapshot && view !== 'trigger' && view !== 'closed') {
        const editor = snapshot.kind === 'field' ? snapshot.field : snapshot.editor;
        editor?.focus({ preventScroll: true });
      }
      snapshot = undefined;
      view = 'closed';
      shell.replaceChildren();
      host.remove();
    }

    function position() {
      if (!snapshot || !shell.firstElementChild) return;
      let rect = frameElements.length && snapshot.kind === 'field'
        ? snapshot.field.getBoundingClientRect() : selectionRect(snapshot, shadow);
      for (const frame of frameElements) {
        const bounds = frame.getBoundingClientRect();
        const scaleX = bounds.width / ((frame as HTMLElement).offsetWidth || 1);
        const scaleY = bounds.height / ((frame as HTMLElement).offsetHeight || 1);
        rect = new DOMRect(bounds.left + (frame.clientLeft + rect.left) * scaleX,
          bounds.top + (frame.clientTop + rect.top) * scaleY, rect.width * scaleX, rect.height * scaleY);
      }
      const visual = topWindow.visualViewport;
      const viewport = { left: visual?.offsetLeft ?? 0, top: visual?.offsetTop ?? 0,
        width: visual?.width ?? topWindow.innerWidth, height: visual?.height ?? topWindow.innerHeight };
      shell.style.setProperty('--vira-viewport-width', viewport.width + 'px');
      shell.style.setProperty('--vira-viewport-height', viewport.height + 'px');
      const target = shell.getBoundingClientRect();
      const bottom = viewport.top + viewport.height;
      const right = viewport.left + viewport.width;
      const left = Math.max(viewport.left + 8, Math.min(rect.right - target.width, right - target.width - 8));
      const below = rect.bottom + 8;
      const preferredTop = below + target.height <= bottom ? below : rect.top - target.height - 8;
      const top = Math.max(viewport.top + 8, Math.min(preferredTop, bottom - target.height - 8));
      shell.style.left = left + 'px';
      shell.style.top = top + 'px';
    }

    function mount(next: View, node: HTMLElement, focus = false) {
      if (!overlayDocument.fonts.has(face)) {
        overlayDocument.fonts.add(face);
        void face.load().catch(() => {});
      }
      view = next;
      shell.replaceChildren(node);
      if (!host.isConnected) {
        const anchor = snapshot?.kind === 'field' ? snapshot.field : snapshot?.range.startContainer;
        const element = anchor instanceof Element ? anchor : anchor?.parentElement;
        const overlayAnchor = frameElements.at(-1) ?? element;
        const container = overlayAnchor?.closest('dialog:modal, [popover]:popover-open') ?? overlayDocument.documentElement;
        container.append(host);
        host.showPopover();
      }
      position();
      if (focus) node.querySelector<HTMLElement>('[data-first], button')?.focus({ preventScroll: true });
    }

    function panel(title: string, body: HTMLElement, next: View, focus = true) {
      const frame = element('section', '', 'panel');
      frame.setAttribute('role', 'dialog');
      frame.setAttribute('aria-label', title);
      const header = element('header');
      const dismiss = button('بستن', () => close(true));
      header.append(element('h2', title));
      if (next !== 'result') header.append(dismiss);
      frame.append(header, body);
      mount(next, frame);
      if (focus) (body.querySelector<HTMLElement>('[data-first], button') ?? dismiss).focus({ preventScroll: true });
    }

    function settingsButton() {
      return button('تنظیمات ویرا', () => {
        void call('open-options').catch(() => {});
        close();
      });
    }

    function profiles() {
      clearTimeout(timer);
      const body = element('div');
      const list = element('div', '', 'profile-list');
      const cleanupTitle = 'پاک‌سازی نگارشی فارسی';
      const cleanup = button(cleanupTitle, () => {
        if (!snapshot) return;
        showResult(cleanupTitle, cleanupPersian(snapshot.text), false);
      }, 'local-cleanup');
      cleanup.append(element('small', 'نیم‌فاصله، نشانه‌گذاری و حروف فارسی · بدون ارسال متن'));
      list.append(cleanup);
      if (!state.configured) {
        body.append(list, settingsButton());
        panel('ابزارهای نگارش', body, 'profiles');
        return;
      }
      if (!state.profiles.length) list.append(element('p', 'هیچ پروفایل فعالی وجود ندارد.'));
      for (const profile of state.profiles) {
        const option = button((profile.icon ? profile.icon + ' ' : '') + profile.name,
          () => rewrite({ name: profile.name, profileId: profile.id }));
        if (profile.description) option.append(element('small', profile.description));
        list.append(option);
      }
      list.append(button('دستور سفارشی', custom));
      list.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        const buttons = [...list.querySelectorAll('button')];
        const index = buttons.indexOf(event.target as HTMLButtonElement);
        if (index < 0) return;
        event.preventDefault();
        event.stopPropagation();
        buttons[(index + buttons.length + (event.key === 'ArrowDown' ? 1 : -1)) % buttons.length]?.focus();
      });
      body.append(list, settingsButton());
      panel('انتخاب پروفایل نگارش', body, 'profiles');
    }

    function custom() {
      const body = element('form');
      const instruction = element('textarea');
      instruction.required = true;
      instruction.maxLength = 4000;
      instruction.dir = 'auto';
      instruction.dataset.first = '';
      const actions = element('div', '', 'row');
      const submit = element('button', 'بازنویسی', 'primary');
      submit.type = 'submit';
      actions.append(submit, button('بازگشت', profiles));
      body.append(field('دستور نگارش', instruction), actions);
      body.onsubmit = (event) => {
        event.preventDefault();
        if (instruction.value.trim()) rewrite({ name: 'دستور سفارشی', custom: instruction.value });
      };
      panel('دستور سفارشی', body, 'custom');
    }

    function failure(error: string, operation: Rewrite) {
      const body = element('div');
      const message = element('p', error, 'warning');
      message.setAttribute('role', 'status');
      const actions = element('div', '', 'row');
      actions.append(button('تلاش دوباره', () => rewrite(operation)), button('بازگشت', profiles), settingsButton());
      body.append(message, actions);
      panel(operation.name, body, 'error');
    }

    function rewrite(operation: Rewrite) {
      if (!snapshot || request || !state.active) return;
      if (snapshot.text.length > maxTextLength) {
        failure('حجم متن انتخاب‌شده بیش از حد مجاز است.', operation);
        return;
      }
      const body = element('div');
      const loading = element('p', 'در حال بازنویسی متن…');
      loading.setAttribute('role', 'status');
      body.append(loading, button('لغو درخواست', () => { cancel(); profiles(); }));
      panel(operation.name, body, 'loading');
      const id = ++epoch;
      try {
        const port = browser.runtime.connect({ name: 'vira-rewrite' + frameSuffix });
        request = port;
        port.onMessage.addListener((response) => {
          if (id !== epoch) return;
          request = undefined;
          if (!response?.ok || typeof response.text !== 'string') {
            failure(response?.error ?? 'پاسخ سرویس معتبر نیست.', operation);
            return;
          }
          showResult(operation.name, response.text, response.finalView === true, response.markers);
        });
        port.onDisconnect.addListener(() => {
          void browser.runtime.lastError;
          if (id !== epoch || request !== port) return;
          request = undefined;
          failure('ارتباط قطع شد. دوباره تلاش کنید.', operation);
        });
        port.postMessage({ text: snapshot.text, profileId: operation.profileId, custom: operation.custom });
      } catch (error) {
        cancel();
        failure(errorText(error), operation);
      }
    }

    function showResult(title: string, text: string, finalView: boolean, markers = '') {
      if (!snapshot) return;
      const original = snapshot;
      const body = element('div');
      const segmenter = new Intl.Segmenter('fa', { granularity: 'word' });
      const words = (value: string) => Array.from(segmenter.segment(value), part => part.segment);
      const changes = diffArrays(words(original.text), words(text), { timeout: 100 }) ?? [
        { value: [original.text], added: false, removed: true },
        { value: [text], added: true, removed: false },
      ];
      const display = element('div', '', 'result');
      display.id = 'vira-result-panel';
      display.setAttribute('role', 'tabpanel');
      const tabs = element('div', '', 'result-tabs');
      tabs.setAttribute('role', 'tablist');
      tabs.setAttribute('aria-label', 'نمایش نتیجه');
      const labels = ['نمایش تغییرات', 'متن نهایی'];
      function selectTab(index: number, remember = true) {
        Array.from(tabs.children).forEach((tab, current) => {
          tab.setAttribute('aria-selected', String(current === index));
          (tab as HTMLElement).tabIndex = current === index ? 0 : -1;
        });
        display.setAttribute('aria-labelledby', 'vira-result-tab-' + index);
        let offset = 0;
        function annotate(parent: HTMLElement, value: string) {
          const flags = markers.slice(offset, offset + value.length);
          offset += value.length;
          let start = 0;
          for (const match of flags.matchAll(/1+/g)) {
            const end = match.index + match[0].length;
            const term = element('span', value.slice(match.index, end), 'restored');
            term.title = 'ویرا این عبارت را پیش از ارسال جایگزین کرد و در پاسخ بازگرداند.';
            parent.append(value.slice(start, match.index), term);
            start = end;
          }
          parent.append(value.slice(start));
        }
        display.replaceChildren();
        if (index === 0) {
          for (const part of changes) {
            const value = part.value.join('');
            const node = element(part.added ? 'ins' : part.removed ? 'del' : 'span');
            if (part.removed) node.textContent = value;
            else annotate(node, value);
            display.append(node);
          }
        } else annotate(display, text);
        display.scrollTop = 0;
        if (remember) void call('result-view', { value: index === 1 ? 'final' : 'diff' }).catch(() => {
          message.textContent = 'ذخیرهٔ شیوهٔ نمایش انجام نشد.';
        });
        if (view === 'result') position();
      }
      labels.forEach((label, index) => {
        const tab = button(label, () => selectTab(index));
        tab.id = 'vira-result-tab-' + index;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-controls', display.id);
        tab.onkeydown = event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
          selectTab(next);
          (tabs.children[next] as HTMLElement).focus();
        };
        tabs.append(tab);
      });
      selectTab(finalView ? 1 : 0, false);
      display.dir = 'auto';
      display.tabIndex = 0;
      const message = element('p');
      message.setAttribute('role', 'status');
      const actions = element('div', '', 'row');
      if (editable(original)) {
        const apply = button('جایگزینی متن', () => {
          try {
            replaceSelection(original, text);
            close();
          } catch (error) {
            message.textContent = errorText(error);
            message.scrollIntoView({ block: 'nearest' });
          }
        }, 'primary');
        actions.append(apply);
      }
      actions.append(button('بازگشت', profiles));
      if (lostEmoji(original.text, text)) {
        const warning = element('p', 'بعضی از ایموجی‌های متن اصلی در نتیجه تغییر کرده‌اند یا حذف شده‌اند. پیش از جایگزینی، متن را بررسی کنید.', 'warning');
        warning.setAttribute('role', 'status');
        body.append(warning);
      }
      body.append(tabs, display, actions, message);
      panel(title, body, 'result');
    }

    function showTrigger() {
      const trigger = button('', profiles, 'trigger');
      trigger.setAttribute('aria-label', 'باز کردن دستیار نگارش ویرا');
      const image = element('img');
      image.src = browser.runtime.getURL('/vira-mark.svg');
      image.width = image.height = 25;
      image.alt = '';
      trigger.append(image);
      trigger.onpointerdown = (event) => event.preventDefault();
      mount('trigger', trigger);
    }

    let suspended = false;
    function connect() {
      if (suspended || control || lifecycle.signal.aborted) return;
      try {
        const port = browser.runtime.connect({ name: 'vira-context' + frameSuffix });
        control = port;
        port.onMessage.addListener((context: Context) => {
          if (control !== port) return;
          const previouslyActive = state.active;
          state = context;
          host.dataset.theme = state.appearance;
          if (!state.active) close();
          else if (!previouslyActive) detect();
        });
        port.onDisconnect.addListener(() => {
          void browser.runtime.lastError;
          if (control !== port) return;
          control = undefined;
          // Worker suspension only drops the transport. Keep the selection and panel.
        });
      } catch { /* An extension reload invalidates the old script. */ }
    }

    function detect() {
      connect();
      if (!state.active || (view !== 'closed' && view !== 'trigger')) return;
      const selection = captureSelection();
      if (!selection) {
        close();
        return;
      }
      if (snapshot && sameSelection(snapshot, selection)) return;
      close();
      snapshot = selection;
      timer = setTimeout(() => {
        const latest = captureSelection();
        if (state.active && snapshot === selection && latest && sameSelection(selection, latest)) showTrigger();
      }, 200);
    }

    const events = { signal: lifecycle.signal };
    window.addEventListener('pagehide', () => {
      suspended = true;
      state.active = false;
      close();
      control?.disconnect();
      control = undefined;
    }, events);
    window.addEventListener('pageshow', event => {
      if (!event.persisted) return;
      suspended = false;
      connect();
    }, events);
    document.addEventListener('selectionchange', detect, { ...events, capture: true });
    document.addEventListener('pointerup', (event) => {
      if (!event.composedPath().includes(host)) detect();
    }, { ...events, capture: true });
    function dismissOutside(event: PointerEvent) {
      if (view !== 'closed' && !event.composedPath().includes(host)) close();
    }
    function dismissWithEscape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || view === 'closed') return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (view === 'loading') { cancel(); profiles(); }
      else close(true);
    }
    document.addEventListener('pointerdown', dismissOutside, { ...events, capture: true });
    document.addEventListener('keydown', dismissWithEscape, { ...events, capture: true });
    if (overlayDocument !== document) {
      overlayDocument.addEventListener('pointerdown', dismissOutside, { ...events, capture: true });
      overlayDocument.addEventListener('keydown', dismissWithEscape, { ...events, capture: true });
      topWindow.addEventListener('resize', position, events);
      topWindow.addEventListener('scroll', position, { ...events, capture: true, passive: true });
    }
    document.addEventListener('keyup', (event) => {
      if (event.key !== 'Escape' && !event.composedPath().includes(host)) detect();
    }, { ...events, capture: true });
    window.addEventListener('resize', position, events);
    window.addEventListener('scroll', (event) => {
      if (!event.composedPath().includes(host)) position();
    }, { ...events, capture: true, passive: true });
    topWindow.visualViewport?.addEventListener('scroll', position, events);
    topWindow.visualViewport?.addEventListener('resize', position, events);
    browser.runtime.onMessage.addListener((message) => {
      if (message?.type === 'site-host') return Promise.resolve(location.hostname);
      if (message?.type === 'refresh-context') { connect(); return; }
      if (message?.type !== 'shortcut' || !state.active || !document.hasFocus() || document.activeElement instanceof HTMLIFrameElement) return;
      const selected = captureSelection();
      if (!selected) return;
      close();
      snapshot = selected;
      profiles();
    });
    ctx.onInvalidated(() => {
      overlayDocument.fonts.delete(face);
      lifecycle.abort();
      control?.disconnect();
      close();
    });
    connect();
  },
});
