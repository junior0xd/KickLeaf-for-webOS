const {test,expect}=require('./helpers/test');
const listing='https://web.kick.com/api/v1/livestreams?';
const playback='https://test.playback.live-video.net/master.m3u8';
const headers={'Access-Control-Allow-Origin':'*'};
const items=(start,count)=>Array.from({length:count},(_,index)=>{
  const id=start+index;
  return {id:'stream-'+id,language:'pt',title:'Transmissão '+id+' '+('título longo '.repeat(30)),
    channel:{id,slug:'canal'+id,username:'Canal '+id,profile_pic:`https://images.kick.com/avatar-${id}.webp`},
    category:id===3 ? null : {id:15,name:'Conversas'},
    thumbnail:{src:`https://images.kick.com/thumb-${id}-1280.webp`,
      srcset:`https://images.kick.com/thumb-${id}-480.webp 480w, https://images.kick.com/thumb-${id}-1280.webp 1280w`},
    viewer_count:id===1 ? 1200 : id===2 ? 900 : 0,show_view_count:id!==2};
});
const directory=(livestreams,next_cursor)=>({data:{livestreams,pagination:{next_cursor}}});
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2FcAAAAASUVORK5CYII=','base64');
async function configure(page, {locale = 'pt-BR', hold = false} = {}) {
  await page.addInitScript(({locale,hold})=>{
    window.PalmServiceBridge = class {
      call(uri,parameters) {
        if (!uri.endsWith('/getSystemSettings')) return;
        const keys = JSON.parse(parameters).keys;
        const emit = settings=>queueMicrotask(()=>this.onservicecallback(JSON.stringify({
          returnValue:true,subscribed:true,settings
        })));
        if (keys.includes('localeInfo')) {
          window.sendLocale = value=>emit({localeInfo:{locales:{UI:value}}});
          if (!hold) window.sendLocale(locale);
        } else emit({country:'BRA',smartServiceCountryCode2:'BR'});
      }
      cancel() {}
    };
    HTMLMediaElement.prototype.load=function(){};
    HTMLMediaElement.prototype.pause=function(){};
    HTMLMediaElement.prototype.play=function(){queueMicrotask(()=>this.dispatchEvent(new Event('playing')));return Promise.resolve();};
  },{locale,hold});
  await page.route('https://web.kick.com/api/v1/events/browse?**',r=>r.fulfill({headers,json:{data:{events:[]}}}));
  await page.route('https://kick.com/',r=>r.fulfill({headers,contentType:'text/html',body:'<main></main>'}));
  await page.route('https://kick.com/api/v2/channels/**',r=>r.fulfill({headers,json:{data:{id:999,playback_url:playback,viewers:7}}}));
  await page.route('https://test.playback.live-video.net/**',r=>r.fulfill({headers,body:'#EXTM3U\n#EXTINF:5,\nchunk.ts\n'}));
  await page.route('https://images.kick.com/**',r=>r.fulfill({contentType:'image/png',body:pixel}));
}
async function press(page,key,count) {
  for(let i=0;i<count;i++) await page.keyboard.press(key);
}

async function enterHomeContent(page) {
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
}

