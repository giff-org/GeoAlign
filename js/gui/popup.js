(function () {
  const Browser = globalThis.LocationGuard.Browser;
  const Util = globalThis.LocationGuard.Util;
  const I18n = globalThis.LocationGuardI18n || { language: 'en', init: async function () {}, apply: function () {}, t: function (key) { return key; } };

  Browser.log('popup loading');

  Browser.init('popup');

  const $ = globalThis.jQuery;
  $.mobile.autoInitializePage = false;
  // History navigation breaks extension popups, and initialization must wait for async state.
  $.mobile.hashListeningEnabled = false;
  $.mobile.pushStateEnabled = false;
  $.mobile.ajaxEnabled = false;
  $.mobile.autoInitializePage = false;

  $(document).ready(drawUI);

  var url;

  function samePosition(left, right) {
    return left && right && Number(left.latitude) === Number(right.latitude) && Number(left.longitude) === Number(right.longitude);
  }

  function showSavedFixedPositions(st, level, callUrl) {
    const bookmarks = Array.isArray(st.savedFixedPositions) ? st.savedFixedPositions : [];
    const show = !!callUrl && !st.paused && level == 'fixed' && bookmarks.length > 0;
    $('#savedFixedPositionItem').toggle(show);
    if (!show) return;

    const active = bookmarks.find(function (bookmark) {
      return samePosition(bookmark, st.fixedPos);
    });
    $('#setFixedPosition b').text(active ? active.name : I18n.t('chooseSaved'));

    const choices = $('#savedFixedPositionChoices');
    bookmarks
      .slice()
      .sort(function (left, right) {
        return left.name.localeCompare(right.name);
      })
      .forEach(function (bookmark, index) {
        const radioId = 'savedFixedPosition-' + index;
        const input = $('<input>').attr('type', 'radio').attr('name', 'savedFixedPosition').attr('id', radioId).val(bookmark.id);
        if (active && bookmark.id == active.id) input.attr('checked', true);

        choices.append(input).append($('<label>').attr('for', radioId).text(bookmark.name));
      });
  }

  async function activateSavedFixedPosition() {
    const id = $(this).val();
    if (!id) return;

    const result = await Browser.rpc.call(null, 'activateFixedPositionBookmark', [id]);
    if (!result || result.error) {
      window.alert(result ? result.error : I18n.t('couldNotActivate'))
      return;
    }

    await Browser.gui.refreshAllIcons();
    Browser.gui.closePopup();
  }

  function resizePopup() { const width=$('#container').width(); const height=$('#container').height(); $('html, body').css({width, height}); }
  async function lookupIpFromPopup(provider) {
    const link=$('#lookupIp'); link.addClass('ui-state-disabled'); $('#ipLookupState').show(); $('#ipLookupMessage').text(I18n.t('queryCurrentIP') + '…');
    $('#retryIpPopup,#geojsIpPopup,#ipinfoIpPopup,#openOptionsIpPopup,#applyIpPopup,#applyIpDefaultPopup').hide(); resizePopup();
    try {
      const result=await Browser.rpc.call(null,'lookupIp',[provider || 'ipwho',I18n.language]); window.__lgIpResult=result;
      $('#ipLookupMessage').text(I18n.t('location') + ': ' + [result.country,result.region,result.city].filter(Boolean).join(' / ') + '\n' + I18n.t('coordinates') + ': ' + Number(result.latitude).toFixed(6) + ', ' + Number(result.longitude).toFixed(6));
      $('#applyIpPopup,#openOptionsIpPopup').show();
      const canSetSite = /^https?:\/\//.test(url || '') && !!Util.extractDomain(url);
      $('#applyIpDefaultPopup').toggle(canSetSite);
    } catch(error) {
      $('#ipLookupMessage').text(I18n.t('queryFailed')); $('#retryIpPopup,#geojsIpPopup,#ipinfoIpPopup,#openOptionsIpPopup').show();
    } finally { link.removeClass('ui-state-disabled'); resizePopup(); }
  }

  async function doAction() {
    var action = $(this).attr('id');

    switch (action) {
      case 'options':
      case 'faq':
        var page = action == 'options' ? 'options.html' : 'faq.html#general';

        if (Browser.capabilities.popupAsTab()) {
          window.location.href = page;
        } else {
          Browser.gui.showPage(page);
          Browser.gui.closePopup();
        }
        break;

      case 'hideIcon':
        await Browser.rpc.call(null, 'setHideIcon', [true]);
        await Browser.gui.refreshAllIcons();
        Browser.gui.closePopup();
        break;

      case 'pause':
        await Browser.rpc.call(null, 'togglePaused', []);
        await Browser.gui.refreshAllIcons();
        Browser.gui.closePopup();
        break;

      case 'setLevel':
        $('#levels').popup('open');
        break;

      case 'setFixedPosition':
        $('#savedFixedPositionsPopup').popup('open');
        break;

      case 'lookupIp':
        await lookupIpFromPopup('ipwho');
        break;
      case 'retryIpPopup':
        await lookupIpFromPopup('ipwho');
        break;
      case 'geojsIpPopup':
        await lookupIpFromPopup('geojs');
        break;
      case 'ipinfoIpPopup':
        await lookupIpFromPopup('ipinfo');
        break;
      case 'openOptionsIpPopup':
        Browser.gui.showPage('options.html#fixedPos');
        Browser.gui.closePopup();
        break;
      case 'applyIpPopup':
        if (window.__lgIpResult) await Browser.rpc.call(null,'saveFixedPos',[{latitude:window.__lgIpResult.latitude,longitude:window.__lgIpResult.longitude}]);
        Browser.gui.closePopup();
        break;
      case 'applyIpDefaultPopup':
        if (window.__lgIpResult) {
          await Browser.rpc.call(null,'saveFixedPos',[{latitude:window.__lgIpResult.latitude,longitude:window.__lgIpResult.longitude}]);
          if (!/^https?:\/\//.test(url || '') || !Util.extractDomain(url)) { window.alert(I18n.t('siteModeUnavailable')); break; }
          await Browser.rpc.call(null,'setDomainLevel',[Util.extractDomain(url),'fixed']);
          await Browser.gui.refreshAllIcons();
        }
        Browser.gui.closePopup();
        break;

      default:
        if (!url) throw 'no url';

        var domain = Util.extractDomain(url);
        var level = action;
        await Browser.rpc.call(null, 'setDomainLevel', [domain, level]);
        await Browser.gui.refreshAllIcons();
        Browser.gui.closePopup();
        break;
    }
  }

  async function drawUI() {
    const st0 = await Browser.storage.get();
    await I18n.init(st0.language || 'auto');
    I18n.apply(document);
    var res = window.location.href.match(/tabId=(\d+)/);
    var tabId = res ? parseInt(res[1]) : null;

    const callUrl = await Browser.gui.getCallUrl(tabId);
    const st = await Browser.storage.get();
    Browser.log('popup state', { hasCallUrl: !!callUrl, paused: st.paused });

    var level;

    // we don't have a url if we are in chrome (browser action, visible in
    // all tabs), and the active tab has no content-script running (eg. new
    // tab page)
    //
    if (callUrl) {
      url = callUrl;
      var domain = Util.extractDomain(url);
      level = st.domainLevel[domain] || st.defaultLevel;

      $('#title').text(
        st.paused ? I18n.t('pausedTitle') : level == 'real' ? I18n.t('realTitle') : level == 'fixed' ? I18n.t('fixedTitle') : I18n.t('privacyTitle', [level]),
      );
      $('#setLevel b').text(domain);
      $('#' + level).attr('checked', true);
    } else {
      $('#title').parent().hide();
    }

    $('#pause').text(st.paused ? I18n.t('resumeLocation') : I18n.t('pauseLocation'));
    $('#pause')
      .parent()
      .attr('data-icon', st.paused ? 'play' : 'pause');

    $('#setLevel').toggle(callUrl && !st.paused);
    $('#hideIcon').toggle(callUrl && !st.paused && !Browser.capabilities.permanentIcon()); // hiding the icon only works with page action (not browser action)
    showSavedFixedPositions(st, level, callUrl);
    if (st.lastIpLookup) { $('#ipPreview').remove(); $('<li id="ipPreview" data-icon="none"><span></span></li>').insertAfter($('#lookupIp').parent()); $('#ipPreview span').text(I18n.t('location') + ': ' + [st.lastIpLookup.country, st.lastIpLookup.region, st.lastIpLookup.city].filter(Boolean).join(' / ') + '\n' + I18n.t('coordinates') + ': ' + Number(st.lastIpLookup.latitude).toFixed(6) + ', ' + Number(st.lastIpLookup.longitude).toFixed(6)); }

    $('a, input[name="level"]').on('click', doAction);
    $('input[name="savedFixedPosition"]').on('click', activateSavedFixedPosition);

    $.mobile.initializePage();

    if (Browser.capabilities.popupAsTab()) {
      $('html, body, #container').css({
        width: '100%',
        height: '100%',
      });
      $('#close').css({ display: 'block' }).on('click', Browser.gui.closePopup);
    } else {
      var width = $('#container').width();
      var height = $('#container').height();

      $('html, body').css({
        width: width,
        height: height,
      });
    }
  }

  (async function () {
    if (!Browser.testing) return;

    Browser.rpc.register('nestedTestTab', function (tabId) {
      Browser.log("in nestedTestTab, returning 'popup'");
      return 'popup';
    });

    Browser.log('calling nestedTestMain');
    const res = await Browser.rpc.call(null, 'nestedTestMain', []);
    Browser.log('got from nestedTestMain', res);
  })();
})();
