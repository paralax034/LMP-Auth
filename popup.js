'use strict';

const {
  t,
  isIncognitoAllowed,
  ensureHostPermissions,
  pingLmp,
  postCookiesToLmp
} = globalThis.LMP_AUTH;

const autoBtn = document.getElementById('autoBtn');
const sendBtn = document.getElementById('sendBtn');
const statusEl = document.getElementById('status');
const serverDot = document.getElementById('serverDot');
const serverText = document.getElementById('serverText');
const incognitoWarn = document.getElementById('incognitoWarn');
const incognitoText = document.getElementById('incognitoText');
const openSettingsBtn = document.getElementById('openSettingsBtn');

document.getElementById('desc').textContent = t('desc');
autoBtn.textContent = t('btnAutoLogin');
sendBtn.textContent = t('btnSendCurrent');
incognitoText.textContent = t('incognitoDisabled');
openSettingsBtn.textContent = t('btnOpenExtSettings');

function setStatus(text, kind = '') {
  statusEl.textContent = text;
  statusEl.className = 'status ' + kind;
}

function setServerStatus(kind) {
  serverDot.className = 'dot ' + (kind === 'checking' ? '' : kind === 'idle' ? 'ok' : kind);
  serverText.textContent =
    kind === 'ok'
      ? t('statusReady')
      : kind === 'idle'
        ? t('statusOpenLoginDialog')
        : kind === 'checking'
          ? t('statusChecking')
          : t('statusNotFound');
}

async function checkEnvironment() {
  setServerStatus('checking');

  const [allowed, lmp] = await Promise.all([isIncognitoAllowed(), pingLmp(2000)]);
  incognitoWarn.classList.toggle('open', !allowed);

  if (!lmp.reachable) {
    setServerStatus('warn');
  } else {
    setServerStatus(lmp.waiting ? 'ok' : 'idle');
  }
}

checkEnvironment();

openSettingsBtn.addEventListener('click', async () => {
  const res = await chrome.runtime.sendMessage({
    type: 'OPEN_SETUP',
    source: 'auth',
    mode: 'incognito'
  });
  if (res?.ok) {
    window.close();
  } else {
    setStatus(t('openSettingsManually'), 'warn');
  }
});

autoBtn.addEventListener('click', async () => {
  autoBtn.disabled = true;
  setStatus(t('statusOpeningLogin'), '');

  try {
    if (!(await ensureHostPermissions())) {
      setStatus(t('statusPermissionsDenied'), 'err');
      return;
    }

    const res = await chrome.runtime.sendMessage({ type: 'START_AUTO_AUTH' });
    if (res?.ok || res?.reason === 'incognito_disabled' || res?.reason === 'permissions_required') {
      window.close();
      return;
    }

    setStatus(t('statusError', res?.reason || 'unknown'), 'err');
  } catch (err) {
    setStatus(t('statusError', String(err?.message ?? err)), 'err');
  } finally {
    autoBtn.disabled = false;
  }
});

sendBtn.addEventListener('click', async () => {
  sendBtn.disabled = true;
  setStatus(t('statusSending'), '');

  try {
    if (!(await ensureHostPermissions())) {
      setStatus(t('statusPermissionsDenied'), 'err');
      return;
    }

    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const collected = await chrome.runtime.sendMessage({
      type: 'COLLECT_TAB_COOKIES',
      tab: activeTab ?? null
    });

    const authCookies = collected?.cookies ?? '';
    if (!authCookies) {
      setStatus(t('statusNoLogin'), 'err');
      return;
    }

    const result = await postCookiesToLmp(authCookies);
    if (result.ok) {
      setServerStatus('ok');
      setStatus(t('statusOk'), 'ok');
      return;
    }

    await navigator.clipboard.writeText(authCookies);
    if (result.reason === 'dialog_closed') {
      setStatus(t('statusDialogClosedCopied'), 'warn');
    } else {
      setServerStatus('warn');
      setStatus(t('statusCopied'), 'warn');
    }
  } catch (err) {
    setStatus(t('statusError', String(err?.message ?? err)), 'err');
  } finally {
    sendBtn.disabled = false;
  }
});