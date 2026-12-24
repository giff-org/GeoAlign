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
        defaultLevel: 'medium',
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
      this._sendObj.postMessage(temp, this._targetOrigin);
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
    var out = '';
    for (var i = lo; i <= hi; i++) out += hex[i];
    return '[' + out + ']';
  }

  function ipv6CidrToHostRegex(ip, prefix) {
    if (prefix === 0) return '\\[[0-9a-f:.]+\\]';
    if (prefix === 128) {
      var hexGroups = [];
      for (var g = 0; g < 8; g++) {
        hexGroups.push(Number((ip >> BigInt((7 - g) * 16)) & 0xffffn).toString(16));
      }
      var canon = canonicalIPv6(hexGroups.join(':'));
      return canon ? '\\[' + escapeRegexLiteral(canon) + '\\]' : null;
    }
    // Support RFC 5952 leading non-zero group prefixes cleanly (covers fc00::/7, fe80::/10, 2001:db8::/32, etc.).
    var topGroup = Number((ip >> 112n) & 0xffffn);
    var firstNibble = (topGroup >>> 12) & 0xf;
    if (prefix <= 16) {
      // Only when the top nibble cannot become 0 (otherwise RFC 5952 omits leading zeros).
      var topMask = prefix === 0 ? 0 : (0xffff << (16 - prefix)) & 0xffff;
      var topNet = topGroup & topMask;
      if ((topNet >>> 12) === 0) return null;
      var re = '';
      for (var n = 0; n < 4; n++) {
        var bits = Math.max(0, Math.min(4, prefix - n * 4));
        var shift = (3 - n) * 4;
        var nib = (topNet >>> shift) & 0xf;
        if (bits === 4) re += nib.toString(16);
        else if (bits === 0) re += '[0-9a-f]';
        else re += hexNibbleRange(nib, nib + ((1 << (4 - bits)) - 1));
      }
      return '\\[' + re + ':[^\\]]*\\]';
    }
    if (firstNibble === 0) return null;
    var fullGroups = Math.floor(prefix / 16);
    var remBits = prefix % 16;
    var groupParts = [];
    for (var idx = 0; idx < fullGroups; idx++) {
      var val = Number((ip >> BigInt((7 - idx) * 16)) & 0xffffn);
      // Avoid ambiguity if a zero group might be compressed by '::'.
      if (val === 0) return null;
      groupParts.push(val.toString(16));
    }
    if (remBits > 0) {
      var curGroup = Number((ip >> BigInt((7 - fullGroups) * 16)) & 0xffffn);
      var gMask = (0xffff << (16 - remBits)) & 0xffff;
      var gNet = curGroup & gMask;
      if ((gNet >>> 12) === 0) return null;
      var part = '';
      for (var k = 0; k < 4; k++) {
        var b = Math.max(0, Math.min(4, remBits - k * 4));
        var sh = (3 - k) * 4;
        var nb = (gNet >>> sh) & 0xf;
        if (b === 4) part += nb.toString(16);
        else if (b === 0) part += '[0-9a-f]';
        else part += hexNibbleRange(nb, nb + ((1 << (4 - b)) - 1));
      }
      groupParts.push(part);
    }
    return '\\[' + groupParts.join(':') + '(:|\\])[^\\]]*';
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

  var Util = {
    DEFAULT_BLACKLIST_PATTERNS: DEFAULT_BLACKLIST_PATTERNS,
    VALID_RULE_MODES: VALID_RULE_MODES,
    extractDomain: function (url) {
      var match = /\/\/([^\/]+)/.exec(url);
      return match ? match[1] : '';
    },
    normalizeDomain: function (input) {
      var raw = String(input || '').trim();
      if (!raw || /[\\\s]/.test(raw)) return '';
      // Accept bare IPv6 addresses (e.g. ::1) without requiring brackets.
      if (raw.indexOf('://') < 0 && raw.indexOf('/') < 0 && raw.indexOf('*') < 0 && raw.indexOf('?') < 0) {
        var firstColon = raw.indexOf(':');
        if (firstColon >= 0 && firstColon !== raw.lastIndexOf(':') && !raw.startsWith('[')) {
          var canonV6 = canonicalIPv6(raw);
          if (canonV6) return canonV6;
        }
      }
      try {
        // Chromium escapes '*' in URL.hostname. Parse only the suffix as a host.
        const wildcard = raw.startsWith('*.');
        const address = wildcard ? raw.slice(2) : raw;
        const url = new URL(address.includes('://') ? address : 'https://' + address);
        if (!/^https?:$/.test(url.protocol) || url.username || url.password) return '';
        const rawHost = url.hostname.replace(/\.$/, '');
        if (!rawHost || rawHost.includes('..') || FORBIDDEN_KEYS[rawHost]) return '';
        if (/[*%]/.test(rawHost) || (wildcard && (!rawHost.includes('.') || rawHost.startsWith('.')))) return '';
        if (rawHost.startsWith('[') && rawHost.endsWith(']')) {
          return url.port ? rawHost + ':' + url.port : rawHost.slice(1, -1);
        }
        return (wildcard ? '*.' : '') + rawHost + (url.port ? ':' + url.port : '');
      } catch {
        return '';
      }
    },
    normalizePattern: function (input) {
      var raw = String(input || '').trim();
      if (!raw) return '';

      // 1. Regular expression: /pattern/ or /pattern/i
      if (raw.startsWith('/')) {
        var parsedRegex = parseRegexPattern(raw);
        return parsedRegex ? parsedRegex.normalized : '';
      }

      if (/[\\\s]/.test(raw)) return '';

      // 2. IPv4 or IPv6 CIDR range: e.g. 192.168.0.0/16, 127.0.0.0/8, fc00::/7
      if (raw.indexOf('://') < 0 && raw.indexOf('/') > 0 && !hasWildcardChars(raw)) {
        var parsedCidr = parseCidrPattern(raw);
        if (parsedCidr) return parsedCidr.normalized;
        // If it looks like an invalid CIDR (IP + / + non-empty suffix without path), reject it.
        var slashIdx = raw.indexOf('/');
        var beforeSlash = raw.slice(0, slashIdx);
        if (parseIPv4(beforeSlash) !== null || parseIPv6(beforeSlash) !== null) {
          var afterSlash = raw.slice(slashIdx + 1);
          if (afterSlash && afterSlash.indexOf('/') < 0 && !/^[a-z]/i.test(afterSlash)) return '';
        }
      }

      // 3. Wildcard host pattern: *.example.com, 127.*, *.google.*, api-*.example.com, *example.com
      if (hasWildcardChars(raw)) {
        var candidate = raw;
        if (candidate.indexOf('://') >= 0) {
          if (!/^https?:\/\//i.test(candidate)) return '';
          candidate = candidate.replace(/^https?:\/\//i, '');
        }
        var cut = candidate.search(/[\/#]/);
        if (cut >= 0) candidate = candidate.slice(0, cut);
        if (!candidate || /[@%]/.test(candidate)) return '';
        candidate = candidate.toLowerCase().replace(/\*+/g, '*');
        var split = splitPatternPort(candidate);
        var hostPart = split.host.replace(/\.$/, '');
        var portPart = split.port;
        if (!hostPart || hostPart.indexOf('..') >= 0 || FORBIDDEN_KEYS[hostPart]) return '';
        // Reject bare wildcards with no literal character at all (e.g. "*", "?", "*.*").
        if (!/[a-z0-9]/.test(hostPart)) return '';
        if (!/^[a-z0-9.*?:\[\]-]+$/.test(hostPart)) return '';
        if (portPart && !/^[0-9*?]+$/.test(portPart)) return '';
        if (portPart && /^\d+$/.test(portPart)) {
          var pnum = Number(portPart);
          if (pnum < 1 || pnum > 65535) return '';
        }
        var rebuilt = split.isBracketed ? '[' + hostPart + ']' : hostPart;
        return portPart ? rebuilt + ':' + portPart : rebuilt;
      }

      // 4. Exact domain, IPv4, IPv6, or full URL
      return Util.normalizeDomain(raw);
    },
    classifyPattern: function (pattern) {
      var raw = String(pattern || '').trim();
      if (!raw) return 'domain';
      if (raw.startsWith('/') && parseRegexPattern(raw)) return 'regex';
      if (raw.indexOf('/') > 0 && parseCidrPattern(raw)) return 'cidr';
      if (hasWildcardChars(raw)) return 'wildcard';
      var split = splitPatternPort(raw);
      if (parseIPv4(split.host) !== null || parseIPv6(split.host) !== null) return 'ip';
      return 'domain';
    },
    parseTarget: function (urlOrDomain) {
      var raw = String(urlOrDomain || '').trim();
      if (!raw) return null;
      var normalized = Util.normalizeDomain(raw);
      if (!normalized || hasWildcardChars(normalized)) return null;
      var split = splitPatternPort(normalized);
      var hostname = split.host;
      var port = split.port;
      var ipv4 = parseIPv4(hostname);
      var ipv6 = ipv4 === null ? parseIPv6(hostname) : null;
      var url = /^https?:\/\//i.test(raw)
        ? raw
        : 'https://' + (ipv6 !== null ? '[' + hostname + ']' : hostname) + (port ? ':' + port : '') + '/';
      return {
        url: url,
        hostname: hostname,
        port: port,
        host: normalized,
        ipv4: ipv4,
        ipv6: ipv6,
      };
    },
    matchPattern: function (pattern, targetOrUrl) {
      var target = typeof targetOrUrl === 'string' ? Util.parseTarget(targetOrUrl) : targetOrUrl;
      if (!pattern || !target) return false;

      // 1. Regex pattern
      if (pattern.startsWith('/')) {
        var parsedRegex = parseRegexPattern(pattern);
        if (!parsedRegex) return false;
        var re = getCachedRegExp(parsedRegex.body, parsedRegex.flags);
        if (!re) return false;
        if (parsedRegex.body.indexOf('://') >= 0) return re.test(target.url);
        if (re.test(target.hostname)) return true;
        if (target.port && re.test(target.host)) return true;
        if (target.ipv6 !== null && re.test('[' + target.hostname + ']')) return true;
        return false;
      }

      // 2. CIDR pattern
      if (pattern.indexOf('/') > 0) {
        var cidr = parseCidrPattern(pattern);
        if (!cidr) return false;
        if (cidr.version === 4) {
          if (target.ipv4 === null) return false;
          var mask = cidr.prefix === 0 ? 0 : (0xffffffff << (32 - cidr.prefix)) >>> 0;
          return ((target.ipv4 & mask) >>> 0) === ((cidr.ip & mask) >>> 0);
        }
        if (cidr.version === 6) {
          if (target.ipv6 === null) return false;
          if (cidr.prefix === 0) return true;
          var shift = BigInt(128 - cidr.prefix);
          return (target.ipv6 >> shift) === (cidr.ip >> shift);
        }
        return false;
      }

      // 3. Wildcard pattern
      if (hasWildcardChars(pattern)) {
        var pSplit = splitPatternPort(pattern);
        // Preserve strict subdomain semantics for `*.example.com` (must not match apex or lookalike).
        if (pSplit.host.startsWith('*.') && !hasWildcardChars(pSplit.host.slice(2))) {
          var suffix = pSplit.host.slice(2);
          var hostMatch = target.hostname.length > suffix.length + 1 && target.hostname.endsWith('.' + suffix);
          if (!hostMatch) return false;
          if (!pSplit.port) return true;
          var portRe = getCachedRegExp('^' + globToRegexSource(pSplit.port, '[0-9]') + '$', '');
          return !!(portRe && target.port && portRe.test(target.port));
        }
        var globHostRe = getCachedRegExp('^' + globToRegexSource(pSplit.host, '.') + '$', 'i');
        if (!globHostRe || !globHostRe.test(target.hostname)) return false;
        if (!pSplit.port) return true;
        var globPortRe = getCachedRegExp('^' + globToRegexSource(pSplit.port, '[0-9]') + '$', '');
        return !!(globPortRe && target.port && globPortRe.test(target.port));
      }

      // 4. Exact host / IP match (port-less pattern matches any port)
      var exact = splitPatternPort(pattern);
      if (exact.port && target.port !== exact.port) return false;
      if (target.hostname === exact.host) return true;
      if (target.ipv6 !== null) {
        var patV6 = parseIPv6(exact.host);
        if (patV6 !== null && patV6 === target.ipv6) return true;
      }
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
      if (!pattern) return 0;
      if (pattern.startsWith('/')) return 100;
      if (pattern.indexOf('/') > 0) {
        var cidr = parseCidrPattern(pattern);
        if (cidr) return 1000 + cidr.prefix * 2;
      }
      if (hasWildcardChars(pattern)) {
        var pSplit = splitPatternPort(pattern);
        if (pSplit.host.startsWith('*.') && !hasWildcardChars(pSplit.host.slice(2))) {
          return 1500 + pSplit.host.slice(2).split('.').length * 10 + (pSplit.port ? 5 : 0);
        }
        var literalLen = pSplit.host.replace(/[*?]/g, '').length;
        return 500 + Math.min(400, literalLen * 4) + (pSplit.port ? 5 : 0);
      }
      var exact = splitPatternPort(pattern);
      return exact.port ? 2500 : 2000;
    },
    patternToDnrFilter: function (pattern) {
      if (!pattern) return null;

      // 1. Regex pattern
      if (pattern.startsWith('/')) {
        var parsedRegex = parseRegexPattern(pattern);
        if (!parsedRegex) return null;
        // Skip JS-only lookarounds or backreferences unsupported by RE2.
        if (/\(\?[=!<]|\\[1-9]/.test(parsedRegex.body)) return null;
        var body = parsedRegex.body;
        var filter;
        if (body.indexOf('://') >= 0) {
          filter = body;
        } else {
          var anchoredStart = body.startsWith('^');
          var anchoredEnd = body.endsWith('$') && !body.endsWith('\\$');
          var inner = body.slice(anchoredStart ? 1 : 0, anchoredEnd ? body.length - 1 : body.length);
          if (anchoredStart && anchoredEnd) filter = '^https?://(?:' + inner + ')(:[0-9]+)?/';
          else if (anchoredStart) filter = '^https?://(?:' + inner + ')[^/]*/';
          else if (anchoredEnd) filter = '^https?://[^/]*(?:' + inner + ')(:[0-9]+)?/';
          else filter = '^https?://[^/]*(?:' + inner + ')[^/]*/';
        }
        return {
          regexFilter: filter,
          isUrlFilterCaseSensitive: parsedRegex.flags.indexOf('i') < 0,
        };
      }

      // 2. CIDR pattern
      if (pattern.indexOf('/') > 0) {
        var cidr = parseCidrPattern(pattern);
        if (!cidr) return null;
        var hostRegex = cidr.version === 4
          ? ipv4CidrToHostRegex(cidr.ip, cidr.prefix)
          : ipv6CidrToHostRegex(cidr.ip, cidr.prefix);
        if (!hostRegex) return null;
        return { regexFilter: '^https?://' + hostRegex + '(:[0-9]+)?/' };
      }

      // 3. Wildcard pattern
      if (hasWildcardChars(pattern)) {
        var pSplit = splitPatternPort(pattern);
        var portSuffix = pSplit.port
          ? ':' + globToRegexSource(pSplit.port, '[0-9]')
          : '(:[0-9]+)?';
        if (pSplit.host.startsWith('*.') && !hasWildcardChars(pSplit.host.slice(2))) {
          var escapedSuffix = escapeRegexLiteral(pSplit.host.slice(2));
          return { regexFilter: '^https?://([^./:]+\\.)+' + escapedSuffix + portSuffix + '/' };
        }
        var globHost = globToRegexSource(pSplit.host, '[^/:]');
        return { regexFilter: '^https?://' + globHost + portSuffix + '/' };
      }

      // 4. Exact domain or IP
      var exact = splitPatternPort(pattern);
      var hostLiteral = parseIPv6(exact.host) !== null
        ? '\\[' + escapeRegexLiteral(exact.host) + '\\]'
        : escapeRegexLiteral(exact.host);
      var exactPort = exact.port ? ':' + escapeRegexLiteral(exact.port) : '(:[0-9]+)?';
      return { regexFilter: '^https?://' + hostLiteral + exactPort + '/' };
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
        if (ruleMode === 'blacklist') {
          var blacklist = Array.isArray(st.blacklistPatterns) ? st.blacklistPatterns : DEFAULT_BLACKLIST_PATTERNS;
          matchedFilterPattern = Util.findMatchingPattern(blacklist, target);
          if (matchedFilterPattern) bypassedByMode = 'blacklist';
        } else if (ruleMode === 'whitelist') {
          var whitelist = Array.isArray(st.whitelistPatterns) ? st.whitelistPatterns : [];
          matchedFilterPattern = Util.findMatchingPattern(whitelist, target);
          if (!matchedFilterPattern) bypassedByMode = 'whitelist';
        }
      }

      // Match per-site rules by specificity: exact host+port > exact host > subdomain wildcard > CIDR > wildcard > regex.
      var siteRule = null;
      var matchedDomain = '';
      if (!bypassedByMode) {
        var mergedRules = Util.getMergedDomainRules(st);
        if (target) {
          var bestRank = -1;
          var keys = Object.keys(mergedRules);
          for (var i = 0; i < keys.length; i++) {
            var key = keys[i];
            if (Util.matchPattern(key, target)) {
              var rank = Util.patternSpecificity(key);
              if (rank > bestRank) {
                bestRank = rank;
                siteRule = mergedRules[key];
                matchedDomain = key;
              }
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
