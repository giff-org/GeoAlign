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
  try {
    const host = String((typeof location !== 'undefined' && location.hostname) || '')
      .toLowerCase()
      .replace(/\.$/, '');
    if (host && SECURITY_CHALLENGE_DOMAINS.some((domain) => host === domain || host.endsWith('.' + domain))) {
      return;
    }
  } catch {
    /* Restricted location access */
  }

  function PostRPC(name, sendObj, receiveObj, targetOrigin) {
    this._id = Math.floor(Math.random() * 1000000);
    this._ns = '__PostRPC_' + name;
    this._sendObj = sendObj;
    this._calls = {};
    this._methods = {};
    this._targetOrigin = !targetOrigin || targetOrigin === 'null' ? '*' : targetOrigin;

    if (receiveObj) receiveObj.addEventListener('message', this._receiveMessage.bind(this), false);
  }

  PostRPC.prototype.register = function (name, fun) {
    this._methods[name] = fun;
  };

  PostRPC.prototype.call = function (method, args) {
    return new Promise((resolve) => {
      var callId = Math.floor(Math.random() * 1000000);
      this._calls[callId] = resolve;
      this._sendMessage({ method: method, args: args || [], callId: callId, from: this._id });
    });
  };

  PostRPC.prototype._sendMessage = function (message) {
    var envelope = {};
    envelope[this._ns] = message;
    this._sendObj.postMessage(envelope, this._targetOrigin);
  };

  PostRPC.prototype._receiveMessage = async function (event) {
    var data = event.data && event.data[this._ns];
    if (!data) return;

    if (data.method) {
      if (data.from == this._id || !this._methods[data.method]) return;
      const result = await this._methods[data.method].apply(null, data.args);
      this._sendMessage({ callId: data.callId, value: [result] });
      return;
    }

    var callback = this._calls[data.callId];
    delete this._calls[data.callId];
    if (callback) callback.apply(null, data.value);
  };

  const geolocationInstance = navigator.geolocation;
  if (!geolocationInstance) return;

  var rpc;
  function getRPC() {
    if (!rpc) {
      var origin = window.origin && window.origin !== 'null' ? window.origin : '*';
      rpc = new PostRPC('page-content', window, window, origin);
    }
    return rpc;
  }

  function requestPosition(success, error, options) {
    getRPC()
      .call('getNoisyPosition', [options])
      .then((result) => {
        const callback = result && result.success ? success : error;
        if (typeof callback === 'function') callback(result ? result.position : undefined);
      });
  }

  const schedule = window.setTimeout.bind(window);
  const cancelSchedule = window.clearTimeout.bind(window);
  const handlers = {};
  let nextHandler = 1;

  function requestWatchPosition(handler, success, error, options) {
    if (!(handler in handlers)) return;

    requestPosition(
      (position) => {
        if (!(handler in handlers)) return;
        handlers[handler].timer = schedule(() => requestWatchPosition(handler, success, error, options), 1000);
        if (typeof success === 'function') success(position);
      },
      (positionError) => {
        if (!(handler in handlers)) return;
        handlers[handler].timer = schedule(() => requestWatchPosition(handler, success, error, options), 1000);
        if (typeof error === 'function') error(positionError);
      },
      options,
    );
  }

  function assertGeolocationReceiver(receiver) {
    if (receiver !== geolocationInstance) {
      throw new TypeError('Illegal invocation');
    }
  }

  // WebIDL [Clamp] unsigned long conversion ([0, 0xFFFFFFFF], round half to even).
  // Unary '+' performs ECMAScript ToNumber (synchronously throwing TypeError on BigInt, matching native WebIDL).
  function clampUnsignedLong(value) {
    const x = +value;
    if (Number.isNaN(x) || x <= 0) return 0;
    if (x >= 0xffffffff) return 0xffffffff;
    const floor = Math.floor(x);
    const diff = x - floor;
    if (diff < 0.5) return floor;
    if (diff > 0.5) return floor + 1;
    return floor % 2 === 0 ? floor : floor + 1;
  }

  function validatePositionArgs(success, error, options) {
    if (typeof success !== 'function') {
      throw new TypeError("Failed to execute on 'Geolocation': parameter 1 is not of type 'Function'.");
    }
    if (error !== undefined && error !== null && typeof error !== 'function') {
      throw new TypeError("Failed to execute on 'Geolocation': parameter 2 is not of type 'Function'.");
    }
    if (options === undefined || options === null) return undefined;
    if (typeof options !== 'object' && typeof options !== 'function') {
      throw new TypeError("Failed to execute on 'Geolocation': parameter 3 is not of type 'PositionOptions'.");
    }
    // Read each WebIDL PositionOptions member once in lexicographical order.
    const normalized = {};
    const enableHighAccuracy = options.enableHighAccuracy;
    if (enableHighAccuracy !== undefined) {
      normalized.enableHighAccuracy = Boolean(enableHighAccuracy);
    }
    const maximumAge = options.maximumAge;
    if (maximumAge !== undefined) {
      normalized.maximumAge = clampUnsignedLong(maximumAge);
    }
    const timeout = options.timeout;
    if (timeout !== undefined) {
      normalized.timeout = clampUnsignedLong(timeout);
    }
    return normalized;
  }

  // Use concise non-constructible methods (no .prototype, synchronous return, exact WebIDL name & length).
  const protectedMethods = {
    getCurrentPosition(success, ...rest) {
      assertGeolocationReceiver(this);
      const safeOptions = validatePositionArgs(success, rest[0], rest[1]);
      requestPosition(success, rest[0] || undefined, safeOptions);
    },
    watchPosition(success, ...rest) {
      assertGeolocationReceiver(this);
      const safeOptions = validatePositionArgs(success, rest[0], rest[1]);
      const handler = nextHandler++;
      handlers[handler] = { timer: null };
      requestWatchPosition(handler, success, rest[0] || undefined, safeOptions);
      return handler;
    },
    clearWatch(handler) {
      assertGeolocationReceiver(this);
      if (arguments.length < 1) {
        throw new TypeError("Failed to execute 'clearWatch' on 'Geolocation': 1 argument required, but only 0 present.");
      }
      const id = +handler | 0;
      if (!(id in handlers)) return;

      const timer = handlers[id].timer;
      delete handlers[id];
      if (timer != null) cancelSchedule(timer);
    },
  };

  const geolocationPrototype = Object.getPrototypeOf(geolocationInstance);
  const target = geolocationPrototype || geolocationInstance;

  Object.keys(protectedMethods).forEach((name) => {
    const existing = Object.getOwnPropertyDescriptor(target, name);
    Object.defineProperty(target, name, {
      value: protectedMethods[name],
      configurable: existing ? existing.configurable : true,
      enumerable: existing ? existing.enumerable : true,
      writable: existing ? existing.writable : true,
    });
  });
})();