test('loading reutiliza as imagens do card e libera a tela somente em playing', async ({page}) => {
  await configure(page);
  await page.addInitScript(() => localStorage.setItem('kickleaf.streamInfoEnabled', 'false'));
  const imageRequests = [];
  await page.route('https://images.kick.com/**', request => {
    imageRequests.push(new URL(request.request().url()).pathname);
    return request.fulfill({contentType:'image/png', body:pixel, headers:{'Cache-Control':'no-store'}});
  });
  await page.route(listing+'**', request => request.fulfill({headers,json:directory(items(1,1),null)}));
  let releaseDiscovery;
  await page.route('https://kick.com/api/v2/channels/**', async request => {
    await new Promise(resolve => { releaseDiscovery = resolve; });
    await request.fulfill({headers,json:{data:{id:999,playback_url:playback}}});
  });
  await page.goto('/');
  await page.evaluate(() => { HTMLMediaElement.prototype.play = () => new Promise(() => {}); });
  const card = page.locator('#browse-grid .browse-card').first();
  await expect(card.locator('.browse-thumbnail img')).toBeVisible();
  await expect(card.locator('.browse-avatar img')).toBeVisible();
  const thumbnail = await card.locator('.browse-thumbnail img').elementHandle();
  const avatar = await card.locator('.browse-avatar img').elementHandle();
  await card.click();

  const loading = page.locator('#stream-loading');
  await expect(loading.getByRole('heading', {name:'Canal 1'})).toBeVisible();
  await expect(loading.locator('.stream-loading-category')).toHaveText('Conversas');
  await expect(loading.locator('.stream-loading-backdrop')).toHaveCSS('filter','blur(48px)');
  await expect(loading.locator('.stream-loading-avatar')).toHaveCSS('width','112px');
  await expect(loading.locator('.stream-loading-progress span')).toHaveCSS('animation-iteration-count','infinite');
  expect(await loading.boundingBox()).toEqual({x:0,y:0,width:1920,height:1080});
  expect(await thumbnail.evaluate(img=>img.parentElement.className)).toBe('stream-loading-backdrop');
  expect(await avatar.evaluate(img=>img.parentElement.className)).toBe('stream-loading-avatar');
  await expect(page.locator('video')).toHaveCount(0);
  await expect.poll(()=>typeof releaseDiscovery).toBe('function');
  releaseDiscovery();
  const video = page.locator('video');
  await expect(video).toHaveAttribute('src',playback);
  await video.evaluate(el=>el.dispatchEvent(new Event('loadedmetadata')));
  await expect(loading).toBeVisible();
  await expect(page.locator('#notice')).toBeHidden();
  const duration = await video.evaluate(el=>{
    el.dispatchEvent(new Event('playing'));
    return getComputedStyle(document.querySelector('#stream-loading')).animationDuration;
  });
  expect(duration).toBe('0.2s');
  await expect(loading).toHaveCount(0);
  await expect(video).toHaveCount(1);
  expect(await thumbnail.evaluate(img=>img.parentNode.className)).toBe('browse-thumbnail');
  expect(await avatar.evaluate(img=>img.parentNode.className)).toBe('browse-avatar');
  expect(await thumbnail.getAttribute('src')).toBeNull();
  expect(await avatar.getAttribute('src')).toBeNull();
  expect(imageRequests.sort()).toEqual(['/avatar-1.webp','/thumb-1-480.webp']);
});

