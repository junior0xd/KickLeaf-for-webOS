(function () {
  'use strict';
  var params = {};
  try { params = JSON.parse((window.PalmSystem && window.PalmSystem.launchParams) || '{}'); } catch (error) { /* Configuração inválida será apresentada no formulário. */ }
  var launchQuery = new URLSearchParams(window.location.search);
  var mode = params.mode === 'iframe' || launchQuery.has('iframe') ? 'iframe' :
    params.mode === 'native-hls' ? 'native-hls' : 'direct-hls';
  var provider = mode === 'native-hls' ? window.KickNativeAPI : window.KickDirectAPI;
  var home = document.getElementById('home');
  var input = document.getElementById('channel');
  var watch = document.getElementById('watch');
  var discovery = window.KickDiscoveryManager.create();
  var homeUI = window.KickDiscoveryNavigation.create({api: discovery, home: home, input: input, watch: watch, open: open});
  var preferences = window.KickDiscoveryPreferences.create({
    onChange: function (value) {
      if (discovery.setPreferences(value)) homeUI.resetCategories();
    },
    onSystemLocale: function (locale) {
      if (discovery.setHomeLocale(locale)) homeUI.updateLiveLanguage();
    }
  });
  window.KickDiscoveryDiagnostics = {
    snapshot: function () {
      return Object.assign(discovery.diagnostics(), {
        preferences: preferences.diagnostics(), home: homeUI.snapshot(), boot: performance.timeOrigin
      });
    }
  };
  var loading = window.KickStreamLoading.create(document.getElementById('stream-loading-template'));
  var embed = window.createKickPlayer(showHome, loading);
  var exitPending = false;
  if (mode === 'iframe' && launchQuery.has('channel')) {
    try { input.value = window.KickChannel.normalizeChannel(launchQuery.get('channel')); }
    catch (error) { /* Entrada inválida fica vazia. */ }
  }
  var audienceAllowed = null;
  var message = document.getElementById('message');
  var screen = document.getElementById('native-playback');
  var host = document.getElementById('native-video-host');
  var infoButton = document.getElementById('native-info');
  var streamInfo = window.KickStreamInfo.create(document.getElementById('stream-info'), infoButton);
  var ViewMode = { THEATER: 'theater', FULLSCREEN: 'fullscreen' };
  var viewMode = null;
  var notice = document.getElementById('notice');
  var controls = document.getElementById('native-controls');
  var menu = document.getElementById('native-quality-menu');
  var settingsPanel = document.getElementById('native-settings-panel');
  var chatSettingsPanel = document.getElementById('chat-settings-panel');
  var chatFontMenu = document.getElementById('chat-font-menu');
  var settingsPanels = [settingsPanel, menu, chatSettingsPanel, chatFontMenu];
  var settingsButton = document.getElementById('native-settings');
  var chatSettingsButton = document.getElementById('open-chat-settings');
  var closeChatSettingsButton = document.getElementById('close-chat-settings');
  var chatFontButton = document.getElementById('open-chat-font-menu');
  var chatSettings = window.KickChatSettings.create(document.getElementById('chat-panel'), chatSettingsPanel, chatFontMenu, closeChatFontMenu);
  var theaterButton = document.getElementById('native-theater');
  var fullscreenButton = document.getElementById('native-fullscreen');
  var playPauseButton = document.getElementById('native-play-pause');
  var closeSettingsButton = document.getElementById('native-close-settings');
  var qualityButton = document.getElementById('native-quality');
  var qualityValue = document.getElementById('native-quality-value');
  var statisticsButton = document.getElementById('video-statistics-toggle');
  var statistics = window.KickVideoStats.create();
  var statisticsPanel = window.KickVideoStatsPanel.create(document.getElementById('video-statistics'), statistics);
  var video = null;
  var playback = null;
  var listeners = [];
  var request = null;
  var generation = 0;
  var timers = {};
  var metadata = null;
  var channel = '';
  var selected = 'auto';
  var keyboardVisible = false;
  var errors = { 1: 'Reprodução interrompida.', 2: 'Falha de rede ao reproduzir a mídia.', 3: 'A TV não conseguiu decodificar a mídia.', 4: 'HLS indisponível ou não suportado por este dispositivo.' };

  function log(state, details) { console.info('[KickLeaf native]', state, details || ''); }
  function clear(name) { clearTimeout(timers[name]); delete timers[name]; }
  function later(name, action, ms) { clear(name); timers[name] = setTimeout(action, ms); }
  function hint(text) { notice.textContent = text; notice.hidden = false; }
  function hideHint() { notice.hidden = true; }
  function syncLayout() {
    screen.hidden = !viewMode;
    if (viewMode) screen.dataset.viewMode = viewMode;
    var theater = viewMode === ViewMode.THEATER;
    var fullscreen = viewMode === ViewMode.FULLSCREEN;
    syncModeButton(theaterButton, theater, theater ? 'chat-centered-text' : 'chat-centered-slash');
    syncModeButton(fullscreenButton, fullscreen, fullscreen ? 'corners-in' : 'corners-out');
    if (window.KickChatUI) {
      window.KickChatUI.setVisible(!!metadata && theater);
    }
  }
  function syncModeButton(button, pressed, glyph) {
    var icon = button.querySelector('img');
    var src = 'phosphor-' + glyph + '.svg';
    button.setAttribute('aria-pressed', String(pressed));
    if (icon.getAttribute('src') !== src) icon.src = src;
  }
  function setViewMode(next, source) {
    if (next === viewMode) { syncLayout(); return; }
    var from = viewMode;
    viewMode = next;
    syncLayout();
    var transition = { from: from, to: next, source: source };
    log('view_mode', transition);
    window.dispatchEvent(new CustomEvent('kicktv-view-mode', { detail: transition }));
  }
  function syncPlayback(busy) {
    var paused = !video || video.paused;
    var label = paused ? 'Reproduzir' : 'Pausar';
    playPauseButton.disabled = theaterButton.disabled = fullscreenButton.disabled = infoButton.disabled = !video;
    playPauseButton.setAttribute('aria-label', label);
    playPauseButton.title = label;
    playPauseButton.setAttribute('aria-busy', String(!!busy));
    playPauseButton.querySelector('img').src = paused ? 'phosphor-play-fill.svg' : 'phosphor-pause-fill.svg';
  }
  function syncStatisticsToggle() {
    statisticsButton.setAttribute('aria-checked', String(statisticsPanel.isVisible()));
  }
  function activeSettingsPanel() {
    return settingsPanels.find(function (panel) { return !panel.hidden; });
  }
  function setSettingsPanel(activePanel) {
    if (activePanel) streamInfo.hide();
    if (activePanel === settingsPanel) syncStatisticsToggle();
    settingsPanels.forEach(function (panel) { panel.hidden = panel !== activePanel; });
    settingsButton.setAttribute('aria-expanded', String(activePanel === settingsPanel));
  }
  function openSettingsPanel(panel, target) {
    clear('controls');
    setSettingsPanel(panel);
    target.focus();
  }
  function showControls() {
    controls.hidden = false; settingsButton.focus();
    if (video) streamInfo.show();
    idleControls();
  }
  controls.addEventListener('focusin', function (event) {
    if (event.target.matches('.icon-control') && video) streamInfo.show();
  });
  controls.addEventListener('click', function (event) {
    if (event.target.closest('.icon-control') && video && !controls.hidden &&
        !activeSettingsPanel()) streamInfo.show();
  });
  function closeSettings() { setSettingsPanel(null); settingsButton.focus(); idleControls(); }
  function closeChatSettings() { openSettingsPanel(settingsPanel, chatSettingsButton); }
  function closeChatFontMenu() { openSettingsPanel(chatSettingsPanel, chatFontButton); }
  function hideControls() {
    clear('controls'); controls.hidden = true; setSettingsPanel(null);
    if (video || request) document.body.focus();
  }
  function idleControls() { clear('controls'); if (!activeSettingsPanel()) later('controls', hideControls, 5000); }
  function releaseVideo() {
    clear('media'); clear('resume'); clear('resume-notice'); playback = null;
    statistics.detach(); statisticsPanel.refresh();
    if (!video) return;
    listeners.forEach(function (item) { video.removeEventListener(item[0], item[1]); });
    listeners = [];
    video.pause(); video.removeAttribute('src'); video.load(); video.remove(); video = null;
    syncPlayback(false);
    log('media_released');
  }
  function stop() {
    loading.cancel();
    streamInfo.hide();
    document.getElementById('native-live').hidden = true;
    statisticsPanel.hide(); syncStatisticsToggle();
    generation += 1;
    if (request) { request.abort(); request = null; }
    Object.keys(timers).forEach(clear);
    releaseVideo(); hideControls(); hideHint(); menu.replaceChildren();
  }
  function showHome(text) {
    window.dispatchEvent(new CustomEvent('kicktv-channel-left'));
    stop(); metadata = null; setViewMode(null, 'leave'); streamInfo.reset('');
    discovery.selectStream(null);
    home.hidden = false; message.textContent = text || '';
    exitPending = false;
    homeUI.resume(true);
  }
  function fail(text, stage) { log('failed', { stage: stage || 'playback', mode: mode }); showHome(text); }
  function fallback(card) {
    var url, next;
    try {
      next = window.KickChannel.normalizeChannel(input.value);
      url = window.KickChannel.playerURL(next);
      if (!home.hidden) homeUI.recordChannel(next);
    }
    catch (error) { message.textContent = error.message; input.focus(); return; }
    window.dispatchEvent(new CustomEvent('kicktv-channel-left'));
    stop(); metadata = null; setViewMode(null, 'leave'); streamInfo.reset('');
    loading.start(card, discovery.metadata(next));
    homeUI.suspend();
    home.hidden = true; document.body.focus();
    embed.open(url);
  }
  function snapshot() {
    var sample = statistics.snapshot();
    return sample && Object.assign(sample, { view_mode: viewMode });
  }
  function play(selection, showInitialInfo) {
    streamInfo.hide();
    releaseVideo(); hideControls();
    var item = selection === 'auto' ? null : metadata.playback.qualities.find(function (q) { return q.id === selection && q.selectable; });
    if (selection !== 'auto' && !item) { fail('Qualidade indisponível.'); return; }
    selected = selection;
    document.getElementById('native-live').hidden = !metadata.playback.live;
    qualityValue.textContent = item ? item.label : 'Auto';
    var current = document.createElement('video');
    current.className = 'screen'; current.setAttribute('playsinline', ''); current.preload = 'none';
    video = current; host.appendChild(current); document.body.focus();
    statistics.attach(current, { quality: selected, variant: item, live: metadata.playback.live });
    statisticsPanel.refresh();
    var started = performance.now();
    var firstPlay = true;
    var pausedAt = null, pending = false, recovered = false, corrected = false, blocked = false, operation = 0;
    var target = null, resumePlaying = false;
    function on(name, callback) {
      var guarded = function () { if (video === current) callback(); };
      listeners.push([name, guarded]); current.addEventListener(name, guarded);
    }
    // Snapshot each range independently. Native HLS may expose no ranges temporarily.
    function ranges(name) {
      var result = [];
      try {
        var value = current[name];
        for (var i = 0; i < value.length; i += 1) {
          var start = value.start(i), end = value.end(i);
          if (Number.isFinite(start) && Number.isFinite(end) && end > start) result.push([start, end]);
        }
      } catch (error) { result = []; /* No reliable timeline available yet. */ }
      return result;
    }
    function available(position, intervals) {
      return intervals.some(function (range) { return position >= range[0] && position < range[1]; });
    }
    function accessible() { return ranges('seekable').concat(ranges('buffered')); }
    function expired(position) {
      var intervals = accessible();
      return ranges('seekable').length > 0 && !available(position, intervals);
    }
    function recover() {
      if (recovered) return false;
      var intervals = accessible();
      if (!expired(pausedAt)) return false;
      // Closest accessible point, slightly inside its interval (never assume live edge).
      var choices = intervals.map(function (range) {
        var margin = Math.min(0.25, (range[1] - range[0]) / 2);
        return Math.max(range[0] + margin, Math.min(pausedAt, range[1] - margin));
      });
      choices.sort(function (a, b) { return Math.abs(a - pausedAt) - Math.abs(b - pausedAt); });
      recovered = true; target = choices[0];
      hint('O ponto pausado não está mais disponível. Retomando no trecho acessível mais próximo.');
      try { current.currentTime = target; return true; } catch (error) { return false; }
    }
    function resumeFailed(text) {
      pending = false; blocked = true; operation += 1;
      clear('resume'); clear('media');
      current.pause(); syncPlayback(false); hint(text);
    }
    function resumeDeadline() {
      later('resume', function () {
        if (video !== current || !pending) return;
        if (recover()) { resumeDeadline(); return; }
        resumeFailed('Não foi possível retomar. Verifique a conexão e pressione Reproduzir para tentar novamente.');
      }, 25000);
    }
    function confirmResume() {
      if (!pending || !resumePlaying || current.paused || current.seeking) return false;
      if (Math.abs(current.currentTime - target) > 0.5) {
        if (expired(target)) {
          if (!recover()) resumeFailed('O ponto pausado não está mais disponível. Tente recarregar a transmissão.');
        } else if (!corrected) {
          corrected = true;
          try { current.currentTime = target; } catch (error) { resumeFailed('Não foi possível restaurar o ponto pausado neste dispositivo.'); }
        } else resumeFailed('Este dispositivo não conseguiu preservar o ponto pausado. Tente novamente ou recarregue a transmissão.');
        return false;
      }
      pending = false; pausedAt = null; operation += 1; clear('resume'); clear('media'); syncPlayback(false);
      if (recovered) later('resume-notice', hideHint, 8000); else hideHint();
      return true;
    }
    playback = { toggle: function (intent) {
      if (pending) return;
      if ((intent === 'pause' && current.paused) || (intent === 'play' && !current.paused)) return;
      if (!current.paused) { pausedAt = current.currentTime; current.pause(); return; }
      pending = true; blocked = false; recovered = false; corrected = false; resumePlaying = false;
      clear('resume-notice'); clear('media');
      if (pausedAt === null) pausedAt = current.currentTime;
      target = pausedAt;
      hint('Retomando vídeo…'); syncPlayback(true); resumeDeadline();
      try {
        if (expired(target)) {
          if (!recover()) throw new Error('Unavailable timeline');
        } else if (Math.abs(current.currentTime - target) > 0.05) current.currentTime = target;
        var ticket = ++operation;
        var attempt = current.play();
        if (attempt && attempt.catch) attempt.catch(function () {
          if (video === current && ticket === operation) resumeFailed('Não foi possível retomar. Pressione Reproduzir para tentar novamente.');
        });
      } catch (error) { resumeFailed('Não foi possível retomar o ponto pausado. Tente novamente ou recarregue a transmissão.'); }
    } };
    function deadline() { later('media', function () { fail('O vídeo não avançou em 25 segundos. Tente recarregar ou usar o player oficial.'); }, 25000); }
    on('loadedmetadata', function () { log('metadata', snapshot()); });
    on('playing', function () {
      if (blocked) { current.pause(); return; }
      if (pending) { resumePlaying = true; confirmResume(); return; }
      clear('media'); if (!timers['resume-notice']) hideHint();
      if (firstPlay) loading.finish();
      syncPlayback(false);
      log('playing', firstPlay ? { initial_play_ms: Math.round(performance.now() - started) } : 'resumed');
      if (firstPlay && showInitialInfo && !activeSettingsPanel()) streamInfo.show();
      firstPlay = false;
    });
    on('play', function () { syncPlayback(true); });
    on('seeked', function () { if (pending) confirmResume(); });
    on('timeupdate', function () { if (pending) confirmResume(); });
    on('waiting', function () { if (!current.paused && !current.ended) { syncPlayback(true); if (!recovered && !loading.pending()) hint('Carregando vídeo…'); if (!pending && !timers.media) deadline(); log('buffering'); } });
    on('pause', function () {
      if (!pending && !blocked && pausedAt === null) pausedAt = current.currentTime;
      if (firstPlay && !pending && !blocked) loading.cancel();
      clear('media'); syncPlayback(pending); if (!pending && !blocked) { clear('resume-notice'); hideHint(); } log('paused');
    });
    on('error', function () { if (current.error) { log('media_error', { code: current.error.code, message: errors[current.error.code] || 'Erro de mídia', browser_message_present: !!current.error.message }); fail(errors[current.error.code] || 'Erro de reprodução.'); } });
    on('ended', function () { showHome('A reprodução terminou.'); });
    if (!loading.pending()) hint('Carregando vídeo…');
    deadline();
    current.src = item ? item.url : metadata.playback.url;
    log('quality_selected', { selection: selected, nominal_bitrate: item ? item.bitrate : null });
    current.load();
    syncPlayback(true);
    try {
      var promise = current.play();
      if (promise && promise.catch) promise.catch(function () {
        if (video === current && operation === 0 && pausedAt === null) fail('Não foi possível iniciar o HLS neste dispositivo.');
      });
    } catch (error) { fail('Não foi possível iniciar o HLS neste dispositivo.'); }
  }
  async function open(card) {
    if (mode === 'iframe') { fallback(card); return; }
    var settings, next;
    try { next = window.KickChannel.normalizeChannel(input.value); settings = provider.config(params); }
    catch (error) { message.textContent = error.message; return; }
    var newSelection = !home.hidden || channel !== next;
    stop(); channel = next; selected = 'auto';
    loading.start(card, discovery.metadata(channel));
    homeUI.suspend();
    home.hidden = true; document.body.focus();
    if (newSelection) {
      metadata = null; audienceAllowed = null;
      setViewMode(ViewMode.FULLSCREEN, 'start');
    }
    window.dispatchEvent(new CustomEvent('kicktv-channel-selected', { detail: { channel: channel } }));
    var ticket = generation;
    var controller = new AbortController(); request = controller;
    statistics.setPhase('discovering');
    log('discovery_start', { mode: mode, channel: channel });
    later('request', function () { controller.abort(); }, 12000);
    try {
      var data = await provider.resolve(channel, settings, controller.signal);
      if (ticket !== generation) return;
      clear('request'); request = null;
      if (!data.online) { showHome('Canal offline ou sem transmissão disponível.'); return; }
      if (!metadata) streamInfo.reset(channel);
      var seed = data.playback.live ? discovery.metadata(channel) : null;
      var stream = window.KickDiscovery.merge(seed, data.stream);
      if (stream && stream.showViewerCount !== null) audienceAllowed = stream.showViewerCount;
      if (newSelection) homeUI.recordChannel(channel, stream);
      metadata = data;
      streamInfo.update(window.KickDiscovery.cardInfo(stream));
      play('auto', newSelection);
      if (video) syncLayout();
    } catch (error) {
      if (ticket === generation) fail(error.message, 'discovery');
    }
  }
  document.getElementById('native-form').addEventListener('submit', function (event) {
    event.preventDefault();
    homeUI.clearSelection();
    open();
  });
  document.getElementById('native-reload').addEventListener('click', function () { open(); });
  playPauseButton.addEventListener('click', function () { if (playback) playback.toggle(); idleControls(); });
  settingsButton.addEventListener('click', function () {
    openSettingsPanel(settingsPanel, qualityButton);
  });
  chatSettingsButton.addEventListener('click', function () {
    openSettingsPanel(chatSettingsPanel, closeChatSettingsButton);
  });
  chatFontButton.addEventListener('click', function () {
    openSettingsPanel(chatFontMenu, chatSettings.selectedFont());
  });
  closeChatSettingsButton.addEventListener('click', closeChatSettings);
  closeSettingsButton.addEventListener('click', closeSettings);
  statisticsButton.addEventListener('click', function () {
    if (!video && !request) return;
    if (statisticsPanel.isVisible()) statisticsPanel.hide(); else statisticsPanel.show();
    syncStatisticsToggle();
    statisticsButton.focus();
  });
  document.getElementById('official-player').addEventListener('click', function () { fallback(); });
  qualityButton.addEventListener('click', function () {
    if (!metadata) return;
    menu.replaceChildren();
    var entries = [{ id: 'auto', label: 'Auto', selectable: true }].concat(metadata.playback.qualities);
    entries.forEach(function (entry) {
      var button = document.createElement('button'); button.type = 'button';
      button.textContent = entry.label + (entry.selectable ? '' : (entry.reason === 'invalid_variant_url' ? ' (URL indisponível; use Auto)' : (entry.reason === 'external_rendition' ? ' (áudio/vídeo separado; use Auto)' : ' (áudio separado; use Auto)')));
      button.disabled = !entry.selectable;
      button.addEventListener('click', function () { play(entry.id); });
      menu.appendChild(button);
    });
    if (metadata.analysis && metadata.analysis.status === 'unavailable') {
      var explanation = document.createElement('p');
      explanation.textContent = 'Transmissão descoberta; não foi possível ler o manifesto. Reprodução em Auto disponível.';
      menu.appendChild(explanation);
    }
    openSettingsPanel(menu, menu.querySelector('button'));
  });
  document.addEventListener('keyboardStateChange', function (event) { keyboardVisible = event.visibility === true || !!(event.detail && event.detail.visibility); });
  window.addEventListener('keydown', function (event) {
    if (keyboardVisible && !home.hidden) return;
    if (embed.isActive()) { embed.handleKey(event); return; }
    var code = event.keyCode;
    if (home.hidden && [19, 179, 415, 463].indexOf(code) !== -1) {
      event.preventDefault();
      if (!event.repeat && playback) playback.toggle(code === 19 ? 'pause' : (code === 415 ? 'play' : null));
      return;
    }
    if (!home.hidden && homeUI.menuKey(event)) { exitPending = false; return; }
    var panel = activeSettingsPanel();
    if (code === 461 || event.key === 'Escape') {
      event.preventDefault();
      if (event.repeat) return;
      if (panel === menu) openSettingsPanel(settingsPanel, qualityButton);
      else if (panel === chatFontMenu) closeChatFontMenu();
      else if (panel === chatSettingsPanel) closeChatSettings();
      else if (panel === settingsPanel) closeSettings();
      else if (!controls.hidden) hideControls();
      else if (video && viewMode !== ViewMode.FULLSCREEN) { setViewMode(ViewMode.FULLSCREEN, 'back'); document.body.focus(); }
      else if (home.hidden) showHome();
      else if (!homeUI.back()) {
        if (exitPending) window.close();
        else { exitPending = true; message.textContent = 'Pressione Voltar novamente para sair.'; }
      }
      return;
    }
    if (!home.hidden) {
      exitPending = false;
      if (homeUI.arrow(code) || (code === 13 && homeUI.activate(event.repeat))) event.preventDefault();
      return;
    }
    var targets = panel ? Array.from(panel.querySelectorAll('button:not(:disabled):not([hidden])')) :
      (video ? [playPauseButton, theaterButton, infoButton, settingsButton, fullscreenButton] : [settingsButton]);
    if ([37, 38, 39, 40].indexOf(code) !== -1 || code === 9) {
      event.preventDefault();
      if (controls.hidden) { showControls(); return; }
      var index = targets.indexOf(document.activeElement), direction = code === 37 || code === 38 || (code === 9 && event.shiftKey) ? -1 : 1;
      targets[index === -1 ? 0 : (index + direction + targets.length) % targets.length].focus();
      idleControls();
    } else if (code === 13) {
      event.preventDefault();
      if (event.repeat) return;
      if (controls.hidden) showControls();
      else if (targets.indexOf(document.activeElement) !== -1) document.activeElement.click();
      else hideControls();
    }
  });
  theaterButton.addEventListener('click', function () {
    if (!video) return;
    setViewMode(viewMode === ViewMode.THEATER ? ViewMode.FULLSCREEN : ViewMode.THEATER, 'theater');
    idleControls();
  });
  fullscreenButton.addEventListener('click', function () {
    if (!video) return;
    setViewMode(viewMode === ViewMode.FULLSCREEN ? ViewMode.THEATER : ViewMode.FULLSCREEN, 'fullscreen');
    idleControls();
  });
  infoButton.addEventListener('click', idleControls);
  window.addEventListener('kicktv-stream-info', function (event) {
    if (metadata && event.detail.channel === channel) {
      var info = event.detail.info;
      streamInfo.update(audienceAllowed === false ? Object.assign({},info,{viewers:null}) : info);
    }
  });
  window.addEventListener('pagehide', function () {
    preferences.dispose();
    window.dispatchEvent(new CustomEvent('kicktv-channel-left'));
    stop();
    embed.close();
    homeUI.suspend();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      homeUI.suspend();
      if (home.hidden) {
        embed.close();
        showHome('Reprodução encerrada ao sair do aplicativo.');
      }
    } else {
      preferences.resume();
      homeUI.resume(true);
    }
  });
  window.KickNativeDiagnostics = { snapshot: snapshot };
  log('mode_selected', { mode: mode, origin: window.location.origin, protocol: window.location.protocol });
  window.KickHomeDiagnostics = {snapshot: homeUI.snapshot};
  homeUI.resume();
}());
