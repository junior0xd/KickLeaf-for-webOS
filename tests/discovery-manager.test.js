'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const adapter = require('../app/discovery-api');
const manager = require('../app/discovery-manager');

const channel = (id, language = 'pt', category = 15, title = 'Live '+id) => ({
  id, channel:{slug:'channel-'+id}, language, category:{id:category,name:'Categoria '+category}, title
});
const directory = (items,cursor = null) => ({data:{livestreams:items,pagination:{next_cursor:cursor}}});
const event = {
  id:1, phase:'live', is_draft:false, translated_title:'Evento',
  assets:{promo_banner:'https://content.kick.com/public/events/promo/banners/12345678-1234-1234-1234-123456789012.webp'}
};
function failure(code, retryAfter) { return Object.assign(new Error(code),{code,retryAfter}); }
function deferred() {
  let resolve;
  const promise = new Promise(done=>{resolve = done;});
  return {promise,resolve};
}
function fixture(request, language = null) {
  let time = 0;
  const now = ()=>time;
  const calls = [];
  const api = adapter.create({now,parsePromotions:html=>html,request:(url,options)=>{
    const parsed = new URL(url);
    calls.push({url:parsed,signal:options.signal});
    return request(parsed,options);
  }});
  return {api,calls,manager:manager.create({api,now,preferences:{language}}),time:next=>{time = next;}};
}
const flush = ()=>new Promise(resolve=>setImmediate(resolve));

test('live compartilha trabalho concorrente e pagina até o maior avanço pedido',async()=>{
  const pending = deferred();
  const {manager,calls} = fixture(async url=>url.searchParams.has('after') ?
    directory([channel(2),channel(3),channel(4)],'c1') : pending.promise);
  const initial = manager.ensureLive();
  assert.equal(initial,manager.ensureLive(4));
  pending.resolve(directory([channel(1),channel(2)],'c1'));
  const state = await initial;
  assert.deepEqual(state.items.map(item=>item.slug),['channel-1','channel-2','channel-3','channel-4']);
  assert.equal(state.pending,false);
  assert.equal(state.done,true);
  assert.equal(state.issue,'pagination_stalled');
  assert.equal(state.pages,2);
  assert.equal(calls.length,2);
  await manager.ensureLive(2);
  assert.equal(calls.length,2);
});

test('expiração preserva o snapshot e substitui a cadeia sem misturar páginas antigas',async()=>{
  let first = true;
  let failed = true;
  const {manager,time,calls} = fixture(async url=>{
    const cursor = url.searchParams.get('after');
    if (cursor) {
      if (failed) throw failure('timeout');
      return directory([channel(12)]);
    }
    if (!first) return directory([channel(11)],'new');
    first = false;
    return directory([channel(1)],'old');
  });
  const before = await manager.ensureLive();
  time(60000);
  assert.equal(manager.snapshot('live').stale,true);
  assert.equal(manager.metadata('channel-1'),null);
  assert.equal(manager.snapshot('live').items,before.items);
  await assert.rejects(manager.ensureLive(2),{code:'timeout'});
  assert.equal(manager.snapshot('live').items,before.items);
  assert.equal(manager.snapshot('live').error,'timeout');
  failed = false;
  assert.deepEqual((await manager.ensureLive(2)).items.map(item=>item.slug),['channel-11','channel-12']);
  assert.deepEqual(calls.map(call=>call.url.searchParams.get('after')),[null,null,'new','new']);
});

test('cursor rejeitado conserva cards e a próxima tentativa inicia pela primeira página',async()=>{
  const {manager,calls} = fixture(async url=>{
    const cursor = url.searchParams.get('after');
    if (cursor === 'reject') throw failure('http_400');
    if (cursor === 'new') return directory([channel(3)]);
    return calls.length === 1 ? directory([channel(1)],'reject') : directory([channel(2)],'new');
  });
  await manager.ensureLive();
  await assert.rejects(manager.ensureLive(2),{code:'http_400'});
  assert.equal(manager.snapshot('live').items[0].slug,'channel-1');
  assert.deepEqual((await manager.ensureLive(2)).items.map(item=>item.slug),['channel-2','channel-3']);
  assert.deepEqual(calls.map(call=>call.url.searchParams.get('after')),[null,'reject',null,'new']);
});