test('loading usa fundo escuro e inicial quando as imagens do catálogo falham', async ({page}) => {
  await configure(page);
  await page.route('https://images.kick.com/**', request=>request.abort());
  await page.route(listing+'**', request=>request.fulfill({headers,json:directory(items(3,1),null)}));
  await page.route('https://kick.com/api/v2/channels/**', ()=>{});
  await page.goto('/');
  const card = page.locator('#browse-grid .browse-card').first();
  await expect(card.locator('.browse-thumbnail img')).toHaveAttribute('src',/thumb-3-/);
  await card.click();
  const loading = page.locator('#stream-loading');
  await expect(loading.getByRole('heading',{name:'Canal 3'})).toBeVisible();
  await expect(loading.locator('.stream-loading-avatar')).toHaveText('C');
  await expect(loading.locator('.stream-loading-category')).toBeHidden();
  await expect(loading.locator('img')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(loading).toHaveCount(0);
  await expect(card).toBeFocused();
  await expect(page.locator('video')).toHaveCount(0);
});

test('cinco cards por grupo, tráfego sob demanda e restauração da live selecionada',async({page},testInfo)=>{
  await configure(page);
  const queries=[],images=[];
  page.on('request',r=>{
    if(r.url().startsWith('https://images.kick.com/')) images.push(new URL(r.url()).pathname);
  });
  await page.route(listing+'**',r=>{
    const url=new URL(r.request().url());
    queries.push(Object.fromEntries(url.searchParams));
    return r.fulfill({headers,json:url.searchParams.has('after')?
      directory([...items(24,1),...items(25,3)],null):directory(items(1,24),'segunda')});
  });
  await page.goto('/');
  const cards=page.locator('#browse-grid .browse-card');
  const firstSlug=slug=>expect(cards.first()).toHaveAttribute('data-slug',slug);
  await expect(cards).toHaveCount(5);
  await expect(page.locator('#discovery-pane')).toBeFocused();
  await expect(page.locator('#home-highlights')).toBeHidden();
  await expect(page.locator('#home-recent')).toBeHidden();
  await expect(page.locator('#browse-next')).toBeVisible();
  const bounds=await cards.evaluateAll(nodes=>nodes.map(node=>{
    const {x,right,y,width,height}=node.getBoundingClientRect();
    return {x,right,y,width,height};
  }));
  expect(bounds.every(card=>card.x>0 && card.right<1920 && card.y===bounds[0].y && card.height===bounds[0].height)).toBe(true);
  expect(Math.max(...bounds.map(card=>card.width))-Math.min(...bounds.map(card=>card.width))).toBeLessThan(1);
  const thumbnail=await cards.first().locator('.browse-thumbnail').boundingBox();
  expect(thumbnail.width/thumbnail.height).toBeCloseTo(16/9,2);
  await expect(cards.first().locator('.browse-live')).toHaveText('1,2 mil');
  await expect(cards.nth(1).locator('.browse-live')).toHaveText('Ao vivo');
  await expect(cards.nth(2).locator('.browse-live')).toHaveText('0');
  const title=cards.first().locator('.browse-title');
  await expect(title).toHaveAttribute('title',items(1,1)[0].title.trim());
  await expect(title).toHaveCSS('white-space','nowrap');
  await expect(title).toHaveCSS('text-overflow','ellipsis');
  expect(await title.evaluate(el=>el.scrollWidth>el.clientWidth)).toBe(true);
  await expect.poll(()=>images.length).toBe(10);
  expect(images.every(url=>/^\/(avatar-[1-5]|thumb-[1-5]-480)\.webp$/.test(url))).toBe(true);
  expect(queries).toHaveLength(1);
  expect(queries[0].limit).toBe('24');
  expect(queries[0].language).toBe('pt');
  await expect(page.locator('#browse-title')).toHaveText('Transmissões em Português');

  await enterHomeContent(page);
  await expect(cards.first()).toBeFocused();
  for(const first of [6,11,16]) {
    await press(page,'ArrowRight',5);
    await firstSlug('canal'+first);
    await expect(cards.first()).toBeFocused();
    await expect.poll(()=>images.length).toBe((first+4)*2);
    expect(queries).toHaveLength(1);
  }
  await press(page,'ArrowRight',4);
  await expect(cards.last()).toBeFocused();
  // Focusing card 20 still leaves the next network page untouched.
  expect(queries).toHaveLength(1);
  await page.keyboard.press('ArrowRight');
  await firstSlug('canal21');
  await expect(cards.last()).toHaveAttribute('data-slug','canal25');
  await expect(cards.first()).toBeFocused();
  expect(queries.map(query=>query.after)).toEqual([undefined,'segunda']);
  expect(queries[1].limit).toBe('24');
  expect(queries[1].language).toBe('pt');
  await expect.poll(()=>images.length).toBe(50);
  await press(page,'ArrowRight',5);
  await firstSlug('canal26');
  await expect(cards).toHaveCount(2);
  await expect(page.locator('#browse-pagination span')).toHaveCount(6);
  await expect(page.locator('#browse-pagination span').nth(5)).toHaveClass('is-current');
  await expect(page.locator('#browse-pagination')).toHaveText('');
  await expect(page.locator('#browse-next')).toBeHidden();
  await expect.poll(()=>images.length).toBe(54);
  await press(page,'ArrowRight',2);
  await expect(cards.last()).toBeFocused();
  await press(page,'ArrowLeft',2);
  await firstSlug('canal21');
  await expect(cards.last()).toBeFocused();
  await expect(page.locator(':focus')).toHaveCount(1);
  await expect.poll(()=>page.evaluate(()=>KickHomeDiagnostics.snapshot().images)).toBe(10);
  expect(images).toHaveLength(54);
  const beforeOpen=images.length;

  await page.keyboard.press('Enter');
  await expect(page.locator('video')).toHaveAttribute('src',playback);
  await expect(page.locator('[data-info=name]')).toHaveText('Canal 25');
  await expect(page.locator('[data-info=viewer-count]')).toHaveText('7');
  await expect(page.locator('#browse-grid img[src]')).toHaveCount(0);
  await page.evaluate(()=>{const now=Date.now(); Date.now=()=>now+61_000;});
  await page.keyboard.press('Escape');
  await expect(cards.last()).toBeFocused();
  await expect(cards.last()).toHaveAttribute('data-slug','canal25');
  await expect(page.locator('#browse-pagination span').nth(4)).toHaveClass('is-current');
  await expect(page.locator('#recent-grid button')).toHaveAttribute('data-slug','canal25');
  expect(queries).toHaveLength(2);
  await expect.poll(()=>page.evaluate(()=>KickHomeDiagnostics.snapshot().images)).toBe(10);
  expect(images).toHaveLength(beforeOpen);
  await testInfo.attach('contagem-de-requisicoes.json',{contentType:'application/json',
    body:JSON.stringify({listagem:queries.length,imagensAteRetornoHorizontal:beforeOpen,imagensIncluindoVoltaDoPlayer:images.length})});
  console.log(`OLED: ${queries.length} listagens, ${beforeOpen} imagens durante a navegação horizontal e ${images.length} incluindo a volta do player.`);
});

test('mantém o grupo visível durante falha, compartilha avanço pendente e tenta novamente',async({page})=>{
  await configure(page);
  const cursors=[];
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  await page.route(listing+'**',async r=>{
    const cursor=new URL(r.request().url()).searchParams.get('after');
    cursors.push(cursor);
    if(cursors.length===2) {
      await pending;
      return r.fulfill({headers,status:503});
    }
    return r.fulfill({headers,json:cursor ? directory(items(25,3),null) : directory(items(1,24),'segunda')});
  });
  await page.goto('/');
  const cards=page.locator('#browse-grid .browse-card');
  await expect(cards).toHaveCount(5);
  await enterHomeContent(page);
  await press(page,'ArrowRight',20);
  await expect(page.locator('#browse-status')).toHaveText('Carregando mais transmissões…');
  expect(cursors).toEqual([null,'segunda']);
  release();
  await expect(page.locator('#browse-retry')).toBeVisible();
  await expect(cards.first()).toHaveAttribute('data-slug','canal16');
  await expect(cards.last()).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#browse-retry')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(cards.first()).toBeFocused();
  await expect(cards.last()).toHaveAttribute('data-slug','canal25');
  await expect(page.locator('#browse-retry')).toBeHidden();
  expect(cursors).toEqual([null,'segunda','segunda']);
});

test('rede indisponível preserva slug e permite nova tentativa explícita',async({page})=>{
  await configure(page);
  let count=0;
  await page.route(listing+'**',r=>r.fulfill({headers,status:count++===0?503:200,json:directory([],null)}));
  await page.goto('/');
  await expect(page.locator('#browse-retry')).toBeVisible();
  await page.locator('#browse-retry').click();
  await expect(page.locator('#browse-status')).toHaveText('Nenhuma transmissão em Português encontrada.');
  await page.locator('#channel').fill('manual');
  await page.keyboard.press('Enter');
  await expect(page.locator('video')).toHaveCount(1);
  expect(count).toBe(2);
});

test('entrada por slug cancela a listagem pendente e restaura a descoberta',async({page})=>{
  await configure(page);
  let release;
  let calls=0;
  const wait=new Promise(done=>{release=done;});
  await page.route(listing+'**',async r=>{
    if(++calls===1) await wait;
    await r.fulfill({headers,json:directory(items(1,24),null)}).catch(()=>{});
  });
  await page.goto('/');
  await expect(page.locator('#browse-status')).toContainText('Carregando');
  await page.locator('#channel').fill('manual');
  await page.keyboard.press('Enter');
  await expect(page.locator('video')).toHaveCount(1);
  release();
  await expect(page.locator('#browse-grid .browse-card')).toHaveCount(0);
  expect(await page.evaluate(()=>KickHomeDiagnostics.snapshot().busy)).toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.locator('#watch')).toBeFocused();
  await expect(page.locator('#recent-grid button')).toHaveAttribute('data-slug','manual');
  await expect(page.locator('#browse-grid .browse-card')).toHaveCount(5);
});

