const {test} = require('node:test');
const assert = require('node:assert/strict');
const {create,normalize,merge,cardInfo} = require('../app/discovery-api');

const entry = (slug,id=slug) => ({id,channel:{id:2,slug,username:'Nome '+slug}});
const response = (items,cursor=null) => ({data:{livestreams:items,pagination:{next_cursor:cursor}}});
test('normaliza dados incompletos, variantes permitidas, contagem zero e horários',()=>{
  const item=normalize({...entry('Canal'),viewer_count:0,show_view_count:false,
    start_time:'2026-11-23 20:00:00',category:{id:15,name:'Conversas'},
    thumbnail:{src:'http://images.kick.com/large.webp',srcset:'https://images.kick.com/big.webp 1024w, https://images.kick.com/small.webp 320w, https://elsewhere.test/x 10w'}
  },null,1);
  assert.equal(item.slug,'canal');
  assert.equal(item.viewers,0);
  assert.equal(item.startedAt,'2026-11-23T20:00:00.000Z');
  assert.equal(item.categoryId,15);
  assert.deepEqual(item.thumbnail.variants.map(v=>v.width),[320,1024]);
  assert.equal(cardInfo(item).viewers,null);
  assert.equal(normalize(entry('https://kick.com/name')),null);
  assert.equal(normalize({...entry('x'),viewer_count:-2,show_view_count:'true'}).viewers,null);
  assert.equal(normalize(entry('x')).title,null);
  assert.equal(normalize(entry('x')).showViewerCount,null);
});

test('complementa a abertura por slug sem descartar campos do catálogo e sem misturar lives distintas',()=>{
  const catalogue=normalize({...entry('abc','uuid'),title:'Catálogo',viewer_count:50,
    show_view_count:false,category:{name:'Conversas'}},null,2);
  const playback=normalize({id:12,viewers:51,session_title:'Atual'},'abc',5);
  const result=merge(catalogue,playback);
  assert.equal(result.name,'Nome abc');
  assert.equal(result.category,'Conversas');
  assert.equal(result.title,'Atual');
  assert.equal(result.viewers,51);
  assert.equal(result.streamId,'uuid');
  assert.equal(cardInfo(result).viewers,null);
  assert.equal(merge(catalogue,normalize(entry('abc','new'),null,6)).title,null);
});

test('aceita alturas observadas somente na rota oficial de thumbnails da listagem',()=>{
  const route='https://web.kick.com/api/v1/channels/25/thumbnail.jpeg';
  const source=route+'?height=720';
  const small=route+'?height=360';
  const item=normalize({...entry('canal'),channel:{slug:'canal',profile_pic:source},thumbnail:{src:source,srcset:[
    small+' 640w', source+' 1280w', route+'?height=999 1440w',
    source+'&extra=x 1200w', source+'&height=480 900w', source+'#fragment 600w',
    'https://web.kick.com/api/v1/channels/25/other.jpeg?height=360 400w'
  ].join(', ')}});
  assert.equal(item.avatar,null);
  assert.equal(item.thumbnail.src,source);
  assert.deepEqual(item.thumbnail.variants,[{width:640,url:small},{width:1280,url:source}]);
});

test('dirige a lista ao filtro exato e preserva o cursor opaco',async()=>{
  const urls=[];
  const api=create({request:async url=>{
    urls.push(new URL(url));
    return response([{...entry('canal'),language:'en-IN'}],urls.length === 1 ? 'a+/=' : null);
  }});
  const first=await api.page({language:'en-in'});
  await api.page({language:'en-IN',cursor:first.cursor});
  assert.deepEqual(Object.fromEntries(urls[0].searchParams),
    {limit:'24',sort:'viewer_count_desc',display_language:'pt',language:'en-IN'});
  assert.equal(urls[1].searchParams.get('after'),'a+/=');
  assert.equal(urls[1].searchParams.has('cursor'),false);
  assert.equal(api.metadata('canal','en-IN').language,'en-IN');
  assert.equal(api.metadata('canal'),null);
});

test('erro de contrato, lista vazia e Retry-After não iniciam ciclos de tentativas',async()=>{
  let n=0, clock=0;
  const api=create({now:()=>clock,request:async()=>{
    n++;
    if(n===1)return response([{}]);
    if(n===2)throw Object.assign(new Error('limit'),{code:'http_429',retryAfter:'10'});
    return response([]);
  }});
  await assert.rejects(api.page(),{code:'invalid_contract'});
  await assert.rejects(api.page(),{code:'http_429'});
  clock=9999;
  await assert.rejects(api.page(),{code:'http_429'});
  assert.equal(n,2);
  clock=10000;
  const page=await api.page();
  assert.deepEqual(page.items,[]);
  assert.equal(page.cursor,null);
});

test('transporte comum classifica HTTP, JSON inválido, timeout e falha de rede',async t=>{
  const {request}=require('../app/kick-http');
  const target='https://web.kick.com/api/v1/livestreams';
  const controller=new AbortController();
  let status=400;
  let operation=(_url,options)=>{
    assert.equal(options.credentials,'omit');
    assert.equal(options.redirect,'error');
    return Promise.resolve(new Response('{}',{status,headers:{'Retry-After':'12'}}));
  };
  t.mock.method(globalThis,'fetch',(...args)=>operation(...args));
  const get=()=>request(target,{signal:controller.signal,timeout:30});
  for (const code of [400,401,403,404,429,503]) {
    status=code;
    await assert.rejects(get(),{code:'http_'+code,retryAfter:'12'});
  }
  operation=async()=>new Response('{');
  await assert.rejects(get(),{code:'invalid_json'});
  operation=async()=>{throw new TypeError('fetch failed');};
  await assert.rejects(get(),{code:'network_or_cors'});
  operation=(_url,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  await assert.rejects(get(),{code:'timeout'});
});

test('limite da página de promoções respeita Retry-After sem bloquear o diretório',async()=>{
  let clock=0;
  const requests=[];
  const api=create({now:()=>clock,request:async url=>{
    const {pathname}=new URL(url);
    requests.push(pathname);
    if(pathname==='/') throw Object.assign(new Error('limit'),{code:'http_429',retryAfter:'905'});
    return response([]);
  }});
  await assert.rejects(api.highlights(),{code:'http_429'});
  await api.page();
  assert.equal(requests.length,2);
  clock=900000;
  await assert.rejects(api.highlights(),{code:'http_429'});
  assert.equal(requests.length,2);
  clock=905000;
  await assert.rejects(api.highlights(),{code:'http_429'});
  assert.equal(requests.length,3);
});