test('cancelamento global ignora resposta tardia e permite reinício da mesma chave',async()=>{
  const pending = deferred();
  let initial = true;
  const {manager,calls} = fixture(async()=>{
    if (!initial) return directory([channel(2)]);
    initial = false;
    return pending.promise;
  });
  const old = manager.ensureLive();
  await flush();
  manager.cancel();
  assert.equal(calls[0].signal.aborted,true);
  assert.equal(manager.snapshot('live').pending,false);
  await manager.ensureLive();
  pending.resolve(directory([channel(1)]));
  await assert.rejects(old,{code:'cancelled'});
  assert.equal(manager.snapshot('live').items[0].slug,'channel-2');
  assert.equal(manager.metadata('channel-1'),null);
});

test('troca de idioma cancela só categorias e aplica preferência local para idioma sem filtro',async()=>{
  const staleCategories = deferred(), live = deferred(), calendar = deferred();
  const {manager,calls} = fixture(async url=>{
    if (url.pathname.endsWith('browse')) return calendar.promise;
    if (url.searchParams.has('language')) return staleCategories.promise;
    return live.promise;
  },'pt');
  const old = manager.nextCategory();
  const sharedLive = manager.ensureLive();
  const sharedEvents = manager.events();
  await flush();
  assert.equal(manager.setPreferences({language:'pt',region:'PT'}),false);
  assert.equal(manager.setPreferences({language:'en',region:'US',tvCountry:'BRA'}),true);
  assert.equal(calls.find(call=>call.url.searchParams.has('language')).signal.aborted,true);
  assert.equal(calls.filter(call=>!call.url.searchParams.has('language')).every(call=>!call.signal.aborted),true);
  const category = manager.nextCategory();
  live.resolve(directory([channel(1,'pt',1),channel(2,'en-US',2),channel(3,'en',1)]));
  calendar.resolve({data:{events:[event]}});
  staleCategories.resolve(directory([channel(7)]));
  await assert.rejects(old,{code:'cancelled'});
  assert.equal((await category).id,'2');
  assert.deepEqual((await sharedLive).items.map(item=>item.slug),['channel-1','channel-2','channel-3']);
  assert.equal((await sharedEvents)[0].title,'Evento');
  assert.equal(manager.metadata('channel-7'),null);
  assert.equal(calls.length,3);
  for (const {url} of calls) {
    assert.equal(url.searchParams.get('display_language'),'pt');
    assert.equal(url.searchParams.has('region'),false);
    assert.equal(url.searchParams.has('country'),false);
  }
});

test('metadados gerais e do recorte pt não sobrescrevem um ao outro',async()=>{
  const {manager,api} = fixture(async url=>directory([
    channel(1,'pt',15,url.searchParams.has('language') ? 'Recorte pt' : 'Catálogo geral')
  ]),'pt');
  await manager.ensureLive();
  await manager.nextCategory();
  assert.equal(api.metadata('channel-1','pt').title,'Recorte pt');
  assert.equal(api.metadata('channel-1').title,'Catálogo geral');
  assert.equal(manager.metadata('channel-1').title,'Catálogo geral');
});

test('complemento descarta categoria/idioma divergentes e preserva os cards da semente',async()=>{
  const {manager} = fixture(async url=>url.searchParams.has('category_id') ?
    directory([channel(2,'en'),channel(3,'pt',17),channel(4,'pt')]) :
    directory([channel(1,'pt')]),'pt');
  const row = await manager.nextCategory();
  assert.deepEqual(row.items.map(item=>item.slug),['channel-4','channel-1']);
  assert.equal(manager.metadata('channel-2'),null);
  assert.equal(manager.metadata('channel-3'),null);
});

