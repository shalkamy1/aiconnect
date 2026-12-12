import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WALLET_STORES } from './visitorBrowser.ts';
import { androidBrowserOf, iosBrowserOf, walletRouteOf } from './walletRoute.ts';
import type { BrowserSignals } from './visitorBrowser.ts';

const PAGE = 'https://shop.example/books?q=sea&lang=fr#top';
const APP_URL = `https://tensorpass.app/open?url=${encodeURIComponent(PAGE)}`;

const IPHONE_17 = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const IPHONE_16 = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const IPAD_17 = 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const SAFARI_17 = `${IPHONE_17} Version/17.4 Mobile/15E148 Safari/604.1`;
const SAFARI_16 = `${IPHONE_16} Version/16.6 Mobile/15E148 Safari/604.1`;
const CHROME_IOS = `${IPHONE_17} CriOS/142.0.7444.77 Mobile/15E148 Safari/604.1`;
const FIREFOX_IOS = `${IPHONE_17} FxiOS/145.0 Mobile/15E148 Safari/605.1.15`;
const EDGE_IOS = `${IPHONE_17} Version/17.0 EdgiOS/142.0.3595.53 Mobile/15E148 Safari/605.1.15`;
const CHROME_IOS_16 = `${IPHONE_16} CriOS/142.0.7444.77 Mobile/15E148 Safari/604.1`;
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko)';
// The user agents of Android's browsers as they send them in November 2026. Chrome reduces its own to Android
// 10 and model K; Brave sends Chrome's and tells itself apart by `navigator.brave` alone.
const ANDROID_CHROME = `${ANDROID} Chrome/142.0.0.0 Mobile Safari/537.36`;
const SAMSUNG_INTERNET = 'Mozilla/5.0 (Linux; Android 15; SAMSUNG SM-S931B) AppleWebKit/537.36 (KHTML, like Gecko) '
  + 'SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36';
const ANDROID_EDGE = `${ANDROID} Chrome/142.0.0.0 Mobile Safari/537.36 EdgA/142.0.0.0`;
const ANDROID_OPERA = `${ANDROID} Chrome/140.0.0.0 Mobile Safari/537.36 OPR/92.0.0.0`;
const ANDROID_TABLET = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 '
  + 'Safari/537.36';
const ANDROID_WEBVIEW = 'Mozilla/5.0 (Linux; Android 15; Pixel 9 Build/AP4A.250105.002; wv) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Version/4.0 Chrome/142.0.7444.102 Mobile Safari/537.36';
const ANDROID_FIREFOX = 'Mozilla/5.0 (Android 15; Mobile; rv:145.0) Gecko/145.0 Firefox/145.0';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';

const signals = (userAgent: string, extra: Partial<BrowserSignals> = {}): BrowserSignals => ({
  userAgent, brands: [], brave: false, mobile: false, ...extra,
});

test('Safari on an iPhone gets the AI Wallet app from the wallet\'s Safari page', () => {
  for (const userAgent of [SAFARI_17, SAFARI_16, `${IPAD_17} Version/17.4 Mobile/15E148 Safari/604.1`]) {
    assert.deepEqual(walletRouteOf(signals(userAgent), PAGE), {
      kind: 'iphoneSafari',
      appUrl: 'https://tensorpass.app/wallet?browser=safari',
    }, userAgent);
  }
});

test('Chrome, Firefox and Edge on iOS 17 hand the page to Safari or to the app', () => {
  for (const userAgent of [CHROME_IOS, FIREFOX_IOS, EDGE_IOS]) {
    assert.deepEqual(walletRouteOf(signals(userAgent), PAGE), {
      kind: 'iphoneBrowser',
      safariUrl: 'x-safari-https://shop.example/books?q=sea&lang=fr#top',
      appUrl: APP_URL,
    }, userAgent);
  }
});

test('Brave on an iPhone hands the page over, with its default user agent and with Safari\'s own', () => {
  const handOver = {
    kind: 'iphoneBrowser',
    safariUrl: 'x-safari-https://shop.example/books?q=sea&lang=fr#top',
    appUrl: APP_URL,
  };
  // Brave's default user agent on iOS is Safari's with ` Brave` appended (brave-core #33953). Its masked one, a
  // debug override, is Safari's exact one, and only `navigator.brave` tells it apart.
  const defaultAgent = `${SAFARI_17} Brave`;
  for (const [userAgent, brave] of [[defaultAgent, true], [defaultAgent, false], [SAFARI_17, true]] as const) {
    assert.deepEqual(walletRouteOf(signals(userAgent, { brave }), PAGE), handOver, `${userAgent} ${brave}`);
  }
  assert.deepEqual(iosBrowserOf(defaultAgent), { safari: false, version: 17 });
  assert.deepEqual(iosBrowserOf(SAFARI_17, 0, true), { safari: false, version: 17 });
  // An iPad's Brave in desktop mode sends a Mac's Safari user agent, with no iPadOS version to read.
  const ipadAsMac = signals(`${MAC} Version/17.4 Safari/605.1.15`, { brave: true, touchPoints: 5 });
  assert.deepEqual(walletRouteOf(ipadAsMac, PAGE), { kind: 'iphoneBrowser', safariUrl: null, appUrl: APP_URL });
});

