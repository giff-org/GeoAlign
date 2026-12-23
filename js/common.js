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
      isBrave: function () {
        return 'brave' in navigator;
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
  // https://wiki.openstreetmap.org/wiki/Mercator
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

  var Util = {
    extractDomain: function (url) {
      var match = /\/\/([^\/]+)/.exec(url);
      return match ? match[1] : '';
    },
    normalizeDomain: function (input) {
      var raw = String(input || '').trim();
      if (!raw || /[\\\s]/.test(raw)) return '';
      try {
        // Chromium escapes '*' in URL.hostname. Parse only the suffix as a host.
        const wildcard = raw.startsWith('*.');
        const address = wildcard ? raw.slice(2) : raw;
        const url = new URL(address.includes('://') ? address : 'https://' + address);
        if (!/^https?:$/.test(url.protocol) || url.username || url.password) return '';
        const host = url.hostname.replace(/\.$/, '');
        if (!host || host.includes('..') || host === '__proto__') return '';
        if (/[*%]/.test(host) || (wildcard && (!host.includes('.') || host.startsWith('.')))) return '';
        return (wildcard ? '*.' : '') + host + (url.port ? ':' + url.port : '');
      } catch {
        return '';
      }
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
        var domain = Util.normalizeDomain(rawKey) || rawKey;
        var mode = legacy[rawKey];
        if (VALID_MODES.indexOf(mode) > -1) {
          merged[domain] = { mode: mode };
        }
      });
      Object.keys(rules).forEach(function (rawKey) {
        var domain = Util.normalizeDomain(rawKey) || rawKey;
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
    resolveEffectivePolicy: function (st, urlOrDomain) {
      st = st || Browser.storage._default;
      var raw = String(urlOrDomain || '').trim();
      var domain = Util.normalizeDomain(raw);
      // Match the exact host first, then progressively broader subdomain rules.
      var siteRule = null;
      var matchedDomain = '';
      var rules = st.domainRules || {};
      var legacy = st.domainLevel || {};
      var labels = domain.split('.');
      while (domain) {
        var key = labels.join('.');
        if (key !== domain) key = '*.' + key;
        if (Object.hasOwn(rules, key) || Object.hasOwn(legacy, key)) {
          siteRule = rules[key] || { mode: legacy[key] };
          matchedDomain = key;
          break;
        }
        if (labels.length <= 2) break;
        labels.shift();
      }

      var hasSiteRule = !!(siteRule && VALID_MODES.indexOf(siteRule.mode) > -1);
      var configuredMode = hasSiteRule ? siteRule.mode : VALID_MODES.indexOf(st.defaultLevel) > -1 ? st.defaultLevel : 'medium';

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

      var effectiveMode = st.paused ? 'real' : configuredMode;
      var noiseLevel = ['low', 'medium', 'high'].indexOf(configuredMode) > -1 ? configuredMode : null;
      var noiseConfig = noiseLevel && st.levels && st.levels[noiseLevel] ? st.levels[noiseLevel] : null;

      return {
        domain: domain,
        matchedDomain: matchedDomain,
        paused: !!st.paused,
        scope: hasSiteRule ? 'site' : 'global',
        hasSiteRule: hasSiteRule,
        siteRule: hasSiteRule ? siteRule : null,
        configuredMode: configuredMode,
        effectiveMode: effectiveMode,
        isProtected: !st.paused && configuredMode !== 'real',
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

      var info = {
        hidden: st.hideIcon,
        private: policy.isProtected,
        defaultPrivate: !st.paused && st.defaultLevel != 'real',
        apiCalls: state.apiCalls,
        title:
          (globalThis.LocationGuardI18n ? globalThis.LocationGuardI18n.t('extensionName') : 'GeoAlign') + '\n' +
          (st.paused ? (globalThis.LocationGuardI18n ? globalThis.LocationGuardI18n.t('pausedTitle') : 'Paused') : level == 'real' ? (globalThis.LocationGuardI18n ? globalThis.LocationGuardI18n.t('realTitle') : 'Using your real location') : level == 'fixed' ? (globalThis.LocationGuardI18n ? globalThis.LocationGuardI18n.t('fixedTitle') : 'Using a fixed location') + (policy.bookmark ? ' (' + policy.bookmark.name + ')' : '') : (globalThis.LocationGuardI18n ? globalThis.LocationGuardI18n.t('privacyTitle', [level]) : 'Privacy level: ' + level)),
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
    // - we're in 'content': browser.action is not available there
    // - we use the FF pageAction workaround: we need to update Browser.gui.iconShown in 'main'
    //
    if (Browser._script == 'content' || (Browser._script != 'main' && Browser.capabilities.needsPAManualHide())) {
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

  Browser.gui.mapTiles = function () {
    return {
      url: Browser.capabilities.isBrave() ? 'https://{s}.tile.openstreetmap.de/{z}/{x}/{y}.png' : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      info: { attribution: 'Map data © OpenStreetMap contributors' },
    };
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
