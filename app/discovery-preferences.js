(function (root) {
  'use strict';

  function locale(value) {
    if (typeof value !== 'string' || !value.trim() || value.length > 128) return null;
    try { return new Intl.Locale(value.trim()); } catch (_) { return null; }
  }

  function country(value, length) {
    if (typeof value !== 'string') return null;
    const code = value.trim().toUpperCase();
    return /^[A-Z]+$/.test(code) && code.length === length ? code : null;
  }

  function normalize({settings = {}, browser = {}, system = {}} = {}) {
    const preferred = locale(settings.ui) ??
      (Array.isArray(browser.languages) ? browser.languages.map(locale).find(Boolean) : null) ??
      locale(browser.language);
    return Object.freeze({
      locale:preferred?.toString() ?? null,
      language:preferred?.language ?? null,
      region:preferred?.region ?? null,
      tvCountry:country(settings.country,3) ?? country(system.country,3),
      serviceCountry:country(settings.service,2),
      serviceCountryAlpha3:country(system.smartServiceCountry,3)
    });
  }

  function create({env = root, onChange = () => {}, onSystemLocale = () => {}, localeTimeoutMs = 1500} = {}) {
    const settings = {};
    const handles = new Map();
    const telemetry = Object.fromEntries(['locale','option'].map(name=>[name,{
      requests:0,initial:0,notifications:0,failures:0,cancellations:0,subscribed:false,lastResponseAt:null
    }]));
    let changes = 0;
    let current = null, systemLocale, stopped = false;

    function publishSystemLocale() {
      const value = locale(settings.ui) ? settings.ui.trim() : null;
      if (value === systemLocale) return;
      systemLocale = value;
      onSystemLocale(value);
    }
    function update() {
      if (stopped) return;
      let system;
      try { system = env.webOS?.systemInfo?.(); } catch (_) { /* Browser fallback. */ }
      const next = normalize({settings,browser:env.navigator,system:system ?? {}});
      if (current && Object.keys(next).every(key=>next[key] === current[key])) return;
      current = next;
      changes++;
      onChange(next);
    }

    function subscribe(name, parameters, select) {
      if (handles.has(name) || !env.webOS?.service?.request) return;
      const counts = telemetry[name];
      const subscription = {handle:null,active:true,received:false,timer:null};
      counts.requests++;
      const discard = () => {
        if (!subscription.active) return;
        subscription.active = false;
        clearTimeout(subscription.timer);
        counts.cancellations++;
        counts.subscribed = false;
        if (handles.get(name) === subscription) handles.delete(name);
        subscription.handle?.cancel();
      };
      const fail = () => {
        if (stopped || !subscription.active) return;
        counts.failures++;
        for (const key of name === 'locale' ? ['ui'] : ['country','service']) delete settings[key];
        discard();
        update();
        if (name === 'locale') publishSystemLocale();
      };
      subscription.discard = discard;
      handles.set(name,subscription);
      if (name === 'locale') subscription.timer = setTimeout(fail,localeTimeoutMs);
      try {
        subscription.handle = env.webOS.service.request('luna://com.webos.settingsservice',{
          method:'getSystemSettings',parameters:{...parameters,subscribe:true},
          onSuccess(response) {
            if (stopped || !subscription.active) return;
            if (response?.returnValue === false) { fail(); return; }
            clearTimeout(subscription.timer);
            counts[subscription.received ? 'notifications' : 'initial']++;
            counts.lastResponseAt = Date.now();
            if (typeof response?.subscribed === 'boolean') counts.subscribed = response.subscribed;
            subscription.received = true;
            Object.assign(settings,select(response?.settings));
            if (response?.subscribed === false) discard();
            update();
            if (name === 'locale') publishSystemLocale();
          },
          onFailure:fail
        });
        if (!subscription.active) subscription.handle?.cancel();
      } catch (_) { fail(); }
    }

    function resume() {
      if (stopped) return;
      for (const subscription of handles.values()) if (!subscription.received) subscription.discard();
      update();
      if (!env.webOS?.service?.request) publishSystemLocale();
      subscribe('locale',{keys:['localeInfo']},value=>{
        const locales = value?.localeInfo?.locales;
        return Object.hasOwn(locales ?? {},'UI') ? {ui:locales.UI} : {};
      });
      subscribe('option',{category:'option',keys:['country','smartServiceCountryCode2']},value=>{
        const result = {};
        if (Object.hasOwn(value ?? {},'country')) result.country = value.country;
        if (Object.hasOwn(value ?? {},'smartServiceCountryCode2')) result.service = value.smartServiceCountryCode2;
        return result;
      });
    }

    env.addEventListener?.('languagechange',update);
    resume();
    return {
      resume,
      snapshot:()=>current,
      diagnostics:()=>({
        detected:current,source:locale(settings.ui) ? 'settings' : current?.locale ? 'navigator' : null,
        changes,subscriptions:Object.fromEntries(Object.entries(telemetry).map(([name,counts])=>[name,{...counts}]))
      }),
      dispose() {
        if (stopped) return;
        stopped = true;
        env.removeEventListener?.('languagechange',update);
        for (const subscription of handles.values()) subscription.discard();
        handles.clear();
      }
    };
  }

  if (typeof module === 'object' && module.exports) module.exports = {create,normalize};
  else root.KickDiscoveryPreferences = {create,normalize};
}(globalThis));