test('before iOS 17, which has no Safari scheme, another browser hands the page to the app only', () => {
  const route = walletRouteOf(signals(CHROME_IOS_16), PAGE);
  assert.deepEqual(route, { kind: 'iphoneBrowser', safariUrl: null, appUrl: APP_URL });
});

test('a plain http page opens in Safari through its own scheme, and a page that is not web does not', () => {
  const http = walletRouteOf(signals(CHROME_IOS), 'http://localhost:4605/');
  assert.equal(http.kind === 'iphoneBrowser' && http.safariUrl, 'x-safari-http://localhost:4605/');
  const file = walletRouteOf(signals(CHROME_IOS), 'file:///index.html');
  assert.equal(file.kind === 'iphoneBrowser' && file.safariUrl, null);
});

test('Chrome, Samsung Internet, Edge, Opera, Brave and a tablet\'s Chrome on Android use the TensorPass app', () => {
  const chromium: [string, Partial<BrowserSignals>][] = [
    [ANDROID_CHROME, { brands: ['Google Chrome', 'Chromium'], mobile: true }],
    [SAMSUNG_INTERNET, { brands: ['Samsung Internet', 'Chromium'], mobile: true }],
    [ANDROID_EDGE, { brands: ['Microsoft Edge', 'Chromium'], mobile: true }],
    [ANDROID_OPERA, { brands: ['Opera', 'Chromium'], mobile: true }],
    [ANDROID_CHROME, { brands: ['Brave', 'Chromium'], brave: true, mobile: true }],
    [ANDROID_TABLET, { brands: ['Google Chrome', 'Chromium'] }],
  ];
  for (const [userAgent, extra] of chromium) {
    assert.equal(androidBrowserOf(userAgent), 'chromium', userAgent);
    assert.deepEqual(walletRouteOf(signals(userAgent, extra), PAGE), { kind: 'androidApp' }, userAgent);
  }
});

test('Firefox for Android adds the wallet from Firefox Add-ons, and a web view keeps the wallet\'s page', () => {
  assert.equal(androidBrowserOf(ANDROID_FIREFOX), 'firefox');
  assert.deepEqual(walletRouteOf(signals(ANDROID_FIREFOX), PAGE), {
    kind: 'install', browser: 'firefox', url: WALLET_STORES.firefoxAddOns.url,
  });
  assert.equal(androidBrowserOf(ANDROID_WEBVIEW), 'webview');
  assert.deepEqual(walletRouteOf(signals(ANDROID_WEBVIEW, { mobile: true }), PAGE), {
    kind: 'install', browser: 'other', url: 'https://tensorpass.app/wallet',
  });
  assert.equal(androidBrowserOf(CHROME_IOS), null);
  assert.equal(androidBrowserOf(MAC), null);
});

// What an Android browser sends with Desktop site on: a Linux computer's user agent, and the platform that
// Chrome and Firefox freeze on Android.
const LINUX_CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 '
  + 'Safari/537.36';
const DESKTOP_SITE = { mobile: false, touchPoints: 5, platform: 'Linux armv81' };

test('Chrome, Samsung Internet and Edge on Android with Desktop site on use the TensorPass app', () => {
  const chromium: [string, string[]][] = [
    [LINUX_CHROME, ['Chromium', 'Google Chrome']],
    [LINUX_CHROME.replace('Chrome/', 'SamsungBrowser/28.0 Chrome/'), ['Samsung Internet', 'Chromium']],
    [`${LINUX_CHROME} EdgA/142.0.0.0`, ['Microsoft Edge', 'Chromium']],
  ];
  for (const [userAgent, brands] of chromium) {
    assert.equal(androidBrowserOf(userAgent), null, userAgent);
    assert.equal(androidBrowserOf(userAgent, DESKTOP_SITE.platform), 'chromium', userAgent);
    assert.deepEqual(walletRouteOf(signals(userAgent, { ...DESKTOP_SITE, brands }), PAGE), { kind: 'androidApp' });
  }
  const firefox = 'Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0';
  assert.deepEqual(walletRouteOf(signals(firefox, DESKTOP_SITE), PAGE), {
    kind: 'install', browser: 'firefox', url: WALLET_STORES.firefoxAddOns.url,
  });
});