test('falhas independentes preservam o último sucesso e respeitam janelas de cache',async()=>{
  const {manager,time,calls} = fixture(async url=>{
    if (url.pathname.endsWith('browse')) {
      if (calls.filter(call=>call.url.pathname.endsWith('browse')).length === 2) throw failure('http_500');
      return {data:{events:calls.length < 6 ? [event] : []}};
    }
    if (url.pathname === '/') {
      if (calls.filter(call=>call.url.pathname === '/').length === 2) throw failure('http_500');
      return [{title:'Promoção',image:'fixture'}];
    }
    return directory([channel(1)]);
  });
  await Promise.all([manager.events(),manager.highlights(),manager.ensureLive()]);
  time(299999);
  await Promise.all([manager.events(),manager.highlights()]);
  assert.equal(calls.length,3);
  time(300000);
  await assert.rejects(manager.events(),{code:'http_500'});
  assert.equal(manager.snapshot('calendar').items[0].title,'Evento');
  assert.equal(manager.snapshot('calendar').stale,true);
  assert.equal(manager.snapshot('highlights').error,null);
  await assert.rejects(manager.events(),{code:'http_500'});
  assert.equal(calls.length,4);
  time(900000);
  await assert.rejects(manager.highlights(),{code:'http_500'});
  assert.equal(manager.snapshot('highlights').items[0].title,'Promoção');
  await assert.rejects(manager.highlights(),{code:'http_500'});
  assert.equal(calls.length,5);
  await manager.events();
  assert.equal(manager.snapshot('calendar').items.length,0);
  assert.equal(manager.snapshot('calendar').error,null);
  assert.equal(manager.snapshot('live').items.length,1);
});

test('429 suspende a família e 403 filtrado não fecha o diretório geral',async()=>{
  let attempts = 0;
  const {manager,time,calls} = fixture(async url=>{
    if (url.searchParams.has('language')) {
      attempts++;
      throw attempts === 1 ? failure('http_429','2') : failure('http_403');
    }
    return url.pathname.endsWith('browse') ? {data:{events:[]}} : directory([channel(1)]);
  },'pt');
  await assert.rejects(manager.nextCategory(),{code:'http_429'});
  await assert.rejects(manager.ensureLive(),{code:'http_429'});
  await manager.events();
  assert.equal(calls.length,2);
  time(2000);
  await assert.rejects(manager.nextCategory(),{code:'http_403'});
  await manager.ensureLive();
  await assert.rejects(manager.nextCategory(),{code:'http_403'});
  assert.equal(calls.length,4);
});

test('limita cadeias, filas de categorias, caches e contagens de ativos',async()=>{
  let sequence = 0;
  const {manager,api} = fixture(async url=>{
    const count = Number(url.searchParams.get('limit'));
    const category = Number(url.searchParams.get('category_id'));
    return directory(Array.from({length:count},(_,i)=>channel(++sequence,'pt',category || i+1)),String(sequence));
  },'pt');
  await manager.ensureLive(200);
  for (let i = 0; i < 8; i++) await manager.nextCategory();
  assert.equal(await manager.nextCategory(),null);
  assert.deepEqual(manager.stats(),{
    pages:6,channels:128,active:0,highlights:0,events:0,live:72,categories:8,categoryCards:32,queuedCategoryCards:0,categoryPages:0,eventStreamPages:0
  });
  assert.equal(manager.snapshot('live').pages,3);
  assert.equal(manager.snapshot('live').done,true);
  for (let i = 0; i < 10; i++) await api.page({cursor:'independent-'+i});
  assert.equal(manager.stats().channels,144);
  assert.equal(manager.stats().pages,6);
  assert.equal(manager.stats().live,72);
});

test('telemetria distingue HTTP, hits, misses, deduplicação, falhas e cancelamento',async()=>{
  const delayed = deferred();
  const {manager,api,time} = fixture(async (url,{onStatus})=>{
    if (url.pathname.endsWith('browse')) {
      onStatus(503);
      throw failure('http_503');
    }
    if (url.searchParams.has('language')) return delayed.promise;
    onStatus(200);
    return directory([channel(1)]);
  },'pt');
  const same = api.page();
  assert.equal(same,api.page());
  await same;
  await api.page();
  const current = manager.ensureLive();
  assert.equal(current,manager.ensureLive());
  await current;
  await assert.rejects(manager.events(),{code:'http_503'});
  await assert.rejects(manager.events(),{code:'http_503'});
  const obsolete = manager.nextCategory();
  await flush();
  assert.equal(manager.diagnostics().resources.categories.active,1);
  manager.setPreferences({language:'en'});
  delayed.resolve(directory([channel(2)]));
  await assert.rejects(obsolete,{code:'cancelled'});
  assert.equal(manager.metadata('channel-1').slug,'channel-1');
  time(61000);
  assert.equal(manager.metadata('channel-1'),null);
  const sample = manager.diagnostics();
  assert.equal(sample.resources.live.deduplicated,1);
  assert.equal(sample.resources.live.sharedOperations,1);
  assert.equal(sample.resources.live.httpStarted,1);
  assert.equal(sample.resources.live.httpResponses,1);
  assert.equal(sample.resources.live.cacheHits,2);
  assert.equal(sample.resources.live.cacheMisses,1);
  assert.equal(sample.resources.live.ageMs,61000);
  assert.equal(sample.resources.live.status,'stale');
  assert.equal(sample.resources.categories.active,0);
  assert.equal(sample.resources.categories.cancelled,1);
  assert.equal(sample.resources.categories.cancelledOperations,1);
  assert.equal(sample.resources.categories.invalidations,1);
  assert.equal(sample.resources.calendar.failures,1);
  assert.equal(sample.resources.calendar.httpNonOk,1);
  assert.equal(sample.resources.calendar.cachedFailures,1);
  assert.equal(sample.resources.calendar.operationFailures,2);
  assert.deepEqual(sample.cache.metadata,{hits:1,misses:1,expired:1,evictions:0});
});

