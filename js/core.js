/*
 * Team Workspace — core data logic (no DOM access).
 *
 * Loaded as a classic script in the browser (exposes window.TWCore) and as a
 * CommonJS module in Node for unit tests (tests/core.test.js).
 *
 * Everything here operates on plain JSON-compatible objects so it can later be
 * replaced by API calls without touching the rendering code.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.TWCore = api;
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var STORAGE_KEY = 'team-workspace-demo:v1';
  var SCHEMA_VERSION = 1;
  var DAY_MS = 24 * 60 * 60 * 1000;

  /* ------------------------------------------------------------------ */
  /* Vocabulary                                                          */
  /* ------------------------------------------------------------------ */

  var AVAILABILITY = {
    available: { label: 'متاح', hint: 'جاهز لاستلام عمل جديد', icon: 'circle-check' },
    focused: { label: 'قيد العمل', hint: 'منشغل بالعمل ويفضّل عدم المقاطعة', icon: 'zap' },
    away: { label: 'غير متواجد', hint: 'لا يمكن التواصل الآن', icon: 'moon' },
    leave: { label: 'في إجازة', hint: 'خارج العمل اليوم أو لفترة أطول', icon: 'calendar-x' }
  };

  var TASK_STATUS = {
    todo: { label: 'للتنفيذ', icon: 'circle' },
    in_progress: { label: 'قيد التنفيذ', icon: 'clock' },
    blocked: { label: 'متعثرة', icon: 'octagon-alert' },
    done: { label: 'مكتملة', icon: 'circle-check' }
  };

  var PROJECT_STATUS = {
    active: { label: 'نشط', icon: 'circle-check' },
    on_hold: { label: 'متوقف مؤقتاً', icon: 'pause' },
    archived: { label: 'مؤرشف', icon: 'archive' }
  };

  var HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

  var RESERVATION_STATUS = {
    active: { label: 'نشط', icon: 'lock' },
    released: { label: 'محرَّر', icon: 'unlock' }
  };

  var LIMITS = {
    taskTitle: [3, 120],
    taskDescription: [0, 1000],
    blocker: [5, 300],
    projectName: [2, 60],
    projectDescription: [0, 300],
    path: [2, 200],
    scope: [3, 120],
    // API entries linked to one task (see validateTaskEndpoints). The note is
    // one line describing the work needed on that endpoint for this task.
    endpointNote: [0, 300],
    taskEndpoints: 50,
    devName: [2, 40],
    devRole: [2, 60],
    photoDataUrl: 250000
  };

  /**
   * Estimated effort for a task. Entered in hours (quarter-hour steps) and
   * stored as whole minutes in `task.estimateMinutes`; null means "not set".
   * This is a planning estimate only: it is not tracked time and is never
   * converted into a completion date.
   */
  var ESTIMATE = {
    stepMinutes: 15,
    maxHours: 200,
    maxMinutes: 200 * 60
  };

  var QUOTES = [
    { text: 'الكلام سهل، أرني الكود.', author: 'لينوس تورفالدس' },
    { text: 'البساطة شرطٌ أساسي للموثوقية.', author: 'إدسخر دايكسترا' },
    { text: 'اجعله يعمل، ثم اجعله صحيحاً، ثم اجعله سريعاً.', author: 'كنت بيك' },
    { text: 'تُكتب البرامج ليقرأها الناس أولاً، وتنفّذها الآلات ثانياً.', author: 'هارولد أبلسون' },
    { text: 'أي أحمق يستطيع كتابة كود يفهمه الحاسوب، أما المبرمج الجيد فيكتب كوداً يفهمه البشر.', author: 'مارتن فاولر' },
    { text: 'من جدّ وجد، ومن زرع حصد.', author: 'مثل عربي' },
    { text: 'خطوة صغيرة كل يوم أفضل من قفزة كبيرة لا تتكرر.', author: 'من شعارات الفريق' }
  ];

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */

  function uid(prefix) {
    var rnd;
    if (typeof crypto !== 'undefined' && crypto && typeof crypto.randomUUID === 'function') {
      rnd = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    } else {
      rnd = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    }
    return (prefix || 'id') + '-' + rnd;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /** Local calendar date as YYYY-MM-DD. */
  function toISODate(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  function isValidISODate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    var parts = value.split('-').map(Number);
    var d = new Date(parts[0], parts[1] - 1, parts[2]);
    return d.getFullYear() === parts[0] && d.getMonth() === parts[1] - 1 && d.getDate() === parts[2];
  }

  function parseISODate(value) {
    var parts = value.split('-').map(Number);
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function addDays(isoDate, days) {
    var d = parseISODate(isoDate);
    d.setDate(d.getDate() + days);
    return toISODate(d);
  }

  /** Whole calendar days from `now` to the ISO date (negative = past). */
  function daysUntil(isoDate, now) {
    var today = parseISODate(toISODate(now));
    return Math.round((parseISODate(isoDate) - today) / DAY_MS);
  }

  function isValidTimestamp(value) {
    return typeof value === 'string' && value.length <= 40 && !isNaN(Date.parse(value));
  }

  /**
   * Normalises user text: strips control characters, trims, and (for single
   * line fields) collapses whitespace. Never used for HTML escaping — the UI
   * renders text via textContent only.
   */
  function cleanText(value, multiline) {
    if (value === null || value === undefined) return '';
    var s = String(value).normalize('NFC');
    if (multiline) {
      s = s.replace(/\r\n?/g, '\n')
        .replace(/[\u0000-\u0009\u000B-\u001F\u007F‎‏‪-‮⁦-⁩]/g, '')
        .replace(/\n{3,}/g, '\n\n');
    } else {
      s = s.replace(/[\u0000-\u001F\u007F‎‏‪-‮⁦-⁩]/g, ' ')
        .replace(/\s+/g, ' ');
    }
    return s.trim();
  }

  function lengthError(value, range, label) {
    var len = Array.from(value).length;
    if (range[0] > 0 && len === 0) return 'أدخل ' + label + '.';
    if (len < range[0]) return label + ' قصير جداً (' + range[0] + ' أحرف على الأقل).';
    if (len > range[1]) return label + ' طويل جداً (' + range[1] + ' حرفاً كحد أقصى).';
    return '';
  }

  function byId(list, id) {
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function hasKey(obj, key) { return Object.prototype.hasOwnProperty.call(obj, key); }

  function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }

  /* ------------------------------------------------------------------ */
  /* Estimated effort                                                    */
  /* ------------------------------------------------------------------ */

  /** Arabic-Indic / Persian digits → ASCII; Arabic decimal separator or comma → ".". */
  function toLatinNumber(s) {
    return String(s)
      .replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[۰-۹]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); })
      .replace(/[٫,،]/g, '.');
  }

  function isValidEstimateMinutes(v) {
    return typeof v === 'number' && Number.isInteger(v) && v >= ESTIMATE.stepMinutes &&
      v <= ESTIMATE.maxMinutes && v % ESTIMATE.stepMinutes === 0;
  }

  /**
   * Parses an estimate typed in hours ("1.5", "0.25", "١٫٥", 2).
   * @returns {{ minutes: number|null, empty: boolean, error: string }}
   */
  function parseEstimateHours(input) {
    var s = typeof input === 'number' ? String(input) : toLatinNumber(cleanText(input)).replace(/\s+/g, '');
    if (!s) return { minutes: null, empty: true, error: '' };
    var invalid = 'أدخل الوقت المقدر بالساعات كرقم، مثل 0.5 أو 1.5 أو 3.';
    if (/^-\d/.test(s)) return { minutes: null, empty: false, error: 'يجب أن يكون الوقت المقدر أكبر من صفر.' };
    if (s.length > 12 || !/^(\d+(\.\d*)?|\.\d+)$/.test(s)) return { minutes: null, empty: false, error: invalid };
    var hours = Number(s);
    if (!isFinite(hours)) return { minutes: null, empty: false, error: invalid };
    if (hours <= 0) return { minutes: null, empty: false, error: 'يجب أن يكون الوقت المقدر أكبر من صفر.' };
    if (hours > ESTIMATE.maxHours) {
      return { minutes: null, empty: false, error: 'الوقت المقدر لا يمكن أن يتجاوز ' + ESTIMATE.maxHours + ' ساعة. قسّم العمل الأكبر إلى مهام أصغر.' };
    }
    var minutes = hours * 60;
    var rounded = Math.round(minutes / ESTIMATE.stepMinutes) * ESTIMATE.stepMinutes;
    if (Math.abs(minutes - rounded) > 1e-6 || rounded === 0) {
      return { minutes: null, empty: false, error: 'استخدم أرباع الساعة: 0.25 (15 دقيقة)، 0.5، 0.75، 1، 1.5 وهكذا.' };
    }
    return { minutes: rounded, empty: false, error: '' };
  }

  /** Minutes → hours text for the form input ("1.5"); '' when not set. */
  function estimateToHours(minutes) {
    if (!isValidEstimateMinutes(minutes)) return '';
    return String(Math.round((minutes / 60) * 100) / 100);
  }

  function hoursPhrase(h) {
    if (h === 1) return 'ساعة';
    if (h === 2) return 'ساعتان';
    if (h >= 3 && h <= 10) return h + ' ساعات';
    return h + ' ساعة';
  }

  /** Readable Arabic duration, e.g. "ساعة و30 دقيقة", "3 ساعات". Null → "غير محدد". */
  function formatEstimate(minutes) {
    if (!isValidEstimateMinutes(minutes)) return 'غير محدد';
    var h = Math.floor(minutes / 60);
    var m = minutes % 60;
    if (!h) return m + ' دقيقة';
    if (!m) return hoursPhrase(h);
    return hoursPhrase(h) + ' و' + m + ' دقيقة';
  }

  /* ------------------------------------------------------------------ */
  /* Seed (demonstration) data                                           */
  /* ------------------------------------------------------------------ */

  function createSeed(now) {
    now = now || new Date();
    var today = toISODate(now);
    var iso = function (minutesAgo) { return new Date(now.getTime() - minutesAgo * 60000).toISOString(); };

    var developers = [
      { id: 'dev-mohammed', name: 'محمد شنعيف', role: 'تطوير Flutter', isLead: false, availability: 'focused', availabilityUpdatedAt: iso(25), telegram: '', photo: '' },
      { id: 'dev-hadel', name: 'هديل', role: 'تطوير Flutter', isLead: false, availability: 'available', availabilityUpdatedAt: iso(70), telegram: '', photo: '' },
      { id: 'dev-marwa', name: 'مروة', role: 'تطوير Flutter', isLead: false, availability: 'focused', availabilityUpdatedAt: iso(140), telegram: '', photo: '' },
      { id: 'dev-hamza', name: 'حمزة', role: 'تطوير Flutter', isLead: false, availability: 'away', availabilityUpdatedAt: iso(40), telegram: '', photo: '' }
    ];

    // Sample responsibility roles. These exist only in fresh sample data;
    // previously saved projects are never given roles automatically.
    var projects = [
      { id: 'prj-customer', name: 'تطبيق العملاء', description: 'تطبيق Flutter للعملاء: التسجيل، الطلبات، والإشعارات.', status: 'active', createdAt: iso(60 * 24 * 40), primaryDeveloperId: 'dev-hadel', backupDeveloperId: 'dev-marwa' },
      { id: 'prj-admin', name: 'لوحة الإدارة', description: 'تطبيق Flutter Web لإدارة المحتوى والتقارير.', status: 'active', createdAt: iso(60 * 24 * 30), primaryDeveloperId: 'dev-marwa', backupDeveloperId: 'dev-hamza' },
      { id: 'prj-courier', name: 'تطبيق المندوبين', description: 'تطبيق ميداني لاستلام الطلبات وتسجيل التسليم.', status: 'active', createdAt: iso(60 * 24 * 20), primaryDeveloperId: 'dev-hamza', backupDeveloperId: 'dev-mohammed' }
    ];

    // Sample estimates in minutes (planning estimates, not tracked time).
    var ESTIMATES = {
      'tsk-otp': 360, 'tsk-cart': 240, 'tsk-push': 180, 'tsk-pay-tests': 90, 'tsk-sales': 300,
      'tsk-pdf': 150, 'tsk-roles': 120, 'tsk-orders-ui': 270, 'tsk-delivery-api': 105, 'tsk-map': 480
    };

    function task(id, projectId, assigneeId, status, title, dueOffset, updatedMinutesAgo, extra) {
      var t = {
        id: id, projectId: projectId, assigneeId: assigneeId, status: status, title: title,
        description: '', blocker: '', due: addDays(today, dueOffset),
        estimateMinutes: hasKey(ESTIMATES, id) ? ESTIMATES[id] : null,
        endpoints: [],
        createdAt: iso(updatedMinutesAgo + 60 * 24 * 3), updatedAt: iso(updatedMinutesAgo)
      };
      if (extra) for (var k in extra) if (hasKey(extra, k)) t[k] = extra[k];
      return t;
    }

    var tasks = [
      task('tsk-otp', 'prj-customer', 'dev-mohammed', 'in_progress', 'تسجيل الدخول برمز التحقق (OTP)', 3, 35,
        { description: 'ربط شاشة إدخال الرمز بواجهة التحقق ومعالجة انتهاء صلاحية الرمز.' }),
      task('tsk-cart', 'prj-customer', 'dev-hadel', 'in_progress', 'شاشة سلة المشتريات', 5, 90,
        { description: 'تعديل الكميات، حذف المنتجات، وحساب الإجمالي محلياً.' }),
      task('tsk-push', 'prj-customer', 'dev-marwa', 'done', 'إعداد الإشعارات الفورية', -2, 60 * 26),
      task('tsk-pay-tests', 'prj-customer', 'dev-hadel', 'todo', 'اختبارات واجهة شاشة الدفع', -1, 60 * 30,
        { description: 'اختبارات Widget لحالات نجاح الدفع وفشله.' }),
      task('tsk-sales', 'prj-admin', 'dev-marwa', 'in_progress', 'جدول تقارير المبيعات', 4, 150,
        { description: 'فلترة حسب التاريخ وترقيم الصفحات.' }),
      task('tsk-pdf', 'prj-admin', 'dev-hamza', 'blocked', 'تصدير التقارير بصيغة PDF', 1, 50,
        { blocker: 'بانتظار توثيق واجهة تصدير التقارير من فريق الخادم.' }),
      task('tsk-roles', 'prj-admin', 'dev-mohammed', 'todo', 'مراجعة صلاحيات المستخدمين في اللوحة', 7, 60 * 20),
      task('tsk-orders-ui', 'prj-courier', 'dev-hadel', 'done', 'تصميم شاشة قائمة الطلبات', -4, 60 * 50),
      task('tsk-delivery-api', 'prj-courier', 'dev-marwa', 'done', 'ربط واجهة تسجيل التسليم', -1, 60 * 22),
      task('tsk-map', 'prj-courier', 'dev-hamza', 'todo', 'عرض نقاط التسليم على الخريطة', 10, 60 * 8)
    ];

    function reservation(id, projectId, method, path, scope, developerId, status, minutesAgo) {
      return {
        id: id, projectId: projectId, method: method, path: path, scope: scope, developerId: developerId,
        status: status, createdAt: iso(minutesAgo), releasedAt: status === 'released' ? iso(Math.max(1, minutesAgo - 600)) : ''
      };
    }

    var reservations = [
      reservation('res-otp', 'prj-customer', 'POST', '/api/v1/auth/otp/verify', 'التحقق من رمز OTP', 'dev-mohammed', 'active', 60 * 5),
      reservation('res-cart', 'prj-customer', 'GET', '/api/v1/cart', 'عرض السلة وتحديث الكميات', 'dev-hadel', 'active', 60 * 9),
      reservation('res-sales-filter', 'prj-admin', 'GET', '/api/v1/reports/sales', 'فلترة التقارير حسب التاريخ', 'dev-marwa', 'active', 60 * 7),
      reservation('res-sales-paging', 'prj-admin', 'GET', '/api/v1/reports/sales', 'ترقيم الصفحات (Pagination)', 'dev-hamza', 'active', 60 * 3),
      reservation('res-delivery', 'prj-courier', 'PATCH', '/api/v1/deliveries/{id}/status', 'تحديث حالة التسليم', 'dev-marwa', 'released', 60 * 48)
    ];

    return {
      version: SCHEMA_VERSION,
      isDemo: true,
      seededAt: now.toISOString(),
      developers: developers,
      projects: projects,
      tasks: tasks,
      reservations: reservations
    };
  }

  /* ------------------------------------------------------------------ */
  /* Loading / sanitising stored data                                    */
  /* ------------------------------------------------------------------ */

  var ID_RE = /^[a-z]{2,8}-[a-z0-9-]{1,40}$/i;
  var PHOTO_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

  function str(v, max, multiline) {
    var s = cleanText(typeof v === 'string' ? v : '', multiline);
    return Array.from(s).slice(0, max).join('');
  }

  /**
   * Validates data read from storage. Unknown fields are dropped, invalid
   * records are skipped, and references to missing records are repaired or
   * removed. Throws if the payload is not recognisable at all.
   *
   * Optional fields added after the first release (project roles, task
   * estimates) may be absent in older saved data: they load as null
   * ("not set") and are never filled in with made-up values. Present but
   * invalid values are also cleared to null and counted in `repaired`.
   */
  function sanitizeState(raw) {
    if (!isPlainObject(raw) || raw.version !== SCHEMA_VERSION) {
      throw new Error('Unrecognised or incompatible stored data.');
    }
    var dropped = 0;
    var repaired = 0;
    function optionalDevRef(value) {
      if (value === undefined || value === null || value === '') return null;
      if (typeof value === 'string' && byId(developers, value)) return value;
      repaired++;
      return null;
    }
    var seenIds = {};
    function okId(id) {
      if (typeof id !== 'string' || !ID_RE.test(id) || seenIds[id]) return false;
      seenIds[id] = true;
      return true;
    }

    var developers = [];
    (Array.isArray(raw.developers) ? raw.developers : []).forEach(function (d) {
      if (!isPlainObject(d) || !okId(d.id)) { dropped++; return; }
      var name = str(d.name, LIMITS.devName[1]);
      if (Array.from(name).length < LIMITS.devName[0]) { dropped++; return; }
      developers.push({
        id: d.id,
        name: name,
        role: str(d.role, LIMITS.devRole[1]) || 'تطوير Flutter',
        isLead: d.isLead === true,
        availability: hasKey(AVAILABILITY, d.availability) ? d.availability : 'away',
        availabilityUpdatedAt: isValidTimestamp(d.availabilityUpdatedAt) ? d.availabilityUpdatedAt : '',
        telegram: parseTelegram(typeof d.telegram === 'string' ? d.telegram : '').username || '',
        photo: typeof d.photo === 'string' && d.photo.length <= LIMITS.photoDataUrl && PHOTO_RE.test(d.photo) ? d.photo : ''
      });
    });
    if (developers.length === 0) throw new Error('Stored data has no team members.');

    var projects = [];
    (Array.isArray(raw.projects) ? raw.projects : []).forEach(function (p) {
      if (!isPlainObject(p) || !okId(p.id)) { dropped++; return; }
      var name = str(p.name, LIMITS.projectName[1]);
      if (Array.from(name).length < LIMITS.projectName[0]) { dropped++; return; }
      var primary = optionalDevRef(p.primaryDeveloperId);
      var backup = optionalDevRef(p.backupDeveloperId);
      // One person cannot hold both roles: keep the primary, clear the backup.
      if (primary && backup === primary) { backup = null; repaired++; }
      projects.push({
        id: p.id,
        name: name,
        description: str(p.description, LIMITS.projectDescription[1], true),
        status: hasKey(PROJECT_STATUS, p.status) ? p.status : 'active',
        createdAt: isValidTimestamp(p.createdAt) ? p.createdAt : new Date(0).toISOString(),
        primaryDeveloperId: primary,
        backupDeveloperId: backup
      });
    });

    var tasks = [];
    (Array.isArray(raw.tasks) ? raw.tasks : []).forEach(function (t) {
      if (!isPlainObject(t) || !okId(t.id) || !byId(projects, t.projectId)) { dropped++; return; }
      var title = str(t.title, LIMITS.taskTitle[1]);
      if (Array.from(title).length < 1) { dropped++; return; }
      var status = hasKey(TASK_STATUS, t.status) ? t.status : 'todo';
      var blocker = status === 'blocked' ? str(t.blocker, LIMITS.blocker[1], true) : '';
      if (status === 'blocked' && !blocker) blocker = 'لم يُذكر سبب التعثر.';
      var created = isValidTimestamp(t.createdAt) ? t.createdAt : new Date(0).toISOString();
      var estimate = null;
      if (isValidEstimateMinutes(t.estimateMinutes)) estimate = t.estimateMinutes;
      else if (t.estimateMinutes !== undefined && t.estimateMinutes !== null) repaired++;
      // API entries were added later: a task saved without them has none.
      var eps = sanitizeEndpointList(t.endpoints);
      repaired += eps.repaired;
      tasks.push({
        id: t.id,
        projectId: t.projectId,
        assigneeId: byId(developers, t.assigneeId) ? t.assigneeId : developers[0].id,
        status: status,
        title: title,
        description: str(t.description, LIMITS.taskDescription[1], true),
        blocker: blocker,
        due: isValidISODate(t.due) ? t.due : toISODate(new Date()),
        estimateMinutes: estimate,
        endpoints: eps.value,
        createdAt: created,
        updatedAt: isValidTimestamp(t.updatedAt) ? t.updatedAt : created
      });
    });

    var reservations = [];
    (Array.isArray(raw.reservations) ? raw.reservations : []).forEach(function (r) {
      if (!isPlainObject(r) || !okId(r.id) || !byId(projects, r.projectId) || !byId(developers, r.developerId)) { dropped++; return; }
      if (HTTP_METHODS.indexOf(r.method) === -1 || validatePathFormat(r.path)) { dropped++; return; }
      var scope = str(r.scope, LIMITS.scope[1]);
      if (!scope) { dropped++; return; }
      reservations.push({
        id: r.id,
        projectId: r.projectId,
        method: r.method,
        path: cleanText(r.path),
        scope: scope,
        developerId: r.developerId,
        status: hasKey(RESERVATION_STATUS, r.status) ? r.status : 'active',
        createdAt: isValidTimestamp(r.createdAt) ? r.createdAt : new Date(0).toISOString(),
        releasedAt: isValidTimestamp(r.releasedAt) ? r.releasedAt : ''
      });
    });

    // A task entry may say which reservation it was picked from. That link
    // must point at a reservation for the same endpoint in the task's project;
    // otherwise only the link is cleared, never the entry itself.
    tasks.forEach(function (t) {
      t.endpoints.forEach(function (ep) {
        if (ep.reservationId && !reservationMatches(reservations, ep.reservationId, t.projectId, ep)) {
          ep.reservationId = null;
          repaired++;
        }
      });
    });

    return {
      state: {
        version: SCHEMA_VERSION,
        isDemo: raw.isDemo !== false,
        seededAt: isValidTimestamp(raw.seededAt) ? raw.seededAt : new Date().toISOString(),
        developers: developers,
        projects: projects,
        tasks: tasks,
        reservations: reservations
      },
      dropped: dropped,
      repaired: repaired
    };
  }

  /**
   * True when `after` still holds every value of `before`. Added keys (such as
   * new optional fields) are fine; a removed, changed or truncated value is not.
   */
  function keepsEverything(before, after) {
    if (before === after) return true;
    if (Array.isArray(before)) {
      return Array.isArray(after) && after.length === before.length &&
        before.every(function (v, i) { return keepsEverything(v, after[i]); });
    }
    if (isPlainObject(before)) {
      return isPlainObject(after) && Object.keys(before).every(function (k) {
        return hasKey(after, k) && keepsEverything(before[k], after[k]);
      });
    }
    return false;
  }

  /**
   * Classifies the raw text found in localStorage without modifying it.
   *   { kind: 'ok', state, dropped, repaired }   readable, current schema
   *   { kind: 'newer', version }                 written by a newer schema: leave untouched
   *   { kind: 'unreadable', reason }             not JSON or not recognisable
   * The caller decides what to write; this function never writes.
   */
  function readStoredState(text) {
    var parsed;
    try { parsed = JSON.parse(text); } catch (e) { return { kind: 'unreadable', reason: 'json' }; }
    if (!isPlainObject(parsed)) return { kind: 'unreadable', reason: 'shape' };
    var v = parsed.version;
    if (typeof v === 'number' && Number.isInteger(v) && v > SCHEMA_VERSION) return { kind: 'newer', version: v };
    try {
      var res = sanitizeState(parsed);
      return { kind: 'ok', state: res.state, dropped: res.dropped, repaired: res.repaired, lossy: !keepsEverything(parsed, res.state) };
    } catch (e) {
      return { kind: 'unreadable', reason: 'invalid' };
    }
  }

  /* ------------------------------------------------------------------ */
  /* Validation                                                          */
  /* ------------------------------------------------------------------ */

  function isEmpty(errors) { return Object.keys(errors).length === 0; }

  /**
   * @param input  raw form values
   * @param state  current state (for reference checks)
   * @param opts   { now: Date, existing: task | null }
   * @returns {{ ok: boolean, errors: Object<string,string>, value: object }}
   */
  function validateTask(input, state, opts) {
    opts = opts || {};
    var now = opts.now || new Date();
    var existing = opts.existing || null;
    var errors = {};
    var value = {
      title: cleanText(input.title),
      description: cleanText(input.description, true),
      projectId: String(input.projectId || ''),
      assigneeId: String(input.assigneeId || ''),
      due: String(input.due || ''),
      status: String(input.status || 'todo'),
      blocker: cleanText(input.blocker, true),
      estimateMinutes: null
    };

    var e = lengthError(value.title, LIMITS.taskTitle, 'عنوان المهمة');
    if (e) errors.title = e;
    e = lengthError(value.description, LIMITS.taskDescription, 'الوصف');
    if (e) errors.description = e;

    var project = byId(state.projects, value.projectId);
    if (!project) errors.projectId = 'اختر المشروع الذي تتبع له المهمة.';
    else if (project.status === 'archived' && (!existing || existing.projectId !== project.id)) {
      errors.projectId = 'هذا المشروع مؤرشف. اختر مشروعاً نشطاً.';
    }

    if (!byId(state.developers, value.assigneeId)) errors.assigneeId = 'اختر عضو الفريق المسؤول عن المهمة.';

    if (!value.due) errors.due = 'حدّد تاريخ الإنجاز المتوقع.';
    else if (!isValidISODate(value.due)) errors.due = 'التاريخ غير صالح.';
    else {
      var dueChanged = !existing || existing.due !== value.due;
      if (dueChanged && daysUntil(value.due, now) < 0) errors.due = 'تاريخ الإنجاز المتوقع لا يمكن أن يكون في الماضي.';
      else if (daysUntil(value.due, now) > 730) errors.due = 'اختر تاريخاً خلال السنتين القادمتين.';
    }

    // Estimate: typed in hours (`estimate`), or already in minutes (`estimateMinutes`).
    // Required for new tasks, and for existing tasks that already have one.
    // An older task saved without an estimate may stay "not set".
    var hoursInput = hasKey(input, 'estimate') ? input.estimate
      : isValidEstimateMinutes(input.estimateMinutes) ? input.estimateMinutes / 60 : '';
    var est = parseEstimateHours(hoursInput);
    var estimateRequired = !existing || isValidEstimateMinutes(existing.estimateMinutes);
    if (est.error) errors.estimate = est.error;
    else if (est.empty && estimateRequired) errors.estimate = 'أدخل الوقت المقدر لإنجاز المهمة بالساعات، مثل 1.5.';
    else value.estimateMinutes = est.minutes;

    if (!hasKey(TASK_STATUS, value.status)) errors.status = 'اختر حالة صحيحة.';

    // API entries: from the form when given, otherwise the task keeps its own.
    var epInput = Array.isArray(input.endpoints) ? input.endpoints
      : existing && Array.isArray(existing.endpoints) ? existing.endpoints : [];
    var eps = validateTaskEndpoints(epInput, state, value.projectId);
    value.endpoints = eps.value;
    if (eps.error) errors.endpoints = eps.error;

    if (value.status === 'blocked') {
      e = lengthError(value.blocker, LIMITS.blocker, 'وصف العائق');
      if (e) errors.blocker = value.blocker ? e : 'صِف ما يعيق المهمة حتى يعرف الفريق كيف يساعد.';
    } else {
      value.blocker = '';
    }

    return { ok: isEmpty(errors), errors: errors, value: value };
  }

  function validateBlocker(text) {
    var value = cleanText(text, true);
    var e = lengthError(value, LIMITS.blocker, 'وصف العائق');
    if (e && !value) e = 'صِف ما يعيق المهمة حتى يعرف الفريق كيف يساعد.';
    return { ok: !e, error: e, value: value };
  }

  /**
   * Project form rules. Primary and backup developers are both required for
   * a new project. For an existing project, a role that is already set stays
   * required (it can be changed, not cleared); a role an older project never
   * had may stay "not set". The same person cannot hold both roles on one
   * project, but may hold roles on other projects. Roles describe
   * responsibility only: they do not change task assignment or access.
   */
  function validateProject(input, state, opts) {
    opts = opts || {};
    var errors = {};
    var existing = opts.editingId ? byId(state.projects, opts.editingId) : null;
    var value = {
      name: cleanText(input.name),
      description: cleanText(input.description, true),
      status: String(input.status || 'active'),
      primaryDeveloperId: input.primaryDeveloperId ? String(input.primaryDeveloperId) : null,
      backupDeveloperId: input.backupDeveloperId ? String(input.backupDeveloperId) : null
    };
    var e = lengthError(value.name, LIMITS.projectName, 'اسم المشروع');
    if (e) errors.name = e;
    else {
      var key = value.name.toLocaleLowerCase('ar');
      var clash = state.projects.some(function (p) {
        return p.id !== opts.editingId && p.name.toLocaleLowerCase('ar') === key;
      });
      if (clash) errors.name = 'يوجد مشروع بهذا الاسم بالفعل.';
    }
    e = lengthError(value.description, LIMITS.projectDescription, 'الوصف');
    if (e) errors.description = e;
    var roles = [
      ['primaryDeveloperId', 'اختر المطور الأساسي للمشروع.'],
      ['backupDeveloperId', 'اختر المطور البديل للمشروع.']
    ];
    roles.forEach(function (r) {
      var key = r[0];
      var required = !existing || !!(existing[key] && byId(state.developers, existing[key]));
      if (!value[key]) {
        if (required) errors[key] = r[1];
        value[key] = null;
      } else if (!byId(state.developers, value[key])) {
        errors[key] = 'هذا المطور غير موجود في الفريق. اختر عضواً من القائمة.';
      }
    });
    if (!errors.primaryDeveloperId && !errors.backupDeveloperId &&
        value.primaryDeveloperId && value.primaryDeveloperId === value.backupDeveloperId) {
      errors.backupDeveloperId = 'لا يمكن أن يكون المطور البديل هو نفسه المطور الأساسي. اختر شخصاً مختلفاً لكل دور.';
    }
    if (!hasKey(PROJECT_STATUS, value.status)) errors.status = 'اختر حالة صحيحة.';
    return { ok: isEmpty(errors), errors: errors, value: value };
  }

  /** Returns an Arabic error message, or '' when the path is acceptable. */
  function validatePathFormat(path) {
    var p = cleanText(path);
    if (!p) return 'أدخل مسار الواجهة، مثل ‎/api/v1/users‎.';
    if (p.charAt(0) !== '/') return 'يجب أن يبدأ المسار بالرمز /.';
    if (/\s/.test(p)) return 'لا يمكن أن يحتوي المسار على مسافات.';
    if (p.length > LIMITS.path[1]) return 'المسار طويل جداً (' + LIMITS.path[1] + ' حرفاً كحد أقصى).';
    if (p.length < LIMITS.path[0]) return 'المسار قصير جداً.';
    if (/[?#]/.test(p)) return 'أدخل المسار فقط بدون معاملات الاستعلام (? أو #).';
    if (!/^[A-Za-z0-9\-._~/{}:%]+$/.test(p)) return 'يحتوي المسار على رموز غير مسموحة. استخدم الحروف الإنجليزية والأرقام و ‎- _ . / { } :‎ فقط.';
    return '';
  }

  /**
   * Canonical form used only for comparing endpoints:
   * lower-case, single slashes, no trailing slash, and path parameters written
   * as {id}, :id or {userId} all collapse to "{}".
   */
  function normalizePath(path) {
    var p = cleanText(path).toLowerCase().replace(/\/{2,}/g, '/');
    if (p.length > 1) p = p.replace(/\/+$/, '');
    p = p.split('/').map(function (seg) {
      if (/^\{[^/{}]*\}$/.test(seg) || /^:[^/]+$/.test(seg)) return '{}';
      return seg;
    }).join('/');
    return p || '/';
  }

  function normalizeScope(scope) {
    return cleanText(scope).toLocaleLowerCase('ar').replace(/[.,،؛;:!?؟"'()\-_]/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function sameEndpoint(a, b) {
    return a.projectId === b.projectId && a.method === b.method && normalizePath(a.path) === normalizePath(b.path);
  }

  /** Active reservation with the same project, method, path and work scope. */
  function findDuplicateReservation(state, candidate) {
    var scope = normalizeScope(candidate.scope);
    for (var i = 0; i < state.reservations.length; i++) {
      var r = state.reservations[i];
      if (r.status === 'active' && r.id !== candidate.id && sameEndpoint(r, candidate) && normalizeScope(r.scope) === scope) {
        return r;
      }
    }
    return null;
  }

  /** Active reservations on the same endpoint but with a different scope. */
  function findEndpointOverlaps(state, candidate) {
    var scope = normalizeScope(candidate.scope || '');
    return state.reservations.filter(function (r) {
      return r.status === 'active' && r.id !== candidate.id && sameEndpoint(r, candidate) &&
        (!scope || normalizeScope(r.scope) !== scope);
    });
  }

  function validateReservation(input, state) {
    var errors = {};
    var value = {
      projectId: String(input.projectId || ''),
      method: String(input.method || '').toUpperCase(),
      path: cleanText(input.path),
      scope: cleanText(input.scope),
      developerId: String(input.developerId || '')
    };
    var project = byId(state.projects, value.projectId);
    if (!project) errors.projectId = 'اختر المشروع.';
    else if (project.status === 'archived') errors.projectId = 'لا يمكن الحجز في مشروع مؤرشف.';
    if (HTTP_METHODS.indexOf(value.method) === -1) errors.method = 'اختر طريقة HTTP.';
    var pathError = validatePathFormat(value.path);
    if (pathError) errors.path = pathError;
    var e = lengthError(value.scope, LIMITS.scope, 'نطاق العمل');
    if (e) errors.scope = e;
    if (!byId(state.developers, value.developerId)) errors.developerId = 'اختر عضو الفريق الذي سيعمل على المسار.';

    var duplicate = null;
    if (isEmpty(errors)) {
      duplicate = findDuplicateReservation(state, value);
      if (duplicate) {
        var owner = byId(state.developers, duplicate.developerId);
        errors.scope = 'هذا العمل محجوز بالفعل باسم ' + (owner ? owner.name : 'عضو آخر') +
          ' (' + duplicate.method + ' ' + duplicate.path + ' — «' + duplicate.scope + '»). نسّق مع ' + (owner ? owner.name : 'صاحب الحجز') + ' أو اختر نطاق عمل مختلفاً.';
      }
    }
    return { ok: isEmpty(errors), errors: errors, value: value, duplicate: duplicate };
  }

  /* ------------------------------------------------------------------ */
  /* API entries linked to a task                                        */
  /* ------------------------------------------------------------------ */

  /*
   * A task may list any number of API endpoints (up to LIMITS.taskEndpoints),
   * each { method, path, note, reservationId }. An entry is the task's own
   * copy: it is not a reservation, it never reserves or releases anything,
   * and releasing a reservation does not change it. `reservationId` only
   * records which reservation the entry was picked from (or null).
   *
   * Two entries of one task are "the same" when the existing reservation
   * comparison says so (normalizePath): case-insensitive, trailing slash
   * ignored, and any path parameter ({id}, {userId}, :id) equal. The path
   * is stored as typed, so its display case is kept.
   */

  /** Comparison key of an endpoint: method + normalised path. */
  function endpointKey(method, path) { return String(method) + ' ' + normalizePath(path); }

  /** "GET /x" isolated for use inside Arabic sentences. */
  function endpointLabel(ep) { return '\u2068' + ep.method + ' ' + ep.path + '\u2069'; }

  function reservationMatches(reservations, id, projectId, ep) {
    var r = byId(reservations, id);
    return !!r && r.projectId === projectId && r.method === ep.method && normalizePath(r.path) === normalizePath(ep.path);
  }

  /** Loading: keeps valid entries, drops broken or repeated ones (counted as repairs). */
  function sanitizeEndpointList(list) {
    if (list === undefined || list === null) return { value: [], repaired: 0 };
    if (!Array.isArray(list)) return { value: [], repaired: 1 };
    var repaired = 0, seen = {}, value = [];
    list.forEach(function (ep) {
      if (!isPlainObject(ep) || HTTP_METHODS.indexOf(ep.method) === -1 || typeof ep.path !== 'string' || validatePathFormat(ep.path)) { repaired++; return; }
      var path = cleanText(ep.path);
      var key = endpointKey(ep.method, path);
      if (seen[key] || value.length >= LIMITS.taskEndpoints) { repaired++; return; }
      seen[key] = true;
      value.push({
        method: ep.method,
        path: path,
        note: str(ep.note, LIMITS.endpointNote[1]),
        reservationId: typeof ep.reservationId === 'string' && ID_RE.test(ep.reservationId) ? ep.reservationId : null
      });
    });
    return { value: value, repaired: repaired };
  }

  /**
   * Validates the API entries of a task form.
   * @returns {{ ok, error: string, items: Array<{index, message}>, value: Array }}
   */
  function validateTaskEndpoints(list, state, projectId) {
    var items = [];
    var value = [];
    var seen = {};
    if (!Array.isArray(list)) list = [];
    if (list.length > LIMITS.taskEndpoints) {
      return { ok: false, error: 'يمكن ربط ' + LIMITS.taskEndpoints + ' واجهة كحد أقصى بالمهمة الواحدة. قسّم الميزة إلى مهام أصغر.', items: [], value: list.slice() };
    }
    list.forEach(function (raw, i) {
      raw = isPlainObject(raw) ? raw : {};
      var ep = {
        method: String(raw.method || '').toUpperCase(),
        path: cleanText(raw.path),
        note: cleanText(raw.note),
        reservationId: raw.reservationId ? String(raw.reservationId) : null
      };
      value.push(ep);
      var where = 'الواجهة رقم ' + (i + 1) + (ep.path ? ' ' + endpointLabel(ep) : '') + ': ';
      var msg = '';
      if (HTTP_METHODS.indexOf(ep.method) === -1) msg = 'اختر طريقة HTTP مدعومة (' + HTTP_METHODS.join('، ') + ').';
      else if (validatePathFormat(ep.path)) msg = validatePathFormat(ep.path);
      else if (Array.from(ep.note).length > LIMITS.endpointNote[1]) msg = 'الملاحظة طويلة جداً (' + LIMITS.endpointNote[1] + ' حرفاً كحد أقصى).';
      else if (seen[endpointKey(ep.method, ep.path)]) msg = 'مكررة في هذه المهمة. أزل التكرار (المسارات تُقارن دون اعتبار لحالة الأحرف أو أسماء المعاملات).';
      else if (ep.reservationId && !reservationMatches(state.reservations, ep.reservationId, projectId, ep)) {
        msg = 'تتبع مشروعاً آخر. أزلها أو أضفها يدوياً لهذا المشروع.';
      }
      if (!msg) seen[endpointKey(ep.method, ep.path)] = true;
      else items.push({ index: i, message: where + msg });
    });
    return { ok: !items.length, error: items.length ? items[0].message + (items.length > 1 ? ' (و' + (items.length - 1) + ' أخرى)' : '') : '', items: items, value: value };
  }

  /**
   * Endpoints already known in a project, for picking: every reservation
   * (active or released) and every entry of the project's other tasks,
   * grouped by endpointKey. Each item:
   *   { key, method, path, reservationId, active: [reservations], released: n, taskIds: [] }
   */
  function projectEndpointCatalog(state, projectId, excludeTaskId) {
    var map = Object.create(null);
    var order = [];
    function slot(method, path) {
      var key = endpointKey(method, path);
      if (!map[key]) { map[key] = { key: key, method: method, path: path, reservationId: null, active: [], released: 0, taskIds: [] }; order.push(key); }
      return map[key];
    }
    state.reservations
      .filter(function (r) { return r.projectId === projectId; })
      .sort(function (a, b) { return (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1) || Date.parse(b.createdAt) - Date.parse(a.createdAt); })
      .forEach(function (r) {
        var e = slot(r.method, r.path);
        if (!e.reservationId) e.reservationId = r.id;
        if (r.status === 'active') e.active.push(r); else e.released++;
      });
    state.tasks.forEach(function (t) {
      if (t.projectId !== projectId || t.id === excludeTaskId) return;
      (t.endpoints || []).forEach(function (ep) {
        var e = slot(ep.method, ep.path);
        if (e.taskIds.indexOf(t.id) === -1) e.taskIds.push(t.id);
      });
    });
    return order.map(function (k) { return map[k]; }).sort(function (a, b) {
      return a.path.toLowerCase() < b.path.toLowerCase() ? -1 : a.path.toLowerCase() > b.path.toLowerCase() ? 1
        : HTTP_METHODS.indexOf(a.method) - HTTP_METHODS.indexOf(b.method);
    });
  }

  /** Active reservations (any developer, any scope) on a task entry's endpoint. */
  function activeReservationsFor(state, projectId, ep) {
    return state.reservations.filter(function (r) {
      return r.status === 'active' && sameEndpoint(r, { projectId: projectId, method: ep.method, path: ep.path });
    });
  }

  /**
   * Accepts "name", "@name", "t.me/name" or "https://t.me/name".
   * Telegram usernames: 5–32 chars, letters/digits/underscore, start with a letter.
   */
  function parseTelegram(input) {
    var s = cleanText(input);
    if (!s) return { username: '', error: '' };
    s = s.replace(/^https?:\/\//i, '').replace(/^(www\.)?(t\.me|telegram\.me)\//i, '').replace(/^@/, '').replace(/\/+$/, '');
    if (!/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(s) || /__/.test(s) || /_$/.test(s)) {
      return { username: '', error: 'اسم مستخدم تيليجرام غير صالح. يتكوّن من 5 إلى 32 حرفاً إنجليزياً أو رقماً أو _ ويبدأ بحرف.' };
    }
    return { username: s, error: '' };
  }

  function telegramUrl(username) {
    return username ? 'https://t.me/' + encodeURIComponent(username) : '';
  }

  function validateProfile(input) {
    var errors = {};
    var value = {
      name: cleanText(input.name),
      role: cleanText(input.role),
      telegram: ''
    };
    var e = lengthError(value.name, LIMITS.devName, 'الاسم');
    if (e) errors.name = e;
    e = lengthError(value.role, LIMITS.devRole, 'الدور');
    if (e) errors.role = e;
    var tg = parseTelegram(input.telegram);
    if (tg.error) errors.telegram = tg.error;
    value.telegram = tg.username;
    return { ok: isEmpty(errors), errors: errors, value: value };
  }

  /* ------------------------------------------------------------------ */
  /* Derived data (never stored)                                         */
  /* ------------------------------------------------------------------ */

  function isOpen(task) { return task.status !== 'done'; }

  function isOverdue(task, now) {
    return isOpen(task) && daysUntil(task.due, now || new Date()) < 0;
  }

  function visibleProjectIds(state) {
    var ids = {};
    state.projects.forEach(function (p) { if (p.status !== 'archived') ids[p.id] = true; });
    return ids;
  }

  function computeStats(state, now) {
    now = now || new Date();
    var visible = visibleProjectIds(state);
    var tasks = state.tasks.filter(function (t) { return visible[t.projectId]; });
    var byAvailability = { available: 0, focused: 0, away: 0, leave: 0 };
    state.developers.forEach(function (d) { byAvailability[d.availability]++; });
    return {
      teamSize: state.developers.length,
      byAvailability: byAvailability,
      availableCount: byAvailability.available,
      totalProjects: state.projects.length,
      activeProjects: state.projects.filter(function (p) { return p.status === 'active'; }).length,
      openTasks: tasks.filter(isOpen).length,
      blockedTasks: tasks.filter(function (t) { return t.status === 'blocked'; }).length,
      overdueTasks: tasks.filter(function (t) { return isOverdue(t, now); }).length,
      doneTasks: tasks.filter(function (t) { return t.status === 'done'; }).length,
      totalTasks: tasks.length,
      activeReservations: state.reservations.filter(function (r) { return r.status === 'active'; }).length
    };
  }

  function projectProgress(state, projectId, now) {
    now = now || new Date();
    var tasks = state.tasks.filter(function (t) { return t.projectId === projectId; });
    var done = tasks.filter(function (t) { return t.status === 'done'; }).length;
    var memberIds = [];
    tasks.forEach(function (t) { if (memberIds.indexOf(t.assigneeId) === -1) memberIds.push(t.assigneeId); });
    return {
      total: tasks.length,
      done: done,
      open: tasks.length - done,
      blocked: tasks.filter(function (t) { return t.status === 'blocked'; }).length,
      overdue: tasks.filter(function (t) { return isOverdue(t, now); }).length,
      percent: tasks.length ? Math.round((done / tasks.length) * 100) : 0,
      memberIds: memberIds,
      activeReservations: state.reservations.filter(function (r) { return r.projectId === projectId && r.status === 'active'; }).length
    };
  }

  /**
   * The task shown as "current work" for a developer. This is derived from
   * task statuses only — availability never implies a task.
   * Priority: in progress (latest update) → blocked → to do (nearest due date).
   */
  function currentTaskFor(state, developerId) {
    var visible = visibleProjectIds(state);
    var mine = state.tasks.filter(function (t) { return t.assigneeId === developerId && visible[t.projectId]; });
    function latest(a, b) { return Date.parse(b.updatedAt) - Date.parse(a.updatedAt); }
    var inProgress = mine.filter(function (t) { return t.status === 'in_progress'; }).sort(latest);
    if (inProgress.length) return inProgress[0];
    var blocked = mine.filter(function (t) { return t.status === 'blocked'; }).sort(latest);
    if (blocked.length) return blocked[0];
    var todo = mine.filter(function (t) { return t.status === 'todo'; }).sort(function (a, b) { return a.due < b.due ? -1 : a.due > b.due ? 1 : 0; });
    return todo.length ? todo[0] : null;
  }

  /**
   * Items a team lead may want to follow up on, most urgent first.
   * Each item: { kind, severity, taskId?, developerId?, reservationIds? }
   */
  function followUps(state, now) {
    now = now || new Date();
    var visible = visibleProjectIds(state);
    var items = [];
    var tasks = state.tasks.filter(function (t) { return visible[t.projectId]; });

    tasks.filter(function (t) { return t.status === 'blocked'; })
      .sort(function (a, b) { return Date.parse(a.updatedAt) - Date.parse(b.updatedAt); })
      .forEach(function (t) { items.push({ kind: 'blocked', severity: 3, taskId: t.id }); });

    tasks.filter(function (t) { return t.status !== 'blocked' && isOverdue(t, now); })
      .sort(function (a, b) { return a.due < b.due ? -1 : 1; })
      .forEach(function (t) { items.push({ kind: 'overdue', severity: 2, taskId: t.id, days: -daysUntil(t.due, now) }); });

    tasks.filter(function (t) {
      var d = daysUntil(t.due, now);
      return t.status !== 'done' && t.status !== 'blocked' && d >= 0 && d <= 1;
    }).forEach(function (t) { items.push({ kind: 'due_soon', severity: 1, taskId: t.id, days: daysUntil(t.due, now) }); });

    var groups = {};
    state.reservations.forEach(function (r) {
      if (r.status !== 'active' || !visible[r.projectId]) return;
      var key = r.projectId + '|' + r.method + '|' + normalizePath(r.path);
      (groups[key] = groups[key] || []).push(r);
    });
    Object.keys(groups).forEach(function (key) {
      var group = groups[key];
      var devs = {};
      group.forEach(function (r) { devs[r.developerId] = true; });
      if (Object.keys(devs).length > 1) {
        items.push({ kind: 'shared_endpoint', severity: 1, reservationIds: group.map(function (r) { return r.id; }) });
      }
    });

    state.developers.forEach(function (d) {
      if (d.availability !== 'available') return;
      var hasOpen = tasks.some(function (t) { return t.assigneeId === d.id && t.status !== 'done'; });
      if (!hasOpen) items.push({ kind: 'idle', severity: 0, developerId: d.id });
    });

    return items;
  }

  /** Returns a new task object with the status applied (blocker cleared unless blocked). */
  function withStatus(task, status, blocker, now) {
    var copy = {};
    for (var k in task) if (hasKey(task, k)) copy[k] = task[k];
    copy.status = status;
    copy.blocker = status === 'blocked' ? cleanText(blocker, true) : '';
    copy.updatedAt = (now || new Date()).toISOString();
    return copy;
  }

  return {
    STORAGE_KEY: STORAGE_KEY,
    SCHEMA_VERSION: SCHEMA_VERSION,
    ESTIMATE: ESTIMATE,
    AVAILABILITY: AVAILABILITY,
    TASK_STATUS: TASK_STATUS,
    PROJECT_STATUS: PROJECT_STATUS,
    RESERVATION_STATUS: RESERVATION_STATUS,
    HTTP_METHODS: HTTP_METHODS,
    LIMITS: LIMITS,
    QUOTES: QUOTES,
    uid: uid,
    toISODate: toISODate,
    isValidISODate: isValidISODate,
    addDays: addDays,
    daysUntil: daysUntil,
    cleanText: cleanText,
    byId: byId,
    createSeed: createSeed,
    sanitizeState: sanitizeState,
    readStoredState: readStoredState,
    parseEstimateHours: parseEstimateHours,
    isValidEstimateMinutes: isValidEstimateMinutes,
    estimateToHours: estimateToHours,
    formatEstimate: formatEstimate,
    validateTask: validateTask,
    validateBlocker: validateBlocker,
    validateProject: validateProject,
    validateReservation: validateReservation,
    validateProfile: validateProfile,
    validatePathFormat: validatePathFormat,
    normalizePath: normalizePath,
    normalizeScope: normalizeScope,
    findDuplicateReservation: findDuplicateReservation,
    findEndpointOverlaps: findEndpointOverlaps,
    endpointKey: endpointKey,
    endpointLabel: endpointLabel,
    sanitizeEndpointList: sanitizeEndpointList,
    validateTaskEndpoints: validateTaskEndpoints,
    projectEndpointCatalog: projectEndpointCatalog,
    activeReservationsFor: activeReservationsFor,
    parseTelegram: parseTelegram,
    telegramUrl: telegramUrl,
    isOpen: isOpen,
    isOverdue: isOverdue,
    computeStats: computeStats,
    projectProgress: projectProgress,
    currentTaskFor: currentTaskFor,
    followUps: followUps,
    withStatus: withStatus
  };
});
