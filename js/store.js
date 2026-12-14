/*
 * Team Workspace — storage for the local demo (no DOM access).
 *
 * The rule that protects existing data: stored text is never overwritten if
 * doing so would lose something, unless a byte-for-byte backup of it has been
 * written and read back first. The rule is checked on every save, so a backup
 * that failed (for example on a full quota) is retried, not forgotten.
 *
 * Loaded as a classic script (window.TWStore) and as CommonJS in Node tests.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TWStore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MSG = {
    quota: 'مساحة التخزين في هذا المتصفح ممتلئة، لذلك لم يُحفظ التغيير. جرّب صورة أصغر أو احذف بيانات غير ضرورية.',
    write: 'تعذّر حفظ التغيير في هذا المتصفح، لذلك لم يُطبَّق.',
    backup: 'لم يُحفظ التغيير: يجب أولاً أخذ نسخة احتياطية من البيانات السابقة، وتعذّر ذلك. بياناتك الأصلية لم تُمَسّ. حرّر مساحة في المتصفح ثم أعد المحاولة.',
    newer: 'لم يُحفظ التغيير: البيانات المحفوظة من إصدار أحدث من التطبيق (ربما من تبويب آخر). أعد تحميل الصفحة.'
  };

  function hash(text) {
    var h = 5381;
    for (var i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  /**
   * Copies raw stored text to a backup key and reads it back to confirm.
   * Never overwrites a different earlier backup. Returns the key used, or null.
   */
  function backupRaw(storage, baseKey, raw, suffix) {
    try {
      var key = baseKey + ':' + suffix;
      var current = storage.getItem(key);
      if (current !== null && current !== raw) {
        key += '-' + hash(raw);
        current = storage.getItem(key);
        if (current !== null && current !== raw) key += '-' + Date.now();
      }
      if (current !== raw) storage.setItem(key, raw);
      return storage.getItem(key) === raw ? key : null;
    } catch (e) {
      return null;
    }
  }

  /**
   * @param C          the core module (js/core.js)
   * @param getStorage returns a Storage-like object; may throw or return null
   */
  function createStore(C, getStorage) {
    var store = {
      state: null,
      mode: 'local', // 'local' | 'memory'
      // Why we run from memory: 'unavailable' (no localStorage), or the saved
      // data is protected from being overwritten: 'newer' / 'unreadable'.
      memoryReason: '',
      storage: null,
      safeRaw: null, // stored text that is known to be safe to overwrite
      notices: [],

      init: function () {
        this.notices = [];
        var storage = null;
        var raw = null;
        try {
          storage = getStorage() || null;
          // Reading comes first: a full quota must not hide existing data.
          raw = storage ? storage.getItem(C.STORAGE_KEY) : null;
          if (storage && raw === null) {
            storage.setItem('__tw_probe__', '1');
            storage.removeItem('__tw_probe__');
          }
        } catch (e) {
          storage = null;
        }

        if (!storage) {
          this.useMemory('unavailable');
          this.notices.push({ kind: 'memory' });
          return;
        }
        this.storage = storage;
        this.mode = 'local';

        if (raw === null) {
          this.state = C.createSeed(new Date());
          this.persist(this.state);
          return;
        }

        var read = C.readStoredState(raw);
        if (read.kind === 'ok') {
          // Loading never rewrites storage; the cleaned form is saved with the next change.
          this.state = read.state;
          var backupKey = null;
          if (read.lossy) {
            backupKey = backupRaw(storage, C.STORAGE_KEY, raw, 'before-cleanup-backup');
            if (backupKey) this.safeRaw = raw;
            else this.notices.push({ kind: 'backup-failed' });
          } else {
            this.safeRaw = raw;
          }
          if (read.dropped > 0) this.notices.push({ kind: 'dropped', count: read.dropped, backupKey: backupKey });
          if (read.repaired > 0) this.notices.push({ kind: 'repaired', count: read.repaired });
          return;
        }

        if (read.kind === 'newer') {
          this.useMemory('newer');
          this.notices.push({ kind: 'newer', version: read.version });
          return;
        }

        // Unreadable: replace it only after a verified backup exists.
        var corruptKey = backupRaw(storage, C.STORAGE_KEY, raw, 'corrupt-backup');
        if (!corruptKey) {
          this.useMemory('unreadable');
          this.notices.push({ kind: 'unreadable' });
          return;
        }
        this.safeRaw = raw;
        this.state = C.createSeed(new Date());
        var saved = this.persist(this.state);
        this.notices.push({ kind: 'corrupt', backupKey: corruptKey, saved: saved.ok });
        if (!saved.ok) this.useMemory('unreadable');
      },

      useMemory: function (reason) {
        this.mode = 'memory';
        this.memoryReason = reason;
        this.state = C.createSeed(new Date());
      },

      /** Is it safe to replace what is stored right now? Backs it up if needed. */
      guard: function () {
        var current = this.storage.getItem(C.STORAGE_KEY);
        if (current === null || current === this.safeRaw) return { ok: true };
        var read = C.readStoredState(current);
        if (read.kind === 'newer') return { ok: false, message: MSG.newer };
        if (read.kind === 'ok' && !read.lossy) return { ok: true };
        var suffix = read.kind === 'ok' ? 'before-cleanup-backup' : 'corrupt-backup';
        var key = backupRaw(this.storage, C.STORAGE_KEY, current, suffix);
        if (!key) return { ok: false, message: MSG.backup };
        this.safeRaw = current;
        return { ok: true };
      },

      persist: function (next) {
        if (this.mode !== 'local') return { ok: true };
        try {
          var safe = this.guard();
          if (!safe.ok) return safe;
          var text = JSON.stringify(next);
          this.storage.setItem(C.STORAGE_KEY, text);
          this.safeRaw = text;
          return { ok: true };
        } catch (e) {
          var quota = e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014);
          return { ok: false, message: quota ? MSG.quota : MSG.write };
        }
      },

      /** Applies `mutator` to a copy of the state and persists it atomically. */
      commit: function (mutator) {
        var next = typeof structuredClone === 'function' ? structuredClone(this.state) : JSON.parse(JSON.stringify(this.state));
        var result = mutator(next);
        var saved = this.persist(next);
        if (!saved.ok) return saved;
        this.state = next;
        return { ok: true, result: result };
      },

      /** Another tab wrote `text`. Shows it if readable; saving stays guarded. */
      adopt: function (text) {
        var read = C.readStoredState(text);
        if (read.kind !== 'ok') return false;
        this.state = read.state;
        return true;
      },

      /**
       * Restores sample data (an explicit user action). Protected data is
       * backed up first; data from a newer version too.
       */
      reset: function () {
        var seed = C.createSeed(new Date());
        var backupKey = null;
        if (this.storage && (this.mode === 'local' || this.memoryReason !== 'unavailable')) {
          var current = null;
          try { current = this.storage.getItem(C.STORAGE_KEY); } catch (e) { return { ok: false, message: MSG.write }; }
          if (this.mode === 'memory' && current !== null) {
            var suffix = this.memoryReason === 'newer' ? 'newer-version-backup' : 'corrupt-backup';
            backupKey = backupRaw(this.storage, C.STORAGE_KEY, current, suffix);
            if (!backupKey) return { ok: false, message: MSG.backup };
            this.safeRaw = current;
            this.mode = 'local';
            var written = this.persist(seed);
            if (!written.ok) { this.mode = 'memory'; return written; }
            this.memoryReason = '';
            this.state = seed;
            return { ok: true, backupKey: backupKey };
          }
        }
        var saved = this.persist(seed);
        if (!saved.ok) return saved;
        this.state = seed;
        return { ok: true };
      }
    };
    return store;
  }

  return { createStore: createStore, backupRaw: backupRaw };
});
