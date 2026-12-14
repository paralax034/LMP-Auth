'use strict';

(() => {
  if (globalThis.LMP_AUTH) return;

  const LMP_PORT = 40340;
  const BASE_URL = `http://127.0.0.1:${LMP_PORT}`;
  const PING_URL = `${BASE_URL}/api/ping`;
  const AUTH_URL = `${BASE_URL}/api/auth`;
  const START_AUTH_PREFIX = `${BASE_URL}/api/start-auth`;

  const LOGIN_URL =
    'https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26next%3Dhttps%253A%252F%252Fwww.youtube.com%252F';
  const FREEZE_URL = 'https://www.youtube.com/robots.txt';

  const SESSION_KEY = 'lmpAutoAuthSession';
  const FALLBACK_KEY = 'lmpPendingFallback';
  const WAITING_INCOGNITO_KEY = 'lmpWaitingForIncognito';
  const SESSION_TTL_MS = 10 * 60 * 1000;

  const REQUIRED_ORIGINS = [
    'https://*.youtube.com/*',
    'https://*.google.com/*',
    'http://127.0.0.1/*'
  ];

  const IS_FIREFOX = navigator.userAgent.includes('Firefox');
  const sessionStore = chrome.storage.session ?? chrome.storage.local;

  const t = (key, ...subs) => chrome.i18n.getMessage(key, subs) || key;

  async function isIncognitoAllowed() {
    try {
      return await chrome.extension.isAllowedIncognitoAccess();
    } catch {
      return false;
    }
  }

  async function hasHostPermissions() {
    if (!chrome.permissions?.contains) return true;
    try {
      return await chrome.permissions.contains({ origins: REQUIRED_ORIGINS });
    } catch {
      return true;
    }
  }

  async function ensureHostPermissions() {
    if (await hasHostPermissions()) return true;
    if (!chrome.permissions?.request) return true;
    try {
      return await chrome.permissions.request({ origins: REQUIRED_ORIGINS });
    } catch {
      return false;
    }
  }

  async function pingLmp(timeoutMs = 1800) {
    try {
      const r = await fetch(PING_URL, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs)
      });
      if (!r.ok) return { reachable: false, waiting: false };
      return {
        reachable: true,
        waiting: r.headers.get('X-Auth-Waiting') !== 'false'
      };
    } catch {
      return { reachable: false, waiting: false };
    }
  }

  async function postCookiesToLmp(cookies, timeoutMs = 4000) {
    try {
      const res = await fetch(AUTH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain',
          'X-Extension-Version': chrome.runtime.getManifest().version
        },
        body: cookies,
        signal: AbortSignal.timeout(timeoutMs)
      });

      if (res.ok) return { ok: true, reason: 'ok' };
      return { ok: false, reason: res.status === 409 ? 'dialog_closed' : 'http_error' };
    } catch {
      return { ok: false, reason: 'unreachable' };
    }
  }

  globalThis.LMP_AUTH = Object.freeze({
    LMP_PORT,
    BASE_URL,
    PING_URL,
    AUTH_URL,
    START_AUTH_PREFIX,
    LOGIN_URL,
    FREEZE_URL,
    SESSION_KEY,
    FALLBACK_KEY,
    WAITING_INCOGNITO_KEY,
    SESSION_TTL_MS,
    REQUIRED_ORIGINS,
    IS_FIREFOX,
    sessionStore,
    t,
    isIncognitoAllowed,
    hasHostPermissions,
    ensureHostPermissions,
    pingLmp,
    postCookiesToLmp
  });
})();