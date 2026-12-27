import { readFileSync } from 'node:fs';
import { OFFERED, textFor } from '@plansays/text';
import { OLD_WEBVIEW_PAGE, oldWebViewPage } from './oldWebViewPage';

const html = oldWebViewPage();
const page = new DOMParser().parseFromString(html, 'text/html');
const script = page.querySelector('script')?.textContent ?? '';

function shownOn(languages: unknown, phone?: object): string | null {
  document.body.innerHTML = page.body.innerHTML;
  new Function('window', 'navigator', script)({ plansaysPhone: phone }, { languages });
  return document.querySelector('p')?.textContent ?? null;
}
const words = (language: (typeof OFFERED)[number]) => textFor(language).shell.oldWebView;

it.each([
  [['hu-HU', 'en-GB'], 'hu'],
  [['fr-FR', 'de-AT'], 'de'],
  [['DE_de'], 'de'],
  [['en-IE', 'hu'], 'en'],
  [['fr-FR'], 'en'],
  [['hup', 'toString', ''], 'en'],
  [undefined, 'en'],
] as const)('on a phone in %j it speaks as the app does', (languages, language) => {
  expect(shownOn(languages)).toBe(words(language));
  expect(document.documentElement.lang).toBe(language);
});

it.each([
  [{ chosen: 'de', languages: ['hu-HU'] }, 'de'],
  [{ languages: ['fr-FR', 'hu-HU'] }, 'hu'],
  [{ chosen: 'fr', languages: ['hu-HU'] }, 'hu'],
  [{}, 'de'],
] as const)('follows the choice in the app when the phone hands it over: %j', (phone, language) => {
  expect(shownOn(['de-DE'], phone)).toBe(words(language));
});

it.each(OFFERED)('names Chrome too, which is the web view on Android 9: %s', (language) => {
  expect(shownOn([language])).toMatch(/Chrome.* Android System WebView/);
});

it('speaks English when no script runs', () => {
  expect(page.querySelector('p')?.textContent).toBe(words('en'));
});

it('has nothing newer than a WebView of 2017 knows, and loads nothing', () => {
  expect(script).not.toMatch(/=>|\?\.|\?\?|`|\b(const|let)\b|\.\.\./);
  expect(html).not.toMatch(/inset:|min\(|max\(|clamp\(|:is\(|gap:|var\(/);
  expect(page.querySelector('[src], link')).toBeNull();
});

it('is the page that the app opens', () => {
  const activity = 'android/app/src/main/java/run/plansays/app/MainActivity.kt';
  expect(readFileSync(activity, 'utf8')).toContain(`/${OLD_WEBVIEW_PAGE}"`);
});
