'use strict';

if (typeof importScripts === 'function' && !globalThis.LMP_AUTH) {
  importScripts('shared.js');
}

const {
  START_AUTH_PREFIX,
  LOGIN_URL,
  FREEZE_URL,
  SESSION_KEY,
  FALLBACK_KEY,
  WAITING_INCOGNITO_KEY,
  SESSION_TTL_MS,
  IS_FIREFOX,
  sessionStore,
  isIncognitoAllowed,
  hasHostPermissions,
  pingLmp,
  postCookiesToLmp
} = globalThis.LMP_AUTH;

const TARGET_COOKIE_SET = new Set([
  'SAPISID',
  'SID',
  'HSID',
  'SSID',
  'APISID',
  '__Secure-1PSID',
  '__Secure-3PSID',
  '__Secure-1PAPISID',
  '__Secure-3PAPISID',
  '__Secure-1PSIDTS',
  '__Secure-3PSIDTS',
  'SIDCC',
  '__Secure-1PSIDCC',
  '__Secure-3PSIDCC',
  'LOGIN_INFO',
  'PREF'
]);
const YT_COOKIE_URLS = ['https://www.youtube.com', 'https://music.youtube.com'];

const handledTriggerTabs = new Set();
let queue = Promise.resolve();

function enqueue(fn) {
  const next = queue.then(fn, fn);
  queue = next.catch(() => {});
  return next;
}

async function getSession() {
  const data = await sessionStore.get(SESSION_KEY);
  const session = data?.[SESSION_KEY];
  if (!session || !session.active) return null;
  if (Date.now() - session.startedAt > SESSION_TTL_MS) {
    await clearSession();
    return null;
  }
  return session;
}

async function setSession(session) {
  await sessionStore.set({ [SESSION_KEY]: session });
}

async function clearSession() {
  await sessionStore.remove(SESSION_KEY);
}

async function markWaitingForIncognito(source) {
  const data = await chrome.storage.local.get(WAITING_INCOGNITO_KEY).catch(() => null);
  const existing = data?.[WAITING_INCOGNITO_KEY];
  const existingFreshAuth =
    existing?.source === 'auth' && Date.now() - existing.startedAt <= SESSION_TTL_MS;

  if (existingFreshAuth && source !== 'auth') return;

  await chrome.storage.local
    .set({ [WAITING_INCOGNITO_KEY]: { source, startedAt: Date.now() } })
    .catch(() => {});
}

async function clearWaitingForIncognito() {
  await chrome.storage.local.remove(WAITING_INCOGNITO_KEY).catch(() => {});
}

async function findNormalWindowId(excludeWindowId = null) {
  try {
    const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
    const candidates = windows.filter(w => !w.incognito && w.id !== excludeWindowId);
    const focused = candidates.find(w => w.focused);
    return (focused ?? candidates[0])?.id ?? null;
  } catch {
    return null;
  }
}

async function createTabInNormalWindow(url, active, excludeWindowId = null) {
  const targetWindowId = await findNormalWindowId(excludeWindowId);
  const props = targetWindowId != null ? { url, active, windowId: targetWindowId } : { url, active };
  const tab = await chrome.tabs.create(props);
  if (active && targetWindowId != null) {
    await chrome.windows.update(targetWindowId, { focused: true }).catch(() => {});
  }
  return tab;
}

async function getStoreIdForTab(tab) {
  if (!tab) return null;
  if (tab.cookieStoreId) return tab.cookieStoreId;

  const stores = await chrome.cookies.getAllCookieStores();
  if (tab.id != null) {
    const byTab = stores.find(s => Array.isArray(s.tabIds) && s.tabIds.includes(tab.id));
    if (byTab) return byTab.id;
  }

  if (tab.incognito) {
    const incognitoStore = stores.find(s => s.id !== '0');
    return incognitoStore ? incognitoStore.id : null;
  }

  return '0';
}

async function collectCookiesForStore(storeId) {
  if (!storeId) return '';

  const seen = new Map();

  for (const url of YT_COOKIE_URLS) {
    try {
      const cookies = await chrome.cookies.getAll({ url, storeId });
      for (const c of cookies) {
        if (TARGET_COOKIE_SET.has(c.name) && !seen.has(c.name)) {
          seen.set(c.name, c.value);
        }
      }
    } catch {
      /* ignore */
    }
  }

  if (!seen.has('SAPISID')) {
    try {
      const storeCookies = await chrome.cookies.getAll({ storeId });
      for (const c of storeCookies) {
        if (
          TARGET_COOKIE_SET.has(c.name) &&
          !seen.has(c.name) &&
          c.domain.endsWith('youtube.com')
        ) {
          seen.set(c.name, c.value);
        }
      }
    } catch {
      /* ignore */
    }
  }

  if (!seen.has('SAPISID')) return '';
  return [...seen.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function isYouTubeReadyUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'https:') return false;
    if (u.hostname !== 'www.youtube.com' && u.hostname !== 'music.youtube.com') return false;
    if (
      u.pathname.startsWith('/signin') ||
      u.pathname.startsWith('/logout') ||
      u.pathname.startsWith('/AccountChooser') ||
      u.pathname.startsWith('/oops') ||
      u.pathname.startsWith('/error') ||
      u.pathname === '/robots.txt'
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isFreezeUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    return u.protocol === 'https:' && u.hostname === 'www.youtube.com' && u.pathname === '/robots.txt';
  } catch {
    return false;
  }
}

