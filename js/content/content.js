(function () {
  const { Browser, Util, PostRPC, PlanarLaplace } = globalThis.LocationGuard;

  if (!Browser.inDemo && typeof location !== 'undefined' && Util.isSecurityChallengeHost(location.hostname)) {
    return;
  }

  // Push only effective regional defaults, never the user's profile or rule list.
  // Opaque-origin sandboxed frames (window.origin === 'null') receive no regional override.
  if (!Browser.inDemo && chrome.storage.local.onChanged) {
    const safeOrigin = window.origin && window.origin !== 'null' ? window.origin : '';
    const policyUrl = /^(about:|blob:)/.test(location.protocol) ? safeOrigin : location.href;
    let revision = 0;
    let previous = '';
    function publish(settings) {
      const regional = policyUrl ? Util.resolveEffectivePolicy(settings, policyUrl).regional : {};
      const detail = JSON.stringify(regional);
      if (detail === previous) return;
      previous = detail;
      window.dispatchEvent(new CustomEvent('geoalign-regional', { detail }));
    }
    chrome.storage.local.onChanged.addListener((changes) => {
      if (!changes.global) return;
      revision++;
      publish(changes.global.newValue || Browser.storage._default);
    });
    Browser.storage.get().then((settings) => { if (!revision) publish(settings); });
  }

  if (!navigator.geolocation) return;
  // Keep the native method before the demo replaces it in the same JavaScript realm.
  var getCurrentPosition = navigator.geolocation.getCurrentPosition;

  var inFrame = window != window.top;
  var apiCalls = 0;
  var myUrl = Browser.inDemo ? '' : window.location.href;
  var callUrl = myUrl;

  var rpcOrigin = window.origin && window.origin !== 'null' ? window.origin : '*';
  var rpc = new PostRPC('page-content', window, window, rpcOrigin);
  rpc.register('getNoisyPosition', async function (options) {
    callUrl = myUrl;
    if (inFrame) {
      // we're in a frame, we need to notify the top window, and get back the *url used in the permission dialog*
      // (which might be either the iframe url, or the top window url, depending on how the browser handles permissions).
      // To avoid cross-origin issues, we call apiCalledInFrame in the main script, which echoes the
      // call back to this tab to be answered by the top window
      if (!Browser.capabilities.iframeGeoFromOwnDomain()) callUrl = await Browser.rpc.call(null, 'apiCalledInFrame', [myUrl]);
    } else if (!Browser.inDemo) {
      apiCalls++;
      Browser.gui.refreshIcon('self');
    }

    return await getNoisyPosition(options, callUrl);
  });

  // Record the policy used for this response. Logging must never delay delivery.
  function respond(policy, success, position) {
    if (!Browser.inDemo && !chrome.extension?.inIncognitoContext) {
      const domain = Util.normalizeDomain(myUrl);
      if (domain) {
        const entry = {
          domain, mode: policy.effectiveMode, scope: policy.scope, paused: policy.paused, success,
        };
        if (success && policy.isProtected) {
          const { latitude, longitude } = position.coords;
          entry.coords = { latitude, longitude };
        }
        Browser.rpc.call(null, 'recordRequest', [entry]).catch(() => {});
      }
    }
    return { success, position };
  }

  async function getNoisyPosition(options, policyUrl) {
    const st = await Browser.storage.get();

    // if level == 'fixed' and fixedPosNoAPI == true, then we return the
    // fixed position without calling the geolocation API at all.
    //
    var policy = Util.resolveEffectivePolicy(st, policyUrl);
    var level = policy.configuredMode;

    if (!policy.paused && level == 'fixed' && st.fixedPosNoAPI) {
      var noisy = {
        coords: {
          latitude: policy.fixedPos.latitude,
          longitude: policy.fixedPos.longitude,
          accuracy: 10,
          altitude: null,
          altitudeAccuracy: null,
          heading: null,
          speed: null,
        },
        timestamp: new Date().getTime(),
      };
      Browser.log('returning fixed', noisy);
      return respond(policy, true, noisy);
    }

    return new Promise((resolve) => {
      // Obtain the real position in the isolated world; only the protected result crosses PostRPC.
      getCurrentPosition.apply(navigator.geolocation, [
        async function (position) {
          // A permission prompt can outlive a settings change.
          const current = await Browser.storage.get();
          const applied = Util.resolveEffectivePolicy(current, policyUrl);
          const noisy = await addNoise(Util.clone(position), current, applied);
          resolve(respond(applied, true, noisy));
        },
        function (error) {
          resolve(respond(policy, false, Util.clone(error))); // clone, sending the native object returns error
        },
        options,
      ]);
    });
  }

  async function addNoise(position, st, policy) {
    var level = policy.configuredMode;

    if (policy.paused || level == 'real') return position;

    if (level == 'fixed') {
      position.coords = {
        latitude: policy.fixedPos.latitude,
        longitude: policy.fixedPos.longitude,
        accuracy: 10,
        altitude: null,
        altitudeAccuracy: null,
        heading: null,
        speed: null,
      };
    } else if (st.cachedPos[level] && (new Date().getTime() - st.cachedPos[level].epoch) / 60000 < st.levels[level].cacheTime) {
      position = st.cachedPos[level].position;
      Browser.log('using cached', position);
    } else {
      var epsilon = st.epsilon / st.levels[level].radius;

      var pl = new PlanarLaplace();
      var noisy = pl.addNoise(epsilon, position.coords);

      position.coords.latitude = noisy.latitude;
      position.coords.longitude = noisy.longitude;

      if (position.coords.accuracy && st.updateAccuracy) position.coords.accuracy += Math.round(pl.alphaDeltaAccuracy(epsilon, 0.9));

      // The noise model does not produce these values.
      position.coords.altitude = null;
      position.coords.altitudeAccuracy = null;
      position.coords.heading = null;
      position.coords.speed = null;

      // Serialize cache creation in the background so concurrent calls reuse one noisy position
      // and cannot overwrite settings changed by the popup/options page.
      position = await Browser.rpc.call(null, 'cachePosition', [level, { epoch: new Date().getTime(), position: position }, st.updateAccuracy, st.levels[level].radius]);

      Browser.log('noisy coords', position.coords);
    }

    return position;
  }

  (async function () {
    Browser.init('content');

    // Avoid waking the service worker unless this tab's icon differs from the default.
    if (!Browser.inDemo && Browser.capabilities.permanentIcon() && !inFrame) {
      const info = await Util.getIconInfo({ callUrl: myUrl, apiCalls: 0 });
      if (info.private != info.defaultPrivate) Browser.gui.refreshIcon('self');
    }

    // Only the top frame owns the tab-level URL and API call count.
    if (!inFrame) {
      Browser.rpc.register('readTimeZone', function () {
        let result;
        function receive(event) {
          if (typeof event.detail !== 'string' || event.detail.length > 512) return;
          try {
            const { zone, initial, offset, delayed } = JSON.parse(event.detail);
            if (typeof zone === 'string' && typeof initial === 'string' && Number.isFinite(offset)) {
              const effectiveInitial = delayed ? Intl.DateTimeFormat().resolvedOptions().timeZone : initial;
              result = { zone, initial: effectiveInitial, offset };
            }
          } catch { /* Web content may also dispatch events. */ }
        }
        window.addEventListener('geoalign-zone-result', receive, {once:true});
        window.dispatchEvent(new CustomEvent('geoalign-read-zone'));
        window.removeEventListener('geoalign-zone-result', receive);
        return result;
      });

      Browser.rpc.register('getState', function (tabId) {
        return {
          callUrl: callUrl,
          apiCalls: apiCalls,
        };
      });

      Browser.rpc.register('apiCalledInFrame', function (iframeUrl, tabId) {
        apiCalls++;
        if (Browser.capabilities.iframeGeoFromOwnDomain()) callUrl = iframeUrl;
        Browser.gui.refreshIcon('self');

        return myUrl;
      });
    }

    if (Browser.testing) {
      Browser.rpc.register('nestedTestTab', function (tabId) {
        Browser.log("in nestedTestTab, returning 'content'");
        return 'content';
      });

      Browser.log('calling nestedTestMain');
      const res = await Browser.rpc.call(null, 'nestedTestMain', []);
      Browser.log('got from nestedTestMain', res);
    }
  })();
})();
