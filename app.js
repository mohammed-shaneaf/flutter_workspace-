/*
 * Team Workspace — UI layer (vanilla JS, no dependencies).
 *
 * Security note: every piece of user-provided text is inserted with
 * textContent / Text nodes through the `h()` helper. innerHTML is never used
 * with data. This is a frontend demo safeguard, not a substitute for
 * server-side validation and authorization.
 */
(function () {
  'use strict';

  var C = window.TWCore;
  var viewEl = document.getElementById('view');

  if (!C || !window.TWStore) {
    viewEl.textContent = 'تعذّر تحميل ملفات التطبيق. تأكد من وجود الملف js/core.js و js/store.js ثم أعد تحميل الصفحة.';
    return;
  }

  /* ================================================================== */
  /* DOM helpers                                                         */
  /* ================================================================== */

  var SVG_NS = 'http://www.w3.org/2000/svg';

  function h(tag, props) {
    var el = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        var v = props[k];
        if (v === null || v === undefined || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'dataset') Object.keys(v).forEach(function (dk) { el.dataset[dk] = v[dk]; });
        else if (k === 'style') Object.keys(v).forEach(function (sk) { el.style.setProperty(sk, v[sk]); });
        else if (k.slice(0, 2) === 'on' && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'value') el.value = v;
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, String(v));
      });
    }
    appendChildren(el, Array.prototype.slice.call(arguments, 2));
    return el;
  }

  function appendChildren(el, children) {
    children.forEach(function (c) {
      if (c === null || c === undefined || c === false) return;
      if (Array.isArray(c)) { appendChildren(el, c); return; }
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    });
  }

  function icon(name, extraClass) {
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'icon' + (extraClass ? ' ' + extraClass : ''));
    svg.setAttribute('data-icon', name);
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var use = document.createElementNS(SVG_NS, 'use');
    use.setAttribute('href', '#i-' + name);
    svg.append(use);
    return svg;
  }

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var reducedMotion = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  /* ================================================================== */
  /* Formatting                                                          */
  /* ================================================================== */

  var LOCALE = 'ar-u-ca-gregory-nu-latn';
  var fmtLongDate = new Intl.DateTimeFormat(LOCALE, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  var fmtShortDate = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short' });
  var fmtDateTime = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  var fmtRel = new Intl.RelativeTimeFormat('ar-u-nu-latn', { numeric: 'auto' });
  var pluralRules = new Intl.PluralRules('ar');

  var NOUNS = {
    task: { zero: 'لا توجد مهام', one: 'مهمة واحدة', two: 'مهمتان', few: '{n} مهام', many: '{n} مهمة', other: '{n} مهمة' },
    project: { zero: 'لا توجد مشاريع', one: 'مشروع واحد', two: 'مشروعان', few: '{n} مشاريع', many: '{n} مشروعاً', other: '{n} مشروع' },
    reservation: { zero: 'لا توجد حجوزات', one: 'حجز واحد', two: 'حجزان', few: '{n} حجوزات', many: '{n} حجزاً', other: '{n} حجز' },
    endpoint: { zero: 'لا توجد واجهات', one: 'واجهة واحدة', two: 'واجهتان', few: '{n} واجهات', many: '{n} واجهة', other: '{n} واجهة' },
    record: { zero: 'لا توجد سجلات', one: 'سجل واحد', two: 'سجلان', few: '{n} سجلات', many: '{n} سجلاً', other: '{n} سجل' }
  };

  function count(n, noun) {
    var forms = NOUNS[noun];
    var form = n === 0 ? forms.zero : forms[pluralRules.select(n)] || forms.other;
    return form.replace('{n}', String(n));
  }

  function parseISODate(iso) {
    var p = iso.split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  }

  function shortDate(iso) { return fmtShortDate.format(parseISODate(iso)); }

  function timeAgo(isoTimestamp) {
    if (!isoTimestamp) return 'غير معروف';
    var diff = (Date.parse(isoTimestamp) - Date.now()) / 1000;
    var abs = Math.abs(diff);
    if (abs < 45) return 'الآن';
    if (abs < 3600) return fmtRel.format(Math.round(diff / 60), 'minute');
    if (abs < 86400) return fmtRel.format(Math.round(diff / 3600), 'hour');
    if (abs < 86400 * 30) return fmtRel.format(Math.round(diff / 86400), 'day');
    return fmtDateTime.format(new Date(isoTimestamp));
  }

  function timeEl(isoTimestamp, prefix) {
    return h('time', {
      datetime: isoTimestamp || null,
      title: isoTimestamp ? fmtDateTime.format(new Date(isoTimestamp)) : null
    }, (prefix || '') + timeAgo(isoTimestamp));
  }

  /** Due-date presentation for a task: label text + css modifier. */
  function dueInfo(task) {
    var d = C.daysUntil(task.due, new Date());
    var date = shortDate(task.due);
    if (task.status === 'done') return { text: 'الموعد: ' + date, cls: '' };
    if (d < 0) return { text: 'متأخرة · كان الموعد ' + fmtRel.format(d, 'day'), cls: 'due--overdue', overdue: true };
    if (d === 0) return { text: 'الموعد اليوم', cls: 'due--soon' };
    if (d === 1) return { text: 'الموعد غداً', cls: 'due--soon' };
    return { text: 'الموعد ' + date + ' (' + fmtRel.format(d, 'day') + ')', cls: '' };
  }

  function greeting() {
    var hr = new Date().getHours();
    return hr < 12 ? 'صباح الخير' : 'مساء الخير';
  }

  /* ================================================================== */
  /* Storage                                                             */
  /* ================================================================== */

  // Loading, backups and saving live in js/store.js.
  // With a signed-in session the screens show the team's shared data from the
  // development backend (js/shared-store.js). Without one, the local demo.
  var SESSION_KEY = 'tw-member-session';
  var authClient = window.TWAuth && window.TWShared ? window.TWAuth.createClient(window.TW_SUPABASE || {}) : null;
  var sessionToken = null;
  try { sessionToken = window.sessionStorage.getItem(SESSION_KEY); } catch (e) { /* no storage: demo */ }
  // ?local=1 opens the local demo on purpose, even with a session (offered
  // when the shared workspace is not deployed on the server yet).
  var forceLocal = /(?:^|[?&])local=1(?:&|$)/.test(location.search);
  var shared = !!(authClient && authClient.configured && sessionToken && !forceLocal);
  var SCOPE = shared ? 'على خادم الفريق' : 'في هذا المتصفح';

  var Store = !shared
    ? window.TWStore.createStore(C, function () { return window.localStorage; })
    : window.TWShared.createSharedStore({
      call: authClient.call,
      token: sessionToken,
      isEditing: function () { return !!document.querySelector('dialog[open]:not(.dialog--closing)'); },
      onUpdate: function () { render(); },
      onError: function (err, message) { notifyError(message); },
      onSignedOut: function () {
        try { window.sessionStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
        location.replace('login.html');
      }
    });

  // A shared change is shown before the server has stored it: warn before
  // closing or reloading while one is still on its way.
  if (shared) {
    window.addEventListener('beforeunload', function (e) {
      if (Store.isBusy()) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  /** In shared mode, hides controls the server would refuse. */
  function allowed(check, item) { return !shared || Store[check](item); }

  /** Commit + render + feedback. Returns true on success. */
  function save(mutator, successMessage, toastType) {
    var res = Store.commit(mutator);
    if (!res.ok) {
      ui.flash = null;
      notifyError(res.message);
      render();
      return false;
    }
    render();
    if (successMessage) toast(successMessage, toastType || 'success');
    return true;
  }

  /* ================================================================== */
  /* UI state                                                            */
  /* ================================================================== */

  var ui = {
    route: 'dashboard',
    quoteIndex: Math.floor(Math.random() * C.QUOTES.length),
    taskFilters: { q: '', project: '', assignee: '', status: 'all' },
    projectFilter: 'all',
    resFilters: { status: 'active', project: '' },
    animate: false,
    flash: null // data-flash key of the item to highlight after the next render
  };

  /* ================================================================== */
  /* Feedback: toasts & persistent alerts                                */
  /* ================================================================== */

  var toastRegion = document.getElementById('toasts');

  function toast(message, type) {
    type = type || 'success';
    // A shared change is only reported as done once the server has stored it.
    if (shared && type !== 'info' && Store.isBusy()) {
      Store.pending.then(function (stored) { if (stored) toast(message, type); });
      return;
    }
    var iconName = type === 'success' ? 'circle-check' : type === 'warning' ? 'alert' : 'info';
    var timer = null;
    var el = h('div', { class: 'toast toast--' + type },
      h('span', { class: 'toast__icon' }, icon(iconName)),
      h('p', { text: message }),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'إغلاق الإشعار', onclick: dismiss }, icon('x', 'icon--sm'))
    );
    function dismiss() {
      clearTimeout(timer);
      if (!el.isConnected) return;
      if (reducedMotion.matches) { el.remove(); return; }
      el.classList.add('toast--leaving');
      el.addEventListener('animationend', function () { el.remove(); }, { once: true });
      setTimeout(function () { el.remove(); }, 400);
    }
    function arm() { clearTimeout(timer); timer = setTimeout(dismiss, type === 'warning' ? 8000 : 4500); }
    el.addEventListener('mouseenter', function () { clearTimeout(timer); });
    el.addEventListener('mouseleave', arm);
    el.addEventListener('focusin', function () { clearTimeout(timer); });
    el.addEventListener('focusout', arm);
    toastRegion.append(el);
    while (toastRegion.children.length > 3) toastRegion.firstElementChild.remove();
    arm();
  }

  var alertsEl = document.getElementById('appAlerts');

  /** Errors stay visible until dismissed (never auto-hide). */
  function notifyError(message) {
    addAlert({ tone: 'danger', title: 'لم يتم الحفظ', text: message, role: 'alert' });
  }

  function addAlert(opts) {
    var el = h('div', { class: 'callout callout--' + opts.tone, role: opts.role || 'status' },
      icon(opts.tone === 'danger' ? 'octagon-alert' : opts.tone === 'warning' ? 'alert' : 'info'),
      h('div', { class: 'callout__body' },
        h('p', null, h('strong', { text: opts.title }), ' ', opts.text),
        h('div', { class: 'callout__actions' },
          opts.action || null,
          h('button', { type: 'button', class: 'btn btn--sm btn--secondary', onclick: function () { el.remove(); focusPageTitle(); } }, 'إخفاء')
        )
      )
    );
    alertsEl.append(el);
    return el;
  }

  function showStoreNotices() {
    Store.notices.forEach(function (n) {
      if (n.kind === 'memory') {
        addAlert({
          tone: 'warning', title: 'التخزين المحلي غير متاح.',
          text: 'يبدو أن المتصفح يمنع حفظ البيانات (مثل وضع التصفح الخاص أو إعدادات الخصوصية). يمكنك تجربة الواجهة، لكن التغييرات ستضيع عند تحديث الصفحة.'
        });
      } else if (n.kind === 'corrupt') {
        addAlert({
          tone: 'warning', title: 'تعذّرت قراءة البيانات المحفوظة.',
          text: 'احتفظنا بنسخة كاملة منها في هذا المتصفح باسم ' + n.backupKey + '، ثم بدأنا ببيانات تجريبية جديدة' +
            (n.saved ? '.' : '، لكن تعذّر حفظها، لذلك ستضيع التغييرات عند تحديث الصفحة.')
        });
      } else if (n.kind === 'backup-failed') {
        addAlert({
          tone: 'danger', title: 'تعذّر أخذ نسخة احتياطية من بياناتك.',
          text: 'بعض البيانات المحفوظة تحتاج إلى تنظيف، ولن نكتب فوقها قبل حفظ نسخة منها. بياناتك الأصلية لم تُمَسّ، ولن تُحفظ التغييرات حتى تتوفر مساحة كافية في المتصفح.'
        });
      } else if (n.kind === 'unreadable') {
        addAlert({
          tone: 'warning', title: 'تعذّرت قراءة البيانات المحفوظة، ولم نغيّرها.',
          text: 'لم نتمكن من حفظ نسخة احتياطية منها، لذلك تركناها كما هي وتعمل الواجهة الآن ببيانات تجريبية مؤقتة لا تُحفظ. ' +
            '«استعادة البيانات التجريبية» تحاول حفظ النسخة الاحتياطية أولاً قبل استبدالها.'
        });
      } else if (n.kind === 'newer') {
        addAlert({
          tone: 'warning', title: 'البيانات المحفوظة من إصدار أحدث من التطبيق.',
          text: 'صيغة البيانات (الإصدار ' + n.version + ') أحدث من هذه النسخة (الإصدار ' + C.SCHEMA_VERSION + ')، لذلك لم نقرأها ولم نغيّرها. ' +
            'تعمل الواجهة الآن ببيانات تجريبية مؤقتة لا تُحفظ. افتح الإصدار الأحدث للوصول إلى بياناتك.'
        });
      } else if (n.kind === 'dropped') {
        addAlert({
          tone: 'warning', title: 'تم تجاهل بعض البيانات.',
          text: 'وُجد ' + count(n.count, 'record') + ' غير صالحة في التخزين المحلي، ولم تُعرض.' +
            (n.backupKey ? ' احتفظنا بنسخة من البيانات كما كانت باسم ' + n.backupKey + '.' : '')
        });
      } else if (n.kind === 'repaired') {
        addAlert({
          tone: 'info', title: 'بعض القيم المحفوظة غير صالحة.',
          text: 'وُجدت ' + n.count + ' قيمة غير صالحة (مثل مطور غير موجود أو وقت مقدر غير صحيح)، فتُعرض الآن «غير محدد». يمكنك تحديدها من نافذة التعديل.'
        });
      }
    });
  }

  /* ================================================================== */
  /* Dialogs                                                             */
  /* ================================================================== */

  var dialogSeq = 0;

  function focusPageTitle() {
    var t = document.getElementById('pageTitle');
    if (t) t.focus({ preventScroll: true });
  }

  function focusKeyOf(el) {
    var k = el && el.closest ? el.closest('[data-focus-key]') : null;
    return k ? k.getAttribute('data-focus-key') : null;
  }

  function restoreFocus(opener, key) {
    if (opener && opener.isConnected && typeof opener.focus === 'function' && !opener.closest('dialog')) {
      opener.focus({ preventScroll: true });
      return;
    }
    if (key) {
      var again = document.querySelector('[data-focus-key="' + cssEscape(key) + '"]');
      if (again) { again.focus({ preventScroll: true }); return; }
    }
    focusPageTitle();
  }

  function cssEscape(s) {
    return window.CSS && CSS.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&');
  }

  /**
   * Opens a modal <dialog>. Focus moves inside, Tab stays inside (native
   * showModal behaviour), Escape closes, and focus returns to the opener.
   */
  function openDialog(opts) {
    var opener = document.activeElement;
    var openerKey = focusKeyOf(opener);
    var id = 'dlg-' + (++dialogSeq);
    var dlg = h('dialog', {
      class: 'dialog' + (opts.size === 'sm' ? ' dialog--sm' : opts.size === 'lg' ? ' dialog--lg' : ''),
      'aria-labelledby': id + '-title',
      'aria-describedby': opts.description ? id + '-desc' : null
    });
    var closed = false;

    function close(result) {
      if (closed) return;
      closed = true;
      var finish = function () {
        if (dlg.open) dlg.close();
        dlg.remove();
        restoreFocus(opener, openerKey);
        if (opts.onClose) opts.onClose(result);
      };
      if (reducedMotion.matches) { finish(); return; }
      dlg.classList.add('dialog--closing');
      var done = false;
      var once = function () { if (!done) { done = true; finish(); } };
      dlg.addEventListener('animationend', once, { once: true });
      setTimeout(once, 250);
    }

    var head = h('div', { class: 'dialog__head' },
      h('div', null,
        h('h2', { class: 'dialog__title', id: id + '-title', text: opts.title }),
        opts.description ? h('p', { class: 'dialog__desc', id: id + '-desc', text: opts.description }) : null
      ),
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'إغلاق النافذة', onclick: function () { close(false); } }, icon('x'))
    );
    dlg.append(head);
    var content = opts.build(close);
    dlg.append(content);

    dlg.addEventListener('cancel', function (e) { e.preventDefault(); close(false); });
    // Keep Tab / Shift+Tab cycling inside the dialog (native modals let focus
    // escape to the browser toolbar).
    dlg.addEventListener('keydown', function (e) {
      if (e.key !== 'Tab') return;
      var items = $all('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', dlg)
        .filter(function (el) { return el.offsetParent !== null || el.classList.contains('file-input'); });
      if (!items.length) return;
      var first = items[0];
      var last = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === first || !dlg.contains(document.activeElement))) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault(); first.focus();
      }
    });
    if (opts.dismissOnBackdrop) {
      dlg.addEventListener('click', function (e) { if (e.target === dlg) close(false); });
    }

    document.body.append(dlg);
    dlg.showModal();
    var initial = opts.initialFocus ? dlg.querySelector(opts.initialFocus) : null;
    if (!initial) initial = dlg.querySelector('.dialog__body input:not([type=hidden]):not(.file-input), .dialog__body select, .dialog__body textarea');
    if (initial) initial.focus();
    return { el: dlg, close: close };
  }

  function confirmDialog(opts) {
    return new Promise(function (resolve) {
      openDialog({
        title: opts.title,
        size: 'sm',
        dismissOnBackdrop: true,
        initialFocus: '[data-role=cancel]',
        onClose: function (result) { resolve(result === true); },
        build: function (close) {
          return h('div', null,
            h('div', { class: 'dialog__body prose' },
              (Array.isArray(opts.message) ? opts.message : [opts.message]).map(function (m) { return h('p', { text: m }); })
            ),
            h('div', { class: 'dialog__foot' },
              h('button', { type: 'button', class: 'btn ' + (opts.danger ? 'btn--danger' : 'btn--primary'), onclick: function () { close(true); } },
                opts.confirmIcon ? icon(opts.confirmIcon) : null, opts.confirmLabel),
              h('button', { type: 'button', class: 'btn btn--secondary', 'data-role': 'cancel', onclick: function () { close(false); } }, 'إلغاء')
            )
          );
        }
      });
    });
  }

  /* ================================================================== */
  /* Forms                                                               */
  /* ================================================================== */

  var fieldSeq = 0;

  function field(opts) {
    var id = 'f-' + opts.name + '-' + (++fieldSeq);
    var ctrl = opts.control;
    ctrl.id = id;
    ctrl.name = opts.name;
    var hintId = opts.hint ? id + '-hint' : null;
    var errId = id + '-error';
    ctrl.setAttribute('aria-describedby', [hintId, errId].filter(Boolean).join(' '));
    if (!opts.optional) ctrl.setAttribute('aria-required', 'true');
    return h('div', { class: 'field' + (opts.full ? ' field--full' : '') + (opts.extraClass ? ' ' + opts.extraClass : ''), 'data-field': opts.name, hidden: opts.hidden || null },
      h('label', { class: 'field__label', for: id },
        opts.label,
        opts.optional ? h('span', { class: 'field__opt' }, '(اختياري)') : h('span', { class: 'field__req', 'aria-hidden': 'true' }, '*')
      ),
      ctrl,
      opts.hint ? h('p', { class: 'field__hint', id: hintId }, opts.hint) : null,
      h('p', { class: 'field__error', id: errId })
    );
  }

  function input(props) { return h('input', Object.assign({ class: 'input', type: 'text', autocomplete: 'off' }, props)); }
  function textarea(props) { return h('textarea', Object.assign({ class: 'textarea', rows: 3 }, props)); }
  function select(options, value, props) {
    var el = h('select', Object.assign({ class: 'select' }, props || {}));
    options.forEach(function (o) {
      var opt = h('option', { value: o.value, text: o.label, disabled: o.disabled || null });
      if (o.value === value) opt.selected = true;
      el.append(opt);
    });
    return el;
  }

  function devOptions(placeholder) {
    var opts = placeholder ? [{ value: '', label: placeholder }] : [];
    return opts.concat(Store.state.developers.filter(function (d) { return d.active !== false; }).map(function (d) {
      return { value: d.id, label: d.name + (d.isLead ? ' (قائد الفريق)' : '') };
    }));
  }

  function projectOptions(placeholder, includeArchived, keepId) {
    var opts = placeholder ? [{ value: '', label: placeholder }] : [];
    return opts.concat(Store.state.projects
      .filter(function (p) { return includeArchived || p.status !== 'archived' || p.id === keepId; })
      .map(function (p) { return { value: p.id, label: p.name + (p.status === 'archived' ? ' (مؤرشف)' : p.status === 'on_hold' ? ' (متوقف مؤقتاً)' : '') }; }));
  }

  function formValues(form) {
    var out = {};
    $all('[name]', form).forEach(function (el) { if (el.type !== 'file') out[el.name] = el.value; });
    return out;
  }

  function renderFieldErrors(form, errors, onlyNames) {
    $all('[data-field]', form).forEach(function (wrap) {
      var name = wrap.getAttribute('data-field');
      if (onlyNames && onlyNames.indexOf(name) === -1) return;
      var ctrl = wrap.querySelector('[name="' + name + '"]');
      var errEl = wrap.querySelector('.field__error');
      var msg = errors[name];
      errEl.replaceChildren();
      if (msg) {
        errEl.append(icon('alert'), h('span', { text: msg }));
        if (ctrl) ctrl.setAttribute('aria-invalid', 'true');
      } else if (ctrl) {
        ctrl.removeAttribute('aria-invalid');
      }
    });
  }

  function renderErrorSummary(form, errors, focus) {
    var body = $('.dialog__body', form) || form;
    var existing = $('.error-summary', body);
    var names = Object.keys(errors);
    if (!names.length) { if (existing) existing.remove(); return; }
    var list = h('ul');
    names.forEach(function (name) {
      var wrap = $('[data-field="' + name + '"]', form);
      var ctrl = wrap ? wrap.querySelector('[name="' + name + '"]') : null;
      list.append(h('li', null, ctrl
        ? h('a', { href: '#' + ctrl.id, onclick: function (e) { e.preventDefault(); ctrl.focus(); } }, errors[name])
        : h('span', { text: errors[name] })));
    });
    var summary = h('div', { class: 'error-summary', role: 'alert', tabindex: '-1' },
      h('h3', { class: 'error-summary__title' }, icon('alert'), 'يرجى مراجعة ما يلي قبل الحفظ:'),
      list);
    if (existing) existing.replaceWith(summary); else body.prepend(summary);
    if (focus) summary.focus();
  }

  /**
   * Wires validation: on blur for touched, non-empty fields; live after the
   * first submit attempt; full summary + focus on failed submit.
   */
  function wireForm(form, cfg) {
    var attempted = false;
    function validate() { return cfg.validate(formValues(form)); }

    form.addEventListener('focusout', function (e) {
      var name = e.target && e.target.name;
      if (!name || e.target.type === 'file') return;
      var res = validate();
      if (attempted) {
        renderFieldErrors(form, res.errors);
        if ($('.error-summary', form)) renderErrorSummary(form, res.errors, false);
      } else if (e.target.value.trim() !== '') {
        renderFieldErrors(form, res.errors, [name]);
      }
    });

    form.addEventListener('input', function (e) {
      var name = e.target && e.target.name;
      if (!name) return;
      var res = validate();
      if (attempted) {
        renderFieldErrors(form, res.errors);
        if ($('.error-summary', form)) renderErrorSummary(form, res.errors, false);
      } else if (e.target.getAttribute('aria-invalid') === 'true') {
        // Clear an error as soon as it is fixed, but do not add new ones while typing.
        if (!res.errors[name]) renderFieldErrors(form, res.errors, [name]);
      }
      if (cfg.onInput) cfg.onInput(formValues(form), e);
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (cfg.isBusy && cfg.isBusy()) return;
      attempted = true;
      var res = validate();
      renderFieldErrors(form, res.errors);
      if (!res.ok) { renderErrorSummary(form, res.errors, true); return; }
      var out = cfg.onValid(res.value, res);
      if (out && out.ok === false) {
        renderErrorSummary(form, { _form: out.message }, true);
      }
    });
  }

  function formShell(build, submitLabel, submitIcon) {
    var form = h('form', { novalidate: true });
    var body = h('div', { class: 'dialog__body' });
    build(body);
    form.append(body, h('div', { class: 'dialog__foot' },
      h('button', { type: 'submit', class: 'btn btn--primary', 'data-role': 'submit' }, submitIcon ? icon(submitIcon) : null, submitLabel),
      h('button', { type: 'button', class: 'btn btn--secondary', 'data-role': 'cancel' }, 'إلغاء')
    ));
    return form;
  }

  function requiredNote() {
    return h('p', { class: 'field__hint' }, 'الحقول المميزة بعلامة * مطلوبة.');
  }

  /* ================================================================== */
  /* Shared presentational pieces                                        */
  /* ================================================================== */

  var AVATAR_COLORS = ['#3459d6', '#6a4bd1', '#0b7a5b', '#b4531a', '#0e6f8f', '#a3366a'];

  function avatarColor(id) {
    var sum = 0;
    for (var i = 0; i < id.length; i++) sum = (sum + id.charCodeAt(i) * (i + 1)) % 9973;
    return AVATAR_COLORS[sum % AVATAR_COLORS.length];
  }

  function avatar(dev, size, withPresence) {
    var el = h('span', {
      class: 'avatar' + (size ? ' avatar--' + size : ''),
      style: { '--avatar-bg': avatarColor(dev.id) },
      'aria-hidden': 'true'
    });
    if (dev.photo) el.append(h('img', { src: dev.photo, alt: '' }));
    else el.append(Array.from(dev.name.trim())[0] || '؟');
    if (withPresence) el.append(h('span', { class: 'presence presence--' + dev.availability }));
    return el;
  }

  var AVAILABILITY_TONE = { available: 'success', focused: 'primary', away: 'warning', leave: '' };
  var TASK_TONE = { todo: '', in_progress: 'primary', blocked: 'danger', done: 'success' };
  var PROJECT_TONE = { active: 'success', on_hold: 'warning', archived: '' };

  function availabilityBadge(key) {
    var a = C.AVAILABILITY[key];
    return h('span', { class: 'badge' + (AVAILABILITY_TONE[key] ? ' badge--' + AVAILABILITY_TONE[key] : '') }, icon(a.icon), a.label);
  }

  function statusBadge(key) {
    var s = C.TASK_STATUS[key];
    return h('span', { class: 'badge' + (TASK_TONE[key] ? ' badge--' + TASK_TONE[key] : '') }, icon(s.icon), s.label);
  }

  function projectBadge(key) {
    var s = C.PROJECT_STATUS[key];
    return h('span', { class: 'badge' + (PROJECT_TONE[key] ? ' badge--' + PROJECT_TONE[key] : '') }, icon(s.icon), s.label);
  }

  /* ---- Estimated effort & project roles ---- */

  /** Task estimate as a meta item; "غير محدد" when an older task has none. */
  function estimateItem(task) {
    var set = C.isValidEstimateMinutes(task.estimateMinutes);
    return h('span', {
      class: 'meta-item estimate' + (set ? '' : ' estimate--unset'),
      title: set ? 'تقدير لحجم العمل، وليس وقتاً مسجلاً' : 'لم يُحدَّد وقت مقدر لهذه المهمة بعد'
    }, icon('timer'), 'الوقت المقدر: ', h('b', { text: C.formatEstimate(task.estimateMinutes) }));
  }

  var ROLE_LABELS = { primaryDeveloperId: 'المطور الأساسي', backupDeveloperId: 'المطور البديل' };

  function roleDev(project, key) {
    return project[key] ? devById(project[key]) : null;
  }

  function emptyAvatar(size) {
    return h('span', { class: 'avatar avatar--empty' + (size ? ' avatar--' + size : ''), 'aria-hidden': 'true' }, '؟');
  }

  /** Primary + backup developer as a labelled pair (project cards). */
  function projectRoles(project) {
    return h('dl', { class: 'roles' }, ['primaryDeveloperId', 'backupDeveloperId'].map(function (key) {
      var dev = roleDev(project, key);
      return h('div', { class: 'role role--' + (key === 'primaryDeveloperId' ? 'primary' : 'backup') + (dev ? '' : ' role--unset') },
        h('dt', { class: 'role__label', text: ROLE_LABELS[key] }),
        h('dd', { class: 'role__who' },
          dev ? avatar(dev, 'sm') : emptyAvatar('sm'),
          h('span', { class: 'role__name truncate', text: dev ? dev.name : 'غير محدد' }))
      );
    }));
  }

  /** Compact one-line version for the dashboard project overview. */
  function projectRolesInline(project) {
    return h('p', { class: 'roles-inline' }, ['primaryDeveloperId', 'backupDeveloperId'].map(function (key, i) {
      var dev = roleDev(project, key);
      return [
        i ? h('span', { class: 'meta-sep', 'aria-hidden': 'true' }) : null,
        h('span', { class: 'roles-inline__item' + (dev ? '' : ' roles-inline__item--unset') },
          dev ? avatar(dev, 'xs') : emptyAvatar('xs'),
          h('span', { text: ROLE_LABELS[key] + ': ' }),
          h('b', { class: 'truncate', text: dev ? dev.name : 'غير محدد' }))
      ];
    }));
  }

  function leadMark() {
    return h('span', { class: 'lead-mark', title: 'قائد الفريق' }, icon('star'), h('span', { class: 'sr-only' }, 'قائد الفريق'));
  }

  function progressBar(pct, label) {
    var bar = h('div', { class: 'progress' + (pct === 100 ? ' progress--done' : ''), role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': label },
      h('div', { class: 'progress__bar' }));
    var inner = bar.firstChild;
    if (ui.animate && !reducedMotion.matches) {
      inner.style.setProperty('--p', '0');
      requestAnimationFrame(function () { requestAnimationFrame(function () { inner.style.setProperty('--p', String(pct / 100)); }); });
    } else {
      inner.style.setProperty('--p', String(pct / 100));
    }
    return bar;
  }

  function emptyState(opts) {
    return h('div', { class: 'empty' + (opts.compact ? ' empty--compact' : '') },
      h('span', { class: 'empty__icon' }, icon(opts.icon || 'info')),
      h('h3', { class: 'empty__title', text: opts.title }),
      opts.text ? h('p', { class: 'empty__text', text: opts.text }) : null,
      opts.action || null
    );
  }

  function sectionHead(title, desc, action, headingTag, id) {
    return h('div', { class: 'section__head' },
      h('div', null,
        h(headingTag || 'h2', { class: 'section__title', id: id || null, text: title }),
        desc ? h('p', { class: 'section__desc', text: desc }) : null
      ),
      action || null
    );
  }

  function stagger() { return ui.animate ? ' stagger' : ''; }

  /** API path as text nodes with optional line breaks after each "/" (no HTML parsing). */
  function pathNodes(path) {
    var out = [];
    String(path).split('/').forEach(function (seg, i) {
      if (i > 0) { out.push('/'); out.push(document.createElement('wbr')); }
      if (seg) out.push(seg);
    });
    return out;
  }

  function devById(id) { return C.byId(Store.state.developers, id); }
  function projectById(id) { return C.byId(Store.state.projects, id); }
  function taskById(id) { return C.byId(Store.state.tasks, id); }

  function primaryButton(label, iconName, onclick, focusKey) {
    return h('button', { type: 'button', class: 'btn btn--primary', onclick: onclick, 'data-focus-key': focusKey || null }, icon(iconName), label);
  }

  /* ================================================================== */
  /* View: Dashboard                                                     */
  /* ================================================================== */

  var AVAIL_COLORS = { available: 'var(--c-success-fill)', focused: 'var(--c-primary)', away: 'var(--c-warning-fill)', leave: 'var(--c-neutral-fill)' };
  var STATUS_COLORS = { todo: 'var(--c-neutral-fill)', in_progress: 'var(--c-primary)', blocked: 'var(--c-danger-fill)', done: 'var(--c-success-fill)' };

  /** Proportional bar (decorative); the legend next to it carries the text. */
  function segBar(parts) {
    var bar = h('div', { class: 'seg-bar' + (ui.animate ? ' seg-bar--animate' : ''), 'aria-hidden': 'true' });
    parts.forEach(function (p) {
      if (p.value > 0) bar.append(h('span', { class: 'seg-bar__part', style: { '--seg': p.color, flex: String(p.value) } }));
    });
    return bar;
  }

  function legend(parts) {
    return h('ul', { class: 'legend' }, parts.map(function (p) {
      return h('li', { class: 'legend__item' },
        h('span', { class: 'legend__dot', style: { '--seg': p.color }, 'aria-hidden': 'true' }),
        p.label + ': ', h('b', { text: String(p.value) }));
    }));
  }

  function renderDashboard() {
    var s = Store.state;
    var now = new Date();
    var stats = C.computeStats(s, now);
    var follow = C.followUps(s, now);
    var root = h('div', { class: 'dash' });

    root.append(heroSection(stats, follow));
    root.append(kpiSection(stats));
    root.append(h('div', { class: 'dash-grid' },
      h('div', { class: 'dash-col' }, teamPanel(), projectsPanel(now)),
      h('div', { class: 'dash-col dash-col--aside' }, followUpPanel(follow), apiPanel())
    ));
    root.append(recentPanel());
    return root;
  }

  /* ---- Welcome + quote ---- */

  function heroSection(stats, follow) {
    var quote = C.QUOTES[ui.quoteIndex % C.QUOTES.length];
    var quoteText = h('blockquote', { class: 'quote__text', text: '«' + quote.text + '»' });
    var quoteAuthor = h('p', { class: 'quote__author', text: '— ' + quote.author });
    var quoteCard = h('figure', { class: 'quote' },
      h('p', { class: 'quote__label' }, icon('quote'), 'إلهام اليوم'),
      h('div', { 'aria-live': 'polite' }, quoteText),
      h('figcaption', { class: 'quote__foot' },
        quoteAuthor,
        h('button', {
          type: 'button', class: 'icon-btn', 'aria-label': 'عرض اقتباس آخر', title: 'اقتباس آخر', 'data-focus-key': 'next-quote',
          onclick: function () {
            var next = ui.quoteIndex;
            if (C.QUOTES.length > 1) while (next === ui.quoteIndex) next = Math.floor(Math.random() * C.QUOTES.length);
            ui.quoteIndex = next;
            var q = C.QUOTES[next];
            quoteCard.classList.remove('quote--swap');
            void quoteCard.offsetWidth;
            quoteCard.classList.add('quote--swap');
            quoteText.textContent = '«' + q.text + '»';
            quoteAuthor.textContent = '— ' + q.author;
          }
        }, icon('refresh'))
      )
    );

    var dueSoon = follow.filter(function (i) { return i.kind === 'due_soon'; }).length;
    var pulses = [];
    if (stats.blockedTasks) pulses.push(pulse('#/tasks?status=blocked', 'danger', 'octagon-alert', 'مهام متعثرة', stats.blockedTasks));
    if (stats.overdueTasks) pulses.push(pulse('#/tasks', 'warning', 'hourglass', 'مهام متأخرة', stats.overdueTasks));
    if (dueSoon) pulses.push(pulse('#/tasks', 'primary', 'clock', 'موعدها اليوم أو غداً', dueSoon));
    if (!stats.blockedTasks && !stats.overdueTasks) {
      pulses.push(h('span', { class: 'pulse pulse--success' }, icon('circle-check'), 'لا توجد مهام متعثرة أو متأخرة'));
    }
    pulses.push(pulse('#/endpoints', '', 'server', 'حجوزات API نشطة', stats.activeReservations));

    var summary = stats.openTasks === 0
      ? 'لا توجد مهام مفتوحة الآن. أضف مهمة جديدة عندما يبدأ عمل جديد.'
      : 'نظرة سريعة على توفر الفريق، وما يعمل عليه كل عضو، وما يحتاج إلى متابعة اليوم.';

    return h('section', { class: 'hero section' + stagger(), 'aria-labelledby': 'welcome-title' },
      h('div', { class: 'card welcome' },
        h('span', { class: 'welcome__eyebrow' }, icon('calendar'), 'ملخص اليوم'),
        h('div', null,
          h('h2', { class: 'welcome__title', id: 'welcome-title', text: greeting() + '، فريق Flutter' }),
          h('p', { class: 'welcome__text', text: summary })
        ),
        h('div', { class: 'pulse-list', role: 'list', 'aria-label': 'مؤشرات سريعة' },
          pulses.map(function (p) { p.setAttribute('role', 'listitem'); return p; })),
        h('div', { class: 'welcome__actions' },
          primaryButton('مهمة جديدة', 'plus', function () { openTaskDialog(); }, 'dash-new-task'),
          h('button', { type: 'button', class: 'btn btn--secondary', 'data-focus-key': 'dash-new-res', onclick: function () { openReservationDialog(); } }, icon('server'), 'حجز مسار API')
        )
      ),
      quoteCard
    );
  }

  function pulse(href, tone, iconName, label, value) {
    return h('a', { class: 'pulse' + (tone ? ' pulse--' + tone : ''), href: href },
      icon(iconName), h('span', { text: label + ':' }), h('span', { class: 'pulse__num', text: String(value) }));
  }

  /* ---- KPI cards ---- */

  function kpiSection(stats) {
    var avail = Object.keys(C.AVAILABILITY).map(function (k) {
      return { label: C.AVAILABILITY[k].label, value: stats.byAvailability[k], color: AVAIL_COLORS[k] };
    });
    var open = { todo: 0, in_progress: 0, blocked: 0 };
    var visible = {};
    Store.state.projects.forEach(function (p) { if (p.status !== 'archived') visible[p.id] = true; });
    Store.state.tasks.forEach(function (t) { if (visible[t.projectId] && open[t.status] !== undefined) open[t.status]++; });
    var openParts = ['blocked', 'in_progress', 'todo'].map(function (k) {
      return { label: C.TASK_STATUS[k].label, value: open[k], color: STATUS_COLORS[k] };
    });
    var overall = stats.totalTasks ? Math.round((stats.doneTasks / stats.totalTasks) * 100) : 0;
    var inactive = stats.totalProjects - stats.activeProjects;

    return h('section', { class: 'section', 'aria-label': 'ملخص الأرقام' },
      h('div', { class: 'grid grid--stats' + stagger() },
        kpiCard({
          key: 'team', href: '#/team', icon: 'users', label: 'أعضاء الفريق', value: String(stats.teamSize),
          meta: 'مطورو Flutter في الفريق.',
          visual: h('div', { class: 'avatar-stack' }, Store.state.developers.map(function (d) { return avatar(d, 'sm', true); })),
          go: 'صفحة الفريق'
        }),
        kpiCard({
          key: 'availability', href: '#/team', icon: 'circle-check', tone: 'tone-success', label: 'متاح الآن',
          value: String(stats.availableCount), suffix: 'من ' + stats.teamSize,
          meta: 'حسب ما يبلغ عنه كل عضو يدوياً.',
          visual: h('div', { class: 'stack', style: { gap: '8px' } }, segBar(avail), legend(avail)),
          go: 'تحديث التوفر'
        }),
        kpiCard({
          key: 'projects', href: '#/projects', icon: 'folder', tone: 'tone-violet', label: 'المشاريع',
          value: String(stats.totalProjects), suffix: 'النشطة: ' + stats.activeProjects + (inactive ? ' · غير النشطة: ' + inactive : ''),
          visual: h('div', null,
            h('div', { class: 'progress__row' }, h('span', { text: 'الإنجاز الكلي للمهام' }), h('span', { class: 'progress__pct', text: overall + '%' })),
            progressBar(overall, 'الإنجاز الكلي للمهام')),
          go: 'عرض المشاريع'
        }),
        kpiCard({
          key: 'tasks', href: '#/tasks', icon: 'tasks', tone: stats.blockedTasks ? 'tone-warning' : '', label: 'المهام المفتوحة',
          value: String(stats.openTasks), suffix: stats.overdueTasks ? 'المتأخرة: ' + stats.overdueTasks : null,
          visual: stats.openTasks ? h('div', { class: 'stack', style: { gap: '8px' } }, segBar(openParts), legend(openParts)) : h('p', { class: 'kpi__meta', text: 'كل المهام مكتملة.' }),
          go: 'عرض المهام'
        })
      )
    );
  }

  function kpiCard(o) {
    return h('a', { class: 'card card--hover kpi ' + (o.tone || ''), href: o.href, 'data-focus-key': 'kpi-' + o.key },
      h('div', { class: 'kpi__head' },
        h('span', { class: 'kpi__label', text: o.label }),
        h('span', { class: 'kpi__icon', 'aria-hidden': 'true' }, icon(o.icon))
      ),
      h('p', { class: 'kpi__value' }, h('span', { text: o.value }), o.suffix ? h('small', { text: o.suffix }) : null),
      o.meta ? h('p', { class: 'kpi__meta', text: o.meta }) : null,
      o.visual || null,
      h('div', { class: 'kpi__foot' }, h('span', { class: 'kpi__go' }, o.go, icon('arrow-left')))
    );
  }

  /* ---- Panels ---- */

  function panel(opts, body) {
    var id = 'panel-' + opts.key;
    return h('section', { class: 'card panel', 'aria-labelledby': id },
      h('div', { class: 'panel__head' },
        h('div', null,
          h('h2', { class: 'panel__title', id: id }, opts.title, opts.count !== undefined && opts.count !== null ? h('span', { class: 'panel__count', text: String(opts.count) }) : null),
          opts.desc ? h('p', { class: 'panel__desc', text: opts.desc }) : null
        ),
        opts.link || null
      ),
      body
    );
  }

  function teamPanel() {
    return panel({
      key: 'team', title: 'الفريق اليوم',
      desc: 'التوفر يحدده كل عضو بنفسه، والمهمة الحالية تُستنتج من حالة المهام فقط.',
      link: h('a', { class: 'text-link nowrap', href: '#/team' }, 'إدارة الفريق', icon('arrow-left'))
    }, h('div', { class: 'team-grid' + stagger() }, Store.state.developers.map(devCard)));
  }

  function devCard(dev) {
    var task = C.currentTaskFor(Store.state, dev.id);
    var taskBox;
    if (task) {
      var project = projectById(task.projectId);
      var due = dueInfo(task);
      taskBox = h('div', { class: 'current-task current-task--' + task.status },
        h('p', { class: 'current-task__label', text: 'المهمة الحالية' }),
        h('p', { class: 'current-task__title clamp-2', text: task.title }),
        h('div', { class: 'current-task__meta' },
          statusBadge(task.status),
          h('span', { class: 'meta-item' }, icon('folder'), project ? project.name : '—'),
          h('span', { class: 'meta-item ' + due.cls }, icon(due.overdue ? 'hourglass' : 'calendar'), due.text),
          estimateItem(task)
        )
      );
    } else {
      taskBox = h('div', { class: 'current-task current-task--empty' }, icon('coffee'), 'لا توجد مهمة مفتوحة حالياً');
    }
    return h('article', { class: 'dev-card', 'aria-label': dev.name, 'data-flash': 'dev-' + dev.id },
      h('div', { class: 'dev-card__head' },
        avatar(dev, '', true),
        h('div', { class: 'dev-card__who' },
          h('h3', { class: 'dev-card__name' }, h('span', { class: 'truncate', text: dev.name }), dev.isLead ? leadMark() : null),
          h('p', { class: 'dev-card__role truncate', text: dev.role })
        )
      ),
      h('div', { class: 'dev-card__status' },
        availabilityBadge(dev.availability),
        h('span', { class: 'xsmall muted' }, timeEl(dev.availabilityUpdatedAt, 'تحديث '))),
      taskBox
    );
  }

  function projectsPanel(now) {
    var list = Store.state.projects.filter(function (p) { return p.status !== 'archived'; });
    var body;
    if (!list.length) {
      body = emptyState({
        compact: true, icon: 'folder', title: 'لا توجد مشاريع نشطة',
        text: 'أضف مشروعاً لتبدأ بتتبع مهامه وتقدّمه.',
        action: primaryButton('مشروع جديد', 'plus', function () { openProjectDialog(); }, 'overview-new-project')
      });
    } else {
      body = h('div', null, list.map(function (p) {
        var pr = C.projectProgress(Store.state, p.id, now);
        var names = pr.memberIds.map(function (id) { var d = devById(id); return d ? d.name : ''; }).filter(Boolean);
        return h('div', { class: 'project-row' },
          h('div', { class: 'project-row__head' },
            h('h3', { class: 'project-row__name' },
              h('span', { class: 'project-row__dot', 'aria-hidden': 'true' }),
              h('a', { class: 'truncate', href: '#/tasks?project=' + encodeURIComponent(p.id), text: p.name })),
            p.status !== 'active'
              ? projectBadge(p.status)
              : names.length ? h('div', { class: 'avatar-stack', role: 'img', 'aria-label': 'المشاركون: ' + names.join('، ') },
                pr.memberIds.slice(0, 4).map(function (id) { var d = devById(id); return d ? avatar(d, 'xs') : null; })) : null
          ),
          projectRolesInline(p),
          h('div', { class: 'progress__row' },
            h('span', { text: pr.total ? 'المكتملة: ' + pr.done + ' من ' + pr.total : 'لا توجد مهام بعد' }),
            h('span', { class: 'progress__pct', text: pr.percent + '%' })
          ),
          progressBar(pr.percent, 'تقدّم ' + p.name),
          (pr.open || pr.blocked || pr.overdue) ? h('div', { class: 'project-row__chips' },
            h('span', { class: 'badge badge--outline', text: 'مفتوحة: ' + pr.open }),
            pr.blocked ? h('span', { class: 'badge badge--danger' }, icon('octagon-alert'), 'متعثرة: ' + pr.blocked) : null,
            pr.overdue ? h('span', { class: 'badge badge--warning' }, icon('hourglass'), 'متأخرة: ' + pr.overdue) : null
          ) : null
        );
      }));
    }
    return panel({
      key: 'projects', title: 'تقدّم المشاريع', desc: 'النسبة محسوبة من المهام المكتملة في كل مشروع.',
      link: h('a', { class: 'text-link nowrap', href: '#/projects' }, 'كل المشاريع', icon('arrow-left'))
    }, body);
  }

  function followUpPanel(items) {
    var MAX = 6;
    var content;
    if (!items.length) {
      content = emptyState({ compact: true, icon: 'circle-check', title: 'لا شيء يحتاج متابعة الآن', text: 'لا توجد مهام متعثرة أو متأخرة، ولا تداخل على مسارات الـ API.' });
    } else {
      content = h('ul', null, items.slice(0, MAX).map(followUpItem));
      if (items.length > MAX) {
        content = h('div', null, content, h('p', { class: 'xsmall muted', style: { 'margin-top': '12px' }, text: 'وعناصر أخرى: ' + (items.length - MAX) + '.' }));
      }
    }
    return panel({ key: 'follow', title: 'تحتاج متابعة', count: items.length || null, desc: 'مرتبة حسب الأولوية لقائد الفريق.' }, content);
  }

  function followUpItem(item) {
    var s = Store.state;
    var task = item.taskId ? taskById(item.taskId) : null;
    var dev, project, tone, iconName, title, meta = [], link;
    if (task) {
      dev = devById(task.assigneeId);
      project = projectById(task.projectId);
    }
    switch (item.kind) {
      case 'blocked':
        tone = 'tone-danger'; iconName = 'octagon-alert'; title = task.title;
        meta = ['متعثرة', dev && dev.name, project && project.name];
        link = '#/tasks?status=blocked';
        break;
      case 'overdue':
        tone = 'tone-warning'; iconName = 'hourglass'; title = task.title;
        meta = ['متأخرة · كان الموعد ' + fmtRel.format(-item.days, 'day'), dev && dev.name, project && project.name];
        link = '#/tasks?assignee=' + encodeURIComponent(task.assigneeId);
        break;
      case 'due_soon':
        tone = ''; iconName = 'clock'; title = task.title;
        meta = [item.days === 0 ? 'الموعد اليوم' : 'الموعد غداً', dev && dev.name];
        link = '#/tasks?assignee=' + encodeURIComponent(task.assigneeId);
        break;
      case 'shared_endpoint': {
        var rs = item.reservationIds.map(function (id) { return C.byId(s.reservations, id); }).filter(Boolean);
        var names = [];
        rs.forEach(function (r) { var d = devById(r.developerId); if (d && names.indexOf(d.name) === -1) names.push(d.name); });
        tone = 'tone-violet'; iconName = 'git-merge';
        title = h('span', null, 'عدة أعضاء على ', h('span', { class: 'ltr', text: rs[0].method + ' ' + rs[0].path }));
        meta = ['يعمل عليه: ' + names.join('، '), 'بنطاقات عمل مختلفة — يُفضَّل التنسيق'];
        link = '#/endpoints';
        break;
      }
      case 'idle':
        dev = devById(item.developerId);
        tone = 'tone-success'; iconName = 'coffee';
        title = dev.name + ': «متاح» ولا توجد مهمة مفتوحة';
        meta = ['يمكن إسناد مهمة جديدة'];
        link = '#/tasks';
        break;
      default:
        return null;
    }
    return h('li', { class: 'list-item' },
      h('span', { class: 'follow-icon ' + tone }, icon(iconName)),
      h('div', { class: 'list-item__body' },
        h('p', { class: 'list-item__title' }, title),
        h('p', { class: 'list-item__meta' }, meta.filter(Boolean).map(function (m, i) {
          return [i ? h('span', { class: 'meta-sep', 'aria-hidden': 'true' }) : null, h('span', { text: m })];
        })),
        item.kind === 'blocked' && task.blocker ? h('p', { class: 'xsmall muted clamp-2', text: 'العائق: ' + task.blocker }) : null
      ),
      h('a', { class: 'text-link nowrap', href: link, 'aria-label': 'عرض التفاصيل' + (task ? ': ' + task.title : '') }, 'عرض', icon('arrow-left'))
    );
  }

  /** Quick access to endpoint reservations. */
  function apiPanel() {
    var s = Store.state;
    var visible = {};
    s.projects.forEach(function (p) { if (p.status !== 'archived') visible[p.id] = true; });
    var active = s.reservations.filter(function (r) { return r.status === 'active' && visible[r.projectId]; })
      .sort(function (a, b) { return Date.parse(b.createdAt) - Date.parse(a.createdAt); });
    var MAX = 4;
    var body;
    if (!active.length) {
      body = emptyState({ compact: true, icon: 'server', title: 'لا توجد حجوزات نشطة', text: 'كل المسارات متاحة حالياً.' });
    } else {
      body = h('div', null,
        h('ul', { class: 'res-mini' }, active.slice(0, MAX).map(function (r) {
          var d = devById(r.developerId);
          var p = projectById(r.projectId);
          return h('li', { class: 'res-mini__item' },
            h('span', { class: 'method method--' + r.method, text: r.method }),
            h('span', { class: 'res-mini__path truncate', title: r.path, text: r.path }),
            h('p', { class: 'res-mini__meta' },
              d ? avatar(d, 'xs') : null, h('span', { text: d ? d.name : '—' }),
              h('span', { class: 'meta-sep', 'aria-hidden': 'true' }), h('span', { text: p ? p.name : '—' }),
              h('span', { class: 'meta-sep', 'aria-hidden': 'true' }), timeEl(r.createdAt, 'حُجز '))
          );
        })),
        active.length > MAX ? h('p', { class: 'xsmall muted', style: { 'margin-top': '8px' }, text: 'وحجوزات أخرى: ' + (active.length - MAX) + '.' }) : null
      );
    }
    var actions = h('div', { class: 'panel__actions' },
      s.projects.some(function (p) { return p.status !== 'archived'; })
        ? h('button', { type: 'button', class: 'btn btn--soft', 'data-focus-key': 'dash-api-new', onclick: function () { openReservationDialog(); } }, icon('plus'), 'حجز مسار')
        : null,
      h('a', { class: 'btn btn--secondary', href: '#/endpoints' }, icon('server'), 'كل الحجوزات')
    );
    return panel({ key: 'api', title: 'حجوزات الـ API', count: active.length, desc: 'من يعمل على أي مسار الآن.' }, h('div', null, body, actions));
  }

  function recentPanel() {
    var tasks = Store.state.tasks.slice().sort(function (a, b) { return Date.parse(b.updatedAt) - Date.parse(a.updatedAt); }).slice(0, 5);
    var body;
    if (!tasks.length) {
      body = emptyState({
        compact: true, icon: 'tasks', title: 'لا توجد مهام بعد', text: 'أنشئ أول مهمة وحدد المسؤول عنها وموعد إنجازها المتوقع.',
        action: Store.state.projects.length ? primaryButton('مهمة جديدة', 'plus', function () { openTaskDialog(); }, 'recent-new-task') : null
      });
    } else {
      body = h('ul', { class: 'timeline' }, tasks.map(function (t) {
        var dev = devById(t.assigneeId);
        var project = projectById(t.projectId);
        var due = dueInfo(t);
        return h('li', { class: 'timeline__item' },
          dev ? avatar(dev, 'sm') : h('span'),
          h('div', { style: { 'min-width': '0' } },
            h('p', { class: 'timeline__title truncate', text: t.title }),
            h('p', { class: 'timeline__meta' },
              h('span', { text: dev ? dev.name : '—' }), h('span', { class: 'meta-sep', 'aria-hidden': 'true' }),
              h('span', { text: project ? project.name : '—' }), h('span', { class: 'meta-sep', 'aria-hidden': 'true' }),
              h('span', { class: due.cls, text: due.text }), h('span', { class: 'meta-sep', 'aria-hidden': 'true' }),
              timeEl(t.updatedAt, 'حُدّثت ')
            )
          ),
          statusBadge(t.status)
        );
      }));
    }
    return panel({
      key: 'recent', title: 'آخر تحديثات المهام', desc: 'حسب وقت آخر تعديل محفوظ في هذا المتصفح.',
      link: h('a', { class: 'text-link nowrap', href: '#/tasks' }, 'كل المهام', icon('arrow-left'))
    }, body);
  }

  /* ================================================================== */
  /* View: Projects                                                      */
  /* ================================================================== */

  function renderProjects() {
    var s = Store.state;
    var root = h('div');
    root.append(sectionHead('كل المشاريع', 'نسبة التقدّم محسوبة من المهام المكتملة في كل مشروع.',
      primaryButton('مشروع جديد', 'plus', function () { openProjectDialog(); }, 'projects-new')));

    if (!s.projects.length) {
      root.append(h('div', { class: 'card' }, emptyState({
        icon: 'folder', title: 'لا توجد مشاريع بعد',
        text: 'المشاريع تجمع مهام الفريق وحجوزات مسارات الـ API. أضف أول مشروع للبدء.',
        action: primaryButton('إضافة أول مشروع', 'plus', function () { openProjectDialog(); }, 'projects-empty-new')
      })));
      return root;
    }

    var counts = { all: s.projects.length, active: 0, on_hold: 0, archived: 0 };
    s.projects.forEach(function (p) { counts[p.status]++; });
    var filters = [['all', 'الكل']].concat(Object.keys(C.PROJECT_STATUS).map(function (k) { return [k, C.PROJECT_STATUS[k].label]; }));
    root.append(segmented('تصفية المشاريع حسب الحالة', filters, counts, ui.projectFilter, function (v) { ui.projectFilter = v; render(); }, 'pf'));

    var list = s.projects.filter(function (p) { return ui.projectFilter === 'all' || p.status === ui.projectFilter; });
    if (!list.length) {
      root.append(h('div', { class: 'card' }, emptyState({
        icon: 'folder', title: 'لا توجد مشاريع بهذه الحالة',
        action: h('button', { type: 'button', class: 'btn btn--secondary', onclick: function () { ui.projectFilter = 'all'; render(); focusPageTitle(); } }, 'عرض كل المشاريع')
      })));
      return root;
    }
    root.append(h('div', { class: 'grid grid--projects' + stagger() }, list.map(projectCard)));
    return root;
  }

  function projectCard(p) {
    var pr = C.projectProgress(Store.state, p.id, new Date());
    return h('article', { class: 'card card--hover project-card' + (p.status === 'archived' ? ' project-card--archived' : ''), 'aria-labelledby': 'pc-' + p.id, 'data-flash': 'project-' + p.id },
      h('div', { class: 'project-card__head' },
        h('span', { class: 'project-card__icon' }, icon(p.status === 'archived' ? 'archive' : 'folder')),
        h('div', { style: { 'min-width': '0', flex: '1' } },
          h('div', { class: 'row', style: { 'justify-content': 'space-between' } },
            h('h3', { class: 'project-card__title', id: 'pc-' + p.id, text: p.name }),
            projectBadge(p.status)),
          p.description ? h('p', { class: 'project-card__desc clamp-2', text: p.description }) : h('p', { class: 'project-card__desc', text: 'بدون وصف.' })
        )
      ),
      projectRoles(p),
      h('div', null,
        h('div', { class: 'progress__row' },
          h('span', { text: pr.total ? 'المكتملة: ' + pr.done + ' من ' + pr.total : 'لا توجد مهام بعد' }),
          h('span', { class: 'progress__pct', text: pr.percent + '%' })),
        progressBar(pr.percent, 'تقدّم ' + p.name)
      ),
      h('div', { class: 'project-card__stats' },
        miniStat(pr.open, 'مفتوحة'),
        miniStat(pr.blocked, 'متعثرة', pr.blocked > 0),
        miniStat(pr.activeReservations, 'حجوزات API')
      ),
      h('div', { class: 'project-card__foot' },
        pr.memberIds.length
          ? h('div', { class: 'avatar-stack', role: 'img', title: 'المشاركون في مهام المشروع', 'aria-label': 'المشاركون في مهام المشروع: ' + pr.memberIds.map(function (id) { var d = devById(id); return d ? d.name : ''; }).join('، ') },
            pr.memberIds.slice(0, 5).map(function (id) { var d = devById(id); return d ? avatar(d, 'sm') : null; }))
          : h('span', { class: 'xsmall muted', text: 'لا يوجد مشاركون بعد' }),
        h('div', { class: 'row', style: { gap: '2px' } },
          h('a', { class: 'text-link', href: '#/tasks?project=' + encodeURIComponent(p.id), style: { 'margin-inline-end': '6px' } }, 'المهام', icon('arrow-left')),
          !allowed('canEditProject', p) ? null : h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'تعديل مشروع ' + p.name, title: 'تعديل', 'data-focus-key': 'edit-project-' + p.id, onclick: function () { openProjectDialog(p.id); } }, icon('pencil')),
          !allowed('canDeleteProject', p) ? null : h('button', { type: 'button', class: 'icon-btn icon-btn--danger', 'aria-label': 'حذف مشروع ' + p.name, title: 'حذف', 'data-focus-key': 'delete-project-' + p.id, onclick: function () { deleteProject(p.id); } }, icon('trash'))
        )
      )
    );
  }

  function miniStat(value, label, alert) {
    return h('div', { class: 'mini-stat' + (alert ? ' mini-stat--alert' : '') },
      h('div', { class: 'mini-stat__value', text: String(value) }),
      h('div', { class: 'mini-stat__label', text: label }));
  }

  function segmented(label, options, counts, current, onChange, keyPrefix) {
    return h('div', { class: 'segmented', role: 'group', 'aria-label': label },
      options.map(function (o) {
        return h('button', {
          type: 'button', class: 'segmented__btn', 'aria-pressed': String(current === o[0]), 'data-focus-key': keyPrefix + '-' + o[0],
          onclick: function () { if (current !== o[0]) onChange(o[0]); }
        }, o[1], counts ? h('span', { class: 'count', text: String(counts[o[0]] || 0) }) : null);
      })
    );
  }

  function openProjectDialog(projectId) {
    var existing = projectId ? projectById(projectId) : null;
    openDialog({
      title: existing ? 'تعديل المشروع' : 'مشروع جديد',
      description: existing ? null : 'سيظهر المشروع لكل الفريق ' + SCOPE + '، ويمكن إضافة المهام والحجوزات إليه.',
      build: function (close) {
        // A role that an older project never had may stay "not set" when editing;
        // a role that is set can be changed but not cleared. New projects need both.
        function roleField(key, placeholder) {
          var current = existing && existing[key] && devById(existing[key]) ? existing[key] : '';
          var optional = !!existing && !current;
          return field({
            name: key, label: ROLE_LABELS[key], optional: optional,
            hint: optional ? 'غير محدد لهذا المشروع بعد. يمكنك تحديده الآن أو لاحقاً.' : null,
            control: select(devOptions(optional ? 'غير محدد' : placeholder), current)
          });
        }
        var form = formShell(function (body) {
          body.append(h('div', { class: 'form' },
            requiredNote(),
            field({ name: 'name', label: 'اسم المشروع', control: input({ value: existing ? existing.name : '', maxlength: C.LIMITS.projectName[1] + 10, placeholder: 'مثال: تطبيق الحجوزات' }) }),
            field({ name: 'description', label: 'وصف قصير', optional: true, hint: 'حتى ' + C.LIMITS.projectDescription[1] + ' حرف.', control: textarea({ value: existing ? existing.description : '', maxlength: C.LIMITS.projectDescription[1] + 20 }) }),
            h('fieldset', { class: 'fieldset' },
              h('legend', { class: 'fieldset__legend' }, 'المسؤولية عن المشروع'),
              h('p', { class: 'field__hint fieldset__hint' }, 'المطور الأساسي يتابع المشروع، والبديل يغطي عند غيابه. يمكن للشخص نفسه أن يحمل أدواراً في مشاريع أخرى. الأدوار لا تغيّر إسناد المهام الحالية ولا تمنح صلاحيات.'),
              h('div', { class: 'form__grid' },
                roleField('primaryDeveloperId', 'اختر المطور الأساسي'),
                roleField('backupDeveloperId', 'اختر المطور البديل'))
            ),
            field({
              name: 'status', label: 'الحالة', control: select(Object.keys(C.PROJECT_STATUS).map(function (k) { return { value: k, label: C.PROJECT_STATUS[k].label }; }), existing ? existing.status : 'active'),
              hint: 'المشاريع المؤرشفة لا تظهر في لوحة التحكم ولا تقبل مهاماً جديدة.'
            })
          ));
        }, existing ? 'حفظ التغييرات' : 'إضافة المشروع', existing ? null : 'plus');
        $('[data-role=cancel]', form).addEventListener('click', function () { close(false); });
        function validate(v) { return C.validateProject(v, Store.state, { editingId: projectId }); }
        var backupCtrl = $('[name="backupDeveloperId"]', form);
        wireForm(form, {
          validate: validate,
          // Show (or clear) the "same person for both roles" error as soon as
          // both selectors have a value, without waiting for submit.
          onInput: function (v, e) {
            var n = e.target && e.target.name;
            if (n !== 'primaryDeveloperId' && n !== 'backupDeveloperId') return;
            if ((v.primaryDeveloperId && v.backupDeveloperId) || backupCtrl.getAttribute('aria-invalid') === 'true') {
              renderFieldErrors(form, validate(v).errors, ['backupDeveloperId']);
            }
          },
          onValid: function (value) {
            var newId = existing ? projectId : C.uid('prj');
            // Roles only describe responsibility: tasks are never reassigned here.
            var res = Store.commit(function (st) {
              if (existing) {
                var p = C.byId(st.projects, projectId);
                p.name = value.name; p.description = value.description; p.status = value.status;
                p.primaryDeveloperId = value.primaryDeveloperId;
                p.backupDeveloperId = value.backupDeveloperId;
              } else {
                st.projects.push({
                  id: newId, name: value.name, description: value.description, status: value.status, createdAt: new Date().toISOString(),
                  primaryDeveloperId: value.primaryDeveloperId, backupDeveloperId: value.backupDeveloperId
                });
              }
            });
            if (!res.ok) return res;
            ui.flash = 'project-' + newId;
            if (!existing && ui.projectFilter !== 'all' && ui.projectFilter !== value.status) ui.projectFilter = 'all';
            render();
            close(true);
            toast(existing ? 'تم حفظ تغييرات المشروع «' + value.name + '».' : 'تمت إضافة المشروع «' + value.name + '».');
            return res;
          }
        });
        return form;
      }
    });
  }

  function deleteProject(projectId) {
    var p = projectById(projectId);
    if (!p) return;
    var nTasks = Store.state.tasks.filter(function (t) { return t.projectId === projectId; }).length;
    var nRes = Store.state.reservations.filter(function (r) { return r.projectId === projectId; }).length;
    confirmDialog({
      title: 'حذف المشروع «' + p.name + '»؟',
      message: [
        'سيُحذف المشروع مع ' + count(nTasks, 'task') + ' و' + count(nRes, 'reservation') + ' مرتبطة به من البيانات المحفوظة ' + SCOPE + '، ولا يمكن التراجع.',
        'إذا أردت الاحتفاظ بالسجل، غيّر حالته إلى «مؤرشف» بدلاً من الحذف.'
      ],
      confirmLabel: 'حذف المشروع', confirmIcon: 'trash', danger: true
    }).then(function (ok) {
      if (!ok) return;
      save(function (st) {
        st.projects = st.projects.filter(function (x) { return x.id !== projectId; });
        st.tasks = st.tasks.filter(function (t) { return t.projectId !== projectId; });
        st.reservations = st.reservations.filter(function (r) { return r.projectId !== projectId; });
      }, 'تم حذف المشروع «' + p.name + '».');
      if (ui.taskFilters.project === projectId) ui.taskFilters.project = '';
      if (ui.resFilters.project === projectId) ui.resFilters.project = '';
      focusPageTitle();
    });
  }

  /* ================================================================== */
  /* View: Tasks                                                         */
  /* ================================================================== */

  var STATUS_ORDER = { blocked: 0, in_progress: 1, todo: 2, done: 3 };

  function filteredTasks(ignoreStatus) {
    var f = ui.taskFilters;
    var q = C.cleanText(f.q).toLocaleLowerCase('ar');
    return Store.state.tasks.filter(function (t) {
      if (f.project && t.projectId !== f.project) return false;
      if (f.assignee && t.assigneeId !== f.assignee) return false;
      if (!ignoreStatus && f.status !== 'all' && t.status !== f.status) return false;
      if (q) {
        var p = projectById(t.projectId);
        var eps = (t.endpoints || []).map(function (ep) { return ep.method + ' ' + ep.path + ' ' + ep.note; }).join(' ');
        var hay = (t.title + ' ' + t.description + ' ' + t.blocker + ' ' + (p ? p.name : '') + ' ' + eps).toLocaleLowerCase('ar');
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    }).sort(function (a, b) {
      return (STATUS_ORDER[a.status] - STATUS_ORDER[b.status]) || (a.due < b.due ? -1 : a.due > b.due ? 1 : 0);
    });
  }

  function filtersActive() {
    var f = ui.taskFilters;
    return !!(f.q || f.project || f.assignee || f.status !== 'all');
  }

  function renderTasks() {
    var s = Store.state;
    var root = h('div');
    root.append(sectionHead('مهام الفريق', 'المهام مرتبة حسب الأولوية: المتعثرة أولاً، ثم قيد التنفيذ، ثم حسب أقرب موعد.',
      s.projects.length ? primaryButton('مهمة جديدة', 'plus', function () { openTaskDialog(); }, 'tasks-new') : null));

    if (!s.projects.length) {
      root.append(h('div', { class: 'card' }, emptyState({
        icon: 'folder', title: 'أضف مشروعاً أولاً', text: 'كل مهمة تتبع مشروعاً واحداً. أنشئ مشروعاً ثم أضف مهامه.',
        action: primaryButton('مشروع جديد', 'plus', function () { openProjectDialog(); }, 'tasks-empty-project')
      })));
      return root;
    }

    // Toolbar (kept stable while typing so focus and caret are preserved)
    var search = input({ type: 'search', value: ui.taskFilters.q, placeholder: 'ابحث في العناوين والأوصاف والعوائق والمسارات', 'data-focus-key': 'task-search' });
    var projectSel = select(projectOptions('كل المشاريع', true), ui.taskFilters.project, { 'data-focus-key': 'task-filter-project' });
    var assigneeSel = select(devOptions('كل الأعضاء'), ui.taskFilters.assignee, { 'data-focus-key': 'task-filter-assignee' });
    var clearBtn = h('button', { type: 'button', class: 'btn btn--secondary', 'data-focus-key': 'task-clear' }, icon('x'), 'مسح الفلاتر');

    var listHost = h('div');
    function refresh() {
      clearBtn.hidden = !filtersActive();
      listHost.replaceChildren(taskResults(refresh, clearAll));
    }
    function clearAll() {
      ui.taskFilters = { q: '', project: '', assignee: '', status: 'all' };
      search.value = ''; projectSel.value = ''; assigneeSel.value = '';
      refresh();
      search.focus();
    }
    var searchTimer = null;
    search.addEventListener('input', function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { ui.taskFilters.q = search.value; refresh(); }, 120);
    });
    projectSel.addEventListener('change', function () { ui.taskFilters.project = projectSel.value; syncTaskHash(); refresh(); });
    assigneeSel.addEventListener('change', function () { ui.taskFilters.assignee = assigneeSel.value; syncTaskHash(); refresh(); });
    clearBtn.addEventListener('click', function () { clearAll(); syncTaskHash(); });

    root.append(h('div', { class: 'card toolbar', role: 'search', 'aria-label': 'تصفية المهام' },
      h('div', { class: 'field field--search' },
        h('label', { class: 'field__label', for: 'task-search' }, 'بحث'),
        h('div', { class: 'input-icon' }, icon('search'), Object.assign(search, { id: 'task-search' }))
      ),
      h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'task-project' }, 'المشروع'), Object.assign(projectSel, { id: 'task-project' })),
      h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'task-assignee' }, 'المسؤول'), Object.assign(assigneeSel, { id: 'task-assignee' })),
      h('div', { class: 'toolbar__actions' }, clearBtn)
    ));
    root.append(listHost);
    refresh();
    return root;
  }

  /** Keep the URL in sync with project/assignee filters so views are linkable. */
  function syncTaskHash() {
    var params = new URLSearchParams();
    if (ui.taskFilters.project) params.set('project', ui.taskFilters.project);
    if (ui.taskFilters.assignee) params.set('assignee', ui.taskFilters.assignee);
    if (ui.taskFilters.status !== 'all') params.set('status', ui.taskFilters.status);
    var qs = params.toString();
    var next = '#/tasks' + (qs ? '?' + qs : '');
    if (location.hash !== next) history.replaceState(null, '', next);
  }

  function taskResults(refresh, clearAll) {
    var wrap = h('div');
    var base = filteredTasks(true);
    var counts = { all: base.length, todo: 0, in_progress: 0, blocked: 0, done: 0 };
    base.forEach(function (t) { counts[t.status]++; });
    var opts = [['all', 'الكل']].concat(Object.keys(C.TASK_STATUS).map(function (k) { return [k, C.TASK_STATUS[k].label]; }));
    wrap.append(segmented('تصفية المهام حسب الحالة', opts, counts, ui.taskFilters.status, function (v) {
      ui.taskFilters.status = v; syncTaskHash(); refresh();
      var btn = $('[data-focus-key="ts-' + v + '"]'); if (btn) btn.focus();
    }, 'ts'));

    var list = filteredTasks(false);
    var total = Store.state.tasks.length;
    wrap.append(h('p', { class: 'result-line', 'aria-live': 'polite' },
      h('span', { text: filtersActive() ? 'عرض ' + list.length + ' من ' + count(total, 'task') : 'إجمالي المهام: ' + total })));

    if (!total) {
      wrap.append(h('div', { class: 'card' }, emptyState({
        icon: 'tasks', title: 'لا توجد مهام بعد', text: 'أنشئ مهمة، وحدد المشروع والمسؤول وتاريخ الإنجاز المتوقع.',
        action: primaryButton('مهمة جديدة', 'plus', function () { openTaskDialog(); }, 'tasks-empty-new')
      })));
    } else if (!list.length) {
      wrap.append(h('div', { class: 'card' }, emptyState({
        icon: 'search', title: 'لا توجد مهام تطابق الفلاتر الحالية', text: 'جرّب كلمات بحث أخرى أو امسح الفلاتر.',
        action: h('button', { type: 'button', class: 'btn btn--secondary', onclick: clearAll }, icon('x'), 'مسح الفلاتر')
      })));
    } else {
      wrap.append(h('ul', { class: 'task-list' + stagger() }, list.map(taskRow)));
    }
    return wrap;
  }

  function taskRow(t) {
    var dev = devById(t.assigneeId);
    var project = projectById(t.projectId);
    var due = dueInfo(t);
    var statusSel = select(Object.keys(C.TASK_STATUS).map(function (k) { return { value: k, label: C.TASK_STATUS[k].label }; }), t.status, {
      'aria-label': 'حالة المهمة: ' + t.title, 'data-focus-key': 'status-' + t.id, disabled: !allowed('canEditTask', t),
      onchange: function (e) { changeTaskStatus(t.id, e.target.value, e.target); }
    });
    return h('li', { class: 'card task task--' + t.status, 'data-flash': 'task-' + t.id },
      h('div', { class: 'task__main' },
        h('h3', { class: 'task__title', text: t.title }),
        t.description ? h('p', { class: 'task__desc clamp-2', text: t.description }) : null,
        h('div', { class: 'task__meta' },
          statusBadge(t.status),
          h('span', { class: 'meta-item' }, icon('folder'), project ? project.name : '—'),
          h('span', { class: 'meta-item' }, dev ? avatar(dev, 'xs') : null, dev ? dev.name : '—'),
          h('span', { class: 'meta-item ' + due.cls }, icon(due.overdue ? 'hourglass' : 'calendar'), due.text),
          estimateItem(t),
          h('span', { class: 'meta-item' }, icon('clock'), timeEl(t.updatedAt, 'آخر تحديث '))
        ),
        taskApisSummary(t)
      ),
      h('div', { class: 'task__side' },
        h('div', { class: 'task__status' }, statusSel),
        !allowed('canEditTask', t) ? null : h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'تعديل المهمة: ' + t.title, title: 'تعديل', 'data-focus-key': 'edit-task-' + t.id, onclick: function () { openTaskDialog(t.id); } }, icon('pencil')),
        !allowed('canDeleteTask', t) ? null : h('button', { type: 'button', class: 'icon-btn icon-btn--danger', 'aria-label': 'حذف المهمة: ' + t.title, title: 'حذف', 'data-focus-key': 'delete-task-' + t.id, onclick: function () { deleteTask(t.id); } }, icon('trash'))
      ),
      t.status === 'blocked' ? h('div', { class: 'task__blocker' }, icon('octagon-alert'),
        h('p', null, h('strong', null, 'العائق: '), t.blocker)) : null
    );
  }

  function changeTaskStatus(taskId, status, selectEl) {
    var task = taskById(taskId);
    if (!task || task.status === status) return;
    if (status === 'blocked') {
      openBlockerDialog(task, function (ok) { if (!ok && selectEl && selectEl.isConnected) selectEl.value = task.status; });
      return;
    }
    ui.flash = 'task-' + taskId;
    save(function (st) {
      var i = st.tasks.findIndex(function (x) { return x.id === taskId; });
      st.tasks[i] = C.withStatus(st.tasks[i], status, '', new Date());
    }, 'حالة «' + task.title + '» الآن: ' + C.TASK_STATUS[status].label + (task.status === 'blocked' ? ' (تمت إزالة العائق)' : '') + '.');
  }

  function openBlockerDialog(task, onDone) {
    var saved = false;
    openDialog({
      title: 'ما الذي يعيق المهمة؟',
      description: '«' + task.title + '» — سيظهر العائق للفريق في لوحة التحكم وقائمة المتابعة.',
      onClose: function () { onDone(saved); },
      build: function (close) {
        var form = formShell(function (body) {
          body.append(h('div', { class: 'form' },
            field({ name: 'blocker', label: 'وصف العائق', hint: 'مثال: بانتظار توثيق الواجهة من فريق الخادم.', control: textarea({ maxlength: C.LIMITS.blocker[1] + 20 }) })
          ));
        }, 'تعيين كمتعثرة', 'octagon-alert');
        $('[data-role=cancel]', form).addEventListener('click', function () { close(false); });
        wireForm(form, {
          validate: function (v) {
            var r = C.validateBlocker(v.blocker);
            return { ok: r.ok, errors: r.ok ? {} : { blocker: r.error }, value: r.value };
          },
          onValid: function (value) {
            var res = Store.commit(function (st) {
              var i = st.tasks.findIndex(function (x) { return x.id === task.id; });
              st.tasks[i] = C.withStatus(st.tasks[i], 'blocked', value, new Date());
            });
            if (!res.ok) return res;
            saved = true;
            ui.flash = 'task-' + task.id;
            render();
            close(true);
            toast('تم تعيين «' + task.title + '» كمتعثرة، وسيظهر العائق للفريق.', 'warning');
            return res;
          }
        });
        return form;
      }
    });
  }

  /* ------------------------------------------------------------------ */
  /* API entries linked to a task                                        */
  /* ------------------------------------------------------------------ */
  // A task's API entries are its own copies ({ method, path, note,
  // reservationId }). Linking or removing one never reserves, releases or
  // deletes anything: reservations are managed only on the API page.

  function methodBadge(m) { return h('span', { class: 'method method--' + m, text: m }); }

  /** A path for display: always left-to-right, wraps after "/" when long. */
  function epPath(path, extraClass) {
    return h('bdi', { class: 'ep-path' + (extraClass ? ' ' + extraClass : ''), dir: 'ltr' }, pathNodes(path));
  }

  /** Shared mode needs the server migration that stores task entries. */
  function endpointsEnabled() { return !shared || !!(Store.features && Store.features.taskEndpoints); }

  /** Who holds an active reservation on this endpoint now (any scope). Display only. */
  function reservationNote(projectId, ep) {
    var active = C.activeReservationsFor(Store.state, projectId, ep);
    if (!active.length) return h('span', { class: 'ep-res ep-res--free' }, icon('unlock', 'icon--sm'), 'لا يوجد حجز نشط على هذا المسار');
    return h('span', { class: 'ep-res' }, icon('lock', 'icon--sm'),
      h('span', null, 'محجوز: ' + active.map(function (r) {
        var d = devById(r.developerId);
        return (d ? d.name : '—') + ' — «' + r.scope + '»';
      }).join('، ')));
  }

  /**
   * The "APIs linked to this task" section of the task form.
   * cfg: { entries, projectId, taskId, projectSelect }
   * Returns { el, value(), pending(), markItems(items) }.
   */
  function endpointEditor(cfg) {
    var legendText = 'واجهات API المرتبطة بالمهمة';
    if (!endpointsEnabled()) {
      return {
        el: h('div', { class: 'ep-editor' },
          h('h3', { class: 'ep-title' }, icon('server'), legendText),
          h('div', { class: 'callout' }, icon('info'), h('div', { class: 'callout__body' },
            h('p', null, 'ربط الواجهات بالمهام غير مفعّل بعد على خادم الفريق (يلزم تحديث قاعدة البيانات). بقية حقول المهمة تُحفظ كالمعتاد، وأي واجهات مرتبطة سابقاً تبقى كما هي.')))),
        value: function () { return undefined; },
        pending: function () { return false; },
        markItems: function () {}
      };
    }

    var entries = (cfg.entries || []).map(function (e) {
      return { method: e.method, path: e.path, note: e.note || '', reservationId: e.reservationId || null };
    });
    var projectId = cfg.projectId;
    var pendingProject = null;
    var itemErrors = {};
    var p = 'ep' + (++fieldSeq);
    var MAX = C.LIMITS.taskEndpoints;

    function key(e) { return C.endpointKey(e.method, e.path); }
    function indexOfKey(k) { for (var i = 0; i < entries.length; i++) if (key(entries[i]) === k) return i; return -1; }
    function label(e) { return C.endpointLabel(e); }

    var live = h('p', { class: 'sr-only', 'aria-live': 'polite', 'aria-atomic': 'true' });
    function announce(text) { live.textContent = ''; setTimeout(function () { live.textContent = text; }, 30); }
    // Lets the task form re-check itself (wireForm listens to named controls).
    function poke() { if (cfg.projectSelect) cfg.projectSelect.dispatchEvent(new Event('input', { bubbles: true })); }

    /* Selected entries */
    var countBadge = h('span', { class: 'badge badge--primary' });
    var selHeading = h('h4', { class: 'ep-sub', id: p + '-sel', tabindex: '-1' }, 'المرتبطة بهذه المهمة', countBadge);
    var selList = h('ul', { class: 'ep-list', 'aria-labelledby': p + '-sel' });
    var selEmpty = h('p', { class: 'ep-empty' }, icon('info', 'icon--sm'), 'لم تُربط أي واجهة بعد. احفظ المهمة بدون واجهات إن لم تكن ذات صلة.');

    function renderSelected(newKey) {
      countBadge.textContent = String(entries.length);
      selEmpty.hidden = entries.length > 0;
      selList.hidden = !entries.length;
      selList.replaceChildren.apply(selList, entries.map(function (e, i) {
        var hid = p + '-i' + i;
        var noteInput = input({
          id: hid + '-note', value: e.note, maxlength: C.LIMITS.endpointNote[1],
          placeholder: 'ما المطلوب في هذه الواجهة ضمن المهمة؟', 'aria-describedby': hid
        });
        noteInput.addEventListener('input', function () { e.note = noteInput.value; });
        return h('li', { class: 'ep-item' + (key(e) === newKey && !reducedMotion.matches ? ' ep-item--new' : '') + (itemErrors[i] ? ' ep-item--invalid' : '') },
          h('div', { class: 'ep-item__head' },
            h('div', { class: 'ep-endpoint', id: hid }, methodBadge(e.method), epPath(e.path)),
            h('button', {
              type: 'button', class: 'btn btn--sm btn--secondary ep-remove',
              'aria-label': 'إزالة ' + e.method + ' ' + e.path + ' من المهمة',
              onclick: function () { removeAt(i); }
            }, icon('x', 'icon--sm'), 'إزالة')
          ),
          h('div', { class: 'ep-item__meta' }, reservationNote(projectId, e)),
          h('label', { class: 'field__label ep-item__label', for: hid + '-note' }, 'ملاحظة العمل', h('span', { class: 'field__opt' }, '(اختياري)')),
          noteInput,
          itemErrors[i] ? h('p', { class: 'ep-error' }, icon('alert'), h('span', { text: itemErrors[i] })) : null
        );
      }));
    }

    function removeAt(i) {
      var removed = entries.splice(i, 1)[0];
      itemErrors = {};
      renderSelected();
      renderCatalog();
      announce('أُزيلت ' + label(removed) + ' من المهمة. المتبقي: ' + count(entries.length, 'endpoint') + '.');
      var buttons = $all('.ep-remove', selList);
      var next = buttons[i] || buttons[i - 1];
      if (next) next.focus(); else selHeading.focus();
      poke();
    }

    function add(e) {
      if (entries.length >= MAX) return 'وصلت إلى الحد الأقصى (' + MAX + ' واجهة لكل مهمة). قسّم الميزة إلى مهام أصغر.';
      var at = indexOfKey(key(e));
      if (at !== -1) return 'هذه الواجهة مرتبطة بالمهمة بالفعل: ' + label(entries[at]) + '. عدّل ملاحظتها في القائمة بدلاً من إضافتها مرة أخرى.';
      entries.push(e);
      renderSelected(key(e));
      announce('أُضيفت ' + label(e) + ' إلى المهمة. المجموع: ' + count(entries.length, 'endpoint') + '.');
      poke();
      return '';
    }

    /* Known endpoints of the project (reservations and other tasks) */
    var notice = h('p', { class: 'ep-error', 'aria-live': 'polite' });
    var search = input({ type: 'search', id: p + '-q', placeholder: 'مثال: login أو POST', 'aria-controls': p + '-opts', spellcheck: 'false' });
    var searchWrap = h('div', { class: 'field ep-search' },
      h('label', { class: 'field__label', for: p + '-q' }, 'ابحث في واجهات المشروع'),
      h('div', { class: 'input-icon' }, icon('search'), search));
    var options = h('ul', { class: 'ep-options', id: p + '-opts', 'aria-labelledby': p + '-cat' });
    var catalogEmpty = h('div', { class: 'ep-catalog-empty' });
    var picker = h('div', { class: 'ep-section' },
      h('h4', { class: 'ep-sub', id: p + '-cat' }, 'واجهات معروفة في المشروع'),
      h('p', { class: 'field__hint' }, 'من حجوزات المشروع (النشطة والمحرَّرة) ومن مهامه الأخرى. التحديد يربطها بهذه المهمة فقط ولا يحجزها.'),
      searchWrap, notice, options, catalogEmpty);

    search.addEventListener('input', function () { renderCatalog(); });
    search.addEventListener('keydown', function (e) { if (e.key === 'Enter') e.preventDefault(); });

    function renderCatalog() {
      var project = projectById(projectId);
      var cat = C.projectEndpointCatalog(Store.state, projectId, cfg.taskId);
      var q = C.cleanText(search.value).toLowerCase();
      var list = q ? cat.filter(function (c) { return (c.method + ' ' + c.path).toLowerCase().indexOf(q) !== -1; }) : cat;
      searchWrap.hidden = cat.length < 2;
      catalogEmpty.replaceChildren();
      if (!cat.length) {
        catalogEmpty.append(h('div', { class: 'ep-empty-state' },
          h('span', { class: 'ep-empty-state__icon', 'aria-hidden': 'true' }, icon('server')),
          h('div', null,
            h('p', { class: 'ep-empty-state__title' }, 'لا توجد واجهات معروفة في «' + (project ? project.name : '') + '» بعد'),
            h('p', { class: 'field__hint' }, 'أضف الواجهات التي تحتاجها المهمة يدوياً، مع ملاحظة عن العمل المطلوب في كل منها.'),
            h('button', { type: 'button', class: 'btn btn--sm btn--soft', onclick: function () { mPath.focus(); } }, icon('plus', 'icon--sm'), 'إضافة واجهة يدوياً'))));
      } else if (!list.length) {
        catalogEmpty.append(h('p', { class: 'ep-empty' }, icon('search', 'icon--sm'), 'لا توجد واجهات تطابق بحثك. أضفها يدوياً إن لم تكن مسجلة.'));
      }
      options.hidden = !list.length;
      options.replaceChildren.apply(options, list.map(function (c, n) {
        var id = p + '-c' + n;
        var cb = h('input', { type: 'checkbox', id: id, class: 'ep-check' });
        cb.checked = indexOfKey(c.key) !== -1;
        cb.addEventListener('change', function () {
          notice.replaceChildren();
          if (cb.checked) {
            var err = add({ method: c.method, path: c.path, note: '', reservationId: c.reservationId });
            if (err) { cb.checked = false; notice.append(icon('alert'), h('span', { text: err })); }
          } else {
            var at = indexOfKey(c.key);
            if (at !== -1) {
              var removed = entries.splice(at, 1)[0];
              itemErrors = {};
              renderSelected();
              announce('أُزيلت ' + label(removed) + ' من المهمة.');
              poke();
            }
          }
        });
        var meta = [];
        if (c.active.length) meta.push(reservationNote(projectId, c));
        else meta.push(h('span', { class: 'ep-res ep-res--free' }, icon('unlock', 'icon--sm'), c.released ? 'حجز سابق محرَّر' : 'غير محجوزة'));
        if (c.taskIds.length) meta.push(h('span', null, icon('tasks', 'icon--sm'), 'في مهام أخرى: ' + c.taskIds.length));
        return h('li', { class: 'ep-option' },
          cb,
          h('label', { for: id, class: 'ep-option__label' },
            h('span', { class: 'ep-endpoint' }, methodBadge(c.method), epPath(c.path)),
            h('span', { class: 'ep-option__meta' }, meta)));
      }));
    }

    /* Manual entry */
    var mMethod = select(C.HTTP_METHODS.map(function (m) { return { value: m, label: m }; }), 'GET', { dir: 'ltr', id: p + '-m' });
    var mMethodWrap = h('div', { class: 'method-select', 'data-method': 'GET' }, mMethod);
    mMethod.addEventListener('change', function () { mMethodWrap.setAttribute('data-method', mMethod.value); });
    var mError = h('p', { class: 'ep-error', id: p + '-err', 'aria-live': 'polite' });
    var mPath = input({
      class: 'input input--ltr', dir: 'ltr', id: p + '-p', placeholder: '/api/v1/auth/login', spellcheck: 'false',
      autocapitalize: 'off', maxlength: C.LIMITS.path[1] + 10, 'aria-describedby': p + '-ph ' + p + '-err'
    });
    var mNote = input({ id: p + '-n', maxlength: C.LIMITS.endpointNote[1], placeholder: 'مثال: إرسال بيانات الدخول ومعالجة الأخطاء' });
    var mAdd = h('button', { type: 'button', class: 'btn btn--soft ep-add' }, icon('plus'), 'إضافة إلى المهمة');
    function addManual() {
      var e = { method: mMethod.value, path: C.cleanText(mPath.value), note: C.cleanText(mNote.value), reservationId: null };
      var err = C.validatePathFormat(e.path) || add(e);
      mError.replaceChildren();
      if (err) {
        mError.append(icon('alert'), h('span', { text: err }));
        mPath.setAttribute('aria-invalid', 'true');
        mPath.focus();
        return;
      }
      mPath.removeAttribute('aria-invalid');
      mPath.value = '';
      mNote.value = '';
      renderCatalog();
      mPath.focus();
    }
    mAdd.addEventListener('click', addManual);
    [mPath, mNote].forEach(function (el) {
      // Enter adds the endpoint instead of submitting the whole task.
      el.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addManual(); } });
    });
    mPath.addEventListener('input', function () {
      if (mPath.getAttribute('aria-invalid') === 'true' && !C.validatePathFormat(mPath.value)) { mPath.removeAttribute('aria-invalid'); mError.replaceChildren(); }
    });
    var manual = h('div', { class: 'ep-section ep-manual' },
      h('h4', { class: 'ep-sub' }, 'إضافة واجهة يدوياً'),
      h('div', { class: 'ep-manual__row' },
        h('div', { class: 'field ep-manual__method' }, h('label', { class: 'field__label', for: p + '-m' }, 'الطريقة'), mMethodWrap),
        h('div', { class: 'field' }, h('label', { class: 'field__label', for: p + '-p' }, 'المسار'), mPath,
          h('p', { class: 'field__hint', id: p + '-ph' }, 'بدون النطاق أو معاملات الاستعلام، مثل ', h('bdi', { class: 'ltr', dir: 'ltr', text: '/api/v1/orders/{id}' }), '.'))),
      h('div', { class: 'field' }, h('label', { class: 'field__label', for: p + '-n' }, 'ملاحظة العمل', h('span', { class: 'field__opt' }, '(اختياري)')), mNote),
      mError,
      h('div', null, mAdd));

    /* Changing the task's project */
    var decision = h('div', { class: 'callout callout--warning ep-decision', role: 'alert', hidden: true });
    function setPendingUi() {
      var waiting = !!pendingProject;
      decision.hidden = !waiting;
      picker.hidden = waiting;
      manual.hidden = waiting;
    }
    function resolve(choice) {
      var to = projectById(pendingProject);
      if (choice === 'revert') {
        cfg.projectSelect.value = projectId;
        pendingProject = null;
        setPendingUi();
        cfg.projectSelect.focus();
        announce('أُعيد المشروع السابق. الواجهات المحددة لم تتغير.');
        poke();
        return;
      }
      if (choice === 'keep') {
        // Kept as the task's own entries; links to the old project's reservations are dropped.
        entries.forEach(function (e) { e.reservationId = null; });
        announce('أُبقيت ' + count(entries.length, 'endpoint') + ' مع المهمة في «' + (to ? to.name : '') + '».');
      } else {
        entries = [];
        announce('أُزيلت الواجهات المحددة من المهمة.');
      }
      projectId = pendingProject;
      pendingProject = null;
      itemErrors = {};
      setPendingUi();
      renderSelected();
      renderCatalog();
      selHeading.focus();
      poke();
    }
    function onProjectChange() {
      var next = cfg.projectSelect.value;
      if (!next || next === projectId) { pendingProject = null; setPendingUi(); return; }
      if (!entries.length) { projectId = next; pendingProject = null; setPendingUi(); renderCatalog(); return; }
      pendingProject = next;
      var from = projectById(projectId), to = projectById(next);
      decision.replaceChildren(icon('alert'), h('div', { class: 'callout__body' },
        h('p', null, h('strong', null, 'غيّرت المشروع، والواجهات المحددة تتبع المشروع السابق.')),
        h('p', null, 'في المهمة ' + count(entries.length, 'endpoint') + ' من «' + (from ? from.name : '') + '». لن يُحذف شيء قبل أن تختار:'),
        h('div', { class: 'callout__actions' },
          h('button', { type: 'button', class: 'btn btn--sm btn--secondary', onclick: function () { resolve('keep'); } }, 'إبقاؤها مع المهمة في «' + (to ? to.name : '') + '»'),
          h('button', { type: 'button', class: 'btn btn--sm btn--secondary', onclick: function () { resolve('drop'); } }, icon('trash', 'icon--sm'), 'إزالتها من المهمة'),
          h('button', { type: 'button', class: 'btn btn--sm btn--secondary', onclick: function () { resolve('revert'); } }, 'التراجع عن تغيير المشروع')),
        h('p', { class: 'field__hint' }, 'عند الإبقاء تبقى الطرق والمسارات والملاحظات كما هي، ويُلغى فقط ربطها بحجوزات المشروع السابق. لا يُحجز أو يُحرَّر أي مسار.')));
      setPendingUi();
      poke();
    }
    if (cfg.projectSelect) cfg.projectSelect.addEventListener('change', onProjectChange);

    var el = h('section', { class: 'ep-editor', 'data-field': 'endpoints', 'aria-labelledby': p + '-title' },
      h('h3', { class: 'ep-title', id: p + '-title' }, icon('server'), legendText, h('span', { class: 'field__opt' }, '(اختياري)')),
      h('p', { class: 'field__hint' }, 'للمهمة التي تمثل ميزة كاملة: اربط كل واجهة تحتاجها مع ملاحظة عن العمل المطلوب. الربط لا يحجز المسار؛ الحجز إجراء منفصل من صفحة واجهات API.'),
      h('p', { class: 'field__error', id: p + '-error' }),
      decision,
      h('div', { class: 'ep-section' }, selHeading, selEmpty, selList),
      picker,
      manual,
      live);

    renderSelected();
    renderCatalog();

    return {
      el: el,
      value: function () { return entries.map(function (e) { return { method: e.method, path: e.path, note: e.note, reservationId: e.reservationId }; }); },
      pending: function () { return !!pendingProject; },
      markItems: function (items) {
        var next = {};
        (items || []).forEach(function (it) { next[it.index] = it.message; });
        if (JSON.stringify(next) === JSON.stringify(itemErrors)) return;
        itemErrors = next;
        renderSelected();
      }
    };
  }

  /** All API entries of a task, with current reservation holders (read-only view). */
  function openTaskApis(taskId) {
    var t = taskById(taskId);
    if (!t) return;
    var project = projectById(t.projectId);
    var canReserve = project && project.status !== 'archived' && (!shared || Store.canWrite());
    openDialog({
      title: 'واجهات API — ' + t.title,
      description: (project ? 'المشروع: ' + project.name + ' · ' : '') + count(t.endpoints.length, 'endpoint') + '. الربط بالمهمة لا يعني حجز المسار.',
      size: 'lg',
      dismissOnBackdrop: true,
      initialFocus: '[data-role=cancel]',
      build: function (close) {
        var body = h('div', { class: 'dialog__body' },
          t.endpoints.length ? h('ol', { class: 'ep-list ep-list--read' }, t.endpoints.map(function (ep) {
            var source = ep.reservationId ? C.byId(Store.state.reservations, ep.reservationId) : null;
            var active = C.activeReservationsFor(Store.state, t.projectId, ep);
            return h('li', { class: 'ep-item' },
              h('div', { class: 'ep-endpoint' }, methodBadge(ep.method), epPath(ep.path)),
              ep.note ? h('p', { class: 'ep-item__note' }, ep.note) : h('p', { class: 'ep-item__note muted' }, 'بدون ملاحظة.'),
              h('div', { class: 'ep-item__meta' },
                reservationNote(t.projectId, ep),
                source && source.status === 'released' ? h('span', null, icon('info', 'icon--sm'), 'الحجز الذي أُخذت منه محرَّر الآن؛ تفاصيل الواجهة محفوظة في المهمة.') : null),
              !active.length && canReserve ? h('div', null, h('button', {
                type: 'button', class: 'btn btn--sm btn--secondary',
                'aria-label': 'حجز ' + ep.method + ' ' + ep.path,
                onclick: function () {
                  close(false);
                  setTimeout(function () { openReservationDialog({ projectId: t.projectId, method: ep.method, path: ep.path }); }, reducedMotion.matches ? 0 : 260);
                }
              }, icon('lock', 'icon--sm'), 'حجز هذا المسار…')) : null);
          })) : emptyState({ icon: 'server', title: 'لا توجد واجهات مرتبطة', text: 'أضف واجهات من نافذة تعديل المهمة.' }));
        var foot = h('div', { class: 'dialog__foot' },
          allowed('canEditTask', t) ? h('button', {
            type: 'button', class: 'btn btn--primary',
            onclick: function () { close(false); setTimeout(function () { openTaskDialog(t.id); }, reducedMotion.matches ? 0 : 260); }
          }, icon('pencil'), 'تعديل المهمة') : null,
          h('button', { type: 'button', class: 'btn btn--secondary', 'data-role': 'cancel', onclick: function () { close(false); } }, 'إغلاق'));
        return h('div', { class: 'dialog__content' }, body, foot);
      }
    });
  }

  /** Compact summary on a task card: count, the first few endpoints, and access to all. */
  function taskApisSummary(t) {
    var eps = t.endpoints || [];
    if (!eps.length) return null;
    var SHOWN = 3;
    return h('div', { class: 'task__apis' },
      // The number follows Arabic text and is isolated, so "API" and ":" cannot reorder it.
      h('span', { class: 'task__apis-label' }, icon('server', 'icon--sm'), h('span', null, 'واجهات API المرتبطة: ', h('bdi', { text: String(eps.length) }))),
      h('ul', { class: 'task__apis-list' }, eps.slice(0, SHOWN).map(function (ep) {
        return h('li', { class: 'task__api', title: ep.method + ' ' + ep.path + (ep.note ? ' — ' + ep.note : '') },
          methodBadge(ep.method), h('bdi', { class: 'task__api-path', dir: 'ltr', text: ep.path }));
      })),
      h('button', {
        type: 'button', class: 'btn btn--sm btn--soft task__apis-more', 'data-focus-key': 'task-apis-' + t.id,
        'aria-label': 'عرض واجهات المهمة: ' + t.title + ' (' + count(eps.length, 'endpoint') + ')',
        onclick: function () { openTaskApis(t.id); }
      }, eps.length > SHOWN ? 'عرض الكل (+' + (eps.length - SHOWN) + ')' : 'التفاصيل'));
  }

  function openTaskDialog(taskId) {
    var s = Store.state;
    var existing = taskId ? taskById(taskId) : null;
    if (!existing && !s.projects.some(function (p) { return p.status !== 'archived'; })) {
      toast('أضف مشروعاً نشطاً أولاً، ثم أنشئ المهام داخله.', 'info');
      location.hash = '#/projects';
      return;
    }
    var today = C.toISODate(new Date());
    var defaults = existing || {
      title: '', description: '', blocker: '', status: 'todo',
      projectId: (ui.taskFilters.project && (projectById(ui.taskFilters.project) || {}).status !== 'archived' && ui.taskFilters.project) ||
        (s.projects.filter(function (p) { return p.status === 'active'; })[0] || s.projects.filter(function (p) { return p.status !== 'archived'; })[0]).id,
      assigneeId: ui.taskFilters.assignee || '',
      due: C.addDays(today, 3)
    };

    var dialogOpen = true;
    openDialog({
      title: existing ? 'تعديل المهمة' : 'مهمة جديدة',
      description: existing ? null : 'حدّد المشروع والمسؤول وتاريخ الإنجاز المتوقع والوقت المقدر للعمل. التوفر لا يتغير تلقائياً عند إسناد مهمة.',
      size: 'lg',
      onClose: function () { dialogOpen = false; },
      build: function (close) {
        var statusCtrl = select(Object.keys(C.TASK_STATUS).map(function (k) { return { value: k, label: C.TASK_STATUS[k].label }; }), defaults.status);
        var blockerField = field({
          name: 'blocker', label: 'وصف العائق', full: true, hidden: defaults.status !== 'blocked',
          hint: 'مطلوب عندما تكون المهمة متعثرة. يُمسح تلقائياً عند تغيير الحالة.',
          control: textarea({ value: defaults.blocker, maxlength: C.LIMITS.blocker[1] + 20 })
        });
        statusCtrl.addEventListener('change', function () {
          blockerField.hidden = statusCtrl.value !== 'blocked';
          if (!blockerField.hidden) $('textarea', blockerField).focus();
        });
        var dueCtrl = input({ type: 'date', value: defaults.due, min: existing && existing.due < today ? null : today, max: C.addDays(today, 730) });

        // Estimated effort, typed in hours. An older task without an estimate
        // keeps it empty (optional) until someone supplies one.
        var hasEstimate = existing && C.isValidEstimateMinutes(existing.estimateMinutes);
        var estimateOptional = !!existing && !hasEstimate;
        var estimateCtrl = input({
          value: hasEstimate ? C.estimateToHours(existing.estimateMinutes) : '',
          inputmode: 'decimal', class: 'input input--num', maxlength: 12, placeholder: 'مثال: 1.5'
        });
        var estimatePreview = h('p', { class: 'estimate-preview', 'aria-live': 'polite' });
        function updateEstimatePreview() {
          var parsed = C.parseEstimateHours(estimateCtrl.value);
          estimatePreview.replaceChildren();
          if (parsed.minutes) estimatePreview.append(icon('timer'), 'أي ' + C.formatEstimate(parsed.minutes));
        }
        estimateCtrl.addEventListener('input', updateEstimatePreview);
        updateEstimatePreview();
        var estimateField = field({
          name: 'estimate', label: 'الوقت المقدر (بالساعات)', optional: estimateOptional,
          hint: estimateOptional
            ? 'لم يُحدَّد لهذه المهمة بعد. أضفه الآن أو اتركه فارغاً. أرباع الساعة مسموحة: 0.25 = 15 دقيقة.'
            : 'تقدير لحجم العمل، منفصل عن تاريخ الإنجاز. أرباع الساعة مسموحة: 0.25 = 15 دقيقة، 1.5 = ساعة ونصف.',
          control: estimateCtrl
        });
        estimateField.insertBefore(estimatePreview, $('.field__hint', estimateField));
        var projectCtrl = select(projectOptions('اختر المشروع', false, existing ? existing.projectId : null), defaults.projectId);
        var apis = endpointEditor({
          entries: existing ? existing.endpoints : [],
          projectId: defaults.projectId,
          taskId: existing ? existing.id : null,
          projectSelect: projectCtrl
        });
        var form = formShell(function (body) {
          body.append(h('div', { class: 'form' },
            requiredNote(),
            field({ name: 'title', label: 'عنوان المهمة', control: input({ value: defaults.title, maxlength: C.LIMITS.taskTitle[1] + 10, placeholder: 'مثال: شاشة تفاصيل الطلب' }) }),
            field({ name: 'description', label: 'الوصف', optional: true, control: textarea({ value: defaults.description, maxlength: C.LIMITS.taskDescription[1] + 20 }) }),
            h('div', { class: 'form__grid' },
              field({ name: 'projectId', label: 'المشروع', control: projectCtrl }),
              field({ name: 'assigneeId', label: 'المسؤول', control: select(devOptions('اختر عضو الفريق'), defaults.assigneeId) }),
              field({ name: 'due', label: 'تاريخ الإنجاز المتوقع', control: dueCtrl }),
              estimateField,
              field({ name: 'status', label: 'الحالة', control: statusCtrl }),
              blockerField
            ),
            apis.el
          ));
        }, existing ? 'حفظ التغييرات' : 'إضافة المهمة', existing ? null : 'plus');
        $('[data-role=cancel]', form).addEventListener('click', function () { close(false); });

        // Shared mode: the dialog stays open until the server has stored the
        // task and its API entries together. If it refuses, nothing is kept on
        // the server and everything typed here stays on screen.
        var busy = false;
        var submitBtn = $('[data-role=submit]', form);
        var submitLabel = submitBtn.textContent;
        function setBusy(on) {
          busy = on;
          submitBtn.disabled = on;
          submitBtn.setAttribute('aria-busy', on ? 'true' : 'false');
          submitBtn.lastChild.textContent = on ? 'جارٍ الحفظ…' : submitLabel;
        }
        function done(value) {
          ui.flash = 'task-' + (existing ? existing.id : value.id);
          render();
          close(true);
          var dev = devById(value.assigneeId);
          var n = (value.endpoints || []).length;
          toast(existing ? 'تم حفظ تغييرات المهمة.' : 'تمت إضافة «' + value.title + '» وإسنادها إلى ' + (dev ? dev.name : '') + (n ? ' مع ' + count(n, 'endpoint') : '') + '.');
          if (shared) Store.refresh();
        }

        wireForm(form, {
          isBusy: function () { return busy; },
          validate: function (v) {
            var given = apis.value();
            if (given !== undefined) v.endpoints = given;
            var r = C.validateTask(v, Store.state, { now: new Date(), existing: existing });
            apis.markItems(given !== undefined ? C.validateTaskEndpoints(given, Store.state, r.value.projectId).items : []);
            if (apis.pending()) {
              r.errors.endpoints = 'غيّرت المشروع: اختر ما يحدث للواجهات المحددة (إبقاؤها، أو إزالتها، أو التراجع عن تغيير المشروع).';
              r.ok = false;
            }
            return r;
          },
          onValid: function (value) {
            var nowIso = new Date().toISOString();
            var newId = existing ? existing.id : C.uid('tsk');
            var res = Store.commit(function (st) {
              if (existing) {
                var t = C.byId(st.tasks, existing.id);
                var changed = ['title', 'description', 'projectId', 'assigneeId', 'due', 'status', 'blocker', 'estimateMinutes', 'endpoints'].some(function (k) {
                  return JSON.stringify(t[k] === undefined ? null : t[k]) !== JSON.stringify(value[k] === undefined ? null : value[k]);
                });
                Object.assign(t, value);
                if (changed) t.updatedAt = nowIso;
              } else {
                st.tasks.push(Object.assign({ id: newId, createdAt: nowIso, updatedAt: nowIso }, value));
              }
            }, {
              onFail: function (err, message) {
                if (!dialogOpen) { notifyError(message); return; }
                setBusy(false);
                var extra = err && err.kind === 'conflict' ? ' ما كتبته باقٍ هنا: انسخ ما تحتاجه ثم أغلق النافذة لعرض أحدث نسخة.' : ' ما كتبته باقٍ هنا ولم يُحفظ أي جزء منه.';
                renderErrorSummary(form, { _form: message + extra }, true);
              }
            });
            if (!res.ok) return res;
            var saved = Object.assign({ id: newId }, value);
            if (shared && Store.pending) {
              setBusy(true);
              Store.pending.then(function (stored) { if (stored && dialogOpen) { setBusy(false); done(saved); } });
              return res;
            }
            done(saved);
            return res;
          }
        });
        return form;
      }
    });
  }

  function deleteTask(taskId) {
    var t = taskById(taskId);
    if (!t) return;
    confirmDialog({
      title: 'حذف المهمة؟', message: '«' + t.title + '» ستُحذف من البيانات المحفوظة ' + SCOPE + '، ولا يمكن التراجع.',
      confirmLabel: 'حذف المهمة', confirmIcon: 'trash', danger: true
    }).then(function (ok) {
      if (!ok) return;
      save(function (st) { st.tasks = st.tasks.filter(function (x) { return x.id !== taskId; }); }, 'تم حذف المهمة «' + t.title + '».');
      focusPageTitle();
    });
  }

  /* ================================================================== */
  /* View: Team                                                          */
  /* ================================================================== */

  function renderTeam() {
    var root = h('div');
    root.append(sectionHead('أعضاء الفريق', 'مطورو Flutter في الفريق. غيّر حالة التوفر يدوياً من كل بطاقة.'));
    root.append(h('div', { class: 'callout', style: { 'margin-bottom': '20px' } }, icon('info'),
      h('div', { class: 'callout__body' },
        h('p', null, h('strong', null, 'التوفر يحدده كل عضو بنفسه. '), 'لا يتغير تلقائياً، ولا يعني مهمة معينة، ولا يقيس ساعات العمل أو النشاط.'),
        h('p', null, shared ? 'الصور الشخصية اختيارية، وتُرفع إلى خادم التطوير ويراها أعضاء الفريق.' : 'الصور الشخصية اختيارية وتُحفظ في هذا المتصفح فقط خلال هذه المرحلة، ولا تُرفع إلى أي خادم.')
      )));
    root.append(h('div', { class: 'grid grid--cards' + stagger() }, Store.state.developers.map(memberCard)));
    return root;
  }

  function memberCard(dev) {
    var open = Store.state.tasks.filter(function (t) { return t.assigneeId === dev.id && t.status !== 'done'; });
    var blocked = open.filter(function (t) { return t.status === 'blocked'; }).length;
    var availId = 'avail-' + dev.id;
    var availSel = select(Object.keys(C.AVAILABILITY).map(function (k) { return { value: k, label: C.AVAILABILITY[k].label }; }), dev.availability, {
      id: availId, 'data-focus-key': 'avail-' + dev.id, 'aria-describedby': availId + '-updated', disabled: !allowed('isMe', dev.id),
      onchange: function (e) {
        var value = e.target.value;
        ui.flash = 'dev-' + dev.id;
        save(function (st) {
          var d = C.byId(st.developers, dev.id);
          d.availability = value;
          d.availabilityUpdatedAt = new Date().toISOString();
        }, 'تم تحديث توفر ' + dev.name + ' إلى «' + C.AVAILABILITY[value].label + '».');
      }
    });
    return h('article', { class: 'card member', 'aria-labelledby': 'mn-' + dev.id, 'data-flash': 'dev-' + dev.id },
      h('div', { class: 'member__top' },
        avatar(dev, 'xl', true),
        h('div', null,
          h('h3', { class: 'member__name', id: 'mn-' + dev.id }, dev.name),
          h('p', { class: 'member__role', text: dev.role })
        ),
        h('div', { class: 'member__stats' },
          dev.isLead ? h('span', { class: 'badge badge--violet' }, icon('star'), 'قائد الفريق') : null,
          h('span', { class: 'badge badge--outline', text: open.length ? 'المهام المفتوحة: ' + open.length : 'لا مهام مفتوحة' }),
          blocked ? h('span', { class: 'badge badge--danger' }, icon('octagon-alert'), 'المتعثرة: ' + blocked) : null
        )
      ),
      h('div', { class: 'member__section field' },
        h('label', { class: 'field__label', for: availId }, 'حالة التوفر'),
        availSel,
        h('span', { class: 'member__updated', id: availId + '-updated' },
          h('span', { text: C.AVAILABILITY[dev.availability].hint + '.' }), h('br'),
          'آخر تحديث للحالة: ', timeEl(dev.availabilityUpdatedAt))
      ),
      h('div', { class: 'member__links' },
        dev.telegram
          ? h('a', {
            class: 'tg-link', href: C.telegramUrl(dev.telegram), target: '_blank', rel: 'noopener noreferrer',
            'aria-label': 'مراسلة ' + dev.name + ' على تيليجرام (@' + dev.telegram + ') — يفتح في نافذة جديدة'
          }, icon('send'), h('span', { class: 'ltr', text: '@' + dev.telegram }))
          : h('span', { class: 'xsmall muted', text: 'لم يُضف حساب تيليجرام' })
      ),
      h('div', { class: 'member__foot' },
        allowed('isMe', dev.id) ? h('button', { type: 'button', class: 'btn btn--secondary', 'data-focus-key': 'edit-profile-' + dev.id, onclick: function () { openProfileDialog(dev.id); } }, icon('pencil'), 'تعديل الملف') : null,
        h('a', { class: 'btn btn--soft', href: '#/tasks?assignee=' + encodeURIComponent(dev.id) }, icon('tasks'), 'المهام')
      )
    );
  }

  var PHOTO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
  var PHOTO_MAX_BYTES = 2 * 1024 * 1024;
  var PHOTO_SIZE = 192;

  /** Validates, decodes, centre-crops and downsizes an image to a small data URL. */
  function processPhoto(file) {
    if (PHOTO_TYPES.indexOf(file.type) === -1) return Promise.reject(new Error('اختر صورة بصيغة PNG أو JPEG أو WebP.'));
    if (file.size === 0) return Promise.reject(new Error('الملف فارغ.'));
    if (file.size > PHOTO_MAX_BYTES) return Promise.reject(new Error('حجم الصورة أكبر من 2 ميجابايت. اختر صورة أصغر.'));
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.src = url;
    var decoded = typeof img.decode === 'function'
      ? img.decode()
      : new Promise(function (res, rej) { img.onload = res; img.onerror = rej; });
    return decoded.then(function () {
      if (!img.naturalWidth || !img.naturalHeight) throw new Error('bad image');
      var side = Math.min(img.naturalWidth, img.naturalHeight);
      var canvas = document.createElement('canvas');
      canvas.width = PHOTO_SIZE; canvas.height = PHOTO_SIZE;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
      ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
      var data = canvas.toDataURL('image/webp', 0.85);
      if (data.indexOf('data:image/webp') !== 0) data = canvas.toDataURL('image/jpeg', 0.85);
      if (data.length > C.LIMITS.photoDataUrl) data = canvas.toDataURL('image/jpeg', 0.7);
      if (data.length > C.LIMITS.photoDataUrl) throw new Error('too big');
      return data;
    }, function () {
      throw new Error('تعذّرت قراءة الصورة. تأكد أن الملف صورة سليمة.');
    }).then(function (data) {
      URL.revokeObjectURL(url);
      return data;
    }, function (err) {
      URL.revokeObjectURL(url);
      throw err.message === 'bad image' || err.message === 'too big' ? new Error('تعذّرت معالجة الصورة. جرّب صورة أخرى.') : err;
    });
  }

  function openProfileDialog(devId) {
    var dev = devById(devId);
    if (!dev) return;
    var pendingPhoto = dev.photo;
    var busy = false;

    openDialog({
      title: 'تعديل ملف ' + dev.name,
      description: 'التغييرات تُحفظ ' + SCOPE + '.',
      build: function (close) {
        var previewHost = h('div');
        var fileId = 'photo-' + dev.id;
        var fileInput = h('input', { type: 'file', id: fileId, class: 'file-input', accept: PHOTO_TYPES.join(','), 'aria-describedby': fileId + '-hint ' + fileId + '-error' });
        var photoHint = h('p', { class: 'field__hint', id: fileId + '-hint' }, 'PNG أو JPEG أو WebP بحجم 2 ميجابايت كحد أقصى. تُقص الصورة وتُصغّر ثم تُحفظ ' + SCOPE + '.');
        var photoError = h('p', { class: 'field__error', id: fileId + '-error', role: 'alert' });
        var removeBtn = h('button', { type: 'button', class: 'btn btn--danger-soft btn--sm' }, icon('trash', 'icon--sm'), 'إزالة الصورة');
        var submitBtn;

        function drawPreview() {
          previewHost.replaceChildren(avatar({ id: dev.id, name: dev.name, photo: pendingPhoto, availability: dev.availability }, 'lg'));
          removeBtn.hidden = !pendingPhoto;
        }
        function setBusy(on) {
          busy = on;
          if (submitBtn) submitBtn.disabled = on;
          photoHint.replaceChildren(on
            ? h('span', { class: 'row' }, h('span', { class: 'spinner spinner--sm', 'aria-hidden': 'true' }), 'جارٍ تجهيز الصورة…')
            : 'PNG أو JPEG أو WebP بحجم 2 ميجابايت كحد أقصى. تُقص الصورة وتُصغّر ثم تُحفظ ' + SCOPE + '.');
        }
        fileInput.addEventListener('change', function () {
          var file = fileInput.files && fileInput.files[0];
          photoError.replaceChildren();
          if (!file) return;
          setBusy(true);
          processPhoto(file).then(function (data) {
            pendingPhoto = data;
            drawPreview();
          }, function (err) {
            photoError.replaceChildren(icon('alert'), h('span', { text: err.message }));
          }).then(function () {
            setBusy(false);
            fileInput.value = '';
          });
        });
        removeBtn.addEventListener('click', function () {
          pendingPhoto = '';
          drawPreview();
          photoError.replaceChildren();
          fileInput.focus();
        });
        drawPreview();

        var form = formShell(function (body) {
          body.append(h('div', { class: 'form' },
            h('div', { class: 'field' },
              h('span', { class: 'field__label' }, 'الصورة الشخصية', h('span', { class: 'field__opt' }, '(اختياري)')),
              h('div', { class: 'photo-field' },
                previewHost,
                h('div', { class: 'photo-field__actions' },
                  fileInput,
                  h('label', { class: 'btn btn--secondary btn--sm', for: fileId }, icon('camera', 'icon--sm'), 'اختيار صورة'),
                  removeBtn
                )
              ),
              photoHint,
              photoError
            ),
            requiredNote(),
            field({ name: 'name', label: 'الاسم المعروض', control: input({ value: dev.name, maxlength: C.LIMITS.devName[1] + 10, autocomplete: 'off' }) }),
            field({ name: 'role', label: 'الدور', control: input({ value: dev.role, maxlength: C.LIMITS.devRole[1] + 10 }) }),
            field({
              name: 'telegram', label: 'اسم المستخدم في تيليجرام', optional: true,
              hint: ['مثال: ', h('bdi', { class: 'ltr', dir: 'ltr', text: '@username' }), '. يظهر كرابط لأعضاء الفريق.'],
              control: input({ value: dev.telegram ? '@' + dev.telegram : '', class: 'input input--ltr', placeholder: '@username', dir: 'ltr', spellcheck: 'false', autocapitalize: 'off' })
            })
          ));
        }, 'حفظ الملف');
        submitBtn = $('[data-role=submit]', form);
        $('[data-role=cancel]', form).addEventListener('click', function () { close(false); });
        wireForm(form, {
          isBusy: function () { return busy; },
          validate: function (v) { return C.validateProfile(v); },
          onValid: function (value) {
            var res = Store.commit(function (st) {
              var d = C.byId(st.developers, dev.id);
              d.name = value.name; d.role = value.role; d.telegram = value.telegram; d.photo = pendingPhoto;
            });
            if (!res.ok) return res;
            ui.flash = 'dev-' + dev.id;
            render();
            close(true);
            toast('تم حفظ ملف ' + value.name + '.');
            return res;
          }
        });
        return form;
      }
    });
  }

  /* ================================================================== */
  /* View: Endpoint coordination                                         */
  /* ================================================================== */

  function renderEndpoints() {
    var s = Store.state;
    var root = h('div');
    root.append(sectionHead('حجوزات مسارات الـ API', 'احجز المسار قبل البدء بالعمل عليه حتى يعرف الفريق من يعمل على ماذا.',
      s.projects.length ? primaryButton('حجز جديد', 'plus', function () { openReservationDialog(); }, 'res-new') : null));

    root.append(h('div', { class: 'callout', style: { 'margin-bottom': '20px' } }, icon('info'),
      h('div', { class: 'callout__body' },
        h('p', null, h('strong', null, 'كيف يعمل الحجز هنا؟ '),
          'لا يمكن تكرار الحجز نفسه (المشروع + الطريقة + المسار + نطاق العمل) ' + SCOPE + '. يمكن لأكثر من عضو العمل على المسار نفسه بنطاقات عمل مختلفة، وسيظهر تنبيه للتنسيق.'),
        h('p', null, shared ? 'يتحقق الخادم من ذلك لكل الأشخاص والأجهزة.' : 'هذا التحقق محلي فقط. منع التعارض فعلياً بين الأشخاص والأجهزة يتطلب عملية ذرّية على الخادم مع قيد فريد في قاعدة البيانات.')
      )));

    if (!s.projects.length) {
      root.append(h('div', { class: 'card' }, emptyState({
        icon: 'folder', title: 'أضف مشروعاً أولاً', text: 'الحجوزات مرتبطة بمشروع. أنشئ مشروعاً ثم احجز مساراته.',
        action: primaryButton('مشروع جديد', 'plus', function () { openProjectDialog(); }, 'res-empty-project')
      })));
      return root;
    }

    var base = s.reservations.filter(function (r) { return !ui.resFilters.project || r.projectId === ui.resFilters.project; });
    var counts = { active: 0, released: 0, all: base.length };
    base.forEach(function (r) { counts[r.status]++; });

    var projectSel = select(projectOptions('كل المشاريع', true), ui.resFilters.project, { id: 'res-project', 'data-focus-key': 'res-filter-project' });
    projectSel.addEventListener('change', function () { ui.resFilters.project = projectSel.value; render(); });

    root.append(h('div', { class: 'row', style: { 'align-items': 'flex-end', 'justify-content': 'space-between', 'margin-bottom': '4px' } },
      segmented('تصفية الحجوزات حسب الحالة', [['active', 'النشطة'], ['released', 'المحرَّرة'], ['all', 'الكل']], counts, ui.resFilters.status,
        function (v) { ui.resFilters.status = v; render(); }, 'rs'),
      h('div', { class: 'field', style: { 'min-width': '200px', 'margin-bottom': '16px' } },
        h('label', { class: 'field__label', for: 'res-project' }, 'المشروع'), projectSel)
    ));

    var list = base.filter(function (r) { return ui.resFilters.status === 'all' || r.status === ui.resFilters.status; })
      .sort(function (a, b) {
        if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      });

    if (!s.reservations.length) {
      root.append(h('div', { class: 'card' }, emptyState({
        icon: 'server', title: 'لا توجد حجوزات بعد', text: 'قبل البدء بالعمل على مسار API، احجزه هنا ليعرف الفريق.',
        action: primaryButton('حجز جديد', 'plus', function () { openReservationDialog(); }, 'res-empty-new')
      })));
    } else if (!list.length) {
      root.append(h('div', { class: 'card' }, emptyState({
        icon: 'server', title: ui.resFilters.status === 'active' ? 'لا توجد حجوزات نشطة' : 'لا توجد حجوزات بهذه الحالة',
        text: ui.resFilters.status === 'active' ? 'كل المسارات متاحة حالياً.' : null,
        action: ui.resFilters.status !== 'all' ? h('button', { type: 'button', class: 'btn btn--secondary', onclick: function () { ui.resFilters.status = 'all'; render(); focusPageTitle(); } }, 'عرض كل الحجوزات') : null
      })));
    } else {
      root.append(h('ul', { class: 'res-list' + stagger() }, list.map(reservationRow)));
    }
    return root;
  }

  function reservationRow(r) {
    var dev = devById(r.developerId);
    var project = projectById(r.projectId);
    var overlaps = r.status === 'active' ? C.findEndpointOverlaps(Store.state, r) : [];
    var overlapNames = [];
    overlaps.forEach(function (o) { var d = devById(o.developerId); if (d && overlapNames.indexOf(d.name) === -1) overlapNames.push(d.name); });
    var label = r.method + ' ' + r.path;
    return h('li', { class: 'card res' + (r.status === 'released' ? ' res--released' : ''), 'data-flash': 'res-' + r.id },
      h('div', { style: { 'min-width': '0' } },
        h('div', { class: 'res__endpoint' },
          h('span', { class: 'method method--' + r.method, text: r.method }),
          h('span', { class: 'res__path' }, pathNodes(r.path)),
          r.status === 'active'
            ? h('span', { class: 'badge badge--primary' }, icon('lock'), 'نشط')
            : h('span', { class: 'badge' }, icon('unlock'), 'محرَّر'),
          overlaps.length ? h('span', { class: 'badge badge--violet', title: 'نطاقات أخرى نشطة على المسار نفسه' }, icon('git-merge'), 'يشاركه أيضاً: ' + overlapNames.join('، ')) : null
        ),
        h('p', { class: 'res__scope' }, h('span', { class: 'muted' }, 'نطاق العمل: '), r.scope),
        h('div', { class: 'res__meta' },
          h('span', { class: 'meta-item' }, dev ? avatar(dev, 'xs') : null, dev ? dev.name : '—'),
          h('span', { class: 'meta-item' }, icon('folder'), project ? project.name : '—'),
          h('span', { class: 'meta-item' }, icon('clock'), timeEl(r.createdAt, 'حُجز ')),
          r.status === 'released' && r.releasedAt ? h('span', { class: 'meta-item' }, icon('unlock'), timeEl(r.releasedAt, 'حُرّر ')) : null
        )
      ),
      h('div', { class: 'res__side' },
        r.status === 'active' && allowed('canRelease', r)
          ? h('button', {
            type: 'button', class: 'btn btn--secondary btn--sm', 'data-focus-key': 'release-' + r.id,
            'aria-label': 'تحرير حجز ' + label + ' — ' + r.scope,
            onclick: function () { releaseReservation(r.id); }
          }, icon('unlock', 'icon--sm'), 'تحرير الحجز')
          : null
      )
    );
  }

  function releaseReservation(resId) {
    var r = C.byId(Store.state.reservations, resId);
    if (!r) return;
    var dev = devById(r.developerId);
    confirmDialog({
      title: 'تحرير الحجز؟',
      message: [
        r.method + ' ' + r.path + ' — «' + r.scope + '» (' + (dev ? dev.name : '') + ').',
        'سيبقى الحجز في السجل كمحرَّر، ويمكن للفريق حجز النطاق نفسه من جديد.' + (shared ? '' : ' في النسخة التجريبية لا يوجد تسجيل دخول، لذا تأكد أن صاحب الحجز موافق.')
      ],
      confirmLabel: 'تحرير الحجز', confirmIcon: 'unlock'
    }).then(function (ok) {
      if (!ok) return;
      save(function (st) {
        var x = C.byId(st.reservations, resId);
        x.status = 'released';
        x.releasedAt = new Date().toISOString();
      }, 'تم تحرير حجز ' + r.method + ' ' + r.path + '.');
      focusPageTitle();
    });
  }

  /** `prefill` ({ projectId, method, path }) comes from a task's API entry; the scope is still typed by the user. */
  function openReservationDialog(prefill) {
    var s = Store.state;
    if (!s.projects.some(function (p) { return p.status !== 'archived'; })) {
      toast('أضف مشروعاً نشطاً أولاً، ثم احجز مساراته.', 'info');
      location.hash = '#/projects';
      return;
    }
    var defaultProject = (ui.resFilters.project && (projectById(ui.resFilters.project) || {}).status !== 'archived' && ui.resFilters.project) || '';
    if (prefill && (projectById(prefill.projectId) || {}).status !== 'archived') defaultProject = prefill.projectId;
    var initialMethod = prefill && C.HTTP_METHODS.indexOf(prefill.method) !== -1 ? prefill.method : 'GET';

    openDialog({
      title: 'حجز مسار API',
      initialFocus: prefill ? '[name=scope]' : null,
      description: 'أبلغ الفريق أنك ستعمل على هذا المسار. يمكن لعدة أعضاء العمل على المسار نفسه بنطاقات مختلفة.',
      build: function (close) {
        var hint = h('div', { class: 'endpoint-hint', 'aria-live': 'polite' });

        // HTTP method: a native <select> inside a wrapper tinted by the selected method.
        var methodSel = select(C.HTTP_METHODS.map(function (m) { return { value: m, label: m }; }), initialMethod, { dir: 'ltr' });
        var methodWrap = h('div', { class: 'method-select', 'data-method': initialMethod });
        var methodField = field({ name: 'method', label: 'طريقة HTTP', hint: 'لون الطريقة يطابق شارتها في قائمة الحجوزات.', control: methodSel });
        methodSel.replaceWith(methodWrap);
        methodWrap.append(methodSel);

        var pathInput = input({ class: 'input input--ltr', dir: 'ltr', value: prefill ? prefill.path : null, placeholder: '/api/v1/orders/{id}', spellcheck: 'false', autocapitalize: 'off', maxlength: C.LIMITS.path[1] + 10 });
        var pathField = field({ name: 'path', label: 'مسار الواجهة', hint: ['بدون النطاق أو معاملات الاستعلام، مثل ', h('bdi', { class: 'ltr', dir: 'ltr', text: '/api/v1/orders/{id}' }), '.'], control: pathInput });

        // Full-width preview so long paths stay readable even when the input scrolls.
        var previewMethod = h('span', { class: 'method method--GET', text: 'GET' });
        var previewPath = h('span', { class: 'endpoint-preview__path endpoint-preview__path--empty', text: 'اكتب المسار لعرض المعاينة' });
        var preview = h('div', { class: 'endpoint-preview' },
          h('span', { class: 'endpoint-preview__label', text: 'المسار المحجوز:' }),
          h('div', { class: 'endpoint-preview__value' }, previewMethod, previewPath));

        function setMethod(m, animate) {
          var known = C.HTTP_METHODS.indexOf(m) !== -1;
          methodWrap.setAttribute('data-method', known ? m : 'OTHER');
          previewMethod.className = 'method' + (known ? ' method--' + m : '');
          previewMethod.textContent = m;
          if (animate && !reducedMotion.matches) {
            methodWrap.classList.remove('is-changed');
            void methodWrap.offsetWidth;
            methodWrap.classList.add('is-changed');
          }
        }
        function setPreviewPath() {
          var p = C.cleanText(pathInput.value);
          if (p) previewPath.replaceChildren.apply(previewPath, pathNodes(p));
          else previewPath.textContent = 'اكتب المسار لعرض المعاينة';
          previewPath.classList.toggle('endpoint-preview__path--empty', !p);
        }
        methodSel.addEventListener('change', function () { setMethod(methodSel.value, true); });
        pathInput.addEventListener('input', setPreviewPath);
        setMethod(initialMethod, false);
        setPreviewPath();

        var form = formShell(function (body) {
          body.append(h('div', { class: 'form' },
            requiredNote(),
            h('div', { class: 'form__grid' },
              field({ name: 'projectId', label: 'المشروع', control: select(projectOptions('اختر المشروع', false), defaultProject) }),
              field({ name: 'developerId', label: 'العضو المسؤول', control: select(shared
                ? devOptions('اختر عضو الفريق').filter(function (o) { return Store.isMe(o.value); })
                : devOptions('اختر عضو الفريق'), shared ? Store.me.id : '') })
            ),
            h('div', { class: 'form__pair' }, methodField, pathField),
            preview,
            field({ name: 'scope', label: 'نطاق العمل', hint: 'ما الذي ستعمل عليه في هذا المسار؟ مثال: إضافة ترقيم الصفحات.', control: input({ maxlength: C.LIMITS.scope[1] + 10 }) }),
            hint
          ));
        }, 'تأكيد الحجز', 'lock');
        $('[data-role=cancel]', form).addEventListener('click', function () { close(false); });

        function updateHint(v) {
          hint.replaceChildren();
          if (!v.projectId || C.validatePathFormat(v.path)) return;
          var matches = Store.state.reservations.filter(function (r) {
            return r.status === 'active' && r.projectId === v.projectId && r.method === v.method && C.normalizePath(r.path) === C.normalizePath(v.path);
          });
          if (!matches.length) {
            hint.append(h('div', { class: 'callout callout--success' }, icon('circle-check'),
              h('div', { class: 'callout__body' }, h('p', null, 'لا يوجد عمل نشط آخر على هذا المسار في هذا المشروع.'))));
            return;
          }
          hint.append(h('div', { class: 'callout callout--warning' }, icon('alert'),
            h('div', { class: 'callout__body' },
              h('p', null, h('strong', null, 'يوجد عمل نشط على هذا المسار:')),
              h('ul', { style: { 'list-style': 'disc', 'padding-inline-start': '20px' } }, matches.map(function (r) {
                var d = devById(r.developerId);
                return h('li', { text: (d ? d.name : '—') + ' — «' + r.scope + '»' });
              })),
              h('p', null, 'يمكنك الحجز بنطاق عمل مختلف، لكن لا يمكن تكرار النطاق نفسه. نسّق مع الفريق قبل البدء.')
            )));
        }

        if (prefill) updateHint(formValues(form));
        wireForm(form, {
          validate: function (v) { return C.validateReservation(v, Store.state); },
          onInput: updateHint,
          onValid: function (value) {
            var overlaps = C.findEndpointOverlaps(Store.state, value);
            var newId = C.uid('res');
            var res = Store.commit(function (st) {
              st.reservations.push(Object.assign({ id: newId, status: 'active', createdAt: new Date().toISOString(), releasedAt: '' }, value));
            });
            if (!res.ok) return res;
            ui.flash = 'res-' + newId;
            if (ui.resFilters.status === 'released') ui.resFilters.status = 'active';
            render();
            close(true);
            var dev = devById(value.developerId);
            toast('تم حجز ' + value.method + ' ' + value.path + ' باسم ' + (dev ? dev.name : '') + '.');
            if (overlaps.length) {
              var names = overlaps.map(function (o) { var d = devById(o.developerId); return d ? d.name : ''; }).filter(Boolean);
              toast('تنبيه: يعمل ' + names.join('، ') + ' على المسار نفسه بنطاق مختلف. نسّقوا معاً لتجنب التعارض.', 'warning');
            }
            return res;
          }
        });
        return form;
      }
    });
  }

  /* ================================================================== */
  /* About & reset                                                       */
  /* ================================================================== */

  function openAboutDialog() {
    if (shared) {
      toast('مساحة مشتركة على خادم التطوير، للاختبار بحسابات مؤقتة فقط. ليست جاهزة للاستخدام الفعلي.', 'info');
      return;
    }
    openDialog({
      title: 'عن هذه النسخة التجريبية',
      dismissOnBackdrop: true,
      initialFocus: '[data-role=cancel]',
      build: function (close) {
        return h('div', null,
          h('div', { class: 'dialog__body prose' },
            h('p', null, 'هذه واجهة أولية لمساحة عمل فريق Flutter، لتجربة طريقة العرض والتفاعل قبل بناء الخادم.'),
            h('h3', null, 'أين تُحفظ البيانات؟'),
            h('p', null, Store.mode === 'local'
              ? 'في التخزين المحلي (localStorage) لهذا المتصفح على هذا الجهاز فقط. كل شخص يرى نسخته الخاصة.'
              : Store.memoryReason === 'unavailable'
                ? 'في ذاكرة الصفحة فقط، لأن التخزين المحلي غير متاح في هذا المتصفح. ستضيع التغييرات عند التحديث.'
                : 'في ذاكرة الصفحة فقط مؤقتاً، لأن البيانات المحفوظة في هذا المتصفح لا يمكن قراءتها بهذه النسخة، وقد تركناها دون تغيير. ستضيع التغييرات عند التحديث.'),
            h('h3', null, 'ما الذي لا توفره هذه النسخة؟'),
            h('ul', null,
              h('li', null, 'لا مشاركة للبيانات بين أعضاء الفريق أو بين الأجهزة.'),
              h('li', null, 'تسجيل الدخول تجربة منفصلة ولا يحمي هذه البيانات؛ أي شخص يستخدم هذا المتصفح يستطيع تعديلها كلها.'),
              h('li', null, 'لا حالة حضور لحظية؛ التوفر يُحدَّث يدوياً فقط.'),
              h('li', null, 'لا منع موثوق للتعارض على مسارات الـ API بين الأجهزة؛ ذلك يتطلب عملية ذرّية وقيداً فريداً على الخادم.')
            ),
            h('p', null, 'الأسماء والمشاريع والمهام الحالية بيانات نموذجية. يمكنك استعادتها في أي وقت من «استعادة البيانات التجريبية».')
          ),
          h('div', { class: 'dialog__foot' },
            h('button', { type: 'button', class: 'btn btn--primary', 'data-role': 'cancel', onclick: function () { close(false); } }, 'حسناً')
          )
        );
      }
    });
  }

  function resetDemo() {
    confirmDialog({
      title: 'استعادة البيانات التجريبية؟',
      message: 'ستُستبدل كل التغييرات في هذا المتصفح (المهام، المشاريع، الحجوزات، الصور، وحالات التوفر) بالبيانات النموذجية الأصلية.',
      confirmLabel: 'استعادة البيانات', confirmIcon: 'refresh', danger: true
    }).then(function (ok) {
      if (!ok) return;
      var res = Store.reset();
      if (!res.ok) { notifyError(res.message); return; }
      ui.taskFilters = { q: '', project: '', assignee: '', status: 'all' };
      ui.resFilters = { status: 'active', project: '' };
      ui.projectFilter = 'all';
      closeNav(false);
      render();
      toast('تمت استعادة البيانات التجريبية.' + (res.backupKey ? ' احتفظنا بنسخة من البيانات السابقة باسم ' + res.backupKey + '.' : ''));
      focusPageTitle();
    });
  }

  /* ================================================================== */
  /* Routing & rendering                                                 */
  /* ================================================================== */

  var ROUTES = {
    dashboard: { title: 'لوحة التحكم', render: renderDashboard },
    projects: { title: 'المشاريع', render: renderProjects },
    tasks: { title: 'المهام', render: renderTasks },
    team: { title: 'الفريق', render: renderTeam },
    endpoints: { title: 'تنسيق واجهات الـ API', render: renderEndpoints }
  };

  function parseHash() {
    var raw = (location.hash || '').replace(/^#\/?/, '');
    var parts = raw.split('?');
    var name = parts[0];
    return { name: Object.prototype.hasOwnProperty.call(ROUTES, name) ? name : null, params: new URLSearchParams(parts[1] || '') };
  }

  function applyRouteParams(route) {
    if (route.name !== 'tasks') return;
    var p = route.params;
    var project = p.get('project') || '';
    var assignee = p.get('assignee') || '';
    var status = p.get('status') || 'all';
    ui.taskFilters.project = projectById(project) ? project : '';
    ui.taskFilters.assignee = devById(assignee) ? assignee : '';
    ui.taskFilters.status = status === 'all' || C.TASK_STATUS[status] ? status : 'all';
    ui.taskFilters.q = '';
  }

  function render(opts) {
    opts = opts || {};
    var route = ROUTES[ui.route];
    var active = document.activeElement;
    var key = viewEl.contains(active) ? focusKeyOf(active) : null;

    ui.animate = !!opts.animate && !reducedMotion.matches;
    var content;
    try {
      content = route.render();
    } catch (err) {
      console.error(err);
      content = h('div', { class: 'card' }, emptyState({
        icon: 'alert', title: 'حدث خطأ أثناء عرض هذه الصفحة',
        text: 'قد تكون البيانات المحفوظة غير متوافقة. جرّب إعادة التحميل أو استعادة البيانات التجريبية.',
        action: h('div', { class: 'row', style: { 'justify-content': 'center' } },
          h('button', { type: 'button', class: 'btn btn--primary', onclick: function () { location.reload(); } }, icon('refresh'), 'إعادة التحميل'),
          h('button', { type: 'button', class: 'btn btn--secondary', onclick: resetDemo }, 'استعادة البيانات التجريبية'))
      }));
    }
    viewEl.replaceChildren(content);
    ui.animate = false;

    if (opts.animate && !reducedMotion.matches) {
      viewEl.classList.remove('view--enter');
      void viewEl.offsetWidth;
      viewEl.classList.add('view--enter');
    }

    document.getElementById('pageTitle').textContent = route.title;
    document.title = route.title + (shared ? ' — مساحة الفريق (خادم التطوير)' : ' — مساحة الفريق (تجريبية)');
    $all('.nav__link').forEach(function (a) {
      if (a.getAttribute('data-route') === ui.route) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    var stats = C.computeStats(Store.state, new Date());
    var badge = $('[data-nav-count="tasks"]');
    if (badge) {
      badge.hidden = stats.openTasks === 0;
      badge.replaceChildren(String(stats.openTasks), h('span', { class: 'sr-only' }, ' مهام مفتوحة'));
    }

    if (ui.flash) {
      var flashEl = viewEl.querySelector('[data-flash="' + cssEscape(ui.flash) + '"]');
      ui.flash = null;
      if (flashEl && !reducedMotion.matches) {
        flashEl.classList.add('is-flashing');
        flashEl.addEventListener('animationend', function () { flashEl.classList.remove('is-flashing'); }, { once: true });
      }
    }

    if (opts.focusTitle) {
      focusPageTitle();
    } else if (key) {
      var again = viewEl.querySelector('[data-focus-key="' + cssEscape(key) + '"]');
      if (again) again.focus({ preventScroll: true });
      else focusPageTitle();
    }
  }

  function onRouteChange(initial) {
    var route = parseHash();
    if (!route.name) {
      history.replaceState(null, '', '#/dashboard');
      route = parseHash();
    }
    var changed = ui.route !== route.name;
    ui.route = route.name;
    applyRouteParams(route);
    closeNav(false);
    render({ animate: true, focusTitle: !initial });
    if (!initial && changed) window.scrollTo({ top: 0, behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  }

  /* ================================================================== */
  /* Mobile navigation                                                   */
  /* ================================================================== */

  var sidebar = document.getElementById('sidebar');
  var shell = $('.shell');
  var backdrop = document.getElementById('backdrop');
  var menuOpen = document.getElementById('menuOpen');
  var menuClose = document.getElementById('menuClose');
  var mobileQuery = window.matchMedia('(max-width: 1024px)');

  function navIsOpen() { return sidebar.classList.contains('is-open'); }

  function openNav() {
    sidebar.classList.add('is-open');
    backdrop.hidden = false;
    menuOpen.setAttribute('aria-expanded', 'true');
    shell.inert = true;
    var current = $('.nav__link[aria-current="page"]', sidebar) || $('.nav__link', sidebar);
    requestAnimationFrame(function () { current.focus(); });
  }

  function closeNav(returnFocus) {
    if (!navIsOpen()) return;
    sidebar.classList.remove('is-open');
    backdrop.hidden = true;
    menuOpen.setAttribute('aria-expanded', 'false');
    shell.inert = false;
    if (returnFocus) menuOpen.focus();
  }

  menuOpen.addEventListener('click', openNav);
  menuClose.addEventListener('click', function () { closeNav(true); });
  backdrop.addEventListener('click', function () { closeNav(true); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && navIsOpen() && !document.querySelector('dialog[open]')) closeNav(true);
  });
  var onBreakpoint = function () { if (!mobileQuery.matches) closeNav(false); };
  if (mobileQuery.addEventListener) mobileQuery.addEventListener('change', onBreakpoint);
  else if (mobileQuery.addListener) mobileQuery.addListener(onBreakpoint);

  /* Clicking the current page's link still re-focuses its title (useful on mobile). */
  sidebar.addEventListener('click', function (e) {
    var link = e.target.closest('.nav__link, .brand');
    if (!link) return;
    if (link.getAttribute('href') === location.hash) {
      e.preventDefault();
      closeNav(false);
      focusPageTitle();
    }
  });

  /* ================================================================== */
  /* Global actions & boot                                               */
  /* ================================================================== */

  /* The skip link must not change the hash, which is used for routing. */
  $('.skip-link').addEventListener('click', function (e) {
    e.preventDefault();
    var main = document.getElementById('main');
    main.focus();
    main.scrollIntoView({ block: 'start' });
  });

  document.getElementById('aboutBtn').addEventListener('click', openAboutDialog);
  document.getElementById('resetBtn').addEventListener('click', resetDemo);
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-action]');
    if (!btn) return;
    if (btn.getAttribute('data-action') === 'about') openAboutDialog();
  });

  /* Another tab in the same browser changed the data: reload it. */
  window.addEventListener('storage', function (e) {
    if (e.key !== C.STORAGE_KEY || Store.mode !== 'local' || e.newValue === null) return;
    if (!Store.adopt(e.newValue)) return; // unreadable or newer: saving stays guarded
    if (!document.querySelector('dialog[open]')) render();
    toast('تم تحديث البيانات من تبويب آخر في هذا المتصفح.', 'info');
  });

  var todayEl = document.getElementById('todayLabel');
  var nowDate = new Date();
  todayEl.textContent = fmtLongDate.format(nowDate);
  todayEl.setAttribute('datetime', C.toISODate(nowDate));

  /** Labels the page as shared development data instead of the local demo. */
  function markShared() {
    $('.demo-chip').lastChild.textContent = ' خادم التطوير';
    $('.demo-chip').title = 'بيانات مشتركة على مشروع التطوير، للاختبار فقط';
    $('.demo-banner p').replaceChildren(
      h('strong', null, 'بيانات اختبار مشتركة: '),
      'تُحفظ على خادم التطوير ويراها كل من سجّل الدخول. استخدم حسابات مؤقتة وبيانات غير حساسة؛ التطبيق ليس جاهزاً للاستخدام الفعلي.');
    var refreshBtn = $('.demo-banner .link-btn');
    refreshBtn.removeAttribute('data-action');
    refreshBtn.textContent = 'تحديث';
    refreshBtn.addEventListener('click', function () { Store.refresh(); });
    $('.storage-note p').textContent = 'البيانات مشتركة ومحفوظة على خادم التطوير.';
    $('a[href="login.html"] span').textContent = 'الحساب وتسجيل الخروج';
    document.getElementById('resetBtn').hidden = true;
  }

  function start() {
    showStoreNotices();
    window.addEventListener('hashchange', function () {
      onRouteChange(false);
      if (shared) Store.refresh();
    });
    onRouteChange(true);
  }

  function startShared() {
    Store.load().then(function () {
      start();
      document.addEventListener('visibilitychange', function () { if (!document.hidden) Store.refresh(); });
    }, function (err) {
      if (err && err.kind === 'not_authenticated') {
        try { window.sessionStorage.removeItem(SESSION_KEY); } catch (e) { /* ignore */ }
        location.replace('login.html');
        return;
      }
      // Nothing was loaded: the banner must not claim shared data is shown.
      $('.demo-banner p').replaceChildren(h('strong', null, 'لا توجد بيانات معروضة: '), 'لم تُحمّل بيانات الفريق من الخادم.');
      $('.storage-note p').textContent = 'لم تُحمّل بيانات من الخادم.';
      // Do not fall back to the demo on its own: its data would look like the team's.
      if (err && err.kind === 'unavailable') {
        viewEl.replaceChildren(h('div', { class: 'card' }, emptyState({
          icon: 'info', title: 'مساحة العمل المشتركة غير مفعّلة على الخادم بعد',
          text: 'تحقّق الخادم من دخولك، لكن بيانات الفريق المشتركة لم تُنشر على خادم التطوير بعد، لذلك لا يُعرض هنا شيء على أنه مشترك. يمكنك فتح النسخة التجريبية المحلية: بياناتها نموذجية ومحفوظة في هذا المتصفح فقط، ولا يحميها تسجيل الدخول.',
          action: h('a', { class: 'btn btn--primary', href: 'index.html?local=1#/dashboard' }, 'فتح النسخة التجريبية المحلية')
        })));
        return;
      }
      viewEl.replaceChildren(h('div', { class: 'card' }, emptyState({
        icon: 'alert', title: 'تعذّر تحميل بيانات الفريق', text: window.TWShared.messageFor(err),
        action: h('button', { type: 'button', class: 'btn btn--primary', onclick: function () { location.reload(); } }, icon('refresh'), 'إعادة المحاولة')
      })));
    });
  }

  if (shared) {
    markShared();
    startShared();
  } else {
    Store.init();
    start();
  }
})();
