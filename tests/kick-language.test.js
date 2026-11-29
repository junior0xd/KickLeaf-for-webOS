'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const catalog = require('../app/kick-languages');
const {resolve,exact} = require('../app/kick-language');

test('resolve códigos do catálogo por tag exata antes do idioma primário',()=>{
  const examples = {
    'pt-BR':'pt','pt-PT':'pt','en-US':'en','en-GB':'en','EN-in':'en-IN','es-MX':'es',
    'zh-Hant-TW':'zh','ja-JP':'ja','vi-VN':null,'not_valid':null,'':null
  };
  for (const [input,code] of Object.entries(examples)) {
    assert.equal(resolve(input)?.code ?? null,code,input);
  }
  assert.equal(resolve(null),null);
});

test('mantém os 57 pares de código e nome extraídos da Kick',()=>{
  assert.equal(catalog.length,57);
  assert.equal(new Set(catalog.map(item=>item.code.toLowerCase())).size,57);
  for (const item of catalog) assert.deepEqual(exact(item.code.toUpperCase()),item);
  assert.equal(exact('pt-BR'),null);
  assert.equal(exact('pt-PT'),null);
});
