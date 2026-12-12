// This module works out where a visitor without AI Wallet gets it. On a computer the visitor adds the wallet to
// the browser (`walletInstallUrl`). On an iPhone the wallet comes with the AI Wallet app. Safari reaches the
// wallet through the app's Safari extension. Every other iPhone browser hands the page over, either to Safari
// through Apple's `x-safari-https://` scheme on iOS 17 and later or to the app's own browser through a
// universal link on tensorpass.app that carries the page's address. On Android, Chrome and the other Chromium
// browsers use the TensorPass app on the phone over the local connection (localConnection/), and Firefox adds
// the wallet from Firefox Add-ons. A web view inside another app can neither hand the page over nor take an
// extension, so a web view and any other Android browser get the wallet's page. An Android browser that asks
// for desktop sites still gets its Android route. An iPad gets the iPhone's route even when it presents itself
// as a Mac, which iPadOS does by default since version 13.

import { ANDROID_PLATFORM, browserOf, walletInstallUrl, visitorSignals } from './visitorBrowser.ts';
import type { BrowserSignals, VisitorBrowser } from './visitorBrowser.ts';

export type WalletRoute =
  // On a computer, in Firefox for Android and in any other Android browser, the visitor gets the wallet from its
  // page for this browser.
  | { kind: 'install'; browser: VisitorBrowser; url: string }
  // In Chrome, Samsung Internet, Edge, Opera, Brave or another Chromium browser on Android, the visitor taps
  // Use TensorPass to open the TensorPass app (`AiConnect.handOverToApp`).
  | { kind: 'androidApp' }
  // In Safari on an iPhone, the visitor installs the AI Wallet app, whose Safari extension connects the page to
  // the wallet. On an iPad presenting as a Mac, `appBrowserUrl` also opens the page in the app's browser, since
  // Firefox there sends Safari's user agent and cannot run the extension.
  | { kind: 'iphoneSafari'; appUrl: string; appBrowserUrl?: string }
  // Any other iPhone browser opens the page again in Safari when iOS has the scheme, or in the app's browser.
  | { kind: 'iphoneBrowser'; safariUrl: string | null; appUrl: string };

const APP_LINK = 'https://tensorpass.app/open';
// SAFARI_SCHEME_SINCE is the first iOS version whose Safari opens `x-safari-https://` addresses.
const SAFARI_SCHEME_SINCE = 17;
const IOS_DEVICE = /\b(iPhone|iPad|iPod)\b/;
// An iPad in desktop mode sends a Mac's user agent, and only its touch screen sets it apart from a Mac. A Mac
// reports no touch point and an iPad reports five, so the route treats more than one touch point as an iPad.
const MAC = /\bMacintosh\b/;
const IOS_VERSION = /\bOS (\d+)_\d+/;
// Other iPhone browsers and in app browsers add these tokens to Safari's own user agent. Brave's default
// user agent on iOS, since brave-core #33953 of February 2026, is Safari's with ` Brave` appended and no
// version after the name, which a `Brave/` token would miss.
const OTHER_IOS_BROWSER = /\b(CriOS|FxiOS|EdgiOS|OPiOS|OPT|GSA|DuckDuckGo|Ddg|YaBrowser|Focus)\/|\bBrave\b/;

// The route sorts Android's browsers into these four kinds.
export type AndroidBrowser = 'chromium' | 'firefox' | 'webview' | 'other';

const ANDROID = /\bAndroid\b/;
// Android's WebView adds this token inside the parentheses of the Chrome user agent it runs on.
const ANDROID_WEBVIEW = /;\s*wv\)/;

/**
 * `androidBrowserOf` returns the Android browser whose name appears in the user agent. When the visitor asks for
 * the desktop site, the browser sends a user agent without Android. The function then detects an Android
 * browser by its `navigator.platform`, whose frozen value is `ANDROID_PLATFORM`. On any other device the
 * function returns null.
 */
export function androidBrowserOf(userAgent: string, platform = ''): AndroidBrowser | null {
  if (!ANDROID.test(userAgent) && platform !== ANDROID_PLATFORM) {
    return null;
  }
  if (/\bFirefox\//.test(userAgent)) {
    return 'firefox';
  }
  if (ANDROID_WEBVIEW.test(userAgent)) {
    return 'webview';
  }
  return /\bChrome\/\d/.test(userAgent) ? 'chromium' : 'other';
}

