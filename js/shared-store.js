/*
 * Team Workspace — shared data from the development backend (no DOM access).
 *
 * Offers app.js the same shape as the local demo store (state, mode, commit),
 * so the screens render either one. It never reads or writes the demo data in
 * localStorage. The server authorises every operation; the `can…` helpers here
 * only decide which controls are worth showing.
 *
 * A change is shown at once and then sent. If the server refuses it, the
 * workspace is reloaded so the screen shows what is really stored.
 *
 * Loaded as a classic script (window.TWShared) and as CommonJS in Node tests.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TWShared = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var PROJECT_KEYS = ['name', 'description', 'status', 'primaryDeveloperId', 'backupDeveloperId'];
  // `endpoints` (the task's API entries) is saved in the same call as the
  // task, so the server stores both or neither.
  var TASK_KEYS = ['title', 'description', 'projectId', 'assigneeId', 'due', 'status', 'blocker', 'estimateMinutes', 'endpoints'];
  var PROFILE_KEYS = ['name', 'role', 'availability', 'telegram', 'photo'];

  var MESSAGES = {
    forbidden: 'ليست لديك صلاحية لهذا الإجراء.',
    conflict: 'عدّل شخص آخر هذا العنصر قبلك. حُدّثت البيانات، راجعها ثم أعد التعديل.',
    duplicate: 'يوجد سجل مطابق بالفعل (اسم مشروع، نطاق محجوز، أو واجهة API مكررة في المهمة).',
    invalid: 'رفض الخادم هذه القيم. راجعها ثم أعد المحاولة.',
    has_others_work: 'لا يمكن حذف مشروع فيه عمل لأعضاء آخرين. غيّر حالته إلى «مؤرشف» بدلاً من ذلك.',
    not_authenticated: 'انتهت الجلسة أو أُلغيت. سجّل الدخول مرة أخرى.',
    network: 'تعذّر الاتصال بالخادم. تحقّق من الاتصال وحاول مرة أخرى.',
    server: 'حدث خطأ في الخادم. حاول مرة أخرى لاحقاً.'
  };
  function messageFor(err) { return MESSAGES[err && err.kind] || MESSAGES.server; }

  function index(list) {
    var map = Object.create(null);
    list.forEach(function (x) { map[x.id] = x; });
    return map;
  }
  function same(x, y) {
    x = x === undefined ? null : x;
    y = y === undefined ? null : y;
    if (x !== null && typeof x === 'object') return JSON.stringify(x) === JSON.stringify(y);
    return x === y;
  }
  function differs(a, b, keys) {
    return keys.some(function (k) { return !same(a[k], b[k]); });
  }
  function pick(obj, keys) {
    var out = { id: obj.id };
    keys.forEach(function (k) {
      var v = obj[k] === undefined ? null : obj[k];
      out[k] = v !== null && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
    });
    return out;
  }

  /** The server calls that turn `before` into `after`, in a safe order. */
  function operations(before, after) {
    var ops = [];
    var oldDevs = index(before.developers), oldProjects = index(before.projects);
    var oldTasks = index(before.tasks), oldRes = index(before.reservations);
    var keptProjects = index(after.projects), keptTasks = index(after.tasks);

    after.developers.forEach(function (d) {
      if (oldDevs[d.id] && differs(oldDevs[d.id], d, PROFILE_KEYS)) ops.push({ rpc: 'tw_update_profile', data: pick(d, PROFILE_KEYS) });
    });
    after.projects.forEach(function (p) {
      var old = oldProjects[p.id];
      if (!old || differs(old, p, PROJECT_KEYS)) ops.push({ rpc: 'tw_save_project', data: pick(p, PROJECT_KEYS), isNew: !old });
    });
    after.tasks.forEach(function (t) {
      var old = oldTasks[t.id];
      if (!old || differs(old, t, TASK_KEYS)) ops.push({ rpc: 'tw_save_task', data: pick(t, TASK_KEYS), isNew: !old });
    });
    after.reservations.forEach(function (r) {
      var old = oldRes[r.id];
      if (!old) ops.push({ rpc: 'tw_reserve_endpoint', data: pick(r, ['projectId', 'developerId', 'method', 'path', 'scope']) });
      else if (old.status === 'active' && r.status === 'released') ops.push({ rpc: 'tw_release_reservation', id: r.id });
    });
    before.tasks.forEach(function (t) {
      // Tasks of a deleted project go with it on the server.
      if (!keptTasks[t.id] && keptProjects[t.projectId]) ops.push({ rpc: 'tw_delete_task', id: t.id });
    });
    before.projects.forEach(function (p) {
      if (!keptProjects[p.id]) ops.push({ rpc: 'tw_delete_project', id: p.id });
    });
    return ops;
  }

  function clone(v) { return JSON.parse(JSON.stringify(v)); }

  /**
   * @param opts {
   *   call(name, args) -> Promise (TWAuth client `call`), token,
   *   isEditing() -> true while a dialog holds values from the current state,
   *   onUpdate()          the state was replaced or confirmed,
   *   onError(err, message),
   *   onSignedOut()
   * }
   */
  function createSharedStore(opts) {
    var queue = Promise.resolve(true);
    var waiting = 0;
    var generation = 0; // bumps on every change and failure; drops stale answers
    var failures = 0;
    var revs = Object.create(null);
    var confirmed = null; // the last state the server is known to hold

    var store = {
      state: { version: 1, isDemo: false, developers: [], projects: [], tasks: [], reservations: [] },
      me: null,
      mode: 'shared',
      memoryReason: '',
      /** Server features this client may rely on (from tw_workspace). */
      features: { taskEndpoints: false },
      notices: [],
      /** Resolves true once the latest change is stored, false if it was refused. */
      pending: null,

      /** Replaces the state with what the server holds. */
      load: function () {
        var mine = generation;
        var editing = function () { return !!(store.me && opts.isEditing && opts.isEditing()); };
        // Swapping the data under an open form would let it silently overwrite others' edits.
        if (editing()) return Promise.resolve(false);
        return opts.call('tw_workspace', { p_token: opts.token }).then(function (ws) {
          if (mine !== generation || waiting || editing()) return false;
          revs = Object.create(null);
          ws.projects.concat(ws.tasks).forEach(function (x) { revs[x.id] = x.rev; });
          ws.developers.forEach(function (d) { if (d.active === false) d.name += ' (موقوف)'; });
          // A server without the task-endpoints migration sends no entries.
          ws.tasks.forEach(function (t) { if (!Array.isArray(t.endpoints)) t.endpoints = []; });
          store.features = { taskEndpoints: !!(ws.features && ws.features.taskEndpoints) };
          store.me = ws.me;
          store.state = {
            version: 1, isDemo: false,
            developers: ws.developers, projects: ws.projects, tasks: ws.tasks, reservations: ws.reservations
          };
          confirmed = store.state;
          return true;
        });
      },

      /**
       * Shows the change at once and sends it. `options.onFail(err, message)`
       * replaces the general error report for this change only (a dialog that
       * is still open shows the error next to the user's input instead).
       */
      commit: function (mutator, options) {
        var onFail = options && options.onFail;
        var next = clone(store.state);
        var result = mutator(next);
        var ops = operations(store.state, next);
        store.state = next;
        // Nothing to send: never leave an earlier (possibly failed) answer in `pending`.
        if (!ops.length) { store.pending = Promise.resolve(true); return { ok: true, result: result }; }
        generation++;
        waiting++;
        var failuresBefore = failures;
        queue = queue.then(function () {
          // An earlier change in the queue failed: this one was built on it.
          if (failures !== failuresBefore) { waiting--; return false; }
          return ops.reduce(function (chain, op) {
            return chain.then(function () { return send(op); });
          }, Promise.resolve()).then(function () {
            confirmed = next;
            waiting--;
            if (!waiting) refresh();
            return true;
          }, function (err) {
            waiting--;
            failures++;
            generation++;
            // Never leave a refused change on screen or in the next comparison.
            if (confirmed) store.state = confirmed;
            if (err && err.kind === 'not_authenticated') opts.onSignedOut();
            else {
              if (onFail) onFail(err, messageFor(err)); else opts.onError(err, messageFor(err));
              opts.onUpdate();
              refresh();
            }
            return false;
          });
        });
        store.pending = queue;
        return { ok: true, result: result };
      },

      refresh: function () { return refresh(); },
      isBusy: function () { return waiting > 0; },
      adopt: function () { return false; },
      reset: function () { return { ok: false, message: MESSAGES.forbidden }; },

      canWrite: function () { return !!store.me && !store.me.isManager; },
      isMe: function (devId) { return !!store.me && store.me.id === devId; },
      canEditProject: function (p) {
        return store.canWrite() && (store.me.isAdmin || [p.createdBy, p.primaryDeveloperId, p.backupDeveloperId].indexOf(store.me.id) !== -1 || !p.createdBy);
      },
      canDeleteProject: function (p) { return store.canWrite() && (store.me.isAdmin || !p.createdBy || p.createdBy === store.me.id); },
      canEditTask: function (t) {
        return store.canWrite() && (store.me.isAdmin || !t.createdBy || t.createdBy === store.me.id || t.assigneeId === store.me.id);
      },
      canDeleteTask: function (t) { return store.canWrite() && (store.me.isAdmin || !t.createdBy || t.createdBy === store.me.id); },
      canRelease: function (r) { return store.canWrite() && (store.me.isAdmin || r.developerId === store.me.id); }
    };

    function send(op) {
      var args = { p_token: opts.token };
      if (op.id) args.p_id = op.id;
      else {
        args.p_data = op.data;
        // The version this edit was based on; the server refuses a stale one.
        if (!op.isNew && revs[op.data.id] !== undefined) args.p_data.rev = revs[op.data.id];
      }
      return opts.call(op.rpc, args).then(function (res) {
        if (res && res.rev !== undefined) revs[op.data.id] = res.rev;
      });
    }

    function refresh() {
      if (waiting) return Promise.resolve(false);
      return store.load().then(function (changed) {
        if (changed) opts.onUpdate();
        return changed;
      }, function (err) {
        if (err && err.kind === 'not_authenticated') opts.onSignedOut();
        else opts.onError(err, messageFor(err));
        return false;
      });
    }

    return store;
  }

  return { createSharedStore: createSharedStore, operations: operations, messageFor: messageFor, MESSAGES: MESSAGES };
});