test('touch screen computers keep the computer\'s route, whatever their CPU', () => {
  const chromeWebStore = { kind: 'install', browser: 'chrome', url: WALLET_STORES.chromeWebStore.url };
  const chromebook = LINUX_CHROME.replace('Linux x86_64', 'CrOS x86_64 14541.0.0');
  const windows = LINUX_CHROME.replace('X11; Linux x86_64', 'Windows NT 10.0; Win64; x64');
  // Chromium reports `Linux x86_64` on an ARM Linux laptop and an ARM Chromebook as on an Intel one.
  const computers: [string, string][] = [[LINUX_CHROME, 'Linux x86_64'], [chromebook, 'Linux x86_64'],
    [windows, 'Win32']];
  for (const [userAgent, platform] of computers) {
    const touch = signals(userAgent, { brands: ['Google Chrome'], touchPoints: 10, platform });
    assert.deepEqual(walletRouteOf(touch, PAGE), chromeWebStore, userAgent);
  }
  // A browser that reports its real CPU, as Firefox on an ARM Linux laptop does, is read as a computer too.
  const firefox = 'Mozilla/5.0 (X11; Linux aarch64; rv:145.0) Gecko/20100101 Firefox/145.0';
  assert.deepEqual(walletRouteOf(signals(firefox, { touchPoints: 10, platform: 'Linux aarch64' }), PAGE), {
    kind: 'install', browser: 'firefox', url: WALLET_STORES.firefoxAddOns.url,
  });
});

test('computers keep the wallet\'s install address for their browser', () => {
  assert.deepEqual(walletRouteOf(signals(`${MAC} Version/27.2 Safari/605.1.15`), PAGE), {
    kind: 'install', browser: 'safari', url: 'https://tensorpass.app/wallet?browser=safari',
  });
  const chrome = `${MAC.replace('605.1.15', '537.36')} Chrome/142.0.0.0 Safari/537.36`;
  assert.deepEqual(walletRouteOf(signals(chrome, { brands: ['Google Chrome'] }), PAGE), {
    kind: 'install', browser: 'chrome', url: WALLET_STORES.chromeWebStore.url,
  });
});

test('an iPad that presents itself as a Mac takes the iPhone\'s route, told apart by its touch screen', () => {
  const safari = `${MAC} Version/17.4 Safari/605.1.15`;
  const chrome = `${MAC} CriOS/142.0.7444.77 Version/17.4 Safari/604.1`;
  assert.equal(iosBrowserOf(safari), null);
  assert.deepEqual(iosBrowserOf(safari, 5), { safari: true, version: 0 });
  assert.deepEqual(walletRouteOf(signals(safari, { touchPoints: 5 }), PAGE), {
    kind: 'iphoneSafari', appUrl: 'https://tensorpass.app/wallet?browser=safari', appBrowserUrl: APP_URL,
  });
  // Its iPadOS version is unknown, so another browser gets the app's link only.
  assert.deepEqual(walletRouteOf(signals(chrome, { touchPoints: 5 }), PAGE), {
    kind: 'iphoneBrowser', safariUrl: null, appUrl: APP_URL,
  });
  // A Mac reports no touch point and keeps the computer's route, as does a single point.
  for (const touchPoints of [0, 1]) {
    assert.equal(walletRouteOf(signals(safari, { touchPoints }), PAGE).kind, 'install');
  }
  assert.deepEqual(iosBrowserOf(`${IPAD_17} CriOS/142.0 Mobile/15E148 Safari/604.1`), { safari: false, version: 17 });
});

test('Firefox on an iPad, which sends Safari\'s Mac user agent, gets Safari\'s route with the app\'s browser', () => {
  // Firefox for iOS on an iPad sends this user agent by default, with no FxiOS token (firefox-ios
  // UserAgent.swift, defaultDesktopUserAgent), the same as Safari on an iPad in desktop mode.
  const firefoxIpad = `${MAC} Version/26.4 Safari/605.1.15`;
  assert.deepEqual(walletRouteOf(signals(firefoxIpad, { touchPoints: 5, platform: 'MacIntel' }), PAGE), {
    kind: 'iphoneSafari', appUrl: 'https://tensorpass.app/wallet?browser=safari', appBrowserUrl: APP_URL,
  });
  // Safari on an iPhone, and on an iPad that sends its own user agent, has nothing to tell apart.
  for (const userAgent of [SAFARI_17, `${IPAD_17} Version/17.4 Mobile/15E148 Safari/604.1`]) {
    assert.deepEqual(walletRouteOf(signals(userAgent, { touchPoints: 5 }), PAGE), {
      kind: 'iphoneSafari', appUrl: 'https://tensorpass.app/wallet?browser=safari',
    }, userAgent);
  }
  // Brave on an iPad names itself through `navigator.brave` and keeps the other browsers' route, and a Mac keeps
  // the computer's.
  assert.deepEqual(walletRouteOf(signals(firefoxIpad, { touchPoints: 5, brave: true }), PAGE), {
    kind: 'iphoneBrowser', safariUrl: null, appUrl: APP_URL,
  });
  assert.deepEqual(walletRouteOf(signals(firefoxIpad, { touchPoints: 0 }), PAGE), {
    kind: 'install', browser: 'safari', url: 'https://tensorpass.app/wallet?browser=safari',
  });
});
