(function (root) {
  'use strict';

  var preferenceKey = 'kickleaf.chatAppearance';

  function create(panel, settings, fontMenu, onFontSelected) {
    var messages = panel.querySelector('#chat-messages');
    var fontValue = settings.querySelector('#chat-font-value');
    var fontOptions = Array.from(fontMenu.querySelectorAll('button[data-font-size]'));
    var saved = {};
    try { saved = JSON.parse(root.localStorage.getItem(preferenceKey)) || {}; }
    catch (error) { /* Use the defaults when storage is unavailable or invalid. */ }
    var preferences = {
      fontSize: fontOptions.some(function (button) { return button.dataset.fontSize === saved.fontSize; }) ? saved.fontSize : '20',
      timestamps: saved.timestamps === true,
      coloredNames: saved.coloredNames !== false
    };

    function persist() {
      try { root.localStorage.setItem(preferenceKey, JSON.stringify(preferences)); }
      catch (error) { /* The settings still work for this session. */ }
    }

    function selectedFont() {
      return fontOptions.find(function (button) { return button.dataset.fontSize === preferences.fontSize; });
    }

    function applyFontSize() {
      panel.style.setProperty('--chat-font-size', preferences.fontSize + 'px');
      var selected = selectedFont();
      fontValue.textContent = selected.textContent;
      fontOptions.forEach(function (button) {
        if (button === selected) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
      });
    }

    function bindToggle(id, preference, apply) {
      var button = settings.querySelector(id);
      function sync() {
        var enabled = preferences[preference];
        button.setAttribute('aria-checked', String(enabled));
        apply(enabled);
      }
      sync();
      button.addEventListener('click', function () {
        preferences[preference] = !preferences[preference];
        sync();
        persist();
        button.focus();
      });
    }

    fontOptions.forEach(function (button) {
      button.addEventListener('click', function () {
        preferences.fontSize = button.dataset.fontSize;
        applyFontSize();
        persist();
        onFontSelected();
      });
    });
    applyFontSize();
    bindToggle('#chat-timestamps-toggle', 'timestamps', function (visible) {
      root.KickFIFODOM.setTimestamps(messages, visible);
    });
    bindToggle('#chat-colors-toggle', 'coloredNames', function (enabled) {
      panel.classList.toggle('chat-neutral-names', !enabled);
    });

    return { selectedFont: selectedFont };
  }

  root.KickChatSettings = { create: create };
}(window));
