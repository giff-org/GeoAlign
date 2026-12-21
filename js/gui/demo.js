(function () {
  const $ = globalThis.jQuery;
  const introJs = globalThis.introJs;
  const L = globalThis.L;

  const Browser = globalThis.LocationGuard.Browser;
  const I18n = globalThis.LocationGuardI18n;
  function locateStrings() { return { title: I18n.t('locateTitle'), outsideMapBoundsMsg: I18n.t('locateOutside') }; }

  Browser.inDemo = true;
  var intro, steps;
  var demoMap;
  var showPressed, geoDone;

  $.mobile.ajaxEnabled = false;
  $.mobile.autoInitializePage = false;
  $.mobile.linkBindingEnabled = false;

  $(document).ready(async function () {
    const st0=await Browser.storage.get(); await I18n.init(st0.language || 'auto'); I18n.apply(document); $.mobile.initializePage();
    $('#left-panel').panel().enhanceWithin();

    $(document).on('swiperight', function (e) {
      if ($('#left-panel').css('visibility') !== 'visible') $('#left-panel').panel('open');
    });

    demoMap = new L.map('demoMap')
      .addLayer(new L.TileLayer(Browser.gui.mapTiles().url, Browser.gui.mapTiles().info))
      .on('click', function (e) {
        intro.exit();
      })
      .setView([0, 0], 2);

    // Override LocateControl so the demo controls how the result is displayed.
    var myLocate = L.Control.Locate.extend({
      start: showCurrentPosition,
    });
    new myLocate({
      icon: 'icon-trans ui-btn-icon-notext ui-icon-location',
      iconLoading: 'icon-trans ui-btn-icon-notext ui-icon-location',
      strings: locateStrings(),
    }).addTo(demoMap);

    // The tooltip parent has zero width, so a percentage max-width cannot be used.
    var w = $(window).width() - 40;
    $('head').append('<style> .introjs-tooltip { max-width: ' + w + 'px } </style>');

    $('#demo-link').on('click', function () {
      if (intro._currentStep == undefined) intro.start();

      $('#left-panel').panel('close');
    });

    startDemo();
  });

  function showCurrentPosition() {
    navigator.geolocation.getCurrentPosition(drawPosition, function (err) {
      geoDone = true;
      alert(I18n.t('demoError', [err && err.message ? err.message : 'unknown']));
    });

    showPressed = true;
    if (intro._currentStep + 1 <= 2) intro.goToStep(3);
  }

  async function drawPosition(pos) {
    var latlng = [pos.coords.latitude, pos.coords.longitude];
    var acc = pos.coords.accuracy;

    if (!demoMap.marker) {
      demoMap.marker = new L.marker(latlng).addTo(demoMap);

      demoMap.accuracy = new L.Circle(latlng, acc, {
        color: '#136AEC',
        fillColor: '#136AEC',
        fillOpacity: 0.15,
        weight: 2,
        opacity: 0.5,
      }).addTo(demoMap);
    }

    demoMap.marker.setLatLng(latlng);
    demoMap.accuracy.setLatLng(latlng);
    demoMap.accuracy.setRadius(acc);

    demoMap.fitBounds(demoMap.accuracy.getBounds());

    geoDone = true;
    if (intro._currentStep + 1 <= 3) {
      const st = await Browser.storage.get();
      var level = st.paused ? 'real' : st.domainLevel['demo-page'] || st.defaultLevel;

      var s = level == 'fixed' ? I18n.t('demoFixed') : level == 'real' ? I18n.t('demoReal') : I18n.t('demoNoise');

      intro._introItems[3].intro = steps[3].intro.replace('%s', s);

      intro.goToStep(4);
    }
  }

  function startDemo() {
    var iconClass = Browser.capabilities.permanentIcon() ? 'lg-icon-browseraction' : 'lg-icon-pageaction';
    steps = [
      {
        element: '.placeholder-step1',
        intro: I18n.t('demoInstalled') + ' ' + I18n.t('demoIllustrates'),
        position: 'floating',
        tooltipClass: 'tooltip-step1',
      },
      {
        element: '.leaflet-control-locate',
        intro: I18n.t('demoAsk') + ' ' + I18n.t('pressIt'),
        position: 'bottom',
        tooltipClass: 'tooltip-step2',
      },
      {
        element: '.placeholder-step3',
        intro: I18n.t('demoPermission'),
        position: 'bottom-right-aligned',
        tooltipClass: 'tooltip-step3',
      },
      {
        element: '.placeholder-step4',
        intro: I18n.t('demoDisclosed') + ' %s ' + I18n.t('demoTryMore'),
        position: 'bottom-middle-aligned',
        highlightClass: 'highlight-step4',
        tooltipClass: 'tooltip-step4',
      },
    ];

    intro = introJs();
    intro
      .setOptions({
        steps: steps,
        overlayOpacity: 0,
        showStepNumbers: false,
        skipLabel: I18n.t('close'),
        doneLabel: I18n.t('close'),
        keyboardNavigation: 'keyboardNavigation',
      })
      .onafterchange(function () {
        var step = intro._currentStep + 1;

        $('.introjs-nextbutton').toggleClass('introjs-disabled unclickable', (step == 2 && !showPressed) || (step == 3 && !geoDone) || step == 4);

        $('.introjs-overlay')[0].style.opacity = step == 1 || step == 4 ? 0 : 0.5;
      })
      .start();
  }
})();
