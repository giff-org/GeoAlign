(function () {
  const $ = globalThis.jQuery;
  const L = globalThis.L;

  const Browser = globalThis.LocationGuard.Browser;
  const PlanarLaplace = globalThis.LocationGuard.PlanarLaplace;
  const I18n = globalThis.LocationGuardI18n || { language: 'en', init: async function () {}, apply: function () {}, t: function (key) { return key; } };
  function locateStrings() { return { title: I18n.t('locateTitle'), outsideMapBoundsMsg: I18n.t('locateOutside') }; }
  function geocoderStrings() { return { INPUT_PLACEHOLDER: I18n.t('search'), INPUT_TITLE_ATTRIBUTE: I18n.t('search'), RESET_TITLE_ATTRIBUTE: I18n.t('reset'), NO_RESULTS: I18n.t('noResults'), ERROR_403: I18n.t('geocoder403'), ERROR_404: I18n.t('geocoder404'), ERROR_408: I18n.t('geocoder408'), ERROR_429: I18n.t('geocoder429'), ERROR_500: I18n.t('geocoder500'), ERROR_502: I18n.t('geocoder502'), ERROR_DEFAULT: I18n.t('geocoderDefault') }; }
  const IP = globalThis.LocationGuardIPLookup;

  const geocoderKey = '5b3ce3597851110001cf6248dc55f0492abe4923aa33f4ca1722acb8';
  const geocoderUrl = 'https://api.openrouteservice.org/geocode';

  var levelMap, fixedPosMap;
  var savedFixedPositions = [];
  var selectedFixedPositionBookmarkId = '';
  var epsilon;
  var activeLevel = 'medium';
  var inited = {};
  var sliderRadius, sliderCacheTime;

  var currentPos = {
    latitude: 48.86014106672441,
    longitude: 2.3569107055664062,
  };

  Browser.init('options');
  $.mobile.autoInitializePage = false;

  function Slider(opt) {
    this.opt = opt;
    this.value = opt.min;

    var obj = this;
    $('#' + opt.id).sGlide({
      totalRange: [opt.min, opt.max],
      drag: function (e) {
        var value = Math.round(e.custom);
        value -= value % opt.step;
        opt.slide(value);
      },
      drop: function (e) {
        obj.value = Math.round(e.custom);
        obj.value -= obj.value % opt.step;
        opt.change(obj.value);
      },
    });

    this.set = function (value) {
      this.value = value;
      var pct = (100 * (value - opt.min)) / (opt.max - opt.min);
      $('#' + opt.id).sGlide('startAt', pct);
    };
  }

  async function saveOptions() {
    await Browser.rpc.call(null, 'saveOptions', [
      {
        defaultLevel: $('#defaultLevel').val(),
        paused: $('#paused').prop('checked'),
        hideIcon: $('#hideIcon').prop('checked'),
        updateAccuracy: $('#updateAccuracy').prop('checked'),
        language: $('#language').val(),
      },
    ]);
    Browser.gui.refreshAllIcons();
  }

  async function saveFixedPosNoAPI() {
    await Browser.rpc.call(null, 'setFixedPosNoAPI', [$('#fixedPosNoAPI').prop('checked')]);
  }

  async function saveLevel() {
    var radius = sliderRadius.value;
    var ct = sliderCacheTime.value;
    var cacheTime = ct <= 59 ? ct : 60 * (ct - 59);

    updateRadius(radius, true);
    await Browser.rpc.call(null, 'saveLevel', [activeLevel, radius, cacheTime]);
  }

  function initLevelMap() {
    var latlng = [currentPos.latitude, currentPos.longitude];

    levelMap = L.map('levelMap')
      .addLayer(new L.TileLayer(Browser.gui.mapTiles().url, Browser.gui.mapTiles().info))
      .setView(latlng, 13)
      .on('dragstart', function () {
        levelMap.closePopup();
      })
      .on('click', function (e) {
        if (levelMap.popup._isOpen) {
          levelMap.closePopup();
          return;
        }
        handleChangePosEvent(e);
      });

    levelMap.marker = new L.marker(latlng, { draggable: true })
      .addTo(levelMap)
      .on('click', function () {
        showPopup(levelMap);
      })
      .on('drag', handleChangePosEvent);

    var popupHtml =
      '<div class="map-popup"><p><b>' + I18n.t('protectionArea') + '</b> and <b>' + I18n.t('accuracyArea') + '</b> ' + I18n.t('hypothetical') + '</p><p>' + I18n.t('mapChange') + ' <a href="#" id="levelMapCurrentPos" class="popup-location-btn ui-btn ui-btn-inline ui-icon-location ui-btn-icon-notext"></a> ' + I18n.t('showCurrent') + '</p></div>';

    levelMap.popup = L.popup({
      autoPan: false,
      closeOnClick: false, // we'll close it ourselves
      maxWidth: Math.min($('#levelMap').width() - 50, 300),
    }).setContent(popupHtml);

    // Add the accuracy circle first so it stays below the protection circle.
    levelMap.accuracy = new L.Circle(latlng, 1500, {
      color: null,
      fillColor: 'blue',
      fillOpacity: 0.4,
      clickable: false,
    }).addTo(levelMap);

    levelMap.protection = new L.Circle(latlng, 500, {
      color: null,
      fillColor: '#f03',
      fillOpacity: 0.4,
      clickable: false,
    }).addTo(levelMap);

    // Override LocateControl so it updates the example instead of moving the map itself.
    var myLocate = L.Control.Locate.extend({
      start: showCurrentPosition,
    });
    new myLocate({
      icon: 'icon-trans ui-btn-icon-notext ui-icon-location',
      iconLoading: 'icon-trans ui-btn-icon-notext ui-icon-location',
        strings: locateStrings(),
    }).addTo(levelMap);

    if (!Browser.capabilities.isAndroid())
      L.control
        .geocoder(geocoderKey, {
          url: geocoderUrl,
          markers: false,
          autocomplete: false,
          textStrings: geocoderStrings(),
        })
        .on('highlight', handleChangePosEvent)
        .on('select', handleChangePosEvent)
        .addTo(levelMap);
  }

  async function initFixedPosMap() {
    const st = await Browser.storage.get();
    var latlng = [st.fixedPos.latitude, st.fixedPos.longitude];

    fixedPosMap = new L.map('fixedPosMap')
      .addLayer(new L.TileLayer(Browser.gui.mapTiles().url, Browser.gui.mapTiles().info))
      .setView(latlng, 14)
      .on('dragstart', function () {
        fixedPosMap.closePopup();
      })
      .on('click', function (e) {
        if (fixedPosMap.popup._isOpen) {
          fixedPosMap.closePopup();
          return;
        }
        saveFixedPos(e.latlng);
      });

    fixedPosMap.marker = new L.marker(latlng, { draggable: true })
      .addTo(fixedPosMap)
      .on('click', function () {
        showPopup(fixedPosMap);
      })
      .on('dragend', function (e) {
        saveFixedPos(e.target._latlng);
      });

    var popupHtml =
      '<div class="map-popup"><p>' + I18n.t('fixedMapInfo') + '</p><p>' + I18n.t('fixedMapChange') + '</p></div>';

    fixedPosMap.popup = L.popup({
      autoPan: false,
      closeOnClick: false, // we'll close it ourselves
      maxWidth: Math.min($('#fixedPosMap').width() - 50, 300),
    }).setContent(popupHtml);

    showPopup(fixedPosMap);

    L.control
      .locate({
        drawCircle: false,
        follow: false,
        icon: 'icon-trans ui-btn-icon-notext ui-icon-location',
        iconLoading: 'icon-trans ui-btn-icon-notext ui-icon-location',
        strings: locateStrings(),
      })
      .addTo(fixedPosMap);

    if (!Browser.capabilities.isAndroid())
      L.control
        .geocoder(geocoderKey, {
          url: geocoderUrl,
          markers: false,
          autocomplete: false,
          textStrings: geocoderStrings(),
        })
        .on('results', function (e) {
          var res = e.params.text.match(/^([-+]?[0-9]+\.[0-9]+)\s*,?\s*([-+]?[0-9]+\.[0-9]+)$/);
          if (!res) return;

          var latlng = L.latLng(parseFloat(res[1]), parseFloat(res[2]));
          saveFixedPos(latlng);
          fixedPosMap.setView(latlng, 14);
          this.collapse();
        })
        .addTo(fixedPosMap);

    renderFixedPositionBookmarks(st.savedFixedPositions);
  }

  async function saveFixedPos(latlng) {
    var wrapped = latlng.wrap();
    var position = { latitude: wrapped.lat, longitude: wrapped.lng };

    fixedPosMap.marker.setLatLng(latlng);
    fixedPosMap.invalidateSize();
    fixedPosMap.setView(latlng, fixedPosMap.getZoom(), { animate: false });
    renderFixedCoordinates(position);

    Browser.log('saving fixed position');
    await Browser.rpc.call(null, 'saveFixedPos', [position]);
  }

  function setFixedPositionBookmarkMessage(message, isError) {
    $('#fixedPosBookmarkMessage')
      .text(message || '')
      .toggleClass('error', !!isError);
  }

  function setFixedPositionBookmarkButtons(enabled) {
    $('#updateFixedPosBookmark, #deleteFixedPosBookmark').prop('disabled', !enabled).attr('aria-disabled', String(!enabled)).toggleClass('ui-state-disabled', !enabled);
  }

  function renderFixedPositionBookmarks(bookmarks, selectedId) {
    savedFixedPositions = Array.isArray(bookmarks) ? bookmarks : [];
    selectedId = selectedId || selectedFixedPositionBookmarkId;

    const selected = savedFixedPositions.find(function (bookmark) {
      return bookmark.id == selectedId;
    });
    selectedFixedPositionBookmarkId = selected ? selected.id : '';

    const select = $('#savedFixedPositions');
    select.find('option:not(:first)').remove();
    savedFixedPositions
      .slice()
      .sort(function (left, right) {
        return left.name.localeCompare(right.name);
      })
      .forEach(function (bookmark) {
        select.append($('<option>').val(bookmark.id).text(bookmark.name));
      });

    select.val(selectedFixedPositionBookmarkId).selectmenu('refresh');
    $('#fixedPosBookmarkName').val(selected ? selected.name : '');
    setFixedPositionBookmarkButtons(!!selected);
  }

  function currentFixedPosition() {
    const latlng = fixedPosMap.marker.getLatLng().wrap();
    return { latitude: latlng.lat, longitude: latlng.lng };
  }

  function showFixedPositionOnMap(position) {
    const latlng = L.latLng(position.latitude, position.longitude);
    fixedPosMap.closePopup();
    fixedPosMap.invalidateSize();
    fixedPosMap.marker.setLatLng(latlng);
    fixedPosMap.setView(latlng, fixedPosMap.getZoom(), { animate: false });
  }

  async function upsertFixedPositionBookmark(updateSelected) {
    const id = updateSelected ? selectedFixedPositionBookmarkId : null;
    if (updateSelected && !id) return;

    const result = await Browser.rpc.call(null, 'upsertFixedPositionBookmark', [id, $('#fixedPosBookmarkName').val(), currentFixedPosition()]);
    if (result.error) {
      setFixedPositionBookmarkMessage(I18n.t(result.error), true);
      return;
    }

    renderFixedPositionBookmarks(result.bookmarks, result.bookmark.id);
    setFixedPositionBookmarkMessage(updateSelected ? I18n.t('locationUpdated') : I18n.t('locationSaved'));
  }

  async function activateFixedPositionBookmark() {
    const id = $('#savedFixedPositions').val();
    setFixedPositionBookmarkMessage('');

    if (!id) {
      selectedFixedPositionBookmarkId = '';
      $('#fixedPosBookmarkName').val('');
      setFixedPositionBookmarkButtons(false);
      return;
    }

    const selected = savedFixedPositions.find(function (bookmark) {
      return bookmark.id == id;
    });
    if (!selected) {
      const st = await Browser.storage.get();
      renderFixedPositionBookmarks(st.savedFixedPositions);
      setFixedPositionBookmarkMessage(I18n.t('savedNoLongerExists'), true);
      return;
    }

    const activation = Browser.rpc.call(null, 'activateFixedPositionBookmark', [id]);
    selectedFixedPositionBookmarkId = selected.id;
    $('#fixedPosBookmarkName').val(selected.name);
    setFixedPositionBookmarkButtons(true);
    showFixedPositionOnMap(selected);

    const result = await activation;
    if (!result || result.error) {
      const st = await Browser.storage.get();
      renderFixedPositionBookmarks(st.savedFixedPositions);
      showFixedPositionOnMap(st.fixedPos);
      setFixedPositionBookmarkMessage(result ? result.error : I18n.t('couldNotActivate'), true);
      return;
    }

    showFixedPositionOnMap(result.position);
    setFixedPositionBookmarkMessage(I18n.t('usingSaved', [result.bookmark.name]));
  }

  async function deleteFixedPositionBookmark() {
    if (!selectedFixedPositionBookmarkId) return;

    const selected = savedFixedPositions.find(function (bookmark) {
      return bookmark.id == selectedFixedPositionBookmarkId;
    });
    if (!selected || !window.confirm(I18n.t('deleteConfirm', [selected.name]))) return;

    const result = await Browser.rpc.call(null, 'deleteFixedPositionBookmark', [selectedFixedPositionBookmarkId]);
    if (result.error) {
      setFixedPositionBookmarkMessage(I18n.t(result.error), true);
      return;
    }

    selectedFixedPositionBookmarkId = '';
    renderFixedPositionBookmarks(result.bookmarks);
    setFixedPositionBookmarkMessage(I18n.t('locationDeleted'));
  }

  async function showLevelInfo() {
    const st = await Browser.storage.get();
    var radius = st.levels[activeLevel].radius;
    var cacheTime = st.levels[activeLevel].cacheTime;
    var ct =
      cacheTime <= 59 // 0-59 are mins, 60 and higher are hours
        ? cacheTime
        : 59 + Math.floor(cacheTime / 59);

    sliderRadius.set(radius);
    sliderCacheTime.set(ct);

    updateRadius(radius, true);
    updateCache(ct);
  }

  function handleChangePosEvent(e) {
    currentPos = { latitude: e.latlng.lat, longitude: e.latlng.lng };
    moveCircles();
  }

  function moveCircles() {
    var latlng = [currentPos.latitude, currentPos.longitude];

    levelMap.marker.setLatLng(latlng);
    levelMap.protection.setLatLng(latlng);
    levelMap.accuracy.setLatLng(latlng);
  }

  function showPopup(map) {
    var smallSize = $(map._container).width() < 500 || $(map._container).height() < 450;

    // on small screens we center the popup at the bottom of the map
    // on large screens we open at the marker
    //
    var latlng;
    if (smallSize) {
      var bounds = map.getBounds();
      latlng = bounds.getCenter();
      latlng.lat = bounds.getSouth();
    } else {
      // get pos 30 pixes above the marker
      var pos = map.latLngToLayerPoint(map.marker._latlng);
      pos.y -= 30;
      latlng = map.layerPointToLatLng(pos);
    }

    map.popup.setLatLng(latlng).openOn(map);

    $('.leaflet-popup-tip-container').css({ visibility: smallSize ? 'hidden' : 'visible' });
  }

  function updateRadius(radius, fit) {
    var acc = Math.round(new PlanarLaplace().alphaDeltaAccuracy(epsilon / radius, 0.95));

    moveCircles();

    levelMap.protection.setRadius(radius);
    levelMap.accuracy.setRadius(acc);

    var first_view = !inited.radius;
    inited.radius = true;

    if (fit) levelMap.fitBounds(levelMap.accuracy.getBounds(), { animate: !first_view });

    if (first_view) showPopup(levelMap);

    $('#radius').text(radius);
    $('#accuracy').text(acc);
  }

  function updateCache(ct) {
    var h = ct - 59;
    $('#cacheTime').text(ct == 0 ? I18n.t('dontCache') : ct < 60 ? ct + ' ' + I18n.t(ct > 1 ? 'minutes' : 'minute') : h + ' ' + I18n.t(h > 1 ? 'hours' : 'hour'));
  }

  function renderFixedCoordinates(position) {
    $('#fixedPosCoordinatesValue').text(Number(position.latitude).toFixed(6) + ', ' + Number(position.longitude).toFixed(6));
  }
  function ipErrorMessage(error) {
    const code = error && (error.code || error.message) || 'network';
    return I18n.t(code === 'rate_limited' ? 'errorRate' : code === 'timeout' ? 'errorTimeout' : code === 'invalid_coordinates' ? 'errorCoordinates' : code === 'invalid_response' ? 'errorInvalid' : code === 'http_error' ? 'errorHTTP' : 'errorNetwork');
  }
  function renderIpResult(result) {
    $('#ipLookupResult').text([I18n.t('ip') + ': ' + result.ip, I18n.t('location') + ': ' + [result.country, result.region, result.city].filter(Boolean).join(' / '), I18n.t('coordinates') + ': ' + Number(result.latitude).toFixed(6) + ', ' + Number(result.longitude).toFixed(6), result.isp ? I18n.t('isp') + ': ' + result.isp : '', result.timezone ? I18n.t('timezone') + ': ' + result.timezone : '', I18n.t('source') + ': ' + result.providerLabel, I18n.t('fetchedAt') + ': ' + result.fetchedAt].filter(Boolean).join('\\n'));
    $('#ipLookupActions').show();
  }
  async function queryIp(provider) {
    const button=$('#lookupIp'); button.prop('disabled',true); $('#ipLookupError').text('');
    try { const result=await Browser.rpc.call(null,'lookupIp',[provider || 'ipwho', I18n.language]); renderIpResult(result); window.__lgIpResult=result; }
    catch(error) { $('#ipLookupError').text(ipErrorMessage(error)); }
    finally { button.prop('disabled',false); }
  }
  async function applyIp(result, makeDefault, saveBookmark) {
    if (!result) return; await saveFixedPos(L.latLng(result.latitude,result.longitude)); renderFixedCoordinates(result);
    if (makeDefault) { const st=await Browser.storage.get(); await Browser.rpc.call(null,'saveOptions',[{defaultLevel:'fixed',paused:st.paused,hideIcon:st.hideIcon,updateAccuracy:st.updateAccuracy,language:st.language || 'auto'}]); $('#defaultLevel').val('fixed').selectmenu('refresh'); await Browser.gui.refreshAllIcons(); }
    if (saveBookmark) { const name=$('#ipBookmarkName').val() || result.city || result.country || I18n.t('defaultLocationName'); const saved=await Browser.rpc.call(null,'upsertFixedPositionBookmark',[null,name,{latitude:result.latitude,longitude:result.longitude}]); if(saved && saved.error) $('#ipLookupError').text(I18n.t(saved.error)); else renderFixedPositionBookmarks(saved.bookmarks,saved.bookmark.id); }
  }
  function initPages() {
    $.mobile.ajaxEnabled = false;

    $(document).ready(async function () {
      const initial = await Browser.storage.get();
      await I18n.init(initial.language || 'auto');
      I18n.apply(document);
      $.mobile.initializePage();
      $('#hideIcon').parent().toggle(!Browser.capabilities.permanentIcon()); // hiding the icon only works with page action (not browser action)
    });

    $(document).on('pagecontainershow', async function (e, ui) {
      var page = ui.toPage[0].id;

      if (inited[page]) {
        if (page == 'levels') levelMap.invalidateSize();
        if (page == 'fixedPos') fixedPosMap.invalidateSize();
        return;
      }
      inited[page] = true;

      if (page == 'options') {
        const st = await Browser.storage.get();
        $('#defaultLevel').val(st.defaultLevel).selectmenu('refresh');
        $('#paused').prop('checked', st.paused).checkboxradio('refresh');
        $('#hideIcon').prop('checked', st.hideIcon).checkboxradio('refresh');
        $('#updateAccuracy').prop('checked', st.updateAccuracy).checkboxradio('refresh');
        $('#language').val(st.language || 'auto').selectmenu('refresh');
      } else if (page == 'levels') {
        const st = await Browser.storage.get();
        epsilon = st.epsilon;

        sliderRadius = new Slider({
          id: 'setRadius',
          min: 40,
          max: 3000,
          step: 20,
          slide: function (value) {
            levelMap.closePopup();
            updateRadius(value, false);
          },
          change: saveLevel,
        });
        sliderCacheTime = new Slider({
          id: 'setCacheTime',
          min: 0,
          max: 69,
          step: 1,
          slide: updateCache,
          change: saveLevel,
        });

        initLevelMap();
        await showLevelInfo();
      } else if (page == 'fixedPos') {
        const st = await Browser.storage.get();
        $('#fixedPosNoAPI').prop('checked', st.fixedPosNoAPI).checkboxradio('refresh');

        await initFixedPosMap();
        renderFixedCoordinates(st.fixedPos);
      }
    });
  }

  function showCurrentPosition() {
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        levelMap.closePopup();
        currentPos = pos.coords;
        showLevelInfo(); // moves circles and also centers map
      },
      function (err) {
        Browser.log('cannot get location', err);
      },
    );
  }

  async function restoreDefaults() {
    if (window.confirm(I18n.t('restoreConfirm'))) {
      await Browser.rpc.call(null, 'restoreDefaults', []);
      await Browser.gui.refreshAllIcons();
      location.reload();
    }
  }

  async function deleteCache() {
    await Browser.rpc.call(null, 'clearCache', []);
    window.alert(I18n.t('cacheDeleted'));
  }

  initPages();

  $(document).ready(function () {
    $('#left-panel').panel().enhanceWithin();

    $(document).on('swiperight', function (e) {
      if ($('#left-panel').css('visibility') !== 'visible') $('#left-panel').panel('open');
    });

    $('#options input, #options select').change(saveOptions);
    $('#fixedPosNoAPI').change(saveFixedPosNoAPI);
    $('#savedFixedPositions').change(activateFixedPositionBookmark);
    $('#saveFixedPosBookmark').click(function () {
      upsertFixedPositionBookmark(false);
    });
    $('#updateFixedPosBookmark').click(function () {
      upsertFixedPositionBookmark(true);
    });
    $('#deleteFixedPosBookmark').click(deleteFixedPositionBookmark);
    $('#lookupIp').click(function(){ queryIp('ipwho'); });
    $('#retryIp').click(function(){ queryIp('ipwho'); });
    $('#lookupGeoJS').click(function(){ queryIp('geojs'); });
    $('#lookupIPinfo').click(function(){ queryIp('ipinfo'); });
    $('#applyIpFixed').click(function(){ applyIp(window.__lgIpResult,false,false); });
    $('#applyIpDefault').click(function(){ applyIp(window.__lgIpResult,true,false); });
    $('#applyIpBookmark').click(function(){ applyIp(window.__lgIpResult,false,true); });
    $('#copyFixedPos').click(async function(){ await navigator.clipboard.writeText($('#fixedPosCoordinatesValue').text()); });
    $('#language').change(async function(){ await saveOptions(); await I18n.init($(this).val()); I18n.apply(document); $('#language,#defaultLevel,#savedFixedPositions').selectmenu('refresh'); $('input[type=checkbox]').checkboxradio('refresh'); $('[data-role=collapsible]').each(function(){ try { $(this).collapsible('refresh'); } catch (_) {} }); $('.ui-listview').listview('refresh'); $('[data-role=controlgroup]').each(function(){ try { $(this).controlgroup('refresh'); } catch (_) {} }); await Browser.gui.refreshAllIcons(); });

    $('#restoreDefaults').click(restoreDefaults);
    $('#deleteCache').click(deleteCache);

    $('#activeLevel a').click(function (e) {
      levelMap.closePopup();

      activeLevel = $(e.target).attr('level');
      showLevelInfo();
    });

    $('.showFAQ').click(function (e) {
      location.href = 'faq.html#' + $(e.target).attr('faq');
    });
    $('.reportIssue').click(function (e) {
      window.open('https://github.com/mrfanii/Location-Guard-V3/issues', '_blank');
    });

    $(document).on('click', '#levelMapCurrentPos', showCurrentPosition);
  });

  (async function () {
    if (!Browser.testing) return;

    Browser.rpc.register('nestedTestTab', function (tabId) {
      Browser.log("in nestedTestTab, returning 'options'");
      return 'options';
    });

    Browser.log('calling nestedTestMain');
    const res = await Browser.rpc.call(null, 'nestedTestMain', []);
    Browser.log('got from nestedTestMain', res);
  })();
})();
