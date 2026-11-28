'use strict';
const fs = require('fs');
const path = require('path');
const work = path.join(__dirname, '.work');
const acorn = require(path.join(work, 'analysis/acorn'));
const bcd = require(path.join(work, 'analysis/bcd/data.json'));
const source = path.join(work, 'source');
const manifest = require(path.join(source, 'app/appinfo.json'));
const allowlist = require(path.join(source, 'packaging.json')).files;
const entry = fs.readFileSync(path.join(source, 'app', manifest.main), 'utf8');
const scripts = Array.from(entry.matchAll(/<script\s+src="([^"]+)"/g), match => match[1]);

// Edition checks model the grammar used here. They do not emulate V8 or webOS.
const targets = { 68: 2018, 79: 2019, 87: 2021, 120: 2021 };
const syntax = {};
const features = {
  'javascript.operators.optional_chaining': [/\?\./],
  'javascript.operators.nullish_coalescing': [/\?\?(?!=)/],
  'javascript.operators.nullish_coalescing_assignment': [/\?\?=/],
  'javascript.builtins.globalThis': [/\bglobalThis\b/],
  'javascript.builtins.Object.fromEntries': [/\bObject\.fromEntries\(/],
  'javascript.builtins.Intl.NumberFormat.NumberFormat.options_parameter.options_notation_parameter': [/\bnotation:\s*['"]compact/],
  'api.Element.replaceChildren': [/\.replaceChildren\(/],
  'api.HTMLImageElement.loading': [/\.loading\s*=\s*['"]lazy/],
  'api.HTMLVideoElement.getVideoPlaybackQuality': [/\bgetVideoPlaybackQuality\b/],
  'api.HTMLElement.focus.options_preventScroll_parameter': [/\bpreventScroll\b/],
  'api.Performance.timeOrigin': [/\bperformance\.timeOrigin\b/],
  'api.PerformanceObserver.supportedEntryTypes_static': [/PerformanceObserver\.supportedEntryTypes/],
  'api.IntersectionObserver': [/\bIntersectionObserver\b/],
  'api.AbortController': [/\bAbortController\b/],
  'api.Response.body': [/response\.body\b/],
  'api.ReadableStream.getReader': [/\.getReader\(/],
  'api.TextDecoder': [/\bTextDecoder\b/],
  'javascript.builtins.Promise.finally': [/\.finally\(/],
  'css.types.clamp': [/\bclamp\(/],
  'css.types.min': [/\bmin\(/],
  'css.types.max': [/\bmax\(/],
  'css.properties.aspect-ratio': [/\baspect-ratio\s*:/],
  'css.properties.inset': [/(?:^|[;{])\s*inset\s*:/],
  'css.properties.padding-inline': [/\bpadding-inline\s*:/],
  'css.properties.overflow-wrap.anywhere': [/\boverflow-wrap\s*:\s*anywhere\b/],
  'css.properties.outline': [/\boutline\s*:/],
  'css.properties.scroll-margin': [/\bscroll-margin\s*:/],
  'css.properties.scrollbar-width': [/\bscrollbar-width\s*:/],
  'css.properties.gap.flex_context': [/\bgap\s*:/, /display\s*:\s*flex\b/]
};

const textByFile = {};
for (const name of allowlist.filter(name => /\.(js|css)$/.test(name))) {
  const file = 'app/' + name;
  const code = textByFile[file] = fs.readFileSync(path.join(source, file), 'utf8');
  if (!name.endsWith('.js')) continue;
  syntax[file] = { entry: scripts.includes(name), targets: {} };
  for (const [chrome, ecmaVersion] of Object.entries(targets)) {
    try {
      acorn.parse(code, { ecmaVersion });
      syntax[file].targets[chrome] = { ok: true };
    } catch (error) {
      syntax[file].targets[chrome] = { ok: false, error: error.message, line: error.loc.line, column: error.loc.column + 1 };
    }
  }
}

const matches = {};
for (const [key, [pattern, context]] of Object.entries(features)) {
  const compat = key.split('.').reduce((object, part) => object[part], bcd).__compat;
  const evidence = [];
  for (const [file, code] of Object.entries(textByFile)) {
    if (file === 'app/webOSTV.js' || file.endsWith('.css') !== key.startsWith('css.')) continue;
    if (context) {
      for (const rule of code.matchAll(/[^{}]+\{([^{}]*)\}/g)) {
        const match = rule[1].match(pattern);
        if (!match || !context.test(rule[1])) continue;
        const offset = rule.index + rule[0].indexOf('{') + 1 + match.index;
        evidence.push({ file, line: code.slice(0, offset).split('\n').length });
      }
    } else {
      code.split('\n').forEach((line, index) => {
        if (pattern.test(line)) evidence.push({ file, line: index + 1 });
      });
    }
  }
  matches[key] = { chrome: compat.support.chrome, nodejs: compat.support.nodejs, source: compat.mdn_url, uses: evidence };
}
console.log(JSON.stringify({ evidence: 1, bcd: bcd.__meta.version, acorn: acorn.version, entry: manifest.main, scripts, targets, syntax, matches }, null, 2));
