/*
 * YouTube Ad-Free  —  TizenBrew site-mod (clean-room implementation)
 * Target page: https://www.youtube.com/tv   (YouTube "leanback" TV web app)
 *
 * Strategy (two layers, both guarded so one failing never breaks the other):
 *   1) NETWORK layer  — strip ad placements from the InnerTube /player & /next
 *      JSON responses before the app ever sees them (fetch + XHR). This is the
 *      most reliable way to stop ads on the TV app because the UI never gets
 *      told to show an ad in the first place.
 *   2) DOM / PLAYER layer — a safety net for any ad that still slips through:
 *      auto-click Skip buttons, seek the ad <video> to its end, mute + speed it
 *      up, and hide banner/masthead ad DOM.
 *
 * An on-screen STATUS OVERLAY (toggle with the GREEN remote button) reports
 * that the module loaded, the version, the page URL, whether a <video> exists,
 * playback state/time, the number of ads neutralised, and the last log line.
 *
 * ES2017-safe, no build step, no external dependencies.
 */
(function () {
  'use strict';

  var VERSION = '1.0.0';
  var TAG = '[YT-AdFree]';

  // ------------------------------------------------------------------ state
  var state = {
    adsStopped: 0,          // ads neutralised (network strips + DOM skips)
    netStrips: 0,           // responses cleaned by the network layer
    lastLog: 'init',
    adActive: false,        // rising-edge tracking for the DOM layer
    skipBtnSeen: false
  };

  function log(msg) {
    state.lastLog = String(msg);
    try { console.log(TAG, msg); } catch (e) {}
    refreshOverlay();
  }

  // ----------------------------------------------------- ad-stripping helper
  // Keys that carry ad data in InnerTube responses. We delete these wherever
  // they appear (bounded-depth recursive scrub) so the player gets a clean doc.
  var AD_KEYS = {
    adPlacements: 1,
    adSlots: 1,
    playerAds: 1,
    adBreakHeartbeatParams: 1,
    adParams: 1,
    importantForAds: 1
  };

  function scrub(node, depth) {
    if (!node || depth > 8 || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) scrub(node[i], depth + 1);
      return;
    }
    for (var k in node) {
      if (!Object.prototype.hasOwnProperty.call(node, k)) continue;
      if (AD_KEYS[k]) {
        try { delete node[k]; } catch (e) {}
        continue;
      }
      var v = node[k];
      if (v && typeof v === 'object') scrub(v, depth + 1);
    }
  }

  function cleanJsonText(text) {
    if (!text || text.length > 12000000) return text; // skip absurdly large bodies
    var json;
    try { json = JSON.parse(text); } catch (e) { return text; }
    try {
      scrub(json, 0);
    } catch (e) { return text; }
    try {
      var out = JSON.stringify(json);
      state.netStrips++;
      state.adsStopped++;
      log('cleaned player/next response (#' + state.netStrips + ')');
      return out;
    } catch (e) { return text; }
  }

  function isAdEndpoint(url) {
    if (!url) return false;
    return url.indexOf('/youtubei/v1/player') !== -1 ||
           url.indexOf('/youtubei/v1/next') !== -1 ||
           url.indexOf('/youtubei/v1/reel/reel_item_watch') !== -1;
  }

  // -------------------------------------------------------------- fetch hook
  try {
    if (window.fetch) {
      var origFetch = window.fetch;
      window.fetch = function (input, init) {
        var url = '';
        try { url = (typeof input === 'string') ? input : (input && input.url) || ''; } catch (e) {}
        var promise = origFetch.apply(this, arguments);
        if (!isAdEndpoint(url)) return promise;
        return promise.then(function (resp) {
          try {
            return resp.clone().text().then(function (txt) {
              var cleaned = cleanJsonText(txt);
              if (cleaned === txt) return resp;
              var headers = new Headers();
              try { resp.headers.forEach(function (val, key) { headers.set(key, val); }); } catch (e) {}
              return new Response(cleaned, {
                status: resp.status,
                statusText: resp.statusText,
                headers: headers
              });
            }).catch(function () { return resp; });
          } catch (e) { return resp; }
        });
      };
      log('fetch hook installed');
    }
  } catch (e) { log('fetch hook failed: ' + e); }

  // ---------------------------------------------------------------- XHR hook
  // Redefine the prototype getters once (applies to every instance regardless
  // of listener order) and rewrite only responses from the ad endpoints.
  try {
    var XP = XMLHttpRequest.prototype;
    var origOpen = XP.open;
    XP.open = function (method, url) {
      try { this.__ytAdEndpoint = isAdEndpoint(String(url)); } catch (e) {}
      return origOpen.apply(this, arguments);
    };

    function wrap(prop) {
      var desc = Object.getOwnPropertyDescriptor(XP, prop);
      if (!desc || !desc.get) return;
      Object.defineProperty(XP, prop, {
        configurable: true,
        enumerable: desc.enumerable,
        get: function () {
          var raw = desc.get.call(this);
          if (!this.__ytAdEndpoint || typeof raw !== 'string') return raw;
          if (this.__ytCleanCache === undefined || this.__ytCleanRaw !== raw) {
            this.__ytCleanRaw = raw;
            this.__ytCleanCache = cleanJsonText(raw);
          }
          return this.__ytCleanCache;
        },
        set: desc.set
      });
    }
    wrap('responseText');
    wrap('response');
    log('XHR hook installed');
  } catch (e) { log('XHR hook failed: ' + e); }

  // ------------------------------------------------------------ status overlay
  var overlay = null;
  var autoHideTimer = null;

  function buildOverlay() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.id = 'yt-adfree-overlay';
    overlay.style.cssText = [
      'position:fixed', 'top:24px', 'left:24px', 'z-index:2147483647',
      'background:rgba(0,0,0,0.82)', 'color:#0f0', 'font-family:monospace',
      'font-size:20px', 'line-height:1.5', 'padding:14px 18px',
      'border:2px solid #0f0', 'border-radius:8px', 'max-width:60vw',
      'white-space:pre-wrap', 'pointer-events:none', 'text-shadow:0 0 2px #000'
    ].join(';');
    (document.body || document.documentElement).appendChild(overlay);
  }

  function refreshOverlay() {
    if (!overlay) return;
    var v = null;
    try { v = document.querySelector('video'); } catch (e) {}
    var vState = 'no <video>';
    if (v) {
      var t = (v.currentTime || 0).toFixed(1);
      var d = (isFinite(v.duration) ? v.duration.toFixed(1) : '?');
      vState = (v.paused ? 'paused' : 'playing') +
               ' | rate ' + v.playbackRate +
               (v.muted ? ' | muted' : '') +
               ' | ' + t + 's / ' + d + 's';
    }
    overlay.textContent =
      'YouTube Ad-Free  v' + VERSION + '  [LOADED]\n' +
      'url   : ' + location.href.slice(0, 70) + '\n' +
      'video : ' + (v ? 'found' : 'not found') + '\n' +
      'play  : ' + vState + '\n' +
      'ads stopped : ' + state.adsStopped +
          '  (net ' + state.netStrips + ')\n' +
      'log   : ' + state.lastLog + '\n' +
      '[GREEN = toggle this overlay]';
  }

  function showOverlay() { buildOverlay(); overlay.style.display = 'block'; refreshOverlay(); }
  function hideOverlay() { if (overlay) overlay.style.display = 'none'; }
  function toggleOverlay() {
    buildOverlay();
    if (overlay.style.display === 'none') { showOverlay(); }
    else { hideOverlay(); }
  }

  // -------------------------------------------------------- remote key: GREEN
  // TizenBrew registers the key via the module `keys` array; we also try to
  // register it ourselves as a belt-and-braces measure. Green keyCode = 404.
  try {
    if (window.tizen && tizen.tvinputdevice && tizen.tvinputdevice.registerKey) {
      tizen.tvinputdevice.registerKey('ColorF1Green');
    }
  } catch (e) {}

  window.addEventListener('keydown', function (ev) {
    var code = ev.keyCode || ev.which;
    // 404 = GREEN color button on Tizen remotes; 'g' for desktop testing.
    if (code === 404 || ev.key === 'ColorF1Green' ||
        ev.key === 'g' || ev.key === 'G') {
      toggleOverlay();
      try { ev.preventDefault(); ev.stopPropagation(); } catch (e) {}
    }
  }, true);

  // --------------------------------------------------- DOM / player ad net
  var SKIP_SELECTORS = [
    '.ytp-ad-skip-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-skip-ad-button',
    '.videoAdUiSkipButton',
    '.ytlr-skip-button-renderer',
    '.ytlr-skip-ad-button',
    'button[aria-label*="Skip"]'
  ];

  var BANNER_SELECTORS = [
    '.ytp-ad-overlay-slot',
    '.ytp-ad-overlay-container',
    '.ytp-ad-player-overlay',
    '.ytp-ad-player-overlay-layout',
    '.ytp-ad-image-overlay',
    '.ytlr-ad-action-interstitial',
    '.ad-container',
    '#masthead-ad',
    'ytd-display-ad-renderer',
    'ytd-promoted-sparkles-web-renderer'
  ];

  function clickSkip() {
    for (var i = 0; i < SKIP_SELECTORS.length; i++) {
      var btns;
      try { btns = document.querySelectorAll(SKIP_SELECTORS[i]); } catch (e) { continue; }
      for (var j = 0; j < btns.length; j++) {
        var b = btns[j];
        if (b && b.offsetParent !== null) {
          try { b.click(); } catch (e) {}
          if (!state.skipBtnSeen) { state.adsStopped++; state.skipBtnSeen = true; }
          log('clicked Skip button');
          return true;
        }
      }
    }
    state.skipBtnSeen = false;
    return false;
  }

  function hideBanners() {
    for (var i = 0; i < BANNER_SELECTORS.length; i++) {
      var els;
      try { els = document.querySelectorAll(BANNER_SELECTORS[i]); } catch (e) { continue; }
      for (var j = 0; j < els.length; j++) {
        if (els[j] && els[j].style) els[j].style.setProperty('display', 'none', 'important');
      }
    }
  }

  function isAdShowing(player) {
    if (!player) return false;
    try {
      if (player.classList &&
          (player.classList.contains('ad-showing') ||
           player.classList.contains('ad-interrupting'))) return true;
    } catch (e) {}
    // leanback markers
    try {
      if (document.querySelector('.ytp-ad-player-overlay') ||
          document.querySelector('.ad-showing') ||
          document.querySelector('.ytlr-player-chrome-overlay--ad')) return true;
    } catch (e) {}
    return false;
  }

  function killActiveAd() {
    var video = null, player = null;
    try { video = document.querySelector('video'); } catch (e) {}
    try {
      player = document.querySelector('.html5-video-player') ||
               document.getElementById('movie_player') ||
               document.querySelector('.ytlr-player');
    } catch (e) {}

    if (clickSkip()) return; // skip button is the cleanest exit

    var showing = isAdShowing(player);
    if (showing && video) {
      try { video.muted = true; } catch (e) {}
      try { video.playbackRate = 16; } catch (e) {}
      try {
        if (isFinite(video.duration) && video.duration > 0) {
          video.currentTime = video.duration;
        }
      } catch (e) {}
      if (!state.adActive) {
        state.adActive = true;
        state.adsStopped++;
        log('unskippable ad -> seeked to end + muted');
      }
    } else if (!showing) {
      state.adActive = false;
    }
  }

  function tick() {
    try {
      killActiveAd();
      hideBanners();
      refreshOverlay();
    } catch (e) {
      log('tick error: ' + e);
    }
  }

  // MutationObserver for instant reaction + interval as a backstop.
  function startObservers() {
    try {
      var mo = new MutationObserver(function () { tick(); });
      mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    } catch (e) { log('observer failed: ' + e); }
    setInterval(tick, 300);
  }

  // --------------------------------------------------------------- bootstrap
  function boot() {
    try {
      buildOverlay();
      showOverlay();
      log('loaded v' + VERSION);
      startObservers();
      // Show the overlay briefly on load so loading is visible, then hide it.
      autoHideTimer = setTimeout(hideOverlay, 10000);
    } catch (e) {
      try { console.log(TAG, 'boot failed', e); } catch (e2) {}
    }
  }

  if (document.body) {
    boot();
  } else {
    document.addEventListener('DOMContentLoaded', boot);
    // Fallback in case DOMContentLoaded already passed in this injection timing.
    setTimeout(function () { if (!overlay) boot(); }, 1500);
  }
})();
