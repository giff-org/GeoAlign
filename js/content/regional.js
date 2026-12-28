(function () {
  // Never run inside dedicated third-party security / verification challenge sandboxes.
  const SECURITY_CHALLENGE_DOMAINS = [
    'challenges.cloudflare.com',
    'cloudflarechallenge.com',
    'cloudflarecaptcha.com',
    'hcaptcha.com',
    'recaptcha.net',
    'arkoselabs.com',
    'funcaptcha.com',
  ];
  function isSecurityChallengeHost(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
    return !!host && SECURITY_CHALLENGE_DOMAINS.some((domain) => host === domain || host.endsWith('.' + domain));
  }
  try {
    if (typeof location !== 'undefined' && isSecurityChallengeHost(location.hostname)) return;
  } catch {
    /* Restricted location access */
  }

  // Run only in the page world. No storage, host list, coordinates or IP addresses cross this boundary.
  // One self-contained implementation for Window and WorkerGlobalScope. It has no extension APIs.
  function installRegional({ locale, timeZone }) {
    const NativeDate = Date;
    const DateFormat = Intl.DateTimeFormat;
    const navInstance = typeof navigator !== 'undefined' ? navigator : null;
    const navProto = navInstance ? Object.getPrototypeOf(navInstance) : null;
    const undo = [];

    function method(name, length, fn) {
      const wrapped = {
        [name](...args) {
          return Reflect.apply(fn, this, args);
        },
      }[name];
      if (typeof length === 'number' && wrapped.length !== length) {
        Object.defineProperty(wrapped, 'length', { value: length, configurable: true });
      }
      return wrapped;
    }

    function replace(target, key, value) {
      const original = Object.getOwnPropertyDescriptor(target, key);
      if (!original?.configurable) return;
      Object.defineProperty(target, key, { ...original, ...value });
      undo.push(() => {
        const current = Object.getOwnPropertyDescriptor(target, key);
        if (current?.configurable && current.value === value.value && current.get === value.get)
          Object.defineProperty(target, key, original);
      });
    }

    function replaceMethod(target, key, fn) {
      const original = Object.getOwnPropertyDescriptor(target, key);
      if (!original?.configurable || typeof original.value !== 'function') return;
      replace(target, key, { value: method(key, original.value.length, fn) });
    }

    function replaceGetter(target, key, fn) {
      const original = Object.getOwnPropertyDescriptor(target, key);
      if (!original?.configurable || typeof original.get !== 'function') return;
      const origGet = original.get;
      replace(target, key, {
        get: method('get ' + key, 0, function () {
          if (navProto && target === navProto && this !== navInstance) {
            throw new TypeError('Illegal invocation');
          }
          Reflect.apply(origGet, this, []);
          return Reflect.apply(fn, this, []);
        }),
      });
    }

    function defaults(locale, timeZone) {
      if (locale && navProto) {
        const languages = Object.freeze([locale]);
        replaceGetter(navProto, 'language', () => locale);
        replaceGetter(navProto, 'languages', () => languages);
      }
      // Defaults may be overridden by an explicit locale or timeZone on each call.
      function argsFor(args, date) {
        const [locales, options, ...rest] = args;
        const nextLocales =
          locale && (locales === undefined || (Array.isArray(locales) && !locales.length)) ? locale : locales;
        let nextOptions = options;
        if (date && timeZone && options !== null && options?.timeZone === undefined) {
          nextOptions = Object.create(options === undefined ? null : Object(options), {
            timeZone: { value: timeZone, enumerable: true, configurable: true, writable: true },
          });
        }
        if (nextLocales === locales && nextOptions === options) return args;
        if (nextOptions === undefined && !rest.length) {
          return nextLocales === undefined ? [] : [nextLocales];
        }
        return [nextLocales, nextOptions, ...rest];
      }
      for (const name of [
        'DateTimeFormat',
        'NumberFormat',
        'Collator',
        'RelativeTimeFormat',
        'ListFormat',
        'PluralRules',
        'DisplayNames',
        'Segmenter',
        'DurationFormat',
      ]) {
        const date = name === 'DateTimeFormat';
        if (!Intl[name] || (date && typeof window !== 'undefined') || (!date && !locale)) continue;
        replace(Intl, name, {
          value: new Proxy(Intl[name], {
            apply: (target, self, args) => Reflect.apply(target, self, argsFor(args, date)),
            construct: (target, args, ctor) => Reflect.construct(target, argsFor(args, date), ctor),
          }),
        });
      }
      for (const type of [NativeDate, Number, BigInt]) {
        const date = type === NativeDate;
        if (!date && !locale) continue;
        for (const name of date ? ['toLocaleString', 'toLocaleTimeString', 'toLocaleDateString'] : ['toLocaleString']) {
          const original = type.prototype[name];
          replaceMethod(type.prototype, name, function (...args) {
            return Reflect.apply(original, this, argsFor(args, date));
          });
        }
      }
    }

    function localTime(timeZone) {
      // Modern pages may read Temporal directly instead of Date or Intl.
      const now = globalThis.Temporal?.Now;
      if (now) {
        replaceMethod(now, 'timeZoneId', () => timeZone);
        for (const key of ['plainDateTimeISO', 'zonedDateTimeISO', 'plainDateISO', 'plainTimeISO']) {
          const original = now[key];
          replaceMethod(now, key, (zone = timeZone) => original(zone));
        }
      }

      // Derive the offset at the supplied instant, including DST and fractional offsets.
      const zone = new DateFormat('en-US', { timeZone, timeZoneName: 'longOffset' });
      const zoneName = new DateFormat('en-US', { timeZone, timeZoneName: 'long' });
      const nameAt = (formatter, ms) => formatter.formatToParts(ms).find((part) => part.type === 'timeZoneName').value;
      function offset(ms) {
        if (!Number.isFinite(ms)) return NaN;
        const match = /GMT([+-])(\d+):(\d+)/.exec(nameAt(zone, ms));
        return match ? (match[1] === '+' ? -1 : 1) * (+match[2] * 60 + +match[3]) : 0;
      }
      const proto = NativeDate.prototype;
      const origGetTime = proto.getTime;
      const origSetTime = proto.setTime;
      const epoch = (date) => Reflect.apply(origGetTime, date, []);
      const wall = (date) => {
        const ms = epoch(date);
        return new NativeDate(ms - offset(ms) * 60000);
      };
      // Convert local calendar fields back to an instant. Prefer the earlier occurrence
      // during a repeated hour and advance through a spring-forward gap.
      function instant(ms) {
        if (!Number.isFinite(ms)) return NaN;
        if (now) {
          const local = new NativeDate(ms);
          return Temporal.ZonedDateTime.from({
            timeZone,
            year: local.getUTCFullYear(),
            month: local.getUTCMonth() + 1,
            day: local.getUTCDate(),
            hour: local.getUTCHours(),
            minute: local.getUTCMinutes(),
            second: local.getUTCSeconds(),
            millisecond: local.getUTCMilliseconds(),
          }).epochMilliseconds;
        }
        const earlier = offset(ms - 86400000);
        const later = offset(ms + 86400000);
        const first = ms + earlier * 60000;
        return earlier === later || offset(first) === earlier || earlier > later ? first : ms + later * 60000;
      }
      replaceMethod(proto, 'getTimezoneOffset', function () {
        return offset(epoch(this));
      });
      for (const field of ['FullYear', 'Month', 'Date', 'Day', 'Hours', 'Minutes', 'Seconds', 'Milliseconds']) {
        replaceMethod(proto, 'get' + field, function () {
          return wall(this)['getUTC' + field]();
        });
        if (field === 'Day') continue;
        replaceMethod(proto, 'set' + field, function (...args) {
          const local = wall(this);
          return Reflect.apply(origSetTime, this, [instant(local['setUTC' + field](...args))]);
        });
      }
      replaceMethod(proto, 'getYear', function () {
        return wall(this).getUTCFullYear() - 1900;
      });

      function display(date, part) {
        const ms = epoch(date);
        if (!Number.isFinite(ms)) return 'Invalid Date';
        const utc = wall(date).toUTCString().split(' ');
        const day = [utc[0].slice(0, 3), utc[2], utc[1], utc[3]].join(' ');
        const suffix = nameAt(zone, ms).replace(':', '');
        const time = utc[4] + ' ' + (suffix === 'GMT' ? 'GMT+0000' : suffix) + ' (' + nameAt(zoneName, ms) + ')';
        return part === 'Date' ? day : part === 'Time' ? time : day + ' ' + time;
      }
      for (const part of ['', 'Date', 'Time']) {
        replaceMethod(proto, 'to' + part + 'String', function () {
          return display(this, part);
        });
      }

      // Absolute timestamps, date-only ISO strings and explicit offsets retain native semantics.
      const parse = method('parse', NativeDate.parse.length, (s) =>
        typeof s === 'string' && /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(s)
          ? instant(NativeDate.parse(s + 'Z'))
          : NativeDate.parse(s),
      );
      const proxy = new Proxy(NativeDate, {
        apply: () => display(new NativeDate()),
        get: (target, key, receiver) => (key === 'parse' ? parse : Reflect.get(target, key, receiver)),
        construct(target, args, ctor) {
          if (args.length > 1) args = [instant(target.UTC(...args))];
          else if (typeof args[0] === 'string') args = [parse(args[0])];
          return Reflect.construct(target, args, ctor);
        },
      });
      replace(globalThis, 'Date', { value: proxy });
      replace(proto, 'constructor', { value: proxy });
    }

    if (locale || timeZone) defaults(locale, timeZone);
    if (timeZone) localTime(timeZone);
    return () => {
      while (undo.length) undo.pop()();
    };
  }

  let applied = '';
  let sessionRestore;
  let profileRestore;
  const NativeFormat = Intl.DateTimeFormat;
  const nativeFormatProto = NativeFormat.prototype;
  const nativeFormatDesc = Object.getOwnPropertyDescriptor(nativeFormatProto, 'format');
  let active = {};

  // Snapshot ECMA-402 DateTimeFormat arguments once at construction so caller mutations to
  // options or locale arrays after construction never corrupt lazy rebuilds or throw RangeError.
  const DTF_OPTION_KEYS = [
    'localeMatcher',
    'calendar',
    'numberingSystem',
    'hour12',
    'hourCycle',
    'timeZone',
    'era',
    'year',
    'month',
    'day',
    'dayPeriod',
    'hour',
    'minute',
    'second',
    'fractionalSecondDigits',
    'timeZoneName',
    'formatMatcher',
    'dateStyle',
    'timeStyle',
    'weekday',
  ];

  // A page can keep its formatter (or the bound format callback) across profile switches.
  // Keep native instances, lazily rebuilding only those that used a changed default.
  const formats = new WeakMap();

  function constructTrackedFormat(invokeNative, args) {
    const [rawLocales, rawOptions] = args;
    if (
      rawOptions !== undefined &&
      (rawOptions === null || (typeof rawOptions !== 'object' && typeof rawOptions !== 'function'))
    ) {
      return invokeNative(args);
    }
    const locales = Intl.getCanonicalLocales(rawLocales);
    let options;
    let autoZone = true;
    if (rawOptions !== undefined) {
      options = Object.create(null);
      for (const key of DTF_OPTION_KEYS) {
        const val = rawOptions[key];
        if (val !== undefined) {
          options[key] =
            key === 'hour12' ? Boolean(val) : key === 'fractionalSecondDigits' ? Number(val) : String(val);
        }
      }
      autoZone = options.timeZone === undefined;
    }
    const normalizedArgs = options === undefined ? [locales] : [locales, options];
    const instance = invokeNative(normalizedArgs);
    const autoLocale = locales.length === 0;
    if (autoLocale || autoZone) {
      formats.set(instance, { locales, options, autoLocale, autoZone });
    }
    return instance;
  }

  function current(instance) {
    const state = formats.get(instance);
    if (!state) return instance;
    const locale = state.autoLocale ? active.locale : state.locales;
    const zone = state.autoZone ? active.timeZone : undefined;
    if (!zone && (!state.autoLocale || !locale)) return instance;
    if (state.locale !== locale || state.zone !== zone) {
      let rebuildOptions = state.options;
      if (zone) {
        rebuildOptions = Object.assign(Object.create(null), state.options, { timeZone: zone });
      }
      state.formatter = new NativeFormat(locale, rebuildOptions);
      state.zone = zone;
      state.locale = locale;
    }
    return state.formatter;
  }

  function installWindowDateTimeFormat() {
    const undo = [];
    function replaceDesc(target, key, desc) {
      const original = Object.getOwnPropertyDescriptor(target, key);
      if (!original?.configurable) return;
      Object.defineProperty(target, key, { ...original, ...desc });
      undo.push(() => {
        const cur = Object.getOwnPropertyDescriptor(target, key);
        if (cur?.configurable && cur.value === desc.value && cur.get === desc.get) {
          Object.defineProperty(target, key, original);
        }
      });
    }

    if (nativeFormatDesc?.get) {
      const formatGetter = {
        ['get format']() {
          const state = formats.get(this);
          if (!state) return nativeFormatDesc.get.call(this);
          return (state.bound ??= { format: (date) => nativeFormatDesc.get.call(current(this))(date) }.format);
        },
      }['get format'];
      replaceDesc(nativeFormatProto, 'format', { get: formatGetter });
    }

    for (const name of ['formatToParts', 'formatRange', 'formatRangeToParts', 'resolvedOptions']) {
      const origDesc = Object.getOwnPropertyDescriptor(nativeFormatProto, name);
      if (!origDesc?.configurable || typeof origDesc.value !== 'function') continue;
      const origMethod = origDesc.value;
      const wrapped = {
        [name](...args) {
          return Reflect.apply(origMethod, current(this), args);
        },
      }[name];
      if (wrapped.length !== origMethod.length) {
        Object.defineProperty(wrapped, 'length', { value: origMethod.length, configurable: true });
      }
      replaceDesc(nativeFormatProto, name, { value: wrapped });
    }

    const proxy = new Proxy(NativeFormat, {
      apply: (target, receiver, args) =>
        constructTrackedFormat((normArgs) => Reflect.apply(target, receiver, normArgs), args),
      construct: (target, args, ctor) =>
        constructTrackedFormat((normArgs) => Reflect.construct(target, normArgs, ctor), args),
    });
    replaceDesc(Intl, 'DateTimeFormat', { value: proxy });

    return () => {
      while (undo.length) undo.pop()();
    };
  }

  // Dedicated workers run in a separate realm. Bootstrap only same-origin scripts on
  // documents where the browser has confirmed the absence of a CSP response header.
  function prepareWorker(url, module) {
    const resolve = (path) => new URL(path, url).href;
    const fetch = self.fetch.bind(self);
    self.fetch = (input, init) => fetch(typeof input === 'string' ? resolve(input) : input, init);
    if (!module) {
      const load = self.importScripts.bind(self);
      self.importScripts = (...paths) => load(...paths.map(resolve));
    }
  }

  const timing = performance.getEntriesByType('navigation')[0]?.serverTiming || [];
  const allowWorkers = !!(window.Worker && timing.some((entry) => entry.name === 'geoalign_worker'));
  // Keep blob sources available across non-empty regional profile switches until revokeObjectURL or full deactivation.
  const blobs = new Map();

  function installWorkerHook() {
    if (!allowWorkers) return () => {};
    const undo = [];
    function replaceDesc(target, key, value) {
      const original = Object.getOwnPropertyDescriptor(target, key);
      if (!original?.configurable) return;
      Object.defineProperty(target, key, { ...original, value });
      undo.push(() => {
        const cur = Object.getOwnPropertyDescriptor(target, key);
        if (cur?.configurable && cur.value === value) Object.defineProperty(target, key, original);
      });
    }

    const Original = window.Worker;
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const create = origCreate.bind(URL);
    const revoke = origRevoke.bind(URL);
    const bootstrap = installRegional.toString();
    const prepare = prepareWorker.toString();

    const createObjectURL = {
      createObjectURL(source) {
        const url = Reflect.apply(origCreate, URL, arguments);
        if (source instanceof Blob) blobs.set(url, source);
        return url;
      },
    }.createObjectURL;
    const revokeObjectURL = {
      revokeObjectURL(url) {
        const result = Reflect.apply(origRevoke, URL, arguments);
        blobs.delete(String(url));
        return result;
      },
    }.revokeObjectURL;

    replaceDesc(URL, 'createObjectURL', createObjectURL);
    replaceDesc(URL, 'revokeObjectURL', revokeObjectURL);

    const workerProxy = new Proxy(Original, {
      construct(target, args, ctor) {
        const [input, options] = args;
        const native = () => Reflect.construct(target, args, ctor);
        if (
          !applied ||
          applied === '{}' ||
          !input ||
          isSecurityChallengeHost(location.hostname) ||
          document.querySelector('meta[http-equiv="Content-Security-Policy" i]')
        )
          return native();
        const url = new URL(input, document.baseURI);
        if (isSecurityChallengeHost(url.hostname)) return native();
        const blob = blobs.get(url.href);
        if (url.origin !== location.origin || (!blob && !/^https?:$/.test(url.protocol))) return native();
        const module = options?.type === 'module';
        const script = (parts) => create(new Blob(parts, { type: 'text/javascript' }));
        const src = JSON.stringify(url.href);
        const setup = ['(' + bootstrap + ')(' + applied + ');\n'];
        if (!blob) setup.push('(' + prepare + ')(' + src + ',' + module + ');\n');
        // Static module dependencies run in order before queued messages are delivered.
        // An asynchronous import here would lose the first postMessage from the parent.
        let prelude;
        let entry;
        if (module) {
          prelude = script([...setup, 'URL.revokeObjectURL(import.meta.url);']);
          entry = script(['import ' + JSON.stringify(prelude) + ';\n', blob || 'import ' + src + ';']);
        } else {
          entry = script([...setup, blob || 'importScripts(' + src + ');']);
        }
        try {
          const worker = Reflect.construct(target, [entry, options], ctor);
          if (prelude) worker.addEventListener('error', () => revoke(prelude), { once: true });
          return worker;
        } catch (error) {
          if (prelude) revoke(prelude);
          throw error;
        } finally {
          revoke(entry);
        }
      },
    });
    replaceDesc(window, 'Worker', workerProxy);

    return () => {
      while (undo.length) undo.pop()();
    };
  }

  function apply(detail) {
    if (typeof detail !== 'string') return;
    try {
      const { locale, timeZone } = JSON.parse(detail);
      const next = JSON.stringify({ timeZone, locale });
      if (next === applied) return;
      if (locale || timeZone) new NativeFormat(locale, { timeZone });

      profileRestore?.();
      profileRestore = undefined;
      active = { locale, timeZone };
      applied = next;

      // Leave all page built-ins 100% untouched when no regional override is active.
      if (!locale && !timeZone) {
        sessionRestore?.();
        sessionRestore = undefined;
        return;
      }

      if (!sessionRestore) {
        const undoFormat = installWindowDateTimeFormat();
        const undoWorker = installWorkerHook();
        sessionRestore = () => {
          blobs.clear();
          undoWorker();
          undoFormat();
        };
      }
      profileRestore = installRegional(active);
    } catch {
      // Ignore malformed page events.
    }
  }

  window.addEventListener('geoalign-regional', (event) => apply(event.detail));
  // Inline frames have no response headers. Inherit only from a same-origin, non-opaque parent.
  window.addEventListener('geoalign-inherit', (event) => {
    if (event.detail && typeof event.detail === 'object') event.detail.value = applied;
  });

  const marker = timing.findLast((item) => item.name === 'geoalign_region');
  if (marker) {
    const [timeZone, locale] = marker.description.split('|');
    if (timeZone || locale) {
      apply(JSON.stringify({ timeZone: timeZone || undefined, locale: locale || undefined }));
    }
  } else if (
    parent !== window &&
    /^(about:|blob:)/.test(location.protocol) &&
    window.origin &&
    window.origin !== 'null'
  ) {
    try {
      const detail = {};
      parent.dispatchEvent(new CustomEvent('geoalign-inherit', { detail }));
      if (detail.value) apply(detail.value);
    } catch {
      // Sandboxed or cross-origin frames rely on their own isolated-world policy.
    }
  }

  // Capture page-observable startup time zone AFTER synchronous bootstrap so the underlying OS
  // time zone is never exposed to page scripts via geoalign-zone-result.
  const startedWithZone = Boolean(active.timeZone);
  const startupZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  // Return only the page's observable time zone and current offset to the popup.
  window.addEventListener('geoalign-read-zone', () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const offset = new Date().getTimezoneOffset();
    const delayed = !startedWithZone && Boolean(active.timeZone) && zone !== startupZone;
    const reportedInitial = startedWithZone ? startupZone : zone;
    const payload = delayed
      ? { zone, initial: reportedInitial, offset, delayed: true }
      : { zone, initial: reportedInitial, offset };
    window.dispatchEvent(new CustomEvent('geoalign-zone-result', { detail: JSON.stringify(payload) }));
  });
})();
