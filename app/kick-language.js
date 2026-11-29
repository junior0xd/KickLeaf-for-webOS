(function (root) {
  'use strict';
  const commonJS = typeof module === 'object' && module.exports;
  const catalog = commonJS ? require('./kick-languages') : root.KickLanguageCatalog;
  const entries = new Map(catalog.map(({code,name})=>[code.toLowerCase(),Object.freeze({code,name})]));

  function exact(code) {
    return typeof code === 'string' ? entries.get(code.toLowerCase()) ?? null : null;
  }

  function resolve(value) {
    if (typeof value !== 'string' || value.length > 128) return null;
    const tag = value.trim();
    const full = exact(tag);
    if (full) return full;
    try { new Intl.Locale(tag); } catch (_) { return null; }
    return exact(tag.split('-')[0]);
  }

  const api = {exact,resolve};
  if (commonJS) module.exports = api;
  else root.KickLanguage = api;
}(globalThis));