function androidRoute(android: AndroidBrowser): WalletRoute {
  if (android === 'chromium') {
    return { kind: 'androidApp' };
  }
  const browser: VisitorBrowser = android === 'firefox' ? 'firefox' : 'other';
  return { kind: 'install', browser, url: walletInstallUrl(browser) };
}

interface IosBrowser {
  safari: boolean;
  version: number;
}

/**
 * `iosBrowserOf` returns the browser of an iPhone or an iPad from its user agent. An iPad in desktop mode sends
 * the user agent of a Mac, and the function returns its browser when the screen reports more than one touch
 * point. On any other device the function returns null. A Mac's user agent carries a frozen `Mac OS X 10_15_7`
 * and no iPadOS version, so the function gives such an iPad the version 0. `brave` is Brave's own
 * `navigator.brave`. When it is true, the function reports a browser other than Safari, since Brave's masked
 * user agent, a debug override, is Safari's exact one.
 */
export function iosBrowserOf(userAgent: string, touchPoints = 0, brave = false): IosBrowser | null {
  const ipadAsMac = MAC.test(userAgent) && touchPoints > 1;
  if (!IOS_DEVICE.test(userAgent) && !ipadAsMac) {
    return null;
  }
  const version = ipadAsMac ? 0 : Number(IOS_VERSION.exec(userAgent)?.[1] ?? 0);
  const safari = !brave && /\bVersion\/[\d.]+.*\bSafari\//.test(userAgent) && !OTHER_IOS_BROWSER.test(userAgent);
  return { safari, version };
}

/**
 * `walletAppLink` returns the address that opens the page in the AI Wallet app. When the app is missing, the
 * same address opens the page on tensorpass.app.
 */
export function walletAppLink(pageUrl: string): string {
  return `${APP_LINK}?url=${encodeURIComponent(pageUrl)}`;
}

/**
 * `safariLink` returns the address that opens the page in Safari from another iPhone browser. It returns null
 * when the page's address does not start with `http://` or `https://`.
 */
export function safariLink(pageUrl: string): string | null {
  return /^https?:\/\//.test(pageUrl) ? `x-safari-${pageUrl}` : null;
}

/**
 * `walletRouteOf` returns the route to AI Wallet for a visitor whose browser gives these signals on the page at
 * `pageUrl`.
 */
export function walletRouteOf(signals: BrowserSignals, pageUrl: string): WalletRoute {
  const android = androidBrowserOf(signals.userAgent, signals.platform);
  if (android) {
    return androidRoute(android);
  }
  const ios = iosBrowserOf(signals.userAgent, signals.touchPoints, signals.brave);
  if (!ios) {
    const browser = browserOf(signals);
    return { kind: 'install', browser, url: walletInstallUrl(browser) };
  }
  if (ios.safari) {
    // Firefox for iOS on an iPad sends Safari's Mac user agent by default, the same as Safari on an iPad in
    // desktop mode, so the route cannot tell the two apart and offers the app's browser as a second choice.
    return {
      kind: 'iphoneSafari',
      appUrl: walletInstallUrl('safari'),
      ...(MAC.test(signals.userAgent) ? { appBrowserUrl: walletAppLink(pageUrl) } : {}),
    };
  }
  const safariUrl = ios.version >= SAFARI_SCHEME_SINCE ? safariLink(pageUrl) : null;
  return { kind: 'iphoneBrowser', safariUrl, appUrl: walletAppLink(pageUrl) };
}

/**
 * `visitorWalletRoute` returns the route to AI Wallet for the visitor of this page. On a server the function
 * returns the install route to the general wallet page because a server has no visitor.
 */
export function visitorWalletRoute(): WalletRoute {
  const signals = visitorSignals();
  if (!signals) {
    return { kind: 'install', browser: 'other', url: walletInstallUrl('other') };
  }
  const pageUrl = (globalThis as { location?: { href?: string } }).location?.href ?? '';
  return walletRouteOf(signals, pageUrl);
}
