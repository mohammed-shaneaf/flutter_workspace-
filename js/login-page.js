/*
 * Login page. The session token lives in sessionStorage (this tab only,
 * cleared when it closes) and is sent with each protected request; the server
 * decides whether it is still valid. The code itself is never stored, logged,
 * put in a URL or kept in the field after a successful sign-in.
 */
(function () {
  'use strict';
  var A = window.TWAuth;
  var client = A.createClient(window.TW_SUPABASE || {});
  var TOKEN_KEY = 'tw-member-session';   // this tab only
  var DEVICE_KEY = 'tw-login-device';    // kept, so a known browser is not blocked by others' failures
  var CONTINUE_URL = 'index.html#/dashboard';

  function $(id) { return document.getElementById(id); }
  var form = $('loginForm');
  var codeInput = $('code');
  var codeError = $('codeError');
  var loginBtn = $('loginBtn');
  var toggle = $('toggleCode');
  var toggleLabel = $('toggleLabel');
  var spinner = $('loginSpinner');
  var label = $('loginLabel');
  var status = $('loginStatus');
  var counter = $('codeCount');
  var ticksEl = $('ticks');
  var notice = $('notice');
  var checking = $('checking');
  var retryBox = $('retry');
  var retryMessage = $('retryMessage');
  var signedIn = $('signedIn');
  var welcome = $('welcome');
  var sessionMeta = $('sessionMeta');
  var memberList = $('memberList');
  var demoLink = $('demoLink');
  var configNote = $('authConfig');

  var logoutPending = false;
  var justSignedIn = false;   // continue to the workspace only after a fresh sign-in
  var redirectTimer = null;

  /* ---- 16 ticks in four groups: how many digits, never which ---- */
  var ticks = [];
  for (var g = 0; g < 4; g++) {
    var group = document.createElement('span');
    group.className = 'lg-ticks__group';
    for (var i = 0; i < 4; i++) {
      var tick = document.createElement('i');
      tick.className = 'lg-ticks__tick';
      group.append(tick);
      ticks.push(tick);
    }
    ticksEl.append(group);
  }

  function digitCount() { return codeInput.value.replace(/[^0-9٠-٩۰-۹]/g, '').length; }

  function updateCount() {
    var n = digitCount();
    var full = n === A.CODE_LENGTH;
    counter.textContent = n > A.CODE_LENGTH
      ? n + ' رقماً، أي أكثر من 16'
      : n + ' من ' + A.CODE_LENGTH + ' رقماً';
    counter.classList.toggle('lg__count--full', full);
    ticks.forEach(function (t, k) { t.classList.toggle('is-on', k < n); });
    ticksEl.classList.toggle('lg-ticks--full', full);
    ticksEl.classList.toggle('lg-ticks--over', n > A.CODE_LENGTH);
  }

  function read(kind, key) { try { return window[kind].getItem(key); } catch (e) { return null; } }
  function write(kind, key, v) { try { if (v) window[kind].setItem(key, v); else window[kind].removeItem(key); } catch (e) { /* ignore */ } }

  function showError(text) {
    codeError.textContent = text || '';
    if (text) codeInput.setAttribute('aria-invalid', 'true'); else codeInput.removeAttribute('aria-invalid');
  }

  function showNotice(text, tone) {
    notice.textContent = text || '';
    notice.dataset.tone = tone || '';
    notice.hidden = !text;
  }

  function busy(on, text) {
    loginBtn.disabled = on;
    codeInput.readOnly = on;
    toggle.disabled = on;
    spinner.hidden = !on;
    label.textContent = on ? (text || 'جارٍ التحقق…') : 'دخول';
    status.textContent = on ? 'جارٍ التحقق من الرمز مع الخادم…' : '';
    form.setAttribute('aria-busy', String(on));
  }

  function setMasked(masked) {
    codeInput.type = masked ? 'password' : 'text';
    toggle.setAttribute('aria-pressed', String(!masked));
    toggleLabel.textContent = masked ? 'إظهار' : 'إخفاء';
    toggle.setAttribute('aria-label', masked ? 'إظهار رمز الدخول' : 'إخفاء رمز الدخول');
  }

  function clearCode() {
    codeInput.value = '';
    setMasked(true);
    updateCount();
  }

  function render(view) {
    var state = view.state;
    form.hidden = state !== 'signed-out';
    signedIn.hidden = state !== 'signed-in';
    retryBox.hidden = state !== 'retry';
    checking.hidden = state !== 'checking';
    demoLink.hidden = state !== 'signed-out';
    memberList.replaceChildren(); // protected data is shown only for a confirmed session
    welcome.textContent = '';
    sessionMeta.textContent = '';
    clearTimeout(redirectTimer);
    if (state !== 'signed-out') showNotice('');

    if (state === 'signed-out') {
      justSignedIn = false;
      clearCode();
      showError('');
      showNotice(view.message, view.tone);
    }
    if (state === 'retry') {
      logoutPending = !!view.logoutPending;
      retryMessage.textContent = view.message;
    }
    if (state === 'signed-in') {
      clearCode(); // the code is not kept once the server has accepted it
      welcome.textContent = 'أهلاً ' + view.member.display_name + (view.member.is_admin ? ' (قائد الفريق)' : '') + '. تحقّق الخادم من دخولك.';
      sessionMeta.textContent = 'الجلسة محفوظة في هذا التبويب فقط، وتنتهي بإغلاقه أو بعد 12 ساعة.';
      (view.members || []).forEach(function (m) {
        var li = document.createElement('li');
        li.textContent = m.display_name + (m.is_admin ? ' · قائد' : '') + (m.active ? '' : ' · موقوف');
        memberList.append(li);
      });
      if (justSignedIn) {
        justSignedIn = false;
        welcome.textContent += ' جارٍ فتح مساحة العمل…';
        redirectTimer = setTimeout(function () { window.location.assign(CONTINUE_URL); }, 700);
      }
    }
  }

  var session = A.createSessionController({
    client: client,
    getToken: function () { return read('sessionStorage', TOKEN_KEY); },
    setToken: function (t) { write('sessionStorage', TOKEN_KEY, t); },
    getDevice: function () { return read('localStorage', DEVICE_KEY); },
    setDevice: function (t) { write('localStorage', DEVICE_KEY, t); },
    onChange: render
  });

  setMasked(true);
  updateCount();

  // Focus stays on the toggle (pressing it again undoes it), as with any toggle button.
  toggle.addEventListener('click', function () { setMasked(codeInput.type !== 'password'); });

  codeInput.addEventListener('input', function () {
    updateCount();
    showError('');
    showNotice('');
  });

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (loginBtn.disabled) return;
    var n = A.normalizeCode(codeInput.value);
    if (n.error) { showError(n.error); codeInput.focus(); return; }
    showError('');
    showNotice('');
    busy(true);
    justSignedIn = true;
    session.login(n.code).then(function () {
      busy(false);
    }, function (err) {
      justSignedIn = false;
      busy(false);
      showError(A.messageFor(err));
      codeInput.focus();
      // A wrong code is selected for retyping; after a network error it stays
      // as typed so the person can simply try again.
      if (err && err.kind === 'invalid_credentials') codeInput.select();
    });
  });

  $('logoutBtn').addEventListener('click', function () {
    justSignedIn = false;
    clearTimeout(redirectTimer);
    session.logout();
  });
  $('retryBtn').addEventListener('click', function () { if (logoutPending) session.logout(); else session.check(); });
  $('forgetBtn').addEventListener('click', function () { session.forget(); });

  // Leaving the page (or the browser caching it) never keeps a typed code.
  window.addEventListener('pagehide', function () { codeInput.value = ''; });

  if (!client.configured) {
    configNote.hidden = false;
    configNote.textContent = A.MESSAGES.not_configured;
    form.hidden = false;
    loginBtn.disabled = true;
  } else {
    session.check();
  }
})();
