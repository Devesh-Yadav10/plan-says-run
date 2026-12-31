import type { Page } from '@playwright/test';

// The app as on a phone that holds these files and this key. health: what Health Connect says, which a test
// changes in window.healthConnect. Without it, it doesn't answer. The links it opens are in
// window.openedLinks, and openGym is installed unless a test sets window.hasOpenGym to false
export const asPhone = (
  page: Page,
  platform: 'ios' | 'android',
  language: string,
  data: Record<string, unknown>,
  key?: string,
  // checks: what RunChecks says beside it
  health?: { checks?: object; [part: string]: unknown },
) =>
  page.addInitScript(
    ({ platform, spoken, stored, key, health }) => {
      const files = new Map(stored);
      const keychain = { key };
      const links = { openedLinks: [] as string[], hasOpenGym: true };
      type Options = {
        path?: string;
        data?: string;
        from?: string;
        to?: string;
        key?: string;
        url?: string;
      };
      const missing = () => Object.assign(new Error('missing'), { code: 'OS-PLUG-FILE-0008' });
      const read = (path = '') => {
        const data = files.get(path);
        if (data === undefined) throw missing();
        return data;
      };
      const does: Record<string, (o: Options) => unknown> = {
        readFile: ({ path }) => ({ data: read(path) }),
        readdir: ({ path }) => ({
          files: [...files.keys()]
            .filter((f) => f.startsWith(`${path}/`))
            .map((f) => ({ name: f.slice(`${path}/`.length) })),
        }),
        writeFile: async ({ path = '', data = '' }) => {
          // As slow as on a phone, so that a page can't read a track too soon unnoticed
          if (path.startsWith('plansays-tracks/')) await new Promise((r) => setTimeout(r, 200));
          files.set(path, data);
        },
        rename: ({ from = '', to = '' }) => {
          files.set(to, read(from));
          files.delete(from);
        },
        deleteFile: ({ path = '' }) => {
          read(path);
          files.delete(path);
        },
        getKey: () => (keychain.key === undefined ? {} : { key: keychain.key }),
        setKey: ({ key }) => void (keychain.key = key),
        deleteKey: () => void (keychain.key = undefined),
        open: ({ url = '' }) => {
          const { openedLinks, hasOpenGym } = window as unknown as typeof links;
          if (hasOpenGym) openedLinks.push(url);
          return { opened: hasOpenGym };
        },
        historyCount: () => new Promise(() => undefined),
        historyRuns: () => new Promise(() => undefined),
      };
      const healthConnect: { checks?: object } = { ...health };
      const plugins = {
        AppSettings: ['region', 'setLanguage', 'setStatusBar'],
        Filesystem: ['readFile', 'readdir', 'writeFile', 'rename', 'deleteFile'],
        OpenLink: ['open'],
        ServerConnect: ['getKey', 'setKey', 'deleteKey', 'signIn'],
        ...(health && {
          HealthConnect: ['status', 'connect', 'disconnect', 'addPastRuns', 'allowBackground'],
          RunChecks: ['status', 'setOffered', 'setDays'],
          // It never answers, so past runs stay as the stored state has them
          RunImport: ['historyCount', 'historyRuns'],
        }),
      };
      Object.assign(window, links, {
        keychain,
        files,
        healthConnect,
        plansaysSkipWelcome: platform === 'ios',
        plansaysPhone: { languages: [spoken] },
        CapacitorCustomPlatform: { name: platform, plugins: {} },
        Capacitor: {
          nativePromise: async (plugin: string, method: string, options: Options) =>
            plugin === 'HealthConnect'
              ? { ...healthConnect }
              : plugin === 'RunChecks'
                ? { offered: true, found: false, phoneAsks: true, ...healthConnect.checks }
                : (does[method]?.(options) ?? {}),
          PluginHeaders: Object.entries(plugins).map(([name, methods]) => ({
            name,
            methods: methods.map((method) => ({ name: method, rtype: 'promise' })),
          })),
        },
      });
    },
    {
      platform,
      spoken: language,
      stored: Object.entries(data).map(([name, value]): [string, string] => [
        `plansays/${name}.json`,
        typeof value === 'string' ? value : JSON.stringify(value),
      ]),
      key,
      health,
    },
  );