test('reutilização do snapshot válido conserva a revisão e dispensa consulta ao adaptador',async()=>{
  const {manager,time} = fixture(async url=>url.pathname.endsWith('browse') ?
    {data:{events:[event]}} : directory([channel(1)]));
  await Promise.all([manager.events(),manager.ensureLive()]);
  const before = manager.diagnostics();
  manager.cancel();
  time(1000);
  await Promise.all([manager.events(),manager.ensureLive()]);
  const after = manager.diagnostics();
  assert.equal(after.resources.live.revision,before.resources.live.revision);
  assert.equal(after.resources.calendar.revision,before.resources.calendar.revision);
  assert.equal(after.resources.calendar.ageMs,1000);
  assert.equal(after.resources.calendar.cacheHits,before.resources.calendar.cacheHits);
  assert.equal(after.resources.calendar.httpStarted,1);
});

test('a seção preserva a tag exata e ordena audiência absoluta entre páginas',async()=>{
  const {manager,calls} = fixture(async url=>{
    const row = (id,lang,viewers)=>({...channel(id,lang),viewer_count:viewers});
    return url.searchParams.has('after') ? directory([row(4,'en-IN',2100),row(5,'en-IN',0)]) :
      directory([row(1,'en-IN',20),row(2,'en',9000),row(3,'en-IN',1000)],'next');
  });
  assert.equal(manager.setHomeLocale('EN-in'),true);
  const first = await manager.ensureLive(2);
  assert.deepEqual(first.items.map(item=>item.viewers),[1000,20]);
  const next = await manager.ensureLive(4);
  assert.deepEqual(next.items.map(item=>item.viewers),[2100,1000,20,0]);
  assert.deepEqual(calls.map(({url})=>[url.searchParams.getAll('language'),url.searchParams.get('sort'),url.searchParams.get('after')]),
    [[['en-IN'],'viewer_count_desc',null],[['en-IN'],'viewer_count_desc','next']]);
  assert.equal(manager.metadata('channel-2'),null);
});

test('troca de seção cancela consulta obsoleta, reutiliza páginas por idioma e mantém o vazio filtrado',async()=>{
  const delayed = deferred();
  const {manager,calls} = fixture(async url=>{
    const selection = url.searchParams.get('language');
    if (selection === 'ja') return delayed.promise;
    return directory(selection === 'en-IN' ? [] : [channel(1,selection)]);
  });
  manager.setHomeLocale('pt-BR');
  await manager.ensureLive();
  assert.equal(manager.setHomeLocale('pt-PT'),false);
  manager.setHomeLocale('ja-JP');
  const obsolete = manager.ensureLive();
  await flush();
  manager.setHomeLocale('en-IN');
  const empty = await manager.ensureLive();
  assert.equal(empty.selection.code,'en-IN');
  assert.equal(empty.done,true);
  assert.deepEqual(empty.items,[]);
  delayed.resolve(directory([channel(2,'ja')]));
  await assert.rejects(obsolete,{code:'cancelled'});
  manager.setHomeLocale('pt-PT');
  assert.equal((await manager.ensureLive()).items[0].language,'pt');
  assert.deepEqual(calls.map(({url})=>url.searchParams.get('language')),['pt','ja','en-IN']);
});
