'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {create,normalize} = require('../app/discovery-preferences');

test('normaliza o locale completo e mantém região, país da TV e país LG como sinais separados',()=>{
  assert.deepEqual(normalize({
    settings:{ui:'ZH-hant-tw-u-nu-hanidec',country:'bra',service:'us'},
    browser:{languages:['en-US']},
    system:{country:'USA',smartServiceCountry:'usa'}
  }),{locale:'zh-Hant-TW-u-nu-hanidec',language:'zh',region:'TW',tvCountry:'BRA',
    serviceCountry:'US',serviceCountryAlpha3:'USA'});
});

test('ignora valores inválidos e aplica fallback sem inferir região do idioma ou dos países',()=>{
  const result = normalize({
    settings:{ui:'pt_BR',country:'12a',service:'BRA'},browser:{languages:['?',17,'pt'],language:'en'},
    system:{country:'BRA',smartServiceCountry:'GBR'}
  });
  assert.deepEqual(result,{locale:'pt',language:'pt',region:null,tvCountry:'BRA',
    serviceCountry:null,serviceCountryAlpha3:'GBR'});
  assert.equal(normalize({browser:{languages:['!'],language:'en-GB'}}).locale,'en-GB');
  assert.equal(normalize().locale,null);
});

function fixture() {
  const env = new EventTarget();
  const calls = [];
  const changes = [];
  env.navigator = {language:'en-US',languages:['en-US']};
  env.webOS = {systemInfo:()=>({country:'FRA',smartServiceCountry:'GBR'}),service:{
    request(uri,options) {
      const call = {uri,options,cancelled:false};
      calls.push(call);
      return {cancel:()=>{call.cancelled = true;}};
    }
  }};
  const preferences = create({env,onChange:value=>changes.push(value)});
  return {env,calls,changes,preferences};
}

test('assina duas categorias Luna, incorpora retornos parciais, ignora equivalentes e libera handles',()=>{
  const {calls,changes,preferences} = fixture();
  assert.equal(preferences.snapshot().locale,'en-US');
  assert.deepEqual(calls.map(call=>call.options.parameters),[
    {keys:['localeInfo'],subscribe:true},
    {category:'option',keys:['country','smartServiceCountryCode2'],subscribe:true}
  ]);
  assert.equal(calls.every(call=>call.uri === 'luna://com.webos.settingsservice'),true);
  calls[0].options.onSuccess({returnValue:true,subscribed:true,settings:{localeInfo:{locales:{UI:'pt-br'}}}});
  calls[1].options.onSuccess({returnValue:true,subscribed:true,settings:{country:'BRA',smartServiceCountryCode2:'BR'}});
  calls[1].options.onSuccess({returnValue:true,settings:{smartServiceCountryCode2:'GB'}});
  assert.equal(preferences.snapshot().locale,'pt-BR');
  assert.equal(preferences.snapshot().tvCountry,'BRA');
  assert.equal(preferences.snapshot().serviceCountry,'GB');
  const count = changes.length;
  calls[0].options.onSuccess({returnValue:true,settings:{localeInfo:{locales:{UI:'pt-BR'}}}});
  preferences.resume();
  assert.equal(calls.length,2);
  assert.equal(changes.length,count);
  preferences.dispose();
  calls[0].options.onSuccess({returnValue:true,settings:{localeInfo:{locales:{UI:'es'}}}});
  assert.equal(preferences.snapshot().locale,'pt-BR');
  assert.equal(calls.every(call=>call.cancelled),true);
});

test('assinatura recusada ou interrompida volta a ser tentada no foreground',()=>{
  const {env,calls,preferences} = fixture();
  calls[0].options.onFailure({returnValue:false});
  calls[1].options.onSuccess({returnValue:true,subscribed:false,settings:{country:'USA'}});
  assert.equal(calls.every(call=>call.cancelled),true);
  env.navigator.languages = ['fr-CA'];
  env.dispatchEvent(new Event('languagechange'));
  assert.equal(preferences.snapshot().locale,'fr-CA');
  preferences.resume();
  assert.equal(calls.length,4);
  assert.equal(preferences.snapshot().tvCountry,'USA');
  preferences.dispose();
});

test('ambiente sem Luna relê o navegador no foreground',()=>{
  const env = new EventTarget();
  env.navigator = {language:'pt-PT'};
  const preferences = create({env});
  assert.equal(preferences.snapshot().locale,'pt-PT');
  env.navigator.language = 'en-GB';
  preferences.resume();
  assert.equal(preferences.snapshot().locale,'en-GB');
  preferences.dispose();
});

test('um serviço Luna sem resposta é reconectado ao retomar e uma falha posterior volta ao navegador',()=>{
  const {calls,preferences} = fixture();
  preferences.resume();
  assert.equal(calls.length,4);
  assert.equal(calls[0].cancelled,true);
  assert.equal(calls[1].cancelled,true);
  calls[2].options.onSuccess({returnValue:true,settings:{localeInfo:{locales:{UI:'pt-BR'}}}});
  calls[2].options.onSuccess({returnValue:true,settings:{localeInfo:{locales:{FMT:'fr-FR'}}}});
  assert.equal(preferences.snapshot().locale,'pt-BR');
  calls[2].options.onFailure({returnValue:false});
  assert.equal(preferences.snapshot().locale,'en-US');
  preferences.dispose();
});

test('diagnóstico separa resposta inicial, notificação equivalente e origem do fallback',()=>{
  const {calls,preferences} = fixture();
  const locale = calls[0].options;
  assert.equal(preferences.diagnostics().source,'navigator');
  locale.onSuccess({returnValue:true,subscribed:true,settings:{localeInfo:{locales:{UI:'pt-BR'}}}});
  locale.onSuccess({returnValue:true,settings:{localeInfo:{locales:{UI:'pt-BR'}}}});
  const {source,changes,subscriptions} = preferences.diagnostics();
  assert.equal(source,'settings');
  assert.equal(changes,2);
  assert.equal(subscriptions.locale.initial,1);
  assert.equal(subscriptions.locale.notifications,1);
  assert.equal(subscriptions.locale.subscribed,true);
  locale.onFailure({returnValue:false});
  assert.equal(preferences.diagnostics().subscriptions.locale.failures,1);
  assert.equal(preferences.diagnostics().source,'navigator');
  preferences.dispose();
});