test('OK abre card e a negativa de audiência permanece durante atualização do chat',async({page})=>{
  await configure(page);
  await page.route(listing+'**',r=>r.fulfill({headers,json:directory(items(1,3),null)}));
  await page.goto('/');
  const cards=page.locator('#browse-grid .browse-card');
  await expect(cards).toHaveCount(3);
  await enterHomeContent(page);
  await page.keyboard.press('ArrowRight');
  await page.dispatchEvent('.browse-card:focus','keydown',{key:'Enter',keyCode:13});
  await expect(page.locator('video')).toHaveCount(1);
  await expect(page.locator('[data-info=name]')).toHaveText('Canal 2');
  await expect(page.locator('[data-info=viewers]')).toBeHidden();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('kicktv-stream-info',{detail:{channel:'canal2',info:{viewers:9}}})));
  await expect(page.locator('[data-info=viewers]')).toBeHidden();
});

test('em 3840 × 2160 os cinco cards cabem e o formulário respeita o teclado da TV',async({page})=>{
  await page.setViewportSize({width:3840,height:2160});
  await configure(page);
  await page.route(listing+'**',r=>r.fulfill({headers,json:directory(items(1,10),null)}));
  await page.goto('/');
  const cards=page.locator('#browse-grid .browse-card');
  await expect(cards).toHaveCount(5);
  for(const card of await cards.all()) await expect(card).toBeInViewport({ratio:1});
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#channel')).toBeFocused();
  await page.evaluate(()=>document.dispatchEvent(new CustomEvent('keyboardStateChange',{detail:{visibility:true}})));
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#channel')).toBeFocused();
  await page.evaluate(()=>document.dispatchEvent(new CustomEvent('keyboardStateChange',{detail:{visibility:false}})));
  await page.keyboard.press('ArrowDown');
  await expect(cards.first()).toBeFocused();
});

