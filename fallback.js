'use strict';

const {
  FALLBACK_KEY,
  sessionStore,
  t,
  isIncognitoAllowed,
  hasHostPermissions,
  ensureHostPermissions,
  pingLmp,
  postCookiesToLmp
} = globalThis.LMP_AUTH;

const titleEl = document.getElementById('title');
const messageEl = document.getElementById('message');
const primaryBtn = document.getElementById('primaryBtn');
const secondaryBtn = document.getElementById('secondaryBtn');
const statusEl = document.getElementById('status');

let currentMode = 'cookies';
let autoResumeBusy = false;

function setStatus(text, kind = '') {
  statusEl.textContent = text;
  statusEl.className = 'status ' + kind;
}

function resetButtons() {
  primaryBtn.disabled = false;
  secondaryBtn.disabled = false;
  primaryBtn.style.display = '';
  secondaryBtn.style.display = '';
  primaryBtn.onclick = null;
  secondaryBtn.onclick = null;
}

function renderPermissionsMode() {
  currentMode = 'permissions';
  resetButtons();
  titleEl.textContent = t('fallbackPermTitle');
  messageEl.textContent = t('fallbackPermBody');
  primaryBtn.textContent = t('btnGrantAndRetry');
  secondaryBtn.style.display = 'none';
  setStatus('');

  primaryBtn.onclick = async () => {
    if (!(await ensureHostPermissions())) {
      setStatus(t('statusPermissionsDenied'), 'err');
      return;
    }
    const res = await chrome.runtime.sendMessage({ type: 'START_AUTO_AUTH' });
    if (res?.ok) window.close();
  };
}

function renderReadyMode() {
  currentMode = 'ready';
  resetButtons();
  titleEl.textContent = t('fallbackReadyTitle');
  messageEl.textContent = t('fallbackReadyBody');
  primaryBtn.textContent = t('btnAutoLogin');
  secondaryBtn.style.display = 'none';
  setStatus('');

  primaryBtn.onclick = async () => {
    const res = await chrome.runtime.sendMessage({ type: 'START_AUTO_AUTH' });
    if (res?.ok) window.close();
  };
}

async function tryAutoResumeFromIncognito() {
  if (autoResumeBusy || currentMode !== 'incognito') return;
  autoResumeBusy = true;
  try {
    if (!(await isIncognitoAllowed())) return;

    await chrome.runtime.sendMessage({ type: 'CLEAR_WAITING_INCOGNITO' }).catch(() => {});

    if (!(await hasHostPermissions())) {
      renderPermissionsMode();
      return;
    }

    const lmp = await pingLmp();
    if (lmp.reachable && lmp.waiting) {
      setStatus(t('statusOpeningLogin'), 'ok');
      const res = await chrome.runtime.sendMessage({ type: 'START_AUTO_AUTH' });
      if (res?.ok) {
        window.close();
        return;
      }
    }

    renderReadyMode();
  } catch {
    /* ignore */
  } finally {
    autoResumeBusy = false;
  }
}

function renderIncognitoMode() {
  currentMode = 'incognito';
  resetButtons();

  titleEl.textContent = t('fallbackIncognitoTitle');
  messageEl.textContent = t('fallbackIncognitoBody');
  primaryBtn.textContent = t('btnOpenExtSettings');
  secondaryBtn.textContent = t('btnRetryAuth');

  primaryBtn.onclick = async () => {
    await chrome.runtime.sendMessage({ type: 'OPEN_SETUP', source: 'auth', mode: 'incognito' });
  };

  secondaryBtn.onclick = async () => {
    const res = await chrome.runtime.sendMessage({ type: 'START_AUTO_AUTH' });
    if (res?.ok) {
      window.close();
    } else {
      setStatus(t('incognitoDisabled'), 'warn');
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') tryAutoResumeFromIncognito();
  });
  window.addEventListener('focus', () => tryAutoResumeFromIncognito());

  tryAutoResumeFromIncognito();
}

async function renderCookiesMode() {
  currentMode = 'cookies';
  resetButtons();

  const data = await sessionStore.get(FALLBACK_KEY);
  const pending = data?.[FALLBACK_KEY];

  titleEl.textContent = t('fallbackCookiesTitle');
  messageEl.textContent =
    pending?.reason === 'dialog_closed'
      ? t('fallbackCookiesDialogClosed')
      : t('fallbackCookiesUnreachable');

  primaryBtn.textContent = t('btnRetrySend');
  secondaryBtn.textContent = t('btnCopyCookies');

  if (!pending?.cookies) {
    primaryBtn.disabled = true;
    secondaryBtn.disabled = true;
    setStatus(t('statusNoLogin'), 'err');
    return;
  }

  primaryBtn.onclick = async () => {
    primaryBtn.disabled = true;
    setStatus(t('statusSending'), '');
    try {
      const result = await postCookiesToLmp(pending.cookies);
      if (result.ok) {
        await sessionStore.remove(FALLBACK_KEY);
        setStatus(t('statusOk'), 'ok');
        setTimeout(() => window.close(), 900);
        return;
      }

      setStatus(
        result.reason === 'dialog_closed' ? t('fallbackCookiesDialogClosed') : t('statusNotFound'),
        'warn'
      );
    } finally {
      primaryBtn.disabled = false;
    }
  };

  secondaryBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(pending.cookies);
      setStatus(t('statusCopied'), 'ok');
    } catch (err) {
      setStatus(t('statusError', String(err?.message ?? err)), 'err');
    }
  };
}

async function init() {
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode') || 'cookies';

  if (mode === 'incognito') {
    renderIncognitoMode();
    return;
  }
  if (mode === 'permissions') {
    renderPermissionsMode();
    return;
  }
  if (mode === 'ready') {
    renderReadyMode();
    return;
  }
  await renderCookiesMode();
}

init();