/*
 * Team Workspace — member-code login client (no dependencies).
 *
 * Talks to the `tw_*` endpoints of the Supabase Data API with the publishable
 * key only. The key identifies the app, not a person: identity comes from the
 * session token returned by a successful login, which the server checks on
 * every call. Codes are never checked in the browser beyond their format.
 *
 * Loaded as a classic script (window.TWAuth) and as CommonJS in Node tests.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TWAuth = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var CODE_LENGTH = 16;

  /**
   * Normalises what a person typed: Arabic-Indic / Persian digits become
   * ASCII, spaces and dashes are removed. Leading zeros are kept (strings).
   * @returns {{ code: string, error: string }}
   */
  function normalizeCode(input) {
    var s = String(input == null ? '' : input)
      .replace(/[٠-٩]/g, function (d) { return String(d.charCodeAt(0) - 0x0660); })
      .replace(/[۰-۹]/g, function (d) { return String(d.charCodeAt(0) - 0x06F0); })
      // Spaces, dashes and the invisible direction marks that come with text
      // copied from Arabic chats.
      .replace(/[\s\-\u2010-\u2015\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '');
    if (!s) return { code: '', error: 'أدخل رمز الدخول المكوّن من 16 رقماً.' };
    if (!/^[0-9]+$/.test(s)) return { code: '', error: 'رمز الدخول يتكوّن من أرقام فقط.' };
    if (s.length !== CODE_LENGTH) return { code: '', error: 'رمز الدخول يتكوّن من 16 رقماً بالضبط (أدخلت ' + s.length + ').' };
    return { code: s, error: '' };
  }

  function AuthError(kind, status) {
    var e = new Error(kind);
    e.name = 'AuthError';
    e.kind = kind; // invalid_credentials | rate_limited | not_authenticated | forbidden | network | server | not_configured | unavailable
    e.status = status || 0;
    return e;
  }

  var MESSAGES = {
    invalid_credentials: 'رمز الدخول غير صحيح.',
    invalid_format: 'رمز الدخول يتكوّن من 16 رقماً.',
    rate_limited: 'محاولات كثيرة غير ناجحة. انتظر بضع دقائق ثم حاول مرة أخرى.',
    not_authenticated: 'انتهت الجلسة أو أُلغيت. سجّل الدخول مرة أخرى.',
    forbidden: 'هذا الإجراء متاح لمسؤول الفريق فقط.',
    network: 'تعذّر الاتصال بالخادم. تحقّق من الاتصال وحاول مرة أخرى.',
    server: 'حدث خطأ في الخادم. حاول مرة أخرى لاحقاً.',
    not_configured: 'لم يُضبط الاتصال بالخادم بعد (js/supabase-config.js).',
    unavailable: 'هذه الخدمة غير مفعّلة على خادم التطوير بعد.'
  };

  /** What the login page says after each kind of sign-out. */
  var SIGN_OUT = {
    revoked: 'سُجّل خروجك، وأكّد الخادم إلغاء الجلسة.',
    local: 'أُزيلت الجلسة من هذا المتصفح فقط. لم يؤكّد الخادم إلغاءها، فقد تبقى صالحة حتى تنتهي مدتها (12 ساعة على الأكثر) أو يستبدل قائد الفريق رمزك.'
  };

  function messageFor(err) { return MESSAGES[(err && err.kind) || 'server'] || MESSAGES.server; }

  /**
   * @param cfg { url: 'https://<ref>.supabase.co', publishableKey: string, fetch?: fn }
   */
  function createClient(cfg) {
    cfg = cfg || {};
    var doFetch = cfg.fetch || (typeof fetch === 'function' ? fetch.bind(null) : null);
    var configured = !!(cfg.url && cfg.publishableKey && /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(cfg.url));

    function rpc(name, args) {
      if (!configured) return Promise.reject(AuthError('not_configured'));
      // A request that hangs counts as a network failure, not as a sign-out.
      var abort = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = abort ? setTimeout(function () { abort.abort(); }, cfg.timeoutMs || 15000) : null;
      return doFetch(cfg.url + '/rest/v1/rpc/' + name, {
        signal: abort ? abort.signal : undefined,
        method: 'POST',
        headers: { apikey: cfg.publishableKey, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(args),
        credentials: 'omit',
        cache: 'no-store',
        referrerPolicy: 'no-referrer'
      }).then(function (res) {
        return res.text().then(function (text) {
          var body = null;
          try { body = text ? JSON.parse(text) : null; } catch (e) { body = null; }
          if (res.ok) return body;
          var msg = body && (body.message || '');
          if (/not_authenticated/.test(msg)) throw AuthError('not_authenticated', res.status);
          if (/forbidden/.test(msg)) throw AuthError('forbidden', res.status);
          // The endpoint does not exist on the server (migration not applied).
          if (res.status === 404 && body && body.code === 'PGRST202') throw AuthError('unavailable', res.status);
          var known = /^(conflict|duplicate|invalid|has_others_work)$/.exec(msg);
          if (known) throw AuthError(known[1], res.status);
          // Constraint violations (lengths, formats) are a rejected value, not an outage.
          if (body && /^(22|23)/.test(body.code || '')) throw AuthError('invalid', res.status);
          throw AuthError('server', res.status);
        });
      }, function () { throw AuthError('network'); }).finally(function () { clearTimeout(timer); });
    }

    return {
      configured: configured,
      /** Any other `tw_*` endpoint. */
      call: rpc,
      /**
       * Resolves { token, deviceToken, expiresAt, member } or rejects with an
       * AuthError. `deviceToken` (from an earlier login on this browser) only
       * selects the rate-limit allowance; it never grants access.
       */
      login: function (rawCode, deviceToken) {
        var n = normalizeCode(rawCode);
        if (n.error) return Promise.reject(AuthError('invalid_format'));
        var args = { p_code: n.code };
        if (deviceToken) args.p_device = deviceToken;
        return rpc('tw_login', args).then(function (body) {
          if (!body || body.ok !== true) throw AuthError(body && body.error === 'rate_limited' ? 'rate_limited' : 'invalid_credentials');
          return { token: body.session_token, deviceToken: body.device_token, expiresAt: body.expires_at, member: body.member };
        });
      },
      session: function (token) { return rpc('tw_session', { p_token: token }).then(function (b) { return b.member; }); },
      members: function (token) { return rpc('tw_members', { p_token: token }); },
      logout: function (token) { return rpc('tw_logout', { p_token: token }); }
    };
  }

  /**
   * Decides what the login page may show. States:
   *   signed-out  no session            checking  waiting for the server
   *   signed-in   server confirmed it   retry     could not ask; token kept
   * Only an explicit `not_authenticated` answer discards the token, and
   * protected data is handed out only in `signed-in`.
   *
   * @param opts { client, getToken, setToken, getDevice, setDevice, onChange }
   */
  function createSessionController(opts) {
    var client = opts.client;
    var generation = 0; // ignores answers that arrive after a newer action

    function emit(state, extra) {
      var view = { state: state };
      for (var k in extra) view[k] = extra[k];
      opts.onChange(view);
      return view;
    }
    /** tone: '' | 'error' (session ended) | 'success' (server revoked it) | 'warning' (this browser only). */
    function signOut(message, tone, serverRevoked) {
      opts.setToken(null);
      return emit('signed-out', { message: message || '', tone: message ? tone || 'error' : '', serverRevoked: !!serverRevoked });
    }

    function check() {
      var token = opts.getToken();
      if (!token) return Promise.resolve(emit('signed-out', { message: '' }));
      var mine = ++generation;
      emit('checking');
      return client.session(token).then(function (member) {
        return client.members(token).then(function (members) {
          if (mine !== generation) return;
          return emit('signed-in', { member: member, members: members });
        });
      }).catch(function (err) {
        if (mine !== generation) return;
        if (err && err.kind === 'not_authenticated') return signOut(messageFor(err), 'error');
        return emit('retry', { message: messageFor(err) });
      });
    }

    return {
      check: check,
      login: function (code) {
        var mine = ++generation;
        return client.login(code, opts.getDevice()).then(function (res) {
          if (mine !== generation) return;
          opts.setToken(res.token);
          if (res.deviceToken) opts.setDevice(res.deviceToken);
          return check();
        });
      },
      /** Signs out on the server. If that cannot be confirmed, keeps the token to retry. */
      logout: function () {
        var token = opts.getToken();
        if (!token) return Promise.resolve(signOut(''));
        var mine = ++generation;
        return client.logout(token).then(function () {
          if (mine !== generation) return;
          return signOut(SIGN_OUT.revoked, 'success', true);
        }, function () {
          if (mine !== generation) return;
          return emit('retry', { message: 'تعذّر تسجيل الخروج من الخادم، وما زالت الجلسة قائمة. أعد المحاولة.', logoutPending: true });
        });
      },
      /** Forget the token on this device only, without reaching the server.
          The page says so: the server may still accept that session until it
          expires or the member's code is replaced. */
      forget: function () { generation++; return signOut(SIGN_OUT.local, 'warning', false); }
    };
  }

  return { createSessionController: createSessionController, CODE_LENGTH: CODE_LENGTH, normalizeCode: normalizeCode, createClient: createClient, messageFor: messageFor, MESSAGES: MESSAGES, SIGN_OUT: SIGN_OUT };
});