async function showBadge(text, color) {
  try {
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text });
    setTimeout(() => {
      chrome.action.setBadgeText({ text: '' }).catch(() => {});
    }, 5000);
  } catch {
    /* ignore */
  }
}

async function closeTriggerTabOrWindow(tab) {
  if (!tab) return;

  try {
    if (tab.windowId != null) {
      const win = await chrome.windows.get(tab.windowId, { populate: true });
      const isSingleOrPopup =
        win && (win.type === 'popup' || (Array.isArray(win.tabs) && win.tabs.length <= 1));
      if (isSingleOrPopup) {
        await chrome.windows.remove(win.id);
        return;
      }
    }
  } catch {
    /* fallback to tab remove */
  }

  if (tab.id != null) {
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}

async function openFallbackPage(mode, payload = null, active = true, excludeWindowId = null) {
  if (payload) {
    await sessionStore.set({ [FALLBACK_KEY]: payload });
  }
  const url = chrome.runtime.getURL(`fallback.html?mode=${encodeURIComponent(mode)}`);
  const existing = await chrome.tabs.query({ url: chrome.runtime.getURL('fallback.html*') });
  const reusable = existing.find(t => t.id != null && t.windowId !== excludeWindowId);
  if (reusable) {
    await chrome.tabs.update(reusable.id, { url, active });
    if (active && reusable.windowId != null) {
      await chrome.windows.update(reusable.windowId, { focused: true }).catch(() => {});
    }
    return reusable;
  }
  return await createTabInNormalWindow(url, active, excludeWindowId);
}

async function openSetupHelper(source = 'auth', fallbackMode = 'incognito', excludeWindowId = null) {
  if (fallbackMode === 'incognito') {
    await markWaitingForIncognito(source);
  }

  if (IS_FIREFOX) {
    const targetWindowId = await findNormalWindowId(excludeWindowId);
    if (targetWindowId != null) {
      await chrome.windows.update(targetWindowId, { focused: true }).catch(() => {});
    }
    try {
      await chrome.runtime.openOptionsPage();
      return;
    } catch {
      await openFallbackPage(fallbackMode, null, true, excludeWindowId);
      return;
    }
  }

  if (fallbackMode === 'permissions') {
    await openFallbackPage('permissions', null, true, excludeWindowId);
    return;
  }

  const helperTab = await openFallbackPage('incognito', null, false, excludeWindowId);
  try {
    await createTabInNormalWindow(`chrome://extensions/?id=${chrome.runtime.id}`, true, excludeWindowId);
  } catch {
    if (helperTab?.id != null) {
      await chrome.tabs.update(helperTab.id, { active: true }).catch(() => {});
    }
  }
}

async function resumeAfterIncognitoToggle() {
  const data = await chrome.storage.local.get(WAITING_INCOGNITO_KEY).catch(() => null);
  const waiting = data?.[WAITING_INCOGNITO_KEY];
  if (!waiting) return;

  if (Date.now() - waiting.startedAt > SESSION_TTL_MS) {
    await clearWaitingForIncognito();
    return;
  }

  if (!(await isIncognitoAllowed())) return;

  await clearWaitingForIncognito();

  if (!(await hasHostPermissions())) {
    await openSetupHelper(waiting.source, 'permissions');
    return;
  }

  const status = await pingLmp();
  if (waiting.source === 'auth' || (status.reachable && status.waiting)) {
    await startAutoAuthFlow(null);
  } else {
    await openFallbackPage('ready', null, true);
  }
}

async function startAutoAuthFlow(triggerTab = null) {
  const excludeWinId = triggerTab?.windowId ?? null;

  if (!(await isIncognitoAllowed())) {
    await openSetupHelper('auth', 'incognito', excludeWinId);
    await closeTriggerTabOrWindow(triggerTab);
    return { ok: false, reason: 'incognito_disabled' };
  }

  if (!(await hasHostPermissions())) {
    await openSetupHelper('auth', 'permissions', excludeWinId);
    await closeTriggerTabOrWindow(triggerTab);
    return { ok: false, reason: 'permissions_required' };
  }

  const existing = await getSession();
  if (existing?.windowId != null) {
    try {
      await chrome.windows.update(existing.windowId, { focused: true });
      await closeTriggerTabOrWindow(triggerTab);
      return { ok: true, reused: true };
    } catch {
      await clearSession();
    }
  }

  const win = await chrome.windows.create({
    url: LOGIN_URL,
    incognito: true,
    focused: true,
    type: 'normal'
  });

  if (!win || !win.incognito) {
    if (win?.id != null) {
      await chrome.windows.remove(win.id).catch(() => {});
    }
    await openSetupHelper('auth', 'incognito', excludeWinId);
    await closeTriggerTabOrWindow(triggerTab);
    return { ok: false, reason: 'incognito_disabled' };
  }

  const authTab = win.tabs?.[0] ?? null;
  await setSession({
    active: true,
    windowId: win.id,
    tabId: authTab?.id ?? null,
    phase: 'login',
    startedAt: Date.now()
  });

  await closeTriggerTabOrWindow(triggerTab);
  return { ok: true, reused: false };
}

async function handleAuthTabUpdated(tabId, changeInfo, tab) {
  const session = await getSession();
  if (!session) return;
  if (!tab.incognito || tab.windowId !== session.windowId) return;

  if (session.tabId == null) {
    session.tabId = tabId;
    await setSession(session);
  } else if (tabId !== session.tabId) {
    return;
  }

  const isComplete = changeInfo.status === 'complete' || tab.status === 'complete';
  if (!isComplete || !tab.url) return;

  if (session.phase === 'login' && isYouTubeReadyUrl(tab.url)) {
    if (!(await hasHostPermissions())) {
      await clearSession();
      await chrome.windows.remove(session.windowId).catch(() => {});
      await openSetupHelper('auth', 'permissions');
      return;
    }

    const storeId = await getStoreIdForTab(tab);
    const cookies = await collectCookiesForStore(storeId);
    if (!cookies) return;

    session.phase = 'freezing';
    await setSession(session);
    await chrome.tabs.update(tabId, { url: FREEZE_URL });
    return;
  }

  if (session.phase === 'freezing' && isFreezeUrl(tab.url)) {
    const storeId = await getStoreIdForTab(tab);
    const cookies = await collectCookiesForStore(storeId);
    await clearSession();

    if (!cookies) {
      await chrome.windows.remove(session.windowId).catch(() => {});
      await showBadge('!', '#FFB86C');
      return;
    }

    const result = await postCookiesToLmp(cookies);
    await chrome.windows.remove(session.windowId).catch(() => {});

    if (result.ok) {
      await showBadge('✓', '#2ECC71');
    } else {
      await openFallbackPage('cookies', {
        cookies,
        reason: result.reason,
        createdAt: Date.now()
      });
      await showBadge('!', '#FFB86C');
    }
  }
}

function tryInterceptStartAuth(tab, candidateUrl) {
  if (!candidateUrl || !candidateUrl.startsWith(START_AUTH_PREFIX)) return false;
  if (tab?.id != null) {
    if (handledTriggerTabs.has(tab.id)) return true;
    handledTriggerTabs.add(tab.id);
  }
  enqueue(() => startAutoAuthFlow(tab));
  return true;
}

chrome.tabs.onCreated.addListener(tab => {
  tryInterceptStartAuth(tab, tab.pendingUrl || tab.url || '');
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const candidateUrl = changeInfo.url ?? tab.url ?? '';
  if (tryInterceptStartAuth(tab, candidateUrl)) return;
  enqueue(() => handleAuthTabUpdated(tabId, changeInfo, tab));
});

chrome.tabs.onRemoved.addListener(tabId => {
  handledTriggerTabs.delete(tabId);
});

chrome.windows.onRemoved.addListener(windowId => {
  enqueue(async () => {
    const session = await getSession();
    if (session && session.windowId === windowId) {
      await clearSession();
    }
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'START_AUTO_AUTH') {
    enqueue(() => startAutoAuthFlow(null))
      .then(sendResponse)
      .catch(err => sendResponse({ ok: false, reason: String(err?.message ?? err) }));
    return true;
  }

  if (message?.type === 'OPEN_SETUP') {
    enqueue(async () => {
      await openSetupHelper(message.source || 'auth', message.mode || 'incognito');
      return { ok: true };
    })
      .then(sendResponse)
      .catch(err => sendResponse({ ok: false, reason: String(err?.message ?? err) }));
    return true;
  }

  if (message?.type === 'MARK_WAITING_INCOGNITO') {
    enqueue(async () => {
      await markWaitingForIncognito(message.source || 'install');
      return { ok: true };
    })
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message?.type === 'CLEAR_WAITING_INCOGNITO') {
    enqueue(async () => {
      await clearWaitingForIncognito();
      return { ok: true };
    })
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message?.type === 'COLLECT_TAB_COOKIES') {
    (async () => {
      const storeId = await getStoreIdForTab(message.tab);
      const cookies = await collectCookiesForStore(storeId);
      return { cookies, storeId };
    })()
      .then(sendResponse)
      .catch(err => sendResponse({ cookies: '', error: String(err?.message ?? err) }));
    return true;
  }

  return false;
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason !== 'install') return;
  enqueue(async () => {
    if (!(await isIncognitoAllowed())) {
      await openSetupHelper('install', 'incognito');
    } else if (!(await hasHostPermissions())) {
      await openSetupHelper('install', 'permissions');
    }
  });
});

enqueue(() => resumeAfterIncognitoToggle());