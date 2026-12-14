'use strict';

const {
  IS_FIREFOX,
  t,
  isIncognitoAllowed,
  hasHostPermissions,
  ensureHostPermissions
} = globalThis.LMP_AUTH;

const titleEl = document.getElementById('title');
const subtitleEl = document.getElementById('subtitle');
const permLabel = document.getElementById('permLabel');
const permBadge = document.getElementById('permBadge');
const permBtn = document.getElementById('permBtn');
const incogLabel = document.getElementById('incogLabel');
const incogHint = document.getElementById('incogHint');
const incogBadge = document.getElementById('incogBadge');
const incogBtn = document.getElementById('incogBtn');
const loginBtn = document.getElementById('loginBtn');
const statusEl = document.getElementById('status');

titleEl.textContent = t('optionsTitle');
subtitleEl.textContent = t('optionsSubtitle');
permLabel.textContent = t('optPermLabel');
permBadge.textContent = t('optStatusOn');
permBtn.textContent = t('optBtnGrant');
incogLabel.textContent = t('optIncognitoLabel');
incogBtn.textContent = t('btnOpenExtSettings');
loginBtn.textContent = t('btnAutoLogin');

function setStatus(text, kind = '') {
  statusEl.textContent = text;
  statusEl.className = 'status ' + kind;
}

async function refreshState() {
  const [hasPerms, hasIncog] = await Promise.all([hasHostPermissions(), isIncognitoAllowed()]);

  permBadge.style.display = hasPerms ? '' : 'none';
  permBtn.style.display = hasPerms ? 'none' : '';

  if (hasIncog) {
    incogBadge.style.display = '';
    incogBadge.className = 'badge ok';
    incogBadge.textContent = t('optStatusOn');
    incogHint.textContent = '';
    incogBtn.style.display = 'none';
  } else {
    chrome.runtime.sendMessage({ type: 'MARK_WAITING_INCOGNITO', source: 'install' }).catch(() => {});

    if (IS_FIREFOX) {
      incogBadge.style.display = '';
      incogBadge.className = 'badge warn';
      incogBadge.textContent = t('optStatusOff');
      incogHint.textContent = t('optIncognitoHintFirefox');
      incogBtn.style.display = 'none';
    } else {
      incogBadge.style.display = 'none';
      incogHint.textContent = t('optIncognitoHintChromium');
      incogBtn.style.display = '';
    }
  }

  loginBtn.style.display = hasPerms && hasIncog ? '' : 'none';
}

permBtn.addEventListener('click', async () => {
  if (!(await ensureHostPermissions())) {
    setStatus(t('statusPermissionsDenied'), 'err');
    return;
  }
  setStatus('');
  await refreshState();
  if (await isIncognitoAllowed()) {
    setStatus(t('statusOpeningLogin'), 'ok');
    await chrome.runtime.sendMessage({ type: 'START_AUTO_AUTH' });
  }
});

incogBtn.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'OPEN_SETUP', source: 'auth', mode: 'incognito' });
});

loginBtn.addEventListener('click', async () => {
  loginBtn.disabled = true;
  setStatus(t('statusOpeningLogin'), 'ok');
  try {
    await chrome.runtime.sendMessage({ type: 'START_AUTO_AUTH' });
  } finally {
    loginBtn.disabled = false;
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') refreshState();
});

refreshState();