'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {create:createAdapter} = require('../app/discovery-api.js');
const {create:createManager} = require('../app/discovery-manager.js');
const stream = (id,viewers,category = 15) => ({
  id,title:'Live',language:'en',viewer_count:viewers,category:{id:category},channel:{slug:'channel'+id}
});
const directory = (livestreams,next_cursor = null) => ({data:{livestreams,pagination:{next_cursor}}});

test('consultas diferentes, deduplicação, expiração e reinício por cursor inválido',async ()=>{
  let tick = 0, rejectCursor = false;
  const calls = [];
  const request = async value=>{
    calls.push(value);
    const params = new URL(value).searchParams;
    if (params.get('after')) {
      if (rejectCursor) throw Object.assign(new Error('expired'),{code:'http_400'});
      return directory([stream(1,30),stream(3,90)],'cursor');
    }
    if (params.has('category_id')) return directory([stream(1,30),stream(2,70,16)]);
    return directory([stream(1,30),stream(2,70,16)],'cursor');
  };
  const now = () => tick;
  const manager = createManager({api:createAdapter({request,now}),now});
  manager.setHomeLocale('en');
  const home = await manager.ensureLive();
  assert.equal(home.items.length,2);
  const global = {kind:'global'};
  const same = manager.loadExplore(global);
  assert.equal(manager.loadExplore(global),same);
  const initial = await same;
  assert.deepEqual(initial.items.map(item=>item.viewers),[70,30]);
  assert.equal((await manager.loadExplore(global)).items,initial.items);
  const category = {kind:'categoryStreams',id:'15'};
  assert.deepEqual((await manager.loadExplore(category)).items.map(item=>item.categoryId),[15]);
  assert.equal(calls.length,3);

  tick = 61000;
  assert.equal(manager.inspectExplore(global).stale,true);
  assert.notEqual((await manager.loadExplore(global)).items,initial.items);
  rejectCursor = true;
  await assert.rejects(manager.loadExplore(global,{more:true}),{code:'http_400'});
  assert.equal(manager.inspectExplore(global).items.length,2);
  rejectCursor = false;
  await manager.loadExplore(global,{more:true});
  const last = await manager.loadExplore(global,{more:true});
  assert.equal(last.issue,'pagination_stalled');
  assert.equal(last.done,true);
  assert.deepEqual(last.items.map(item=>item.viewers),[90,70,30]);
});

test('cache de eventos partilha a página inteira sem mudar a seleção do Início',async ()=>{
  const events = Array.from({length:8},(_,index)=>({
    id:index,title:'Evento '+index,slug:'evento-'+index,is_draft:false,phase:'live',
    assets:{promo_banner:'https://content.kick.com/public/events/promo/banners/01a1e6f1-4d0c-7b2b-aaed-326d6f1b2c1f.png'}
  }));
  let requests = 0;
  const request = async ()=>{ requests++; return {data:{events}}; };
  const manager = createManager({api:createAdapter({request})});
  const [home,catalog] = await Promise.all([manager.events(),manager.loadExplore({kind:'liveEvents'})]);
  assert.equal(requests,1);
  assert.equal(home.length,6);
  assert.equal(catalog.items.length,8);
  assert.equal(manager.snapshot('calendar').items,home);
});

test('limita a retenção a quatro detalhes e preserva a lista global',async ()=>{
  const adapter = createAdapter({request:async ()=>directory([])});
  const manager = createManager({api:adapter});
  await manager.loadExplore({kind:'global'});
  for (let i = 1; i <= 6; i++) await manager.loadExplore({kind:'categoryStreams',id:String(i)});
  const keys = Object.keys(manager.diagnostics().exploration);
  assert.deepEqual(keys,['global',...['3','4','5','6'].map(id=>'categoryStreams:'+id)]);
});