test('a listagem abre por padrão e Ao Vivo confirma uma consulta global',async({page})=>{
  await configure(page);
  const calls=[];
  await page.route(listing+'**',r=>{
    calls.push(new URL(r.request().url()).searchParams.get('language'));
    return r.fulfill({headers,json:directory(items(1,5),null)});
  });
  await page.goto('/');
  await expect(page.locator('#browse-grid .browse-card')).toHaveCount(5);
  await expect(page.locator('#discovery-pane')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
  expect(calls).toEqual(['pt']);
  await page.keyboard.press('Enter');
  await expect(page.locator('.explore-grid .browse-card').first()).toBeFocused();
  expect(calls).toEqual(['pt',null]);
});

test('retornar de uma reprodução e aguardar atualização não consulta perfis de histórico',async({page})=>{
  await page.clock.install();
  await configure(page);
  const profiles=[];
  await page.route('https://kick.com/api/v2/channels/**',route=>{
    const endpoint=new URL(route.request().url()).pathname;
    if (endpoint.endsWith('/livestream')) return route.fulfill({headers,json:{data:{playback_url:playback}}});
    profiles.push(endpoint);
    return route.fulfill({headers,status:404});
  });
  await page.route(listing+'**',route=>route.fulfill({headers,json:directory(items(1,5))}));
  await page.goto('/');
  await page.locator('#channel').fill('manual');
  await page.keyboard.press('Enter');
  await expect(page.locator('video')).toHaveAttribute('src',playback);
  await page.keyboard.press('Escape');
  await expect(page.locator('#watch')).toBeFocused();
  await page.clock.fastForward(120_000);
  await page.locator('#navigation-menu [aria-current="page"]').click();
  await page.keyboard.press('Enter');
  await expect(page.locator('#browse-grid button')).toHaveCount(5);
  await expect(page.locator('#recent-grid button')).toHaveAttribute('data-slug','manual');
  expect(profiles).toEqual([]);
});

const promoHTML=(title,file='promo')=>`<div style="background-image:url('https://cms.kick.com/api/event-banner-media/file/${file}.png?prefix=media%2Fevent-banner')"><p aria-label="Announcement">${title}</p></div>`;
const eventItem=(id,fields={})=>({id,phase:'live',is_draft:false,title:'Evento '+id,
  assets:{promo_banner:`https://content.kick.com/public/events/promo/banners/01a1e6f0-de90-7eb2-838c-${String(id).padStart(12,'0')}.png`},...fields});

test('promos do CMS giram em faixa baixa e ignoram banners editoriais da inicial',async({page})=>{
  await page.clock.install();
  await configure(page);
  const promoA=promoHTML('Campanha A','a'), promoB=promoHTML('Campanha B','b');
  await page.route('https://kick.com/',r=>r.fulfill({headers,contentType:'text/html',body:`<main>${promoA}${promoA}${promoB}
    <section><img src="https://content.kick.com/public/events/banners/01a1e6f0-de90-7eb2-838c-50ac88505f31.png" alt="Evento editorial"><h2>Evento editorial</h2></section>
    <script>window.upstreamScriptExecuted=true</script></main>`}));
  await page.route('https://cms.kick.com/**',r=>r.fulfill({contentType:'image/png',body:pixel}));
  await page.route(listing+'**',r=>r.fulfill({headers,json:directory(items(1,5),null)}));
  await page.goto('/');
  const carousel=page.locator('#highlights-carousel');
  await expect(carousel.locator('.promo-announcement')).toHaveText('Campanha A');
  await expect(carousel.locator('.home-pagination span')).toHaveCount(2);
  expect((await carousel.locator('#highlight-slide').boundingBox()).height).toBeLessThan(120);
  await expect(carousel.locator('button, a')).toHaveCount(0);
  expect(await page.evaluate(()=>window.upstreamScriptExecuted)).toBeUndefined();
  await enterHomeContent(page);
  await expect(carousel).toBeFocused();
  await page.clock.fastForward(10000);
  await expect(carousel.locator('.promo-announcement')).toHaveText('Campanha B');
  await expect(page.locator('#home-events')).toBeHidden();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#browse-grid button').first()).toBeFocused();
});

test('eventos mantêm ordem da API, dois cards por página e imagens sob demanda',async({page})=>{
  await configure(page);
  const urls=[];
  await page.route('https://kick.com/',r=>r.fulfill({headers,status:503}));
  await page.route('https://content.kick.com/**',r=>{
    const url = r.request().url();
    urls.push(url);
    const width = new URL(url).pathname.endsWith('000000000002.png') ? 320 : 640;
    return r.fulfill({contentType:'image/svg+xml',body:
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="240"><rect width="100%" height="100%" fill="#84a3ff"/></svg>`});
  });
  await page.route('https://web.kick.com/api/v1/events/browse?**',r=>r.fulfill({headers,json:{data:{events:[
    eventItem(6,{phase:'upcoming',start_time:'2026-11-01T00:00:00Z'}),
    eventItem(1,{view_count:0,description:'Descrição fornecida',category:{name:'IRL'}}),eventItem(2,{view_count:100}),
    eventItem(3),eventItem(4),eventItem(5),eventItem(7),eventItem('7'),eventItem(8)
  ]}}}));
  await page.route(listing+'**',r=>r.fulfill({headers,json:directory(items(1,5),null)}));
  await page.goto('/');
  const cards=page.locator('.event-card');
  await expect(page.locator('#home-highlights')).toBeHidden();
  await expect(cards.locator('h3')).toHaveText(['Evento 1','Evento 2']);
  await expect(cards.first()).toContainText('0 espectadores');
  await expect(cards.first()).toContainText('Descrição fornecida');
  await expect(cards.nth(1).locator('.event-description, .event-meta')).toHaveCount(0);
  await expect(page.locator('#events-pagination span')).toHaveCount(3);
  await expect.poll(()=>urls.length).toBe(2);
  expect(urls.every(url=>url.endsWith('?width=1600,format=webp,quality=75'))).toBe(true);
  await expect(cards.first().locator('img')).toHaveCSS('object-fit','contain');
  await expect(cards.first().locator('img')).toHaveCSS('object-position','100% 50%');
  await expect(cards.first().locator('canvas')).toHaveAttribute('width','256');
  const box=await cards.first().boundingBox();
  expect(box.height).toBeGreaterThan(260);
  expect(box.height).toBeLessThan(310);
  expect((await cards.nth(1).boundingBox()).height).toBe(box.height);
  for (const card of [cards.first(),cards.nth(1)]) {
    const image = card.locator('img');
    await expect(image).toBeVisible();
    await expect(image).toHaveCSS('mask-image',
      'linear-gradient(90deg, rgba(0, 0, 0, 0) 0px, rgb(0, 0, 0) 96px)');
    const {left,width,right,bottom,expectedWidth,expectedRight,expectedBottom} = await image.evaluate(el=>{
      const rect = el.getBoundingClientRect();
      const card = el.parentElement;
      const cardRect = card.getBoundingClientRect();
      const ratio = el.naturalWidth/el.naturalHeight;
      const expectedWidth = Math.min(card.clientWidth * .64,card.clientHeight * ratio);
      return {
        left:rect.left,width:rect.width,right:rect.right,bottom:rect.top + (rect.height + rect.width/ratio) / 2,
        expectedWidth,expectedRight:cardRect.right-card.clientLeft,
        expectedBottom:cardRect.top+card.clientTop+(card.clientHeight + expectedWidth/ratio) / 2
      };
    });
    expect(width).toBeCloseTo(expectedWidth,0);
    expect(left).toBeCloseTo(expectedRight-expectedWidth,0);
    expect(right).toBeCloseTo(expectedRight,0);
    expect(bottom).toBeCloseTo(expectedBottom,0);
  }
  await cards.first().evaluate(card=>card.style.setProperty('--event-image-feather','12px'));
  await expect(cards.first().locator('img')).toHaveCSS('mask-image',/rgb\(0, 0, 0\) 12px\)$/);
  const liveRow=await page.locator('#browse-grid').boundingBox();
  expect(1080-liveRow.y).toBeGreaterThan(120);
  await enterHomeContent(page);
  await expect(cards.first()).toBeFocused();
  await press(page,'ArrowRight',2);
  await expect(cards.locator('h3')).toHaveText(['Evento 3','Evento 4']);
  await press(page,'ArrowRight',2);
  await expect(cards.locator('h3')).toHaveText(['Evento 5','Evento 7']);
  await expect(page.locator('#events-pagination span').nth(2)).toHaveClass('is-current');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#browse-grid button').first()).toBeFocused();
});

test('categorias vêm da descoberta e carregam uma fileira de quatro por avanço vertical',async({page})=>{
  await configure(page);
  const queries=[];
  const group=(start,count,id,name)=>items(start,count).map(x=>({...x,language:'pt',category:{id,name}}));
  const a=group(10,4,935,'Categoria inédita A'), b=group(30,4,938,'Categoria inédita B'), c=group(50,1,940,'Categoria inédita C');
  await page.route(listing+'**',r=>{
    const url=new URL(r.request().url());
    const lang=url.searchParams.get('language'), category=url.searchParams.get('category_id');
    queries.push([lang,category,url.searchParams.get('limit')]);
    if(category==='940') return r.fulfill({status:503,headers});
    const entries=category==='938' ? [...b.slice(0,3),{...b[3],language:'en'}] :
      lang ? [...a,...b.slice(0,1),...c] : items(1,5);
    return r.fulfill({headers,json:directory(entries,null)});
  });
  await page.goto('/');
  const rows=page.locator('.home-category');
  const main=page.locator('#browse-grid button');
  await expect(main).toHaveCount(5);
  expect(queries).toEqual([['pt',null,'24']]);
  await enterHomeContent(page);
  await page.keyboard.press('ArrowDown');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Categoria inédita A');
  await expect(rows.first().locator('button')).toHaveCount(4);
  const firstGrid=rows.first().locator('.category-grid');
  await expect(firstGrid).toHaveCSS('display','grid');
  const fourWidths=await firstGrid.locator('button').evaluateAll(buttons=>buttons.map(button=>button.getBoundingClientRect().width));
  expect(Math.max(...fourWidths)-Math.min(...fourWidths)).toBeLessThan(1);
  await expect(rows.first().locator('button').first()).toBeFocused();
  expect(queries).toEqual([['pt',null,'24']]);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1).locator('button')).toHaveCount(3);
  await expect(rows.nth(1).locator('button').nth(1)).toBeFocused();
  expect(queries.at(-1)).toEqual(['pt','938','4']);
  await page.keyboard.press('ArrowDown');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(2).locator('button')).toHaveCount(1);
  expect((await rows.nth(2).locator('.category-grid button').boundingBox()).width).toBeCloseTo(fourWidths[0],1);
  await expect(page.locator('#category-more')).toBeHidden();
  expect(queries.at(-1)).toEqual(['pt','940','4']);
  await page.keyboard.press('Enter');
  await expect(page.locator('video')).toHaveAttribute('src',playback);
  await page.keyboard.press('Escape');
  await expect(rows.nth(2).locator('button')).toBeFocused();
  expect(queries).toHaveLength(3);
});

for (const {count,pages} of [{count:2,pages:[[1,2]]},{count:5,pages:[[1,2],[3,4],[5]]}]) {
  test(`eventos paginam sem repetir cards quando chegam ${count} itens`,async({page})=>{
    await configure(page);
    await page.route('https://content.kick.com/**',route=>route.fulfill({contentType:'image/png',body:pixel}));
    await page.route('https://web.kick.com/api/v1/events/browse?**',route=>route.fulfill({
      headers,json:{data:{events:Array.from({length:count},(_,i)=>eventItem(i+1))}}
    }));
    await page.goto('/');
    const cards=page.locator('#events-row .event-card');
    const pagination=page.locator('#events-pagination');
    await expect(cards).toHaveCount(2);
    await enterHomeContent(page);
    for (const [index,ids] of pages.entries()) {
      await expect(cards.locator('h3')).toHaveText(ids.map(id=>'Evento '+id));
      await expect(cards.first()).toBeFocused();
      await expect(pagination).toHaveAttribute('aria-label',`Página ${index+1} de ${pages.length}`);
      if (index+1 < pages.length) await press(page,'ArrowRight',2);
    }
    if (pages.length === 1) await expect(pagination).toBeHidden();
    else {
      await page.keyboard.press('ArrowLeft');
      await expect(cards.locator('h3')).toHaveText(['Evento 3','Evento 4']);
      await expect(cards.last()).toBeFocused();
    }
  });
}

test('a inicial aguarda Luna, preserva en-IN vazio e usa Inglês quando o locale é incompatível',async({page})=>{
  await configure(page,{hold:true});
  const queries=[];
  await page.route(listing+'**',route=>{
    const url=new URL(route.request().url());
    const language=url.searchParams.getAll('language');
    queries.push(language);
    return route.fulfill({headers,json:directory(language[0] === 'en' ?
      items(1,5).map(item=>({...item,language:'en'})) : [])});
  });
  await page.goto('/');
  expect(queries).toEqual([]);
  await page.evaluate(()=>window.sendLocale('en-IN'));
  await expect(page.locator('#browse-title')).toHaveText('Transmissões em Inglês (Índia)');
  await expect(page.locator('#browse-status')).toHaveText('Nenhuma transmissão em Inglês (Índia) encontrada.');
  await page.evaluate(()=>window.sendLocale('vi-VN'));
  await expect(page.locator('#browse-title')).toHaveText('Transmissões em Inglês');
  await expect(page.locator('#browse-grid .browse-card')).toHaveCount(5);
  expect(queries).toEqual([['en-IN'],['en']]);
});
