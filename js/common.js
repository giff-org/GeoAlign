// Shared GeoAlign modules. All implementation details stay private.

globalThis.LocationGuard = (function () {
  // Base class for browser-specific functionality
  // Subclasses should implement the API defined here
  //
  var browser =
    globalThis.browser ||
    (typeof chrome !== 'undefined' && chrome && chrome.storage ? chrome : null);

  const Browser = {
    debugging: null, // null: auto set to true if running locally
    testing: false, // set to true to run tests on load

    // Browser.init(script)
    //
    // Initializes the Browser library. 'script' is the type of scrpit loading the
    // library, it can be one of:
    //   main
    //   content
    //   popup
    //   options
    //
    init: function (script) {},

    // Browser.rpc
    //
    // Class implementing rpc calls between the main script and content script
    // running in tabs. It is used both internally in the Browser library
    // and externally in the extension's scripts.
    //
    rpc: {
      // Browser.rpc.register(name, handler)
      //
      // Registers a method to be callable from other scripts.
      // handler should be a function
      //    async function(...args..., tabId)
      //
      // The function receives any arguments passed during the call (see Browser.rpc.call)
      // Moreover, one extra arguments are automatically added:
      //   tabId:         the tabId of the caller, or null if the call is made from the main script
      //
      register: function (name, handler) {},

      // Browser.rpc.call(tabId, name, args)
      //
      // Calls a remote method.
      //   tabId:    tab id of the script to call, or null to call the main script
      //   name:     method name
      //   args:     array of arguments to pass
      //
      // If the call cannot be made to the specific tabId, null is returned.
      //
      call: async function (tabId, name, args) {},
    },

    // Browser.storage
    //
    // Class implementing the extensions persistent storage.
    // The storage is a single object containing options, cache and everything
    // else that needs to be stored. It is fetched and stored as a whole.
    //
    storage: {
      // browser.storage.get()
      //
      // fetches the storage object.
      // The default object is returned if the storage is empty.
      //
      get: async function () {},

      // browser.storage.set(st)
      //
      // Stores the give storage object.
      //
      set: async function (st) {},

      // browser.storage.clear()
      //
      // Clears the storage.
      //
      clear: async function () {},

      // default storage object
      //
      _default: {
        paused: false,
        language: 'auto',
        hideIcon: false,
        cachedPos: {},
        activeBookmarkId: null,
        fixedPos: {
          latitude: 35.6895,
          longitude: 139.6917,
        },
        savedFixedPositions: [],
        fixedPosNoAPI: true,
        updateAccuracy: true,
        epsilon: 2,
        levels: {
          low: {
            radius: 200,
            cacheTime: 10,
          },
          medium: {
            radius: 500,
            cacheTime: 30,
          },
          high: {
            radius: 2000,
            cacheTime: 60,
          },
        },
        defaultLevel: 'fixed',
        ruleMode: 'global',
        blacklistPatterns: [
          'localhost',
          '*.localhost',
          '*.local',
          '127.0.0.0/8',
          '10.0.0.0/8',
          '172.16.0.0/12',
          '192.168.0.0/16',
          '169.254.0.0/16',
          '::1',
          'fc00::/7',
          'fe80::/10',
        ],
        whitelistPatterns: [],
        domainLevel: {},
        domainRules: {},
      },
    },

    // Browser.gui
    //
    // Class controlling the browser's GUI. The main GUI element is the extension's icon. Each tab has
    // a possibly different icon, whose information can be obtained by calling the rpc method 'getIconInfo'
    // of the content script. The method should return an object:
    //   { hidden:          true if the icon should be hidden,
    //     private:         true if the current tab is in a private mode,
    //     defaultPrivate:  true if the default settings are in a private mode,
    //     apiCalls:        no of times the API has been called in the current tab
    //     title:           icon's title }
    //
    // The GUI is free to render the icon in any way based on the above info. It can also render it
    // at any moment, by calling getIconInfo to get the info object.
    // When refreshIcon or refreshAllIcons are called the icons should be refreshed.
    //
    gui: {
      // Browser.gui.refreshIcon(tabId)
      //
      // Refreshes the icon of the tab with the given 'tabId'.
      // If called from a content script and tabId = 'self' it refreshes the icon of the content script's tab.
      // getIconInfo should be called to get the icon's info
      //
      refreshIcon: async function (tabId) {},

      // Browser.gui.refreshAllIcons()
      //
      // Refreshes the icons of all tabs.
      // getIconInfo should be called to get the icon's info
      //
      refreshAllIcons: async function () {},

      // Browser.gui.showPage(name)
      //
      // Shows an internal html page by opening a new tab, or focusing an old tab if it's already open
      // (at most one internal page should be open)
      //
      showPage: function (name) {},

      // Browser.gui.getCallUrl(tabId)
      //
      // Gets the callUrl of given tab.
      //
      getCallUrl: async function (tabId) {},

      // Browser.gui.closePopup()
      //
      // Closes the popup.
      //
      closePopup: function () {},

      // Browser.gui.getURL()
      //
      // Coverts a relative URL to a fully-qualified one.
      //
      getURL: function () {},
    },

    // Browser.capabilities
    //
    capabilities: {
      _build: 'chrome', // this is replaced by "make build-foo"

      isDebugging: function () {
        return Browser.debugging;
      },
      popupAsTab: function () {
        return false;
      },
      permanentIcon: function () {
        return false;
      },
      isAndroid: function () {
        return navigator.userAgent.toLowerCase().indexOf('android') > -1;
      },
    },

    // Browser.log(text, value)
    //
    // Logs the given text/value pair
    //
    log: function (text, value) {
      if (!Browser.capabilities.isDebugging()) return;

      console.log(text, value);
    },
  };

  // PostRPC communicates through postMessage and supports using one window as sender and receiver.
  function _code() {
    var PostRPC = function (name, sendObj, receiveObj, targetOrigin) {
      this._id = Math.floor(Math.random() * 1000000);
      this._ns = '__PostRPC_' + name;
      this._sendObj = sendObj;
      this._calls = {};
      this._methods = {};
      this._targetOrigin = targetOrigin;

      if (receiveObj) receiveObj.addEventListener('message', this._receiveMessage.bind(this), false);
    };

    PostRPC.prototype.register = function (name, fun) {
      this._methods[name] = fun;
    };
    PostRPC.prototype.call = function (method, args) {
      return new Promise((resolve) => {
        var callId = Math.floor(Math.random() * 1000000);
        this._calls[callId] = resolve;
        if (!args) args = [];

        this._sendMessage({ method: method, args: args, callId: callId, from: this._id });
      });
    };

    PostRPC.prototype._sendMessage = function (message) {
      var temp = {};
      temp[this._ns] = message;
      var targetOrigin = !this._targetOrigin || this._targetOrigin === 'null' ? '*' : this._targetOrigin;
      this._sendObj.postMessage(temp, targetOrigin);
    };

    PostRPC.prototype._receiveMessage = async function (event) {
      var data = event.data && event.data[this._ns];
      if (!data) return;

      if (data.method) {
        if (data.from == this._id) return;
        if (!this._methods[data.method]) {
          if (console) console.log('PostRPC: no handler for ' + data.method);
          return;
        }

        const res = await this._methods[data.method].apply(null, data.args);
        this._sendMessage({ callId: data.callId, value: [res] });
      } else {
        var c = this._calls[data.callId];
        delete this._calls[data.callId];
        if (!c) return;
        c.apply(null, data.value);
      }
    };

    return PostRPC;
  }

  var PostRPC = _code();
  PostRPC._code = _code;

  // Planar Laplace mechanism, based on Marco's demo
  //
  // This class just implements the mechanism, does no budget management or
  // selection of epsilon
  //

  function PlanarLaplace() {}

  PlanarLaplace.earth_radius = 6378137;

  // convert an angle in radians to degrees and viceversa
  PlanarLaplace.prototype.rad_of_deg = function (ang) {
    return (ang * Math.PI) / 180;
  };
  PlanarLaplace.prototype.deg_of_rad = function (ang) {
    return (ang * 180) / Math.PI;
  };

  // Mercator projection
  // https://en.wikipedia.org/wiki/Mercator_projection

  PlanarLaplace.prototype.getLatLon = function (cart) {
    var rLon = cart.x / PlanarLaplace.earth_radius;
    var rLat = 2 * Math.atan(Math.exp(cart.y / PlanarLaplace.earth_radius)) - Math.PI / 2;
    return {
      latitude: this.deg_of_rad(rLat),
      longitude: this.deg_of_rad(rLon),
    };
  };

  PlanarLaplace.prototype.getCartesian = function (ll) {
    return {
      x: PlanarLaplace.earth_radius * this.rad_of_deg(ll.longitude),
      y: PlanarLaplace.earth_radius * Math.log(Math.tan(Math.PI / 4 + this.rad_of_deg(ll.latitude) / 2)),
    };
  };

  // LamberW function on branch -1 (http://en.wikipedia.org/wiki/Lambert_W_function)
  PlanarLaplace.prototype.LambertW = function (x) {
    var min_diff = 1e-10;
    if (x == -1 / Math.E) {
      return -1;
    } else if (x < 0 && x > -1 / Math.E) {
      var q = Math.log(-x);
      var p = 1;
      while (Math.abs(p - q) > min_diff) {
        p = (q * q + x / Math.exp(q)) / (q + 1);
        q = (p * p + x / Math.exp(p)) / (p + 1);
      }
      return Math.round(1000000 * q) / 1000000;
    } else if (x == 0) {
      return 0;
    }
    return 0;
  };

  // This is the inverse cumulative polar laplacian distribution function.
  PlanarLaplace.prototype.inverseCumulativeGamma = function (epsilon, z) {
    var x = (z - 1) / Math.E;
    return -(this.LambertW(x) + 1) / epsilon;
  };

  // returns alpha such that the noisy pos is within alpha from the real pos with
  // probability at least delta
  // (comes directly from the inverse cumulative of the gamma distribution)
  //
  PlanarLaplace.prototype.alphaDeltaAccuracy = function (epsilon, delta) {
    return this.inverseCumulativeGamma(epsilon, delta);
  };

  // returns the average distance between the real and the noisy pos
  //
  PlanarLaplace.prototype.expectedError = function (epsilon) {
    return 2 / epsilon;
  };

  PlanarLaplace.prototype.addPolarNoise = function (epsilon, pos) {
    var theta = Math.random() * Math.PI * 2;
    var z = Math.random();
    var r = this.inverseCumulativeGamma(epsilon, z);

    return this.addVectorToPos(pos, r, theta);
  };

  PlanarLaplace.prototype.addPolarNoiseCartesian = function (epsilon, pos) {
    if ('latitude' in pos) pos = this.getCartesian(pos);

    var theta = Math.random() * Math.PI * 2;
    var z = Math.random();
    var r = this.inverseCumulativeGamma(epsilon, z);

    return this.getLatLon({
      x: pos.x + r * Math.cos(theta),
      y: pos.y + r * Math.sin(theta),
    });
  };

  // http://www.movable-type.co.uk/scripts/latlong.html
  PlanarLaplace.prototype.addVectorToPos = function (pos, distance, angle) {
    var ang_distance = distance / PlanarLaplace.earth_radius;
    var lat1 = this.rad_of_deg(pos.latitude);
    var lon1 = this.rad_of_deg(pos.longitude);

    var lat2 = Math.asin(Math.sin(lat1) * Math.cos(ang_distance) + Math.cos(lat1) * Math.sin(ang_distance) * Math.cos(angle));
    var lon2 = lon1 + Math.atan2(Math.sin(angle) * Math.sin(ang_distance) * Math.cos(lat1), Math.cos(ang_distance) - Math.sin(lat1) * Math.sin(lat2));
    lon2 = ((lon2 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI; // normalise to -180..+180
    return {
      latitude: this.deg_of_rad(lat2),
      longitude: this.deg_of_rad(lon2),
    };
  };

  PlanarLaplace.prototype.addNoise = function (epsilon, pos) {
    return this.addPolarNoise(epsilon, pos);
  };

  var VALID_MODES = ['fixed', 'low', 'medium', 'high', 'real'];
  var VALID_RULE_MODES = ['global', 'blacklist', 'whitelist'];
  var DEFAULT_BLACKLIST_PATTERNS = Browser.storage._default.blacklistPatterns.slice();
  var SECURITY_CHALLENGE_DOMAINS = [
    'challenges.cloudflare.com',
    'cloudflarechallenge.com',
    'cloudflarecaptcha.com',
    'hcaptcha.com',
    'recaptcha.net',
    'arkoselabs.com',
    'funcaptcha.com',
  ];
  var FORBIDDEN_KEYS = { __proto__: true, constructor: true, prototype: true };
  var regexCache = new Map();

  function parseIPv4(input) {
    var match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(input);
    if (!match) return null;
    var result = 0;
    for (var i = 1; i <= 4; i++) {
      var part = match[i];
      if (part.length > 1 && part[0] === '0') return null;
      var num = Number(part);
      if (num < 0 || num > 255) return null;
      result = (result * 256) + num;
    }
    return result >>> 0;
  }

  function parseIPv6(input) {
    var raw = String(input || '').trim().toLowerCase();
    if (raw.startsWith('[') && raw.endsWith(']')) raw = raw.slice(1, -1);
    if (!raw || raw.indexOf(':') < 0 || /[^0-9a-f:.]/.test(raw)) return null;

    // Handle embedded IPv4 suffix (e.g. ::ffff:192.168.1.1)
    if (raw.indexOf('.') >= 0) {
      var lastColon = raw.lastIndexOf(':');
      var ipv4Val = parseIPv4(raw.slice(lastColon + 1));
      if (ipv4Val === null) return null;
      raw = raw.slice(0, lastColon + 1) + ((ipv4Val >>> 16) & 0xffff).toString(16) + ':' + (ipv4Val & 0xffff).toString(16);
    }

    var halves = raw.split('::');
    if (halves.length > 2) return null;
    var left = halves[0] ? halves[0].split(':') : [];
    var right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
    var groups;
    if (halves.length === 1) {
      if (left.length !== 8) return null;
      groups = left;
    } else {
      var missing = 8 - left.length - right.length;
      if (missing < 1) return null;
      groups = left.concat(Array(missing).fill('0'), right);
    }

    var value = 0n;
    for (var i = 0; i < 8; i++) {
      if (!/^[0-9a-f]{1,4}$/.test(groups[i])) return null;
      value = (value << 16n) | BigInt(parseInt(groups[i], 16));
    }
    return value;
  }

  function canonicalIPv6(input) {
    var raw = String(input || '').trim();
    if (raw.startsWith('[') && raw.endsWith(']')) raw = raw.slice(1, -1);
    if (parseIPv6(raw) === null) return '';
    try {
      var host = new URL('http://[' + raw + ']/').hostname;
      return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
    } catch {
      return '';
    }
  }

  function parseRegexPattern(input) {
    if (typeof input !== 'string' || !input.startsWith('/') || input.length > 512) return null;
    var lastSlash = input.lastIndexOf('/');
    if (lastSlash <= 0) return null;
    var body = input.slice(1, lastSlash);
    var flags = input.slice(lastSlash + 1);
    if (!body || /[^iu]/.test(flags)) return null;
    // Deduplicate and canonicalize flag order.
    var normFlags = (flags.indexOf('i') >= 0 ? 'i' : '') + (flags.indexOf('u') >= 0 ? 'u' : '');
    try {
      new RegExp(body, normFlags);
      return { body: body, flags: normFlags, normalized: '/' + body + '/' + normFlags };
    } catch {
      return null;
    }
  }

  function getCachedRegExp(body, flags) {
    var key = '/' + body + '/' + (flags || '');
    var cached = regexCache.get(key);
    if (cached) return cached;
    try {
      var compiled = new RegExp(body, flags || '');
      if (regexCache.size > 512) regexCache.clear();
      regexCache.set(key, compiled);
      return compiled;
    } catch {
      return null;
    }
  }

  function formatIPv4(num) {
    return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255].join('.');
  }

  function formatIPv6BigInt(num) {
    var groups = [];
    for (var i = 0; i < 8; i++) {
      groups.push(Number((num >> BigInt((7 - i) * 16)) & 0xffffn).toString(16));
    }
    return canonicalIPv6(groups.join(':'));
  }

  function parseCidrPattern(input) {
    var slash = input.indexOf('/');
    if (slash <= 0 || slash !== input.lastIndexOf('/')) return null;
    var addrPart = input.slice(0, slash);
    var prefixPart = input.slice(slash + 1);
    if (!/^\d{1,3}$/.test(prefixPart)) return null;
    if (prefixPart.length > 1 && prefixPart[0] === '0') return null;
    var prefix = Number(prefixPart);

    var ipv4 = parseIPv4(addrPart);
    if (ipv4 !== null) {
      if (prefix < 0 || prefix > 32) return null;
      var mask4 = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
      var net4 = (ipv4 & mask4) >>> 0;
      return { version: 4, ip: net4, prefix: prefix, normalized: formatIPv4(net4) + '/' + prefix };
    }

    var ipv6 = parseIPv6(addrPart);
    if (ipv6 !== null) {
      if (prefix < 0 || prefix > 128) return null;
      var mask6 = prefix === 0 ? 0n : (((1n << BigInt(prefix)) - 1n) << BigInt(128 - prefix));
      var net6 = ipv6 & mask6;
      var canon = formatIPv6BigInt(net6);
      if (!canon) return null;
      return { version: 6, ip: net6, prefix: prefix, normalized: canon + '/' + prefix };
    }
    return null;
  }

  function escapeRegexLiteral(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function sameWidthRangeRegex(lo, hi) {
    var parts = [];
    function rangePart(a, b) {
      var s = String(a);
      var e = String(b);
      var out = '';
      for (var i = 0; i < s.length; i++) {
        if (s[i] === e[i]) out += s[i];
        else if (s[i] === '0' && e[i] === '9') out += '[0-9]';
        else out += '[' + s[i] + '-' + e[i] + ']';
      }
      return out;
    }
    var start = lo;
    var end = hi;
    var left = [];
    var right = [];
    var base = 1;
    while (start <= end) {
      var step = base * 10;
      if (start % step !== 0) {
        var next = Math.min(end, start + step - (start % step) - 1);
        var chunkEnd = Math.min(end, start + base - (start % base) - 1);
        if (chunkEnd < next && base > 1) {
          left.push(rangePart(start, chunkEnd));
          start = chunkEnd + 1;
          continue;
        }
        var alignedEnd = Math.min(end, Math.floor(start / step) * step + step - 1);
        if (alignedEnd <= end) {
          left.push(rangePart(start, alignedEnd));
          start = alignedEnd + 1;
        }
      }
      if (start > end) break;
      if ((end + 1) % step !== 0) {
        var alignedStart = Math.max(start, Math.floor(end / step) * step);
        if (alignedStart >= start) {
          right.unshift(rangePart(alignedStart, end));
          end = alignedStart - 1;
        }
      }
      base = step;
      if (base > 1000) {
        if (start <= end) left.push(rangePart(start, end));
        break;
      }
    }
    parts = left.concat(right);
    return parts;
  }

  function octetRangeRegex(min, max) {
    if (min === max) return String(min);
    if (min === 0 && max === 255) return '(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])';
    var buckets = [
      [0, 9],
      [10, 99],
      [100, 255],
    ];
    var alts = [];
    for (var i = 0; i < buckets.length; i++) {
      var lo = Math.max(min, buckets[i][0]);
      var hi = Math.min(max, buckets[i][1]);
      if (lo > hi) continue;
      if (lo === hi) alts.push(String(lo));
      else alts = alts.concat(sameWidthRangeRegex(lo, hi));
    }
    return alts.length === 1 ? alts[0] : '(?:' + alts.join('|') + ')';
  }

  function ipv4CidrToHostRegex(ip, prefix) {
    var mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    var net = (ip & mask) >>> 0;
    var parts = [];
    for (var i = 0; i < 4; i++) {
      var shift = (3 - i) * 8;
      var netOctet = (net >>> shift) & 0xff;
      var bits = Math.max(0, Math.min(8, prefix - i * 8));
      if (bits === 8) {
        parts.push(String(netOctet));
      } else if (bits === 0) {
        parts.push(octetRangeRegex(0, 255));
      } else {
        var span = (1 << (8 - bits)) - 1;
        parts.push(octetRangeRegex(netOctet, netOctet + span));
      }
    }
    return parts.join('\\.');
  }

  function hexNibbleRange(lo, hi) {
    var hex = '0123456789abcdef';
    if (lo === hi) return hex[lo];
    if (lo === 0 && hi === 15) return '[0-9a-f]';
    if (lo === 1 && hi === 15) return '[1-9a-f]';
    if (hi <= 9) return '[' + hex[lo] + '-' + hex[hi] + ']';
    if (lo >= 10) return '[' + hex[lo] + '-' + hex[hi] + ']';
    var digits = lo === 8 ? '89' : lo === 9 ? '9' : lo + '-9';
    var letters = hi === 10 ? 'a' : 'a-' + hex[hi];
    return '[' + digits + letters + ']';
  }

  function hexGroupRangeRegex(lo, hi) {
    if (lo === hi) return lo.toString(16);

    // Compact RFC 5952 representation for [0, 2^b - 1] (valid canonical IPv6 groups have 1..4 hex digits and no leading zeros).
    if (lo === 0) {
      if (hi === 0xffff) return '[0-9a-f]+';
      if (hi >= 0x1000) {
        var top3 = hi >>> 12;
        return top3 === 0xf ? '[0-9a-f]{1,4}' : hexNibbleRange(1, top3) + '?[0-9a-f]{1,3}';
      }
      if (hi >= 0x100) {
        var top2 = hi >>> 8;
        return top2 === 0xf ? '[0-9a-f]{1,3}' : hexNibbleRange(1, top2) + '?[0-9a-f]{1,2}';
      }
      if (hi >= 0x10) {
        var top1 = hi >>> 4;
        return top1 === 0xf ? '[0-9a-f]{1,2}' : hexNibbleRange(1, top1) + '?[0-9a-f]';
      }
      return hexNibbleRange(0, hi);
    }

    // When lo > 0 in a power-of-2 CIDR group [L, U], lo and hi always share the exact same hex digit width.
    var width = hi.toString(16).length;
    var part = '';
    for (var d = width - 1; d >= 0; d--) {
      var shift = d * 4;
      part += hexNibbleRange((lo >>> shift) & 0xf, (hi >>> shift) & 0xf);
    }
    return part;
  }

  // Full RFC 5952 canonical IPv6 CIDR -> ultra-compact RE2 host compiler (<2KB RE2 memory for all /0../128).
  function ipv6CidrToHostRegex(ip, prefix) {
    if (prefix === 0) return '\\[[0-9a-f:.]+\\]';
    if (prefix === 128) {
      var canon = formatIPv6BigInt(ip);
      return canon ? '\\[' + escapeRegexLiteral(canon) + '\\]' : null;
    }

    var mask = ((1n << BigInt(prefix)) - 1n) << BigInt(128 - prefix);
    var net = ip & mask;
    var bcast = net | ((1n << BigInt(128 - prefix)) - 1n);
    var L = [];
    var U = [];
    for (var i = 0; i < 8; i++) {
      var shift = BigInt((7 - i) * 16);
      L.push(Number((net >> shift) & 0xffffn));
      U.push(Number((bcast >> shift) & 0xffffn));
    }

    var m = Math.floor((prefix - 1) / 16);
    var G = [];
    for (var g = 0; g <= m; g++) {
      G.push(hexGroupRangeRegex(L[g], U[g]));
    }

    // Compute mandatory zero-run lengths in 0..m to prune branches that RFC 5952 can never emit.
    var mandatoryRuns = [];
    var maxMandatoryRun = 0;
    var rIdx = 0;
    while (rIdx <= m) {
      if (U[rIdx] === 0) {
        var rEnd = rIdx + 1;
        while (rEnd <= m && U[rEnd] === 0) rEnd++;
        var rLen = rEnd - rIdx;
        mandatoryRuns.push({ start: rIdx, end: rEnd, len: rLen });
        if (rLen > maxMandatoryRun) maxMandatoryRun = rLen;
        rIdx = rEnd;
      } else {
        rIdx++;
      }
    }

    function canWinTie(s, minPossibleLen, maxPossibleLen) {
      for (var k = 0; k < mandatoryRuns.length; k++) {
        var run = mandatoryRuns[k];
        if (run.end <= s && run.len >= maxPossibleLen) return false;
        if (run.start > s && run.len > maxPossibleLen) return false;
      }
      return maxPossibleLen >= 2 && minPossibleLen <= maxPossibleLen;
    }

    // Factor common leading non-zero constrained groups outside the alternation to minimize RE2 NFA states.
    var allEightNonZero = m === 7;
    if (allEightNonZero) {
      for (var nz = 0; nz < 8; nz++) {
        if (L[nz] === 0) {
          allEightNonZero = false;
          break;
        }
      }
      if (allEightNonZero) return '\\[' + G.join(':') + '\\]';
    }
    var lead = 0;
    while (lead < m && L[lead] > 0) lead++;
    var leadPrefix = lead > 0 ? G.slice(0, lead).join(':') : '';

    var relAlts = [];
    function pushAlt(fullBranch) {
      if (!leadPrefix) {
        relAlts.push(fullBranch);
      } else if (fullBranch.startsWith(leadPrefix + ':')) {
        relAlts.push(fullBranch.slice(leadPrefix.length + 1));
      } else {
        relAlts.push(fullBranch);
      }
    }

    // Family A: no '::' inside 0..m. Only reachable in RFC 5952 when no mandatory >=2 zero-run exists in 0..m,
    // or when the unconstrained tail (length 7 - m) is long enough to hold a strictly longer zero-run.
    if (maxMandatoryRun < 2 || 7 - m >= maxMandatoryRun + 1) {
      if (m === 7) pushAlt(G.join(':'));
      else pushAlt(G.join(':') + ':[^\\]]+');
    }

    // Maximal zero-capable spans starting at s <= m.
    for (var s = lead; s <= m; s++) {
      if (L[s] !== 0) continue;
      if (s > 0 && U[s - 1] === 0) continue;

      // 1. Spans ending at e strictly within 0..m (where e < m or U[m] > 0 and e === m when m === 7 etc.).
      // Note: for all z < m, L[z] === 0 implies U[z] === 0, so the first index >= s with U[idx] > 0 is either <= m.
      var firstNonMand = s;
      while (firstNonMand <= m && U[firstNonMand] === 0) firstNonMand++;

      var leftStr = s === 0 ? '' : G.slice(0, s).join(':');

      if (firstNonMand < m || (firstNonMand === m && L[m] > 0)) {
        // Zero run is strictly bounded at firstNonMand (because L[firstNonMand] > 0 cannot be zero!).
        var fixedLen = firstNonMand - s;
        if (fixedLen >= 2 && canWinTie(s, fixedLen, fixedLen)) {
          var rightFixed = G.slice(firstNonMand, m + 1).join(':');
          var remAfterM = 7 - m;
          var tailFixed = remAfterM === 0
            ? ''
            : remAfterM === 1
              ? ':[^:\\]]+'
              : '(?::[^:\\]]+){' + remAfterM + '}';
          pushAlt(leftStr + '::' + rightFixed + tailFixed);
        }
        continue;
      }

      // Now firstNonMand is either m (meaning L[m] === 0 && U[m] > 0) or m + 1 (meaning U[s..m] === 0).
      if (firstNonMand === m) {
        // L[s..m-1] = U[s..m-1] = 0, and group m has L[m] = 0, U[m] > 0.
        // In any canonical WHATWG/RFC 5952 URL, '::' always compresses >= 2 zero groups.
        if (m <= s + 1) {
          if (canWinTie(s, 2, 8 - s)) {
            pushAlt(leftStr + '::[^\\]]*');
          }
        } else {
          // m >= s + 2: right-factor B1 (e = m, group m non-zero) and B2 (e >= m + 1, group m zero) into ONE branch!
          if (canWinTie(s, m - s, 8 - s)) {
            var k = 7 - m;
            if (k === 0) {
              pushAlt(leftStr + '::(?:' + G[7] + ')?');
            } else if (k === 1) {
              pushAlt(leftStr + '::(?:(?:' + G[m] + ':)?[^:\\]]+)?');
            } else {
              pushAlt(leftStr + '::(?:(?:' + G[m] + ':)?[^:\\]]+(?::[^:\\]]+){0,' + (k - 1) + '})?');
            }
          }
        }
      } else {
        // firstNonMand === m + 1: all groups s..m are mandatory 0.
        if (canWinTie(s, Math.max(2, m + 1 - s), 8 - s)) {
          if (m <= s + 1) {
            pushAlt(leftStr + '::[^\\]]*');
          } else {
            var maxRem = 7 - m;
            var rightTail = maxRem === 0
              ? ''
              : maxRem === 1
                ? '(?:[^:\\]]+)?'
                : '(?:[^:\\]]+(?::[^:\\]]+){0,' + (maxRem - 1) + '})?';
            pushAlt(leftStr + '::' + rightTail);
          }
        }
      }
    }

    if (!leadPrefix) {
      return '\\[' + (relAlts.length === 1 ? relAlts[0] : '(?:' + relAlts.join('|') + ')') + '\\]';
    }
    return '\\[' + leadPrefix + ':' + (relAlts.length === 1 ? relAlts[0] : '(?:' + relAlts.join('|') + ')') + '\\]';
  }

  function hasWildcardChars(str) {
    return str.indexOf('*') >= 0 || str.indexOf('?') >= 0;
  }

  function splitPatternPort(pattern) {
    if (pattern.startsWith('[')) {
      var close = pattern.indexOf(']');
      if (close > 0 && pattern[close + 1] === ':') {
        return { host: pattern.slice(1, close), port: pattern.slice(close + 2), isBracketed: true };
      }
      return { host: pattern.slice(1, close > 0 ? close : pattern.length), port: '', isBracketed: true };
    }
    var firstColon = pattern.indexOf(':');
    var lastColon = pattern.lastIndexOf(':');
    if (firstColon > 0 && firstColon === lastColon) {
      return { host: pattern.slice(0, lastColon), port: pattern.slice(lastColon + 1), isBracketed: false };
    }
    return { host: pattern, port: '', isBracketed: false };
  }

  function globToRegexSource(glob, charClass) {
    var out = '';
    for (var i = 0; i < glob.length; i++) {
      var ch = glob[i];
      if (ch === '*') out += charClass + '*';
      else if (ch === '?') out += charClass;
      else out += escapeRegexLiteral(ch);
    }
    return out;
  }

  // Compile a normalized wildcard host glob into an RE2 authority-host pattern that strictly separates
  // the stripped hostname (whose final character is never '.') from any optional trailing FQDN dot '\.?'.
  // Unbracketed hex+wildcard globs (e.g. '*1', '*', '2001*') also cover bracketed IPv6 URLs in DNR.
  function compileWildcardHostForDnr(glob, isBracketed) {
    if (isBracketed || glob.indexOf(':') >= 0) {
      return '\\[' + globToRegexSource(glob, '[^/\\]]') + '\\]';
    }
    var dnsBranch;
    if (glob.endsWith('?')) {
      dnsBranch = globToRegexSource(glob.slice(0, -1), '[^/:]') + '[^./:]\\.?';
    } else if (glob.endsWith('*')) {
      var idx = glob.length - 1;
      var qCount = 0;
      while (idx > 0 && glob[idx - 1] === '?') {
        qCount++;
        idx--;
      }
      var prefix = glob.slice(0, idx);
      var prefixRe = globToRegexSource(prefix, '[^/:]');
      var nonEmptyTail = '[^/:]'.repeat(Math.max(0, qCount - 1)) + '[^/:]*[^./:]';
      if (qCount === 0 && prefix.length > 0 && !prefix.endsWith('.')) {
        dnsBranch = prefixRe + '(?:' + nonEmptyTail + ')?\\.?';
      } else {
        dnsBranch = prefixRe + nonEmptyTail + '\\.?';
      }
    } else {
      dnsBranch = globToRegexSource(glob, '[^/:]') + '\\.?';
    }
    if (!/[^0-9a-f*?]/i.test(glob)) {
      return '(?:' + dnsBranch + '|\\[' + globToRegexSource(glob, '[^/\\]]') + '\\])';
    }
    return dnsBranch;
  }

  function isValidPortNumber(portStr) {
    if (!/^[1-9]\d{0,4}$/.test(portStr)) return false;
    var num = Number(portStr);
    return num >= 1 && num <= 65535;
  }

  function formatConcreteHostPort(hostname, ipv6, port) {
    if (ipv6 !== null) {
      return port ? '[' + hostname + ']:' + port : hostname;
    }
    return port ? hostname + ':' + port : hostname;
  }

  // Strictly parse a bare concrete authority (host, host:port, ipv4[:port], ipv6, [ipv6][:port]).
  // Never strips explicit default ports like :443 or :80, and never accepts paths, CIDRs, or wildcards.
  function parseHostAuthority(input) {
    var raw = String(input || '').trim();
    if (!raw || /[\\\s/?#*@%]/.test(raw) || raw.indexOf('://') >= 0) return null;

    var firstColon = raw.indexOf(':');
    var lastColon = raw.lastIndexOf(':');

    // 1. Unbracketed IPv6 literal (multiple colons, no port)
    if (!raw.startsWith('[') && firstColon >= 0 && firstColon !== lastColon) {
      var canonBare = canonicalIPv6(raw);
      if (!canonBare) return null;
      return {
        hostname: canonBare,
        port: '',
        host: canonBare,
        ipv4: null,
        ipv6: parseIPv6(canonBare),
      };
    }

    // 2. Bracketed IPv6 literal with optional :port
    if (raw.startsWith('[')) {
      var match = /^\[([^\]]+)\](?::([^\]]+))?$/.exec(raw);
      if (!match) return null;
      var v6Port = match[2] || '';
      if (v6Port && !isValidPortNumber(v6Port)) return null;
      var canonBracket = canonicalIPv6(match[1]);
      if (!canonBracket) return null;
      var v6Val = parseIPv6(canonBracket);
      return {
        hostname: canonBracket,
        port: v6Port,
        host: formatConcreteHostPort(canonBracket, v6Val, v6Port),
        ipv4: null,
        ipv6: v6Val,
      };
    }

    // 3. Domain or IPv4 with optional :port (validate host alone so explicit :80 / :443 are preserved idempotently)
    var hostPart = raw;
    var port = '';
    if (firstColon >= 0) {
      if (firstColon === 0 || firstColon !== lastColon) return null;
      hostPart = raw.slice(0, firstColon);
      port = raw.slice(firstColon + 1);
      if (!isValidPortNumber(port)) return null;
    }
    if (!hostPart || hostPart.indexOf('..') >= 0) return null;
    hostPart = hostPart.replace(/\.$/, '');
    if (!hostPart) return null;
    try {
      var parsed = new URL('http://' + hostPart);
      var hostname = parsed.hostname.replace(/\.$/, '');
      if (!hostname || hostname.indexOf('..') >= 0 || FORBIDDEN_KEYS[hostname] || /[*%?]/.test(hostname)) {
        return null;
      }
      var ipv4 = parseIPv4(hostname);
      return {
        hostname: hostname,
        port: port,
        host: formatConcreteHostPort(hostname, null, port),
        ipv4: ipv4,
        ipv6: null,
      };
    } catch {
      return null;
    }
  }

  // Strictly parse a concrete http:// or https:// URL without accepting wildcards.
  function parseConcreteUrl(input) {
    var raw = String(input || '').trim();
    if (!raw || /[\\\s]/.test(raw) || !/^https?:\/\//i.test(raw)) return null;
    var afterScheme = raw.slice(raw.indexOf('://') + 3);
    var authEnd = afterScheme.search(/[/?#]/);
    var rawAuthority = authEnd >= 0 ? afterScheme.slice(0, authEnd) : afterScheme;
    if (!rawAuthority || /[*?@%]/.test(rawAuthority)) return null;

    try {
      var parsed = new URL(raw);
      if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) return null;
      if (parsed.hostname.indexOf('..') >= 0) return null;
      var rawHost = parsed.hostname.replace(/\.$/, '');
      if (!rawHost || FORBIDDEN_KEYS[rawHost] || /[*%?]/.test(rawHost)) return null;
      var port = parsed.port || '';
      var hostname = rawHost;
      var ipv4 = null;
      var ipv6 = null;
      if (rawHost.startsWith('[') && rawHost.endsWith(']')) {
        hostname = rawHost.slice(1, -1);
        ipv6 = parseIPv6(hostname);
        if (ipv6 === null) return null;
      } else {
        ipv4 = parseIPv4(hostname);
      }
      return {
        url: parsed.href,
        hostname: hostname,
        port: port,
        host: formatConcreteHostPort(hostname, ipv6, port),
        ipv4: ipv4,
        ipv6: ipv6,
      };
    } catch {
      return null;
    }
  }

  function isUrlRegexBody(body) {
    return /:(?:\\\/|\/){2}/.test(body);
  }

  function endsWithUnescapedDollar(str) {
    if (!str.endsWith('$')) return false;
    var backslashes = 0;
    for (var i = str.length - 2; i >= 0 && str[i] === '\\'; i--) backslashes++;
    return backslashes % 2 === 0;
  }

  function splitTopLevelRegexAlternation(body) {
    var parts = [];
    var depth = 0;
    var inClass = false;
    var start = 0;
    for (var i = 0; i < body.length; i++) {
      var ch = body[i];
      if (ch === '\\') {
        i++;
        continue;
      }
      if (inClass) {
        if (ch === ']') inClass = false;
        continue;
      }
      if (ch === '[') {
        inClass = true;
        if (body[i + 1] === '^') i++;
        if (body[i + 1] === ']') i++;
      } else if (ch === '(') {
        depth++;
      } else if (ch === ')' && depth > 0) {
        depth--;
      } else if (ch === '|' && depth === 0) {
        parts.push(body.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(body.slice(start));
    return parts;
  }

  // Minimal, zero-ambiguity DNR RE2 subset validator:
  // Util.matchPattern natively evaluates all valid JS RegExps for Geolocation & page-level Regional hooks.
  // For Chrome declarativeNetRequest (DNR) HTTP headers, only compile patterns whose JS and RE2 URL semantics
  // are provably 1:1 without complex rewriting; all other regexes degrade cleanly to dnrUnsupportedPatterns.
  function isSimpleRe2AsciiRegex(body, flags) {
    if (flags !== '' && flags !== 'i') return false;
    if (!body || body.length > 2048 || /[^\x20-\x7e]/.test(body) || body.indexOf('#') >= 0) return false;
    var inClass = false;
    for (var i = 0; i < body.length; i++) {
      var ch = body[i];
      if (ch === '\\') {
        var next = body[i + 1];
        if (!next) return false;
        if (/^[A-Za-z0-9]$/.test(next) && !/^[dDwWbB]$/.test(next)) return false;
        i++;
        continue;
      }
      if (inClass) {
        if (ch === '[') return false;
        if (ch === ']') inClass = false;
        continue;
      }
      if (ch === '[') {
        inClass = true;
        if (body[i + 1] === '^') i++;
        if (body[i + 1] === ']') i++;
      } else if (ch === '(' && body[i + 1] === '?' && body[i + 2] !== ':') {
        return false;
      } else if (ch === '{') {
        var qm = /^\{(\d+)(?:,(\d*))?\}/.exec(body.slice(i));
        if (!qm) return false;
        if (Number(qm[1]) > 1000 || (qm[2] && Number(qm[2]) > 1000)) return false;
      }
    }
    return !inClass;
  }

  function subBranchesCanEndWithDot(branches) {
    for (var b = 0; b < branches.length; b++) {
      var items = branches[b];
      for (var k = items.length - 1; k >= 0; k--) {
        if (items[k].canDot) return true;
        var itemRe = getCachedRegExp('^(?:' + items[k].atomRaw + items[k].quant + ')$', '');
        if (itemRe && !itemRe.test('')) break;
      }
    }
    return false;
  }

  function scanSafeRegexItems(expr, digitsOnly) {
    if (!expr || expr.length > 1024) return null;
    var rawBranches = splitTopLevelRegexAlternation(expr);
    var parsedBranches = [];

    for (var b = 0; b < rawBranches.length; b++) {
      var br = rawBranches[b];
      if (!br) return null;
      var items = [];
      var i = 0;
      while (i < br.length) {
        var ch = br[i];
        var atomRaw = '';
        var canDot = false;

        if (ch === '\\') {
          var next = br[i + 1];
          if (!next) return null;
          if (digitsOnly) {
            if (next !== 'd') return null;
          } else if (next !== '.' && next !== 'd' && next !== 'w' && next !== '-') {
            return null;
          }
          canDot = next === '.';
          atomRaw = '\\' + next;
          i += 2;
        } else if (ch === '[') {
          if (br[i + 1] === '^') return null;
          var j = i + 1;
          while (j < br.length && br[j] !== ']') {
            if (br[j] === '\\') {
              var clsEsc = br[j + 1];
              if (clsEsc !== '-' && (digitsOnly || clsEsc !== '.')) return null;
              j += 2;
            } else {
              if (digitsOnly ? !/^[0-9-]$/.test(br[j]) : !/^[A-Za-z0-9._-]$/.test(br[j])) return null;
              j++;
            }
          }
          if (j >= br.length || j === i + 1) return null;
          atomRaw = br.slice(i, j + 1);
          var clsRe = getCachedRegExp('^' + atomRaw + '$', '');
          if (!clsRe) return null;
          for (var cp = 32; cp <= 126; cp++) {
            var chSample = String.fromCharCode(cp);
            if (clsRe.test(chSample) && !(digitsOnly ? /^[0-9]$/.test(chSample) : /^[A-Za-z0-9._-]$/.test(chSample))) {
              return null;
            }
          }
          canDot = !digitsOnly && clsRe.test('.');
          i = j + 1;
        } else if (ch === '(') {
          var innerOffset = 1;
          if (br[i + 1] === '?') {
            if (br[i + 2] !== ':') return null;
            innerOffset = 3;
          }
          var depth = 1;
          var g = i + innerOffset;
          var inCls = false;
          while (g < br.length && depth > 0) {
            if (br[g] === '\\') {
              g += 2;
              continue;
            }
            if (inCls) {
              if (br[g] === ']') inCls = false;
              g++;
              continue;
            }
            if (br[g] === '[') inCls = true;
            else if (br[g] === '(') depth++;
            else if (br[g] === ')') {
              depth--;
              if (depth === 0) break;
            }
            g++;
          }
          if (depth !== 0) return null;
          var groupInner = br.slice(i + innerOffset, g);
          var subBranches = scanSafeRegexItems(groupInner, digitsOnly);
          if (!subBranches) return null;
          canDot = !digitsOnly && subBranchesCanEndWithDot(subBranches);
          atomRaw = br.slice(i, g + 1);
          i = g + 1;
        } else if (digitsOnly ? /^[0-9]$/.test(ch) : /^[A-Za-z0-9_-]$/.test(ch)) {
          atomRaw = ch;
          i++;
        } else {
          return null;
        }

        var quant = '';
        if (i < br.length) {
          var qc = br[i];
          if (qc === '?' || qc === '*' || qc === '+') {
            quant = qc;
            i++;
          } else if (qc === '{') {
            var qm = /^\{(\d+)(?:,(\d*))?\}/.exec(br.slice(i));
            if (!qm) return null;
            var qMin = Number(qm[1]);
            var qMax = qm[2] === undefined ? qMin : qm[2] === '' ? Infinity : Number(qm[2]);
            if (qMax === 0 || qMin > 1000 || (Number.isFinite(qMax) && (qMax > 1000 || qMax < qMin))) return null;
            quant = qm[0];
            i += qm[0].length;
          }
          if (quant && br[i] === '?') {
            quant += '?';
            i++;
          }
          if (/[?*+{]/.test(br[i] || '')) return null;
        }

        items.push({ atomRaw: atomRaw, quant: quant, canDot: canDot });
      }
      parsedBranches.push(items);
    }

    return parsedBranches;
  }

  function isValidSafeDnsHostRegex(expr, flags) {
    var branches = scanSafeRegexItems(expr, false);
    if (!branches || subBranchesCanEndWithDot(branches)) return false;
    var re = getCachedRegExp('^(?:' + expr + ')$', flags);
    return !!(re && !re.test(''));
  }

  function isValidSafePortRegex(expr) {
    var branches = scanSafeRegexItems(expr, true);
    if (!branches) return false;
    var re = getCachedRegExp('^(?:' + expr + ')$', '');
    return !!(re && !re.test(''));
  }

  function splitSafeAnchoredHostRegexBranch(alt, flags) {
    if (!alt.startsWith('^') || !endsWithUnescapedDollar(alt)) return null;
    var inner = alt.slice(1, -1);
    if (!inner) return null;

    var colonIdx = -1;
    var depth = 0;
    var inClass = false;
    for (var i = 0; i < inner.length; i++) {
      var ch = inner[i];
      if (ch === '\\') {
        i++;
        continue;
      }
      if (inClass) {
        if (ch === ']') inClass = false;
        else if (ch === ':') return null;
        continue;
      }
      if (ch === '[') inClass = true;
      else if (ch === '(') depth++;
      else if (ch === ')') {
        depth--;
        if (depth < 0) return null;
      } else if (ch === ':') {
        if (depth > 0 && inner.slice(i - 2, i + 1) === '(?:') continue;
        if (depth > 0 || colonIdx >= 0) return null;
        colonIdx = i;
      }
    }
    if (depth !== 0 || inClass) return null;

    var hostExpr = colonIdx >= 0 ? inner.slice(0, colonIdx) : inner;
    var portExpr = colonIdx >= 0 ? inner.slice(colonIdx + 1) : '';
    if (!isValidSafeDnsHostRegex(hostExpr, flags)) return null;
    if (colonIdx >= 0 && !isValidSafePortRegex(portExpr)) return null;
    return { hostExpr: hostExpr, portExpr: portExpr };
  }

  function compileHostRegexToDnr(body, flags) {
    if (flags !== '' && flags !== 'i') return null;
    var rawAlts = splitTopLevelRegexAlternation(body);
    var compiledAlts = [];
    for (var a = 0; a < rawAlts.length; a++) {
      var parsed = splitSafeAnchoredHostRegexBranch(rawAlts[a], flags);
      if (!parsed) return null;
      var portSuffix = parsed.portExpr ? ':(?:' + parsed.portExpr + ')' : '(:[0-9]+)?';
      compiledAlts.push('(?:' + parsed.hostExpr + ')\\.?' + portSuffix);
    }
    if (!compiledAlts.length) return null;
    return '^https?://' + (compiledAlts.length === 1 ? compiledAlts[0] : '(?:' + compiledAlts.join('|') + ')') + '/';
  }

  // Unified pattern AST parser used by normalization, classification, matching, and DNR intersection.
  function parseRulePattern(input) {
    var raw = String(input || '').trim();
    if (!raw) return null;

    // 1. Regular expression: /pattern/ or /pattern/iu
    if (raw.startsWith('/')) {
      var rx = parseRegexPattern(raw);
      if (!rx) return null;
      return {
        kind: 'regex',
        normalized: rx.normalized,
        body: rx.body,
        flags: rx.flags,
        isUrl: isUrlRegexBody(rx.body),
      };
    }

    if (/[\\\s]/.test(raw)) return null;

    // 2. IPv4 or IPv6 CIDR range: e.g. 192.168.0.0/16, 127.0.0.0/8, fc00::/7, 2001:db8::/64
    if (raw.indexOf('://') < 0 && raw.indexOf('/') > 0 && !hasWildcardChars(raw)) {
      var cidr = parseCidrPattern(raw);
      if (cidr) {
        return {
          kind: 'cidr',
          normalized: cidr.normalized,
          version: cidr.version,
          ip: cidr.ip,
          prefix: cidr.prefix,
        };
      }
      var slashIdx = raw.indexOf('/');
      var beforeSlash = raw.slice(0, slashIdx);
      var afterSlash = raw.slice(slashIdx + 1);
      if (
        parseIPv4(beforeSlash) !== null ||
        parseIPv6(beforeSlash) !== null ||
        /^[0-9.:[\]]+$/.test(beforeSlash) ||
        (afterSlash && afterSlash.indexOf('/') < 0 && /^\d+$/.test(afterSlash))
      ) {
        return null;
      }
    }

    // 3. Wildcard host pattern: *.example.com, 127.*, *.google.*, api-*.example.com, *example.com
    if (hasWildcardChars(raw)) {
      var candidate = raw;
      if (candidate.indexOf('://') >= 0) {
        if (!/^https?:\/\//i.test(candidate)) return null;
        candidate = candidate.replace(/^https?:\/\//i, '');
      }
      var cut = candidate.search(/[\/#]/);
      if (cut >= 0) candidate = candidate.slice(0, cut);
      if (!candidate || /[@%]/.test(candidate)) return null;
      candidate = candidate.toLowerCase().replace(/\*+/g, '*');
      var split = splitPatternPort(candidate);
      if (split.host.indexOf('..') >= 0) return null;
      var hostPart = split.host.replace(/\.$/, '');
      var portPart = split.port;
      if (!hostPart || hostPart.indexOf('..') >= 0 || FORBIDDEN_KEYS[hostPart]) return null;
      if (!/[a-z0-9]/.test(hostPart)) return null;
      if (!/^[a-z0-9.*?:\[\]-]+$/.test(hostPart)) return null;
      if (hostPart.startsWith('*.')) {
        var subSuffix = hostPart.slice(2);
        if (!subSuffix || subSuffix.startsWith('.')) return null;
      }
      if (portPart && !/^[0-9*?]+$/.test(portPart)) return null;
      if (portPart && /^\d+$/.test(portPart) && !isValidPortNumber(portPart)) return null;
      var rebuilt = split.isBracketed ? '[' + hostPart + ']' : hostPart;
      var normWild = portPart ? rebuilt + ':' + portPart : rebuilt;
      var subdomainOf =
        !split.isBracketed && hostPart.startsWith('*.') && !hasWildcardChars(hostPart.slice(2))
          ? hostPart.slice(2)
          : null;
      return {
        kind: 'wildcard',
        normalized: normWild,
        host: hostPart,
        port: portPart,
        isBracketed: split.isBracketed,
        subdomainOf: subdomainOf,
      };
    }

    // 4. Concrete URL or bare host[:port] / IP
    var concrete = null;
    if (raw.indexOf('://') >= 0) {
      concrete = parseConcreteUrl(raw);
    } else if (raw.indexOf('/') >= 0 || raw.indexOf('#') >= 0) {
      var authCut = raw.search(/[\/#]/);
      concrete = parseHostAuthority(raw.slice(0, authCut));
    } else {
      concrete = parseHostAuthority(raw);
    }
    if (!concrete) return null;
    return {
      kind: 'host',
      normalized: concrete.host,
      hostname: concrete.hostname,
      port: concrete.port,
      ipv4: concrete.ipv4,
      ipv6: concrete.ipv6,
    };
  }

  function matchWildcardHostOnly(wildNode, hostname, isIpv6) {
    if (wildNode.isBracketed && !isIpv6) return false;
    if (wildNode.subdomainOf) {
      return !isIpv6 && hostname.length > wildNode.subdomainOf.length + 1 && hostname.endsWith('.' + wildNode.subdomainOf);
    }
    var re = getCachedRegExp('^' + globToRegexSource(wildNode.host, '.') + '$', 'i');
    return !!(re && re.test(hostname));
  }

  function intersectPortSpecs(p1, p2) {
    if (!p1 && !p2) return { status: 'ok', port: '', regex: '(:[0-9]+)?' };
    if (!p1) return { status: 'ok', port: p2, regex: ':' + globToRegexSource(p2, '[0-9]') };
    if (!p2) return { status: 'ok', port: p1, regex: ':' + globToRegexSource(p1, '[0-9]') };
    var w1 = hasWildcardChars(p1);
    var w2 = hasWildcardChars(p2);
    if (!w1 && !w2) {
      return p1 === p2 ? { status: 'ok', port: p1, regex: ':' + escapeRegexLiteral(p1) } : { status: 'disjoint' };
    }
    if (!w1 && w2) {
      var re2 = getCachedRegExp('^' + globToRegexSource(p2, '[0-9]') + '$', '');
      return re2 && re2.test(p1) ? { status: 'ok', port: p1, regex: ':' + escapeRegexLiteral(p1) } : { status: 'disjoint' };
    }
    if (w1 && !w2) {
      var re1 = getCachedRegExp('^' + globToRegexSource(p1, '[0-9]') + '$', '');
      return re1 && re1.test(p2) ? { status: 'ok', port: p2, regex: ':' + escapeRegexLiteral(p2) } : { status: 'disjoint' };
    }
    return { status: 'unsupported' };
  }

  function globFixedAffixes(glob) {
    var firstWild = glob.search(/[*?]/);
    if (firstWild < 0) return { prefix: glob, suffix: glob };
    var lastWild = Math.max(glob.lastIndexOf('*'), glob.lastIndexOf('?'));
    return { prefix: glob.slice(0, firstWild), suffix: glob.slice(lastWild + 1) };
  }

  function sanitizeUrlRegexForRe2(body, flags) {
    return isSimpleRe2AsciiRegex(body, flags) ? body : null;
  }

  // Prove whether each top-level branch of a URL regex is start-anchored ('^http(s)://') to a concrete
  // literal authority whose '/' separator is consumed at least once.
  function parseUrlRegexBranches(body, flags) {
    var rawAlts = splitTopLevelRegexAlternation(body);
    var branches = [];
    if (!isSimpleRe2AsciiRegex(body, flags)) {
      for (var u = 0; u < rawAlts.length; u++) branches.push({ proven: false, raw: rawAlts[u] });
      return branches;
    }
    var caseSensitive = flags.indexOf('i') < 0;

    for (var b = 0; b < rawAlts.length; b++) {
      var alt = rawAlts[b];
      var prefixMatch = /^\^(https?\??):(?:\\\/|\/){2}/i.exec(alt);
      if (!prefixMatch || (caseSensitive && prefixMatch[1] !== prefixMatch[1].toLowerCase())) {
        branches.push({ proven: false, raw: alt });
        continue;
      }
      var schemeSpec = prefixMatch[1].toLowerCase();
      var pos = prefixMatch[0].length;
      var authLiteral = '';
      var terminated = false;
      var sepLen = 0;
      var validAuth = true;

      while (pos < alt.length) {
        var ch = alt[pos];
        if (ch === '\\') {
          var nextCh = alt[pos + 1];
          if (nextCh === '/') {
            terminated = true;
            sepLen = 2;
            break;
          }
          if (nextCh === '.' || nextCh === ':' || nextCh === '-' || nextCh === '[' || nextCh === ']') {
            authLiteral += nextCh;
            pos += 2;
            continue;
          }
          validAuth = false;
          break;
        }
        if (ch === '/') {
          terminated = true;
          sepLen = 1;
          break;
        }
        if (ch === '[' && alt[pos + 2] === ']' && !/[\^\\-]/.test(alt[pos + 1] || '')) {
          var single = alt[pos + 1];
          if (single === '/') {
            terminated = true;
            sepLen = 3;
            break;
          }
          if (!/^[A-Za-z0-9._:-]$/.test(single)) {
            validAuth = false;
            break;
          }
          authLiteral += single;
          pos += 3;
          continue;
        }
        if (!/^[A-Za-z0-9_:-]$/.test(ch)) {
          validAuth = false;
          break;
        }
        authLiteral += ch;
        pos++;
      }

      if (terminated) {
        var afterSep = alt.slice(pos + sepLen);
        if (afterSep[0] === '?' || afterSep[0] === '*') {
          terminated = false;
        } else if (afterSep[0] === '{') {
          var qm = /^\{(\d+)(?:,\d*)?\}/.exec(afterSep);
          if (!qm || Number(qm[1]) < 1) terminated = false;
        }
      }

      if (!validAuth || !terminated || !authLiteral || (caseSensitive && authLiteral !== authLiteral.toLowerCase())) {
        branches.push({ proven: false, raw: alt });
        continue;
      }

      var concrete =
        schemeSpec === 'https'
          ? parseConcreteUrl('https://' + authLiteral + '/')
          : schemeSpec === 'http'
            ? parseConcreteUrl('http://' + authLiteral + '/')
            : parseHostAuthority(authLiteral);
      if (!concrete) {
        branches.push({ proven: false, raw: alt });
        continue;
      }

      var branchRe = getCachedRegExp(alt, flags);
      var probeScheme = schemeSpec === 'http' ? 'http' : 'https';
      var probeHost = concrete.ipv6 !== null ? '[' + concrete.hostname + ']' : concrete.hostname;
      if (
        !branchRe ||
        (concrete.ipv6 === null && branchRe.test(probeScheme + '://' + probeHost + '.invalid/')) ||
        (concrete.port && branchRe.test(probeScheme + '://' + probeHost + ':' + concrete.port + '9/'))
      ) {
        branches.push({ proven: false, raw: alt });
        continue;
      }

      branches.push({ proven: true, authority: concrete, raw: alt });
    }

    return branches;
  }

  function intersectUrlRegexWithHostPattern(urlRxNode, hostPatternNode) {
    var branches = parseUrlRegexBranches(urlRxNode.body, urlRxNode.flags);
    var kept = [];
    for (var i = 0; i < branches.length; i++) {
      var br = branches[i];
      if (!br.proven) return { status: 'unsupported', filter: null };
      if (Util.matchPattern(hostPatternNode.normalized, br.authority.host)) {
        kept.push(br.raw);
      }
    }
    if (!kept.length) return { status: 'disjoint', filter: null };
    return {
      status: 'ok',
      filter: {
        regexFilter: kept.length === 1 ? kept[0] : '(?:' + kept.join('|') + ')',
        isUrlFilterCaseSensitive: urlRxNode.flags.indexOf('i') < 0,
      },
    };
  }

  var dnrIntersectCache = new Map();

  var Util = {
    DEFAULT_BLACKLIST_PATTERNS: DEFAULT_BLACKLIST_PATTERNS,
    SECURITY_CHALLENGE_DOMAINS: SECURITY_CHALLENGE_DOMAINS,
    VALID_RULE_MODES: VALID_RULE_MODES,
    isSecurityChallengeHost: function (hostOrUrl) {
      var raw = String(hostOrUrl || '').trim().toLowerCase();
      if (!raw || raw === 'null') return false;
      var host = raw;
      if (raw.indexOf('://') >= 0) {
        try {
          host = new URL(raw).hostname.toLowerCase();
        } catch {
          return false;
        }
      } else {
        host = splitPatternPort(raw).host;
      }
      host = host.replace(/\.$/, '');
      if (!host) return false;
      for (var i = 0; i < SECURITY_CHALLENGE_DOMAINS.length; i++) {
        var domain = SECURITY_CHALLENGE_DOMAINS[i];
        if (host === domain || host.endsWith('.' + domain)) return true;
      }
      return false;
    },
    extractDomain: function (url) {
      var match = /\/\/([^\/]+)/.exec(url);
      return match ? match[1] : '';
    },
    parsePattern: parseRulePattern,
    normalizeDomain: function (input) {
      var raw = String(input || '').trim();
      if (!raw || /[\\\s]/.test(raw)) return '';
      if (raw.startsWith('*.') && !hasWildcardChars(raw.slice(2))) {
        var parsedSub = parseRulePattern(raw);
        return parsedSub && parsedSub.kind === 'wildcard' && parsedSub.subdomainOf ? parsedSub.normalized : '';
      }
      if (raw.indexOf('://') >= 0) {
        var urlTarget = parseConcreteUrl(raw);
        return urlTarget ? urlTarget.host : '';
      }
      if (raw.indexOf('/') >= 0 || raw.indexOf('#') >= 0) {
        if (parseCidrPattern(raw)) return '';
        var slashIdx = raw.search(/[\/#]/);
        var before = raw.slice(0, slashIdx);
        if (parseIPv4(before) !== null || parseIPv6(before) !== null || /^[0-9.:[\]]+$/.test(before)) return '';
        var authWithPath = parseHostAuthority(before);
        return authWithPath ? authWithPath.host : '';
      }
      var bare = parseHostAuthority(raw);
      return bare ? bare.host : '';
    },
    normalizePattern: function (input) {
      var parsed = parseRulePattern(input);
      return parsed ? parsed.normalized : '';
    },
    classifyPattern: function (pattern) {
      var parsed = parseRulePattern(pattern);
      if (!parsed) return 'domain';
      if (parsed.kind === 'regex') return 'regex';
      if (parsed.kind === 'cidr') return 'cidr';
      if (parsed.kind === 'wildcard') return 'wildcard';
      return parsed.ipv4 !== null || parsed.ipv6 !== null ? 'ip' : 'domain';
    },
    parseTarget: function (urlOrDomain) {
      var raw = String(urlOrDomain || '').trim();
      if (!raw) return null;
      if (raw.indexOf('://') >= 0) {
        return parseConcreteUrl(raw);
      }
      var bare = parseHostAuthority(raw);
      if (!bare) return null;
      var authority = bare.ipv6 !== null ? '[' + bare.hostname + ']' : bare.hostname;
      return {
        url: 'https://' + authority + (bare.port ? ':' + bare.port : '') + '/',
        hostname: bare.hostname,
        port: bare.port,
        host: bare.host,
        ipv4: bare.ipv4,
        ipv6: bare.ipv6,
      };
    },
    matchPattern: function (pattern, targetOrUrl) {
      var target = typeof targetOrUrl === 'string' ? Util.parseTarget(targetOrUrl) : targetOrUrl;
      var parsed = parseRulePattern(pattern);
      if (!parsed || !target) return false;

      if (parsed.kind === 'regex') {
        var re = getCachedRegExp(parsed.body, parsed.flags);
        if (!re) return false;
        if (parsed.isUrl) return re.test(target.url);
        if (re.test(target.hostname)) return true;
        if (target.port && re.test(target.host)) return true;
        if (target.ipv6 !== null && re.test('[' + target.hostname + ']')) return true;
        if (target.ipv6 !== null && target.port && re.test('[' + target.hostname + ']:' + target.port)) return true;
        return false;
      }

      if (parsed.kind === 'cidr') {
        if (parsed.version === 4) {
          if (target.ipv4 === null) return false;
          var mask = parsed.prefix === 0 ? 0 : (0xffffffff << (32 - parsed.prefix)) >>> 0;
          return ((target.ipv4 & mask) >>> 0) === ((parsed.ip & mask) >>> 0);
        }
        if (parsed.version === 6) {
          if (target.ipv6 === null) return false;
          if (parsed.prefix === 0) return true;
          var shift = BigInt(128 - parsed.prefix);
          return (target.ipv6 >> shift) === (parsed.ip >> shift);
        }
        return false;
      }

      if (parsed.kind === 'wildcard') {
        if (!matchWildcardHostOnly(parsed, target.hostname, target.ipv6 !== null)) return false;
        if (!parsed.port) return true;
        var portRe = getCachedRegExp('^' + globToRegexSource(parsed.port, '[0-9]') + '$', '');
        return !!(portRe && target.port && portRe.test(target.port));
      }

      // Concrete host / IP match (port-less pattern matches any port)
      if (parsed.port && target.port !== parsed.port) return false;
      if (target.hostname === parsed.hostname) return true;
      if (target.ipv6 !== null && parsed.ipv6 !== null && target.ipv6 === parsed.ipv6) return true;
      return false;
    },
    findMatchingPattern: function (patterns, targetOrUrl) {
      if (!Array.isArray(patterns) || !patterns.length) return '';
      var target = typeof targetOrUrl === 'string' ? Util.parseTarget(targetOrUrl) : targetOrUrl;
      if (!target) return '';
      for (var i = 0; i < patterns.length; i++) {
        if (Util.matchPattern(patterns[i], target)) return patterns[i];
      }
      return '';
    },
    findAllMatchingPatterns: function (patterns, targetOrUrl) {
      if (!Array.isArray(patterns) || !patterns.length) return [];
      var target = typeof targetOrUrl === 'string' ? Util.parseTarget(targetOrUrl) : targetOrUrl;
      if (!target) return [];
      var seen = new Set();
      var matches = [];
      for (var i = 0; i < patterns.length; i++) {
        var pat = patterns[i];
        if (!seen.has(pat) && Util.matchPattern(pat, target)) {
          seen.add(pat);
          matches.push(pat);
        }
      }
      return matches;
    },
    formatPatternList: function (patterns) {
      if (!Array.isArray(patterns)) return [];
      var seen = new Set();
      var formatted = [];
      for (var i = 0; i < patterns.length; i++) {
        if (typeof patterns[i] !== 'string') continue;
        var norm = Util.normalizePattern(patterns[i]);
        if (!norm || seen.has(norm)) continue;
        seen.add(norm);
        formatted.push(norm);
      }
      return formatted;
    },
    suggestPatternsForHost: function (urlOrDomain) {
      var target = typeof urlOrDomain === 'string' ? Util.parseTarget(urlOrDomain) : urlOrDomain;
      if (!target) return [];
      var suggestions = [target.host];
      if (target.port) suggestions.push(target.hostname);
      if (target.ipv4 !== null) {
        suggestions.push(target.hostname + '/24');
      } else if (target.ipv6 !== null) {
        if (target.ipv6 !== 1n) suggestions.push(target.hostname + '/64');
      } else if (target.hostname.indexOf('.') > 0) {
        var labels = target.hostname.split('.');
        if (labels.length >= 3) {
          suggestions.push('*.' + labels.slice(1).join('.'));
        } else if (labels.length === 2) {
          suggestions.push('*.' + target.hostname);
        }
      }
      return Util.formatPatternList(suggestions);
    },
    patternSpecificity: function (pattern) {
      var parsed = parseRulePattern(pattern);
      if (!parsed) return 0;
      if (parsed.kind === 'regex') return 100;
      if (parsed.kind === 'cidr') return 1000 + parsed.prefix * 2;
      if (parsed.kind === 'wildcard') {
        if (parsed.subdomainOf) {
          return 1500 + parsed.subdomainOf.split('.').length * 10 + (parsed.port ? 5 : 0);
        }
        var literalLen = parsed.host.replace(/[*?]/g, '').length;
        return 500 + Math.min(400, literalLen * 4) + (parsed.port ? 5 : 0);
      }
      return parsed.port ? 2500 : 2000;
    },
    // Ascending priority comparator shared by JS policy evaluation and DNR rule compilation.
    // Higher return value = higher priority winner; ties break deterministically by UTF-16 code-unit order.
    compareRuleKeys: function (a, b) {
      var diff = Util.patternSpecificity(a) - Util.patternSpecificity(b);
      if (diff !== 0) return diff;
      return a < b ? 1 : a > b ? -1 : 0;
    },
    patternToDnrFilter: function (pattern) {
      var parsed = parseRulePattern(pattern);
      if (!parsed) return null;

      if (parsed.kind === 'regex') {
        var filter = parsed.isUrl
          ? sanitizeUrlRegexForRe2(parsed.body, parsed.flags)
          : compileHostRegexToDnr(parsed.body, parsed.flags);
        if (!filter) return null;
        return {
          regexFilter: filter,
          isUrlFilterCaseSensitive: parsed.flags.indexOf('i') < 0,
        };
      }

      if (parsed.kind === 'cidr') {
        var hostRegex = parsed.version === 4
          ? ipv4CidrToHostRegex(parsed.ip, parsed.prefix)
          : ipv6CidrToHostRegex(parsed.ip, parsed.prefix);
        if (!hostRegex) return null;
        return {
          regexFilter: '^https?://' + hostRegex + '(:[0-9]+)?/',
          isUrlFilterCaseSensitive: false,
        };
      }

      if (parsed.kind === 'wildcard') {
        var portSuffix = parsed.port
          ? ':' + globToRegexSource(parsed.port, '[0-9]')
          : '(:[0-9]+)?';
        if (parsed.subdomainOf) {
          var escapedSuffix = escapeRegexLiteral(parsed.subdomainOf);
          return {
            regexFilter: '^https?://([^./:]+\\.)+' + escapedSuffix + '\\.?' + portSuffix + '/',
            isUrlFilterCaseSensitive: false,
          };
        }
        return {
          regexFilter: '^https?://' + compileWildcardHostForDnr(parsed.host, parsed.isBracketed) + portSuffix + '/',
          isUrlFilterCaseSensitive: false,
        };
      }

      var hostLiteral = parsed.ipv6 !== null
        ? '\\[' + escapeRegexLiteral(parsed.hostname) + '\\]'
        : escapeRegexLiteral(parsed.hostname);
      var optHostDot = parsed.ipv4 === null && parsed.ipv6 === null ? '\\.?' : '';
      var exactPort = parsed.port ? ':' + escapeRegexLiteral(parsed.port) : '(:[0-9]+)?';
      return {
        regexFilter: '^https?://' + hostLiteral + optHostDot + exactPort + '/',
        isUrlFilterCaseSensitive: false,
      };
    },
    isDnrCompatiblePattern: function (pattern) {
      return !!Util.patternToDnrFilter(pattern);
    },
    // Tri-state DNR intersection: { status: 'ok' | 'disjoint' | 'unsupported', filter }.
    // Memoized by canonical pattern pair so repeated buildPlan/mutateStorage passes run in O(1).
    intersectPatternsForDnr: function (whitelistPattern, sitePattern) {
      var w = parseRulePattern(whitelistPattern);
      var d = parseRulePattern(sitePattern);
      if (!w || !d) return { status: 'disjoint', filter: null };
      var cacheKey = w.normalized + '\n' + d.normalized;
      var cached = dnrIntersectCache.get(cacheKey);
      if (cached) return cached;
      var computed = Util._computeIntersectPatternsForDnr(w, d);
      if (dnrIntersectCache.size > 4096) dnrIntersectCache.clear();
      dnrIntersectCache.set(cacheKey, computed);
      return computed;
    },
    _computeIntersectPatternsForDnr: function (w, d) {
      var wFilter = Util.patternToDnrFilter(w.normalized);
      var dFilter = Util.patternToDnrFilter(d.normalized);
      if (!wFilter || !dFilter) return { status: 'unsupported', filter: null };
      if (w.normalized === d.normalized) return { status: 'ok', filter: dFilter };

      // 1. Concrete host on either side (exact O(1) resolution)
      if (w.kind === 'host' || d.kind === 'host') {
        var hostNode = w.kind === 'host' ? w : d;
        var otherNode = w.kind === 'host' ? d : w;
        var optDot = hostNode.ipv4 === null && hostNode.ipv6 === null ? '\\.?' : '';

        if (otherNode.kind === 'host') {
          var sameHost =
            hostNode.hostname === otherNode.hostname ||
            (hostNode.ipv6 !== null && hostNode.ipv6 === otherNode.ipv6);
          if (!sameHost) return { status: 'disjoint', filter: null };
          var hp = intersectPortSpecs(hostNode.port, otherNode.port);
          if (hp.status !== 'ok') return { status: hp.status, filter: null };
          return {
            status: 'ok',
            filter: Util.patternToDnrFilter(formatConcreteHostPort(hostNode.hostname, hostNode.ipv6, hp.port)),
          };
        }

        if (otherNode.kind === 'cidr') {
          return Util.matchPattern(otherNode.normalized, hostNode.normalized)
            ? { status: 'ok', filter: Util.patternToDnrFilter(hostNode.normalized) }
            : { status: 'disjoint', filter: null };
        }

        if (otherNode.kind === 'wildcard') {
          if (!matchWildcardHostOnly(otherNode, hostNode.hostname, hostNode.ipv6 !== null)) {
            return { status: 'disjoint', filter: null };
          }
          var wp = intersectPortSpecs(hostNode.port, otherNode.port);
          if (wp.status !== 'ok') return { status: wp.status, filter: null };
          var hLit = hostNode.ipv6 !== null
            ? '\\[' + escapeRegexLiteral(hostNode.hostname) + '\\]'
            : escapeRegexLiteral(hostNode.hostname);
          return {
            status: 'ok',
            filter: {
              regexFilter: '^https?://' + hLit + optDot + wp.regex + '/',
              isUrlFilterCaseSensitive: false,
            },
          };
        }

        if (otherNode.kind === 'regex') {
          if (otherNode.isUrl) {
            return intersectUrlRegexWithHostPattern(otherNode, hostNode);
          }
          // Safe DNR host regexes are strictly DNS/IPv4 '^<dnsHost>(:<port>)?$' (never match IPv6).
          if (hostNode.ipv6 !== null) return { status: 'disjoint', filter: null };
          if (hostNode.port) {
            return Util.matchPattern(otherNode.normalized, hostNode.normalized)
              ? { status: 'ok', filter: Util.patternToDnrFilter(hostNode.normalized) }
              : { status: 'disjoint', filter: null };
          }
          if (Util.matchPattern(otherNode.normalized, hostNode.hostname)) {
            return { status: 'ok', filter: Util.patternToDnrFilter(hostNode.normalized) };
          }
          var alts = splitTopLevelRegexAlternation(otherNode.body);
          var matchedPortExprs = [];
          for (var a = 0; a < alts.length; a++) {
            var sp = splitSafeAnchoredHostRegexBranch(alts[a], otherNode.flags);
            if (!sp || !sp.portExpr) continue;
            var hRe = getCachedRegExp('^(?:' + sp.hostExpr + ')$', otherNode.flags);
            if (hRe && hRe.test(hostNode.hostname)) {
              matchedPortExprs.push('(?:' + sp.portExpr + ')');
            }
          }
          if (!matchedPortExprs.length) return { status: 'disjoint', filter: null };
          return {
            status: 'ok',
            filter: {
              regexFilter:
                '^https?://' +
                escapeRegexLiteral(hostNode.hostname) +
                optDot +
                ':' +
                (matchedPortExprs.length === 1 ? matchedPortExprs[0] : '(?:' + matchedPortExprs.join('|') + ')') +
                '/',
              isUrlFilterCaseSensitive: false,
            },
          };
        }
      }

      // 2. CIDR vs CIDR
      if (w.kind === 'cidr' && d.kind === 'cidr') {
        if (w.version !== d.version) return { status: 'disjoint', filter: null };
        var minP = Math.min(w.prefix, d.prefix);
        if (w.version === 4) {
          var m4 = minP === 0 ? 0 : (0xffffffff << (32 - minP)) >>> 0;
          if (((w.ip & m4) >>> 0) !== ((d.ip & m4) >>> 0)) return { status: 'disjoint', filter: null };
        } else if (minP > 0) {
          var sh6 = BigInt(128 - minP);
          if ((w.ip >> sh6) !== (d.ip >> sh6)) return { status: 'disjoint', filter: null };
        }
        return { status: 'ok', filter: w.prefix >= d.prefix ? wFilter : dFilter };
      }

      // 3. Subdomain wildcard (*.A) vs Subdomain wildcard (*.B); general wildcards do fast disjoint check or degrade to partial.
      if (w.kind === 'wildcard' && d.kind === 'wildcard') {
        var portInter = intersectPortSpecs(w.port, d.port);
        if (portInter.status === 'disjoint') return { status: 'disjoint', filter: null };
        var wIpv6Only = w.isBracketed || w.host.indexOf(':') >= 0;
        var dIpv6Only = d.isBracketed || d.host.indexOf(':') >= 0;
        if ((wIpv6Only && /[^0-9a-f:*?]/i.test(d.host)) || (dIpv6Only && /[^0-9a-f:*?]/i.test(w.host))) {
          return { status: 'disjoint', filter: null };
        }
        if (w.subdomainOf && d.subdomainOf) {
          var A = w.subdomainOf;
          var B = d.subdomainOf;
          var narrower = A === B || A.endsWith('.' + B) ? A : B.endsWith('.' + A) ? B : null;
          if (!narrower) return { status: 'disjoint', filter: null };
          if (portInter.status !== 'ok') return { status: 'unsupported', filter: null };
          return {
            status: 'ok',
            filter: {
              regexFilter: '^https?://([^./:]+\\.)+' + escapeRegexLiteral(narrower) + '\\.?' + portInter.regex + '/',
              isUrlFilterCaseSensitive: false,
            },
          };
        }
        if (w.subdomainOf || d.subdomainOf) {
          var subN = w.subdomainOf ? w : d;
          var genN = w.subdomainOf ? d : w;
          if (genN.isBracketed || genN.host.indexOf(':') >= 0) return { status: 'disjoint', filter: null };
          var domSuf = '.' + subN.subdomainOf;
          var gAff = globFixedAffixes(genN.host);
          if (!domSuf.endsWith(gAff.suffix) && !gAff.suffix.endsWith(domSuf)) {
            return { status: 'disjoint', filter: null };
          }
          return { status: 'unsupported', filter: null };
        }
        var ga1 = globFixedAffixes(w.host);
        var ga2 = globFixedAffixes(d.host);
        if (
          (!ga1.prefix.startsWith(ga2.prefix) && !ga2.prefix.startsWith(ga1.prefix)) ||
          (!ga1.suffix.endsWith(ga2.suffix) && !ga2.suffix.endsWith(ga1.suffix))
        ) {
          return { status: 'disjoint', filter: null };
        }
        return { status: 'unsupported', filter: null };
      }

      // 4. Fast disjointness check for CIDR vs non-matching Wildcard
      if ((w.kind === 'cidr' && d.kind === 'wildcard') || (w.kind === 'wildcard' && d.kind === 'cidr')) {
        var cNode = w.kind === 'cidr' ? w : d;
        var gNode = w.kind === 'wildcard' ? w : d;
        if (cNode.version === 4 && (gNode.isBracketed || /[^0-9.*?]/.test(gNode.host))) {
          return { status: 'disjoint', filter: null };
        }
        if (cNode.version === 6 && /[^0-9a-f:*?]/i.test(gNode.host)) {
          return { status: 'disjoint', filter: null };
        }
        return { status: 'unsupported', filter: null };
      }

      // 5. Proven concrete-authority URL regex vs Wildcard / CIDR / Host-Regex; all other regex intersections degrade to partial diagnostic.
      if (w.kind === 'regex' || d.kind === 'regex') {
        if (w.kind === 'regex' && d.kind === 'regex') {
          return { status: 'unsupported', filter: null };
        }
        var rxNode = w.kind === 'regex' ? w : d;
        var nonRx = w.kind === 'regex' ? d : w;
        if (rxNode.isUrl) {
          return intersectUrlRegexWithHostPattern(rxNode, nonRx);
        }
        return { status: 'unsupported', filter: null };
      }

      return { status: 'unsupported', filter: null };
    },
    intersectPatternDnrFilter: function (whitelistPattern, sitePattern) {
      return Util.intersectPatternsForDnr(whitelistPattern, sitePattern).filter;
    },
    sameCoordinates: function (left, right) {
      if (!left || !right) return false;
      var lat1 = Number(left.latitude);
      var lon1 = Number(left.longitude);
      var lat2 = Number(right.latitude);
      var lon2 = Number(right.longitude);
      if (!Number.isFinite(lat1) || !Number.isFinite(lon1) || !Number.isFinite(lat2) || !Number.isFinite(lon2)) return false;
      return Math.abs(lat1 - lat2) < 1e-6 && Math.abs(lon1 - lon2) < 1e-6;
    },
    findMatchingBookmark: function (bookmarks, bookmarkId, position) {
      var list = Array.isArray(bookmarks) ? bookmarks : [];
      if (bookmarkId) {
        var byId = list.find(function (item) {
          return item && item.id == bookmarkId;
        });
        if (byId) return byId;
      }
      // Two profiles can share coordinates while representing different regional settings.
      if (position && !position.ipProfile && !position.regional) {
        var byPos = list.find(function (item) {
          return !item?.ipProfile && !item?.regional && Util.sameCoordinates(item, position);
        });
        if (byPos) return byPos;
      }
      return null;
    },
    getMergedDomainRules: function (st) {
      var merged = {};
      var legacy = (st && st.domainLevel) || {};
      var rules = (st && st.domainRules) || {};
      Object.keys(legacy).forEach(function (rawKey) {
        var domain = Util.normalizePattern(rawKey) || rawKey;
        var mode = legacy[rawKey];
        if (VALID_MODES.indexOf(mode) > -1) {
          merged[domain] = { mode: mode };
        }
      });
      Object.keys(rules).forEach(function (rawKey) {
        var domain = Util.normalizePattern(rawKey) || rawKey;
        var rule = rules[rawKey];
        if (rule && VALID_MODES.indexOf(rule.mode) > -1) {
          merged[domain] = Object.assign({}, rule, { mode: rule.mode });
        }
      });
      return merged;
    },
    // Missing fields follow the applied IP snapshot. Explicit null restores the browser default.
    regionalFor: function (point) {
      const result = {};
      for (const key of ['timeZone', 'locale']) {
        const value = Object.hasOwn(point?.regional || {}, key) ? point.regional[key] : point?.ipProfile?.[key];
        if (value) result[key] = value;
      }
      return result;
    },
    resolveRuleRegional: function (st, siteRule) {
      st = st || Browser.storage._default;
      if (st.paused) return {};
      var hasRule = !!(siteRule && VALID_MODES.indexOf(siteRule.mode) > -1);
      var mode = hasRule ? siteRule.mode : VALID_MODES.indexOf(st.defaultLevel) > -1 ? st.defaultLevel : 'medium';
      if (mode !== 'fixed') return {};
      var bookmarks = Array.isArray(st.savedFixedPositions) ? st.savedFixedPositions : [];
      var globalBookmark = Util.findMatchingBookmark(bookmarks, st.activeBookmarkId, st.fixedPos);
      var regionalSource = st.activeBookmarkId && globalBookmark?.id === st.activeBookmarkId ? globalBookmark : st.fixedPos;
      if (hasRule) {
        var siteBookmark = siteRule.bookmarkId
          ? bookmarks.find(function (item) {
              return item && item.id == siteRule.bookmarkId;
            })
          : null;
        if (siteBookmark) {
          regionalSource = siteBookmark;
        } else if (
          siteRule.fixedPos &&
          Number.isFinite(Number(siteRule.fixedPos.latitude)) &&
          Number.isFinite(Number(siteRule.fixedPos.longitude))
        ) {
          regionalSource = siteRule.fixedPos;
        }
      }
      return Util.regionalFor(regionalSource);
    },
    resolveEffectivePolicy: function (st, urlOrDomain) {
      st = st || Browser.storage._default;
      var raw = String(urlOrDomain || '').trim();
      var ruleMode = VALID_RULE_MODES.indexOf(st.ruleMode) > -1 ? st.ruleMode : 'global';
      var target = Util.parseTarget(raw);
      var domain = target ? target.host : '';

      var matchedFilterPattern = '';
      var bypassedByMode = null;

      if (target) {
        if (Util.isSecurityChallengeHost(target.hostname)) {
          bypassedByMode = 'security';
        } else if (ruleMode === 'blacklist') {
          var blacklist = Array.isArray(st.blacklistPatterns) ? st.blacklistPatterns : DEFAULT_BLACKLIST_PATTERNS;
          matchedFilterPattern = Util.findMatchingPattern(blacklist, target);
          if (matchedFilterPattern) bypassedByMode = 'blacklist';
        } else if (ruleMode === 'whitelist') {
          var whitelist = Array.isArray(st.whitelistPatterns) ? st.whitelistPatterns : [];
          matchedFilterPattern = Util.findMatchingPattern(whitelist, target);
          if (!matchedFilterPattern) bypassedByMode = 'whitelist';
        }
      }

      // Match per-site rules using the shared deterministic comparator Util.compareRuleKeys
      // (exact host+port > exact host > subdomain wildcard > CIDR > wildcard > regex; ties by UTF-16 code-unit order).
      var siteRule = null;
      var matchedDomain = '';
      if (!bypassedByMode) {
        var mergedRules = Util.getMergedDomainRules(st);
        if (target) {
          var keys = Object.keys(mergedRules).sort(Util.compareRuleKeys);
          for (var i = keys.length - 1; i >= 0; i--) {
            var key = keys[i];
            if (Util.matchPattern(key, target)) {
              siteRule = mergedRules[key];
              matchedDomain = key;
              break;
            }
          }
        } else if (raw && Object.hasOwn(mergedRules, raw)) {
          // Support resolving a pattern key directly when passed as-is.
          siteRule = mergedRules[raw];
          matchedDomain = raw;
        }
      }

      var hasSiteRule = !!(siteRule && VALID_MODES.indexOf(siteRule.mode) > -1);
      var configuredMode = bypassedByMode
        ? 'real'
        : hasSiteRule
          ? siteRule.mode
          : VALID_MODES.indexOf(st.defaultLevel) > -1
            ? st.defaultLevel
            : 'medium';

      var bookmarks = Array.isArray(st.savedFixedPositions) ? st.savedFixedPositions : [];
      var fallbackGlobalPos =
        st.fixedPos && Number.isFinite(Number(st.fixedPos.latitude)) && Number.isFinite(Number(st.fixedPos.longitude))
          ? { latitude: Number(st.fixedPos.latitude), longitude: Number(st.fixedPos.longitude) }
          : { latitude: 35.6895, longitude: 139.6917 };

      var globalBookmark = Util.findMatchingBookmark(bookmarks, st.activeBookmarkId, st.fixedPos);
      var globalFixedPos =
        globalBookmark && st.activeBookmarkId && globalBookmark.id == st.activeBookmarkId
          ? { latitude: Number(globalBookmark.latitude), longitude: Number(globalBookmark.longitude) }
          : fallbackGlobalPos;

      var regionalSource = st.activeBookmarkId && globalBookmark?.id === st.activeBookmarkId ? globalBookmark : st.fixedPos;
      var resolvedBookmark = globalBookmark;
      var resolvedFixedPos = globalFixedPos;

      if (hasSiteRule && siteRule.mode === 'fixed') {
        var siteBookmark = siteRule.bookmarkId
          ? bookmarks.find(function (item) {
              return item && item.id == siteRule.bookmarkId;
            })
          : null;
        if (siteBookmark) {
          regionalSource = siteBookmark;
          resolvedBookmark = siteBookmark;
          resolvedFixedPos = {
            latitude: Number(siteBookmark.latitude),
            longitude: Number(siteBookmark.longitude),
          };
        } else if (
          siteRule.fixedPos &&
          Number.isFinite(Number(siteRule.fixedPos.latitude)) &&
          Number.isFinite(Number(siteRule.fixedPos.longitude))
        ) {
          regionalSource = siteRule.fixedPos;
          resolvedFixedPos = {
            latitude: Number(siteRule.fixedPos.latitude),
            longitude: Number(siteRule.fixedPos.longitude),
          };
          resolvedBookmark = Util.findMatchingBookmark(bookmarks, null, siteRule.fixedPos);
        }
      }

      var effectiveMode = st.paused || bypassedByMode ? 'real' : configuredMode;
      var noiseLevel = ['low', 'medium', 'high'].indexOf(configuredMode) > -1 ? configuredMode : null;
      var noiseConfig = noiseLevel && st.levels && st.levels[noiseLevel] ? st.levels[noiseLevel] : null;

      return {
        domain: domain,
        matchedDomain: matchedDomain,
        ruleMode: ruleMode,
        matchedFilterPattern: matchedFilterPattern,
        bypassedByMode: bypassedByMode,
        paused: !!st.paused,
        scope: hasSiteRule ? 'site' : 'global',
        hasSiteRule: hasSiteRule,
        siteRule: hasSiteRule ? siteRule : null,
        configuredMode: configuredMode,
        effectiveMode: effectiveMode,
        isProtected: !st.paused && !bypassedByMode && configuredMode !== 'real',
        isWhitelisted: hasSiteRule && siteRule.mode === 'real',
        fixedPos: resolvedFixedPos,
        exitTimeZone: effectiveMode === 'fixed'
          ? regionalSource?.ipProfile?.providerTimeZone || regionalSource?.ipProfile?.timeZone
          : undefined,
        regional: effectiveMode === 'fixed' ? Util.regionalFor(regionalSource) : {},
        bookmark: resolvedBookmark || null,
        noiseLevel: noiseLevel,
        noiseConfig: noiseConfig,
      };
    },
    extractAnchor: function (url) {
      var match = /#(.+)/.exec(url);
      return match ? match[1] : '';
    },
    clone: function (obj) {
      // Note: JSON stringify/parse doesn't work for cloning native objects such as Position and PositionError
      //
      var t = typeof obj;
      if (obj === null || t === 'undefined' || t === 'boolean' || t === 'string' || t === 'number') return obj;
      if (t !== 'object') return null;

      var o = {};
      for (var k in obj) o[k] = Util.clone(obj[k]);
      return o;
    },

    // Get icon information. 'about' can be:
    //   tabId
    //   null (get info for the default icon)
    //   state object { callUrl: ..., apiCalls: ... }
    //
    // Returns:
    //   { hidden:          true if the icon should be hidden,
    //     private:         true if the current tab is in a private mode,
    //     defaultPrivate:  true if the default settings are in a private mode,
    //     apiCalls:        no of times the API has been called in the current tab
    //     title:           icon's title }
    //
    //
    getIconInfo: async function (about) {
      if (typeof about != 'object') {
        about = await Browser.rpc.call(about, 'getState', []);
      }

      return await Util._getStateIconInfo(about);
    },

    _getStateIconInfo: async function (state) {
      state = state || { callUrl: '', apiCalls: 0 };

      const st = await Browser.storage.get();
      if (globalThis.LocationGuardI18n && globalThis.LocationGuardI18n.loadMessages) await globalThis.LocationGuardI18n.loadMessages(st.language || 'auto');
      var policy = Util.resolveEffectivePolicy(st, state.callUrl);
      var level = policy.configuredMode;
      var i18n = globalThis.LocationGuardI18n;
      var statusLine = st.paused
        ? (i18n ? i18n.t('pausedTitle') : 'Paused')
        : policy.bypassedByMode === 'blacklist'
          ? (i18n ? i18n.t('statusBlacklistBypassed') : 'Bypassed by blacklist')
          : policy.bypassedByMode === 'whitelist'
            ? (i18n ? i18n.t('statusWhitelistBypassed') : 'Not in whitelist')
            : level == 'real'
              ? (i18n ? i18n.t('realTitle') : 'Using your real location')
              : level == 'fixed'
                ? (i18n ? i18n.t('fixedTitle') : 'Using a fixed location') + (policy.bookmark ? ' (' + policy.bookmark.name + ')' : '')
                : (i18n ? i18n.t('privacyTitle', [level]) : 'Privacy level: ' + level);

      var info = {
        hidden: st.hideIcon,
        private: policy.isProtected,
        defaultPrivate: !st.paused && st.ruleMode !== 'whitelist' && st.defaultLevel != 'real',
        apiCalls: state.apiCalls,
        title: (i18n ? i18n.t('extensionName') : 'GeoAlign') + '\n' + statusLine,
      };
      return info;
    },

    events: {
      _listeners: {},

      addListener: function (name, fun) {
        if (!this._listeners[name]) this._listeners[name] = [];
        this._listeners[name].push(fun);
      },

      fire: function (name) {
        var list = this._listeners[name];
        if (!list) return;

        for (var i = 0; i < list.length; i++) list[i]();
      },
    },
  };

  Browser.init = function (script) {
    Browser._script = script;

    switch (script) {
      case 'main':
        this._main_script();
        break;

      case 'content':
        break;
    }
  };

  Browser._main_script = function () {
    browser.runtime.onInstalled.addListener(function (details) {
      if (details.reason == 'install') Util.events.fire('browser.install');
      else if (details.reason == 'update') Util.events.fire('browser.update');
    });

    Browser.rpc.register('refreshIcon', async function (tabId, callerTabId) {
      await Browser.gui.refreshIcon(tabId == 'self' ? callerTabId : tabId);
    });

    Browser.rpc.register('closeTab', function (tabId) {
      browser.tabs.remove(tabId);
    });

    Browser.gui.refreshAllIcons();
  };

  Browser.rpc.register = function (name, handler) {
    if (!this._methods) {
      this._methods = {};
      browser.runtime.onMessage.addListener(this._listener);
    }
    this._methods[name] = handler;
  };

  Browser.rpc._listener = function (message, sender, replyHandler) {
    if (message.method !== 'recordRequest') Browser.log('RPC: got message', [message, sender, replyHandler]);

    var handler = Browser.rpc._methods[message.method];
    if (!handler) return;

    var args = message.args || [];
    var tabId = sender.tab ? sender.tab.id : null;
    args.push(tabId);

    const res = handler.apply(null, args);
    if (res instanceof Promise) {
      res.then(replyHandler, () => replyHandler({ error: 'queryFailed' }));
      return true;
    } else {
      replyHandler(res);
      return false;
    }
  };

  Browser.rpc.call = async function (tabId, name, args) {
    return new Promise((resolve, reject) => {
      var message = { method: name, args: args };
      var replyHandler = function (value) {
        var error = browser.runtime.lastError;
        if (!error) {
          resolve(value);
          return;
        }

        if (error.message == 'Could not establish connection. Receiving end does not exist.') {
          resolve();
          return;
        }

        reject(new Error(error.message));
      };
      if (tabId) browser.tabs.sendMessage(tabId, message, replyHandler);
      else browser.runtime.sendMessage(null, message, replyHandler);
    });
  };

  Browser.storage._key = 'global';

  Browser.storage.get = async function () {
    return new Promise((resolve) => {
      browser.storage.local.get(Browser.storage._key, function (items) {
        var st = items && items[Browser.storage._key];

        if (!st) {
          st = JSON.parse(JSON.stringify(Browser.storage._default));
          Browser.storage.set(st).then(function () {
            resolve(st);
          });
          return;
        }
        if (!Array.isArray(st.savedFixedPositions)) st.savedFixedPositions = [];
        if (VALID_RULE_MODES.indexOf(st.ruleMode) < 0) st.ruleMode = 'global';
        st.blacklistPatterns = Array.isArray(st.blacklistPatterns)
          ? Util.formatPatternList(st.blacklistPatterns)
          : DEFAULT_BLACKLIST_PATTERNS.slice();
        st.whitelistPatterns = Array.isArray(st.whitelistPatterns) ? Util.formatPatternList(st.whitelistPatterns) : [];
        // WebKit can deserialize several empty dictionaries as the same object.
        // Keep rule snapshots, legacy modes and the cache independent on first write.
        st.domainLevel = { ...st.domainLevel };
        st.domainRules = { ...st.domainRules };
        st.cachedPos = { ...st.cachedPos };
        if (st.activeBookmarkId === undefined) st.activeBookmarkId = null;
        if (!st.language) st.language = 'auto';
        resolve(st);
      });
    });
  };

  Browser.storage.set = async function (st) {
    return new Promise((resolve, reject) => {
      Browser.log('saving st', st);
      var items = {};
      items[Browser.storage._key] = st;
      browser.storage.local.set(items, function () {
        const error = browser.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve();
      });
    });
  };

  Browser.storage.clear = async function () {
    return new Promise((resolve) => {
      browser.storage.local.clear(resolve);
    });
  };

  Browser.gui.refreshIcon = async function (tabId) {
    // delegate the call to the 'main' script if:
    // - we're in 'content' (or passing 'self'): browser.action / sender.tab is resolved in 'main'
    // - we use the FF pageAction workaround: we need to update Browser.gui.iconShown in 'main'
    //
    if (
      tabId == 'self' ||
      Browser._script == 'content' ||
      (Browser._script != 'main' && Browser.capabilities.needsPAManualHide())
    ) {
      if (Browser._script == 'main') return;
      await Browser.rpc.call(null, 'refreshIcon', [tabId]);
      return;
    }

    const info = await Util.getIconInfo(tabId);
    await Browser.gui._refreshAction(tabId, info);
  };

  Browser.gui._icons = function (privateMode) {
    var sizes = Browser.capabilities.supportedIconSizes();
    var ret = {};
    for (var i = 0; i < sizes.length; i++) ret[sizes[i]] = '/images/pin_' + (privateMode ? '' : 'disabled_') + sizes[i] + '.png';
    return ret;
  };

  Browser.gui._refreshAction = async function (tabId, info) {
    var target = tabId == null ? {} : { tabId: tabId };

    await browser.action.setTitle(Object.assign({ title: info.title }, target));
    await browser.action.setBadgeText(Object.assign({ text: (info.apiCalls || '').toString() }, target));
    await browser.action.setBadgeBackgroundColor(Object.assign({ color: '#b12222' }, target));
    await browser.action.setPopup(
      Object.assign(
        {
          popup: 'popup.html' + (tabId != null ? '?tabId=' + tabId : ''),
        },
        target,
      ),
    );
    await browser.action.setIcon(Object.assign({ path: Browser.gui._icons(info.private) }, target));
  };

  Browser.gui.refreshAllIcons = async function () {
    const tabs = await new Promise((resolve) => {
      browser.tabs.query({}, function (tabs) {
        const error = browser.runtime.lastError;
        if (error) {
          Browser.log('could not query tabs', error.message);
          resolve([]);
        } else {
          resolve(tabs || []);
        }
      });
    });

    if (Browser.capabilities.permanentIcon()) tabs.push({ id: null });

    for (var i = 0; i < tabs.length; i++) {
      try {
        await Browser.gui.refreshIcon(tabs[i].id);
      } catch (error) {
        Browser.log('could not refresh icon', tabs[i].id, error);
      }
    }
  };

  Browser.gui.showPage = function (name) {
    browser.tabs.create({ url: browser.runtime.getURL(name) });
  };

  Browser.gui.getCallUrl = async function (tabId) {
    async function getActiveTabId() {
      return new Promise((resolve) => {
        browser.tabs.query(
          {
            active: true,
            lastFocusedWindow: true,
          },
          async function (tabs) {
            resolve(browser.runtime.lastError || !tabs || !tabs[0] ? null : tabs[0].id);
          },
        );
      });
    }

    if (tabId == null) tabId = await getActiveTabId();
    if (tabId == null) return null;

    const state = await Browser.rpc.call(tabId, 'getState', []);
    return state && state.callUrl;
  };

  Browser.gui.getActiveTabContext = async function (tabId) {
    const activeTab = await new Promise((resolve) => {
      if (tabId != null && browser.tabs && browser.tabs.get) {
        browser.tabs.get(tabId, function (tab) {
          if (!browser.runtime.lastError && tab) resolve(tab);
          else resolve(null);
        });
        return;
      }
      browser.tabs.query(
        {
          active: true,
          lastFocusedWindow: true,
        },
        function (tabs) {
          resolve(browser.runtime.lastError || !tabs || !tabs[0] ? null : tabs[0]);
        },
      );
    });

    const resolvedId = tabId != null ? tabId : activeTab ? activeTab.id : null;
    const state = resolvedId != null ? await Browser.rpc.call(resolvedId, 'getState', []) : null;
    const url = (state && state.callUrl) || (activeTab && activeTab.url) || '';
    const isWebPage = /^https?:\/\//i.test(url) && !!Util.extractDomain(url);
    const domain = isWebPage ? Util.normalizeDomain(url) : '';

    return {
      tabId: resolvedId,
      url: url,
      domain: domain,
      isWebPage: isWebPage,
      apiCalls: (state && state.apiCalls) || 0,
    };
  };

  Browser.gui.reloadTab = async function (tabId) {
    let targetId = tabId;
    if (targetId == null) {
      const ctx = await Browser.gui.getActiveTabContext(null);
      targetId = ctx.tabId;
    }
    if (targetId == null || !browser.tabs || !browser.tabs.reload) return false;
    return new Promise((resolve) => {
      browser.tabs.reload(targetId, {}, function () {
        resolve(!browser.runtime.lastError);
      });
    });
  };

  Browser.gui.closePopup = function () {
    if (Browser._script != 'popup') throw 'only called from popup';

    if (Browser.capabilities.popupAsTab())
      // popup is shown as a normal tab so window.close() doesn't work. Call closeTab in the main script
      Browser.rpc.call(null, 'closeTab', []);
    else
      // normal popup closes with window.close()
      window.close();
  };

  Browser.gui.getURL = function (url) {
    return browser.runtime.getURL(url);
  };

  Browser.capabilities.isDebugging = function () {
    // update_url is only present if the extensioned is installed via the web store
    if (Browser.debugging == null) Browser.debugging = !('update_url' in browser.runtime.getManifest());
    return Browser.debugging;
  };

  Browser.capabilities.popupAsTab = function () {
    // Firefox@Android shows popup as normal tab
    return this._build == 'firefox' && this.isAndroid();
  };

  Browser.capabilities.needsPAManualHide = function () {
    // Workaroud some Firefox page-action 'bugs'
    return this._build == 'firefox';
  };

  Browser.capabilities.logInBackgroundPage = function () {
    return this._build == 'chrome';
  };

  // True: a geolocation call in an iframe appears (eg in the permission dialog) to come from the iframe's domain
  // False: a geolocation call in an iframe appears to come from the top page's domain
  //
  Browser.capabilities.iframeGeoFromOwnDomain = function () {
    return this._build == 'firefox';
  };

  Browser.capabilities.permanentIcon = function () {
    return !!browser.runtime.getManifest().action;
  };

  Browser.capabilities.supportedIconSizes = function () {
    return [16, 19, 32, 38, 128];
  };

  function sanitizeLogValue(value, key, seen) {
    if (/^(ip|latitude|longitude|lastIpLookup|fixedPos|cachedPos|coords|position)$/i.test(String(key || ''))) return '[redacted]';
    if (!value || typeof value != 'object') return value;
    seen = seen || new WeakSet();
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    try {
      if (Array.isArray(value)) return value.map(function (item) { return sanitizeLogValue(item, '', seen); });
      var safe = {};
      Object.keys(value).forEach(function (name) { safe[name] = sanitizeLogValue(value[name], name, seen); });
      return safe;
    } finally {
      seen.delete(value);
    }
  }

  Browser._sanitizeLogValue = sanitizeLogValue;

  Browser.log = function () {
    if (!Browser.capabilities.isDebugging()) return;
    var safeArgs = Array.prototype.map.call(arguments, function (value) { return sanitizeLogValue(value); });
    console.log.apply(console, safeArgs);
    if (Browser.capabilities.logInBackgroundPage()) {
      var bp;
      if (browser.extension && browser.extension.getBackgroundPage) bp = browser.extension.getBackgroundPage();
      if (bp && bp.console != console) bp.console.log.apply(bp.console, safeArgs);
    }
  };

  return { Browser, Util, PostRPC, PlanarLaplace };
})();
