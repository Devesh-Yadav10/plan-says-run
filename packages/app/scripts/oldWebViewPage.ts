/// <reference types="node" />
// Writes the page that the Android app shows when Android's web view is too old for the app.
// Runs with Node 24 in npm run android:sync, after the build of the web app and of the text package
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { OFFERED, textFor } from '@plansays/text';
import { iconSvg } from './makeIcons.ts';

// MainActivity.kt opens it by this name
export const OLD_WEBVIEW_PAGE = 'old-webview.html';

const words = Object.fromEntries(
  OFFERED.map((language) => [language, textFor(language).shell.oldWebView]),
);

// Only what a web view of 2017 knows. The colours are those of the loading screen in index.html, and
// the language is picked as src/lib/language.ts does
export const oldWebViewPage = (): string => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Plan Says Run</title>
    <style>
      html, body { height: 100%; margin: 0; }
      body { display: flex; flex-direction: column; align-items: center; justify-content: center; color: #141416; background: #f3f3f1; font: 400 18px/1.5 sans-serif; text-align: center; }
      svg { width: 120px; height: 120px; }
      p { max-width: 320px; margin: 16px 24px; }
      @media (prefers-color-scheme: dark) { body { color: #ffffff; background: #0e0e10; } }
    </style>
  </head>
  <body>
    ${iconSvg({ track: 'currentColor', straight: 'currentColor' })}
    <p>${words['en']}</p>
    <script>
      (function () {
        var words = ${JSON.stringify(words)};
        var phone = window.plansaysPhone || {};
        var wanted = [phone.chosen || ''].concat(phone.languages || navigator.languages || []);
        for (var i = 0; i < wanted.length; i++) {
          var language = wanted[i].toLowerCase().split(/[-_]/)[0];
          if (words.hasOwnProperty(language)) {
            document.documentElement.lang = language;
            document.querySelector('p').textContent = words[language];
            return;
          }
        }
        document.documentElement.lang = 'en';
      })();
    </script>
  </body>
</html>
`;

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = join(dirname(fileURLToPath(import.meta.url)), '..');
  writeFileSync(join(app, 'dist', OLD_WEBVIEW_PAGE), oldWebViewPage());
}
