(function () {
  // Run only in the page world. No storage, host list, coordinates or IP addresses cross this boundary.
  // One implementation for Window and WorkerGlobalScope. It has no extension APIs.
  function installRegional({ locale, timeZone }) {
    const NativeDate = Date;
    const DateFormat = Intl.DateTimeFormat;
    const undo = [];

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

    function defaults(locale, timeZone) {
      if (locale) {
        const languages = Object.freeze([locale]);
        replace(Object.getPrototypeOf(navigator), 'language', { get: () => locale });
        replace(Object.getPrototypeOf(navigator), 'languages', { get: () => languages });
      }
      // Defaults may be overridden by an explicit locale or timeZone on each call.
      function argsFor(args, date) {
        const [locales, options] = args;
        if (locale && (locales === undefined || (Array.isArray(locales) && !locales.length))) args[0] = locale;
        if (date && timeZone && options !== null && options?.timeZone === undefined) {
          args[1] = Object.create(options === undefined ? null : Object(options), { timeZone: { value: timeZone } });
        }
        return args;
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
          replace(type.prototype, name, {
            value: function (...args) {
              return Reflect.apply(original, this, argsFor(args, date));
            },
          });
        }
      }
    }

    function localTime(timeZone) {
      // Modern pages may read Temporal directly instead of Date or Intl.
      const now = globalThis.Temporal?.Now;
      if (now) {
        replace(now, 'timeZoneId', { value: () => timeZone });
        for (const key of ['plainDateTimeISO', 'zonedDateTimeISO', 'plainDateISO', 'plainTimeISO']) {
          const original = now[key];
          replace(now, key, { value: (zone = timeZone) => original(zone) });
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
      const epoch = (date) => proto.getTime.call(date);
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
      replace(proto, 'getTimezoneOffset', {
        value: function () {
          return offset(epoch(this));
        },
      });
      for (const field of ['FullYear', 'Month', 'Date', 'Day', 'Hours', 'Minutes', 'Seconds', 'Milliseconds']) {
        replace(proto, 'get' + field, {
          value: function () {
            return wall(this)['getUTC' + field]();
          },
        });
        if (field === 'Day') continue;
        replace(proto, 'set' + field, {
          value: function (...args) {
            const local = wall(this);
            return this.setTime(instant(local['setUTC' + field](...args)));
          },
        });
      }
      replace(proto, 'getYear', {
        value: function () {
          return this.getFullYear() - 1900;
        },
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
        replace(proto, 'to' + part + 'String', {
          value: function () {
            return display(this, part);
          },
        });
      }

      // Absolute timestamps, date-only ISO strings and explicit offsets retain native semantics.
      const parse = (s) =>
        typeof s === 'string' && /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(s)
          ? instant(NativeDate.parse(s + 'Z'))
          : NativeDate.parse(s);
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
  let restore;
  const NativeFormat = Intl.DateTimeFormat;
  let active = {};
  // A page can keep its formatter (or the bound format callback) across profile switches.
  // Keep native instances, lazily rebuilding only those that used a changed default.
  const formats = new WeakMap();
  function remember(instance, args) {
    const [locales, options] = args;
    const autoLocale = locales === undefined || (Array.isArray(locales) && !locales.length);
    const autoZone = options?.timeZone === undefined;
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
      const options = zone ? Object.create(Object(state.options), { timeZone: { value: zone } }) : state.options;
      state.formatter = new NativeFormat(locale, options);
      state.zone = zone;
      state.locale = locale;
    }
    return state.formatter;
  }
  const proto = NativeFormat.prototype;
  const format = Object.getOwnPropertyDescriptor(proto, 'format');
  Object.defineProperty(proto, 'format', {
    ...format,
    get() {
      const state = formats.get(this);
      if (!state) return format.get.call(this);
      return (state.bound ??= (date) => format.get.call(current(this))(date));
    },
  });
  for (const name of ['formatToParts', 'formatRange', 'formatRangeToParts', 'resolvedOptions']) {
    const method = proto[name];
    if (method)
      proto[name] = function (...args) {
        return Reflect.apply(method, current(this), args);
      };
  }
  Intl.DateTimeFormat = new Proxy(NativeFormat, {
    apply: (target, receiver, args) => remember(Reflect.apply(target, receiver, args), args),
    construct: (target, args, ctor) => remember(Reflect.construct(target, args, ctor), args),
  });

  function apply(detail) {
    if (typeof detail !== 'string') return;
    try {
      const { locale, timeZone } = JSON.parse(detail);
      const next = JSON.stringify({ timeZone, locale });
      if (next === applied) return;
      if (locale || timeZone) new NativeFormat(locale, { timeZone });
      restore?.();
      active = { locale, timeZone };
      restore = installRegional(active);
      applied = next;
    } catch {
      // Ignore malformed page events.
    }
  }

  window.addEventListener('geoalign-regional', (event) => apply(event.detail));
  // Inline frames have no response headers. Inherit only from a same-origin parent.
  window.addEventListener('geoalign-inherit', (event) => {
    if (event.detail && typeof event.detail === 'object') event.detail.value = applied;
  });
  const timing = performance.getEntriesByType('navigation')[0]?.serverTiming || [];
  const marker = timing.findLast((item) => item.name === 'geoalign_region');
  if (marker) {
    const [timeZone, locale] = marker.description.split('|');
    apply(JSON.stringify({ timeZone: timeZone || undefined, locale: locale || undefined }));
  } else if (parent !== window && /^(about:|blob:)/.test(location.protocol)) {
    try {
      const detail = {};
      parent.dispatchEvent(new CustomEvent('geoalign-inherit', { detail }));
      apply(detail.value);
    } catch {
      // Sandboxed or cross-origin frames rely on their own isolated-world policy.
    }
  }
  // Return only the page's observable time zone and current offset to the popup.
  const initial = Intl.DateTimeFormat().resolvedOptions().timeZone;
  window.addEventListener('geoalign-read-zone', () => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const offset = new Date().getTimezoneOffset();
    window.dispatchEvent(
      new CustomEvent('geoalign-zone-result', { detail: JSON.stringify({ zone, initial, offset }) }),
    );
  });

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

  function wrapWorker() {
    const Original = window.Worker;
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    const bootstrap = installRegional.toString();
    const prepare = prepareWorker.toString();
    // Keep blob sources available when callers revoke the original URL right after construction.
    const blobs = new Map();
    URL.createObjectURL = function (source) {
      const url = create(source);
      if (source instanceof Blob) blobs.set(url, source);
      return url;
    };
    URL.revokeObjectURL = function (url) {
      blobs.delete(String(url));
      revoke(url);
    };
    window.Worker = new Proxy(Original, {
      construct(target, args, ctor) {
        const [input, options] = args;
        const native = () => Reflect.construct(target, args, ctor);
        if (
          !applied ||
          applied === '{}' ||
          !input ||
          document.querySelector('meta[http-equiv="Content-Security-Policy" i]')
        )
          return native();
        const url = new URL(input, document.baseURI);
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
  }
  if (window.Worker && timing.some((entry) => entry.name === 'geoalign_worker')) wrapWorker();
})();
