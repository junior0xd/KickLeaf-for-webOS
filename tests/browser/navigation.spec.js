const {test,expect} = require('@playwright/test');

const headers = {'Access-Control-Allow-Origin':'*'};
const live = (id,language,viewers,category = 15) => ({
  id:'live-'+id,title:'Live '+id,channel:{id,slug:'canal'+id,username:'Canal '+id},
  language,viewer_count:viewers,show_view_count:true,category:{id:category,name:'Conversas'},
  thumbnail:'https://files.kick.com/thumb-'+id+'.webp'
});
const list = (count,start,language,category) => Array.from({length:count},(_,i)=>live(start+i,language,1000-start-i,category));
const event = (slug,phase) => ({
  id:slug,slug,phase,is_draft:false,title:'Evento '+slug,description:'Descrição do evento',
  category:{name:'Conversas'},num_livestreams:phase === 'live' ? 2 : 0,view_count:42,
  start_time:'2026-11-29T12:00:00Z',end_time:'2026-11-29T13:00:00Z',
  assets:{promo_banner:'https://content.kick.com/public/events/promo/banners/01a1e6f1-4d0c-7b2b-aaed-326d6f1b2c1f.png'}
});

const press = async (page,...keys) => { for (const key of keys) await page.keyboard.press(key); };
const menu = page => page.locator('#navigation-layer');
const item = (page,name) => page.locator('#navigation-menu').getByRole('button',{name,exact:true});
const activePage = (page,key) => page.locator(`#navigation-menu [data-page="${key}"]`);
const railCurrent = page => page.locator('#navigation-menu [aria-current="page"]');
const left = page => press(page,'ArrowLeft');
const inMenu = async (page,name) => {
  await expect(menu(page)).toHaveClass('is-open');
  await expect(page.getByRole('dialog',{name:'Menu principal'})).toBeVisible();
  await expect(menu(page).locator('button span:visible')).toHaveCount(4);
  await expect(item(page,name)).toBeFocused();
};
const closed = async page => {
  await expect(menu(page)).not.toHaveClass('is-open');
  await expect(page.getByRole('dialog',{name:'Menu principal'})).toHaveCount(0);
  await expect(page.locator('#discovery-pane')).toHaveJSProperty('inert',false);
  const rail = page.getByRole('navigation',{name:'Páginas'});
  await expect(rail.getByRole('button')).toHaveCount(4);
  await expect(rail.locator('button span:visible')).toHaveCount(0);
  await expect(railCurrent(page)).toHaveCSS('color','rgb(83, 252, 24)');
  await expect(rail.locator('button:not([tabindex="-1"])')).toHaveCount(1);
};
const chooseFromHome = (page,levels) => press(page,'ArrowLeft',...Array(levels).fill('ArrowDown'),'Enter');
const explore = page => page.locator('.explore-page');
const cards = page => explore(page).locator('.explore-grid > *');
const scroll = page => page.locator('#home').evaluate(el=>el.scrollTop);
const section = async (page,title) => expect(explore(page).getByRole('heading',{name:title,exact:true,level:1})).toBeVisible();

async function fixture(page,{locale = 'en-IN',categoryStatus = 200,holdPage,holdInitialGlobal,upcoming = true} = {}) {
  const calls = [];
  await page.addInitScript(locale=>{
    window.chatCalls = [];
    window.PalmServiceBridge = class {
      call(uri,params) {
        const {keys,requestId,channel} = JSON.parse(params);
        const emit = values=>queueMicrotask(()=>this.onservicecallback(JSON.stringify({returnValue:true,...values})));
        if (keys) {
          const settings = keys.includes('localeInfo') ? {localeInfo:{locales:{UI:locale}}} : {country:'BRA'};
          emit({subscribed:true,settings});
          return;
        }
        const method = uri.split('/').pop();
        window.chatCalls.push(method);
        const identity = {instance:'experimental',run_id:'test',session_id:requestId};
        if (method === 'events') emit({subscribed:true});
        else if (method === 'start') emit({snapshot:{status:'reading',channel,delivery:{identity}}});
        else if (method === 'attach') emit({identity,ticket:'test-ticket'});
        else if (method === 'stop') emit({});

      }
      cancel() {}
    };
    HTMLMediaElement.prototype.load = function () {};
    HTMLMediaElement.prototype.pause = function () {};
    HTMLMediaElement.prototype.play = function () {
      queueMicrotask(()=>this.dispatchEvent(new Event('playing')));
      return Promise.resolve();
    };
  },locale);
  await page.route('https://kick.com/',r=>r.fulfill({headers,contentType:'text/html',body:
    `<main><section style="background-image:url('https://cms.kick.com/api/event-banner-media/file/promo.png?prefix=media%2Fevent-banner')"><div aria-label="Announcement">Promoção</div></section></main>`}));
  await page.route('https://web.kick.com/api/v1/livestreams?**',async r=>{
    const p = new URL(r.request().url()).searchParams;
    const language = p.get('language');
    const category = p.get('category_id');
    const after = p.get('after');
    calls.push([language ? 'home' : category ? 'category' : 'global',after,language ?? category]);
    if (after && holdPage) await holdPage;
    if (!language && !category && !after && holdInitialGlobal) await holdInitialGlobal;
    const items = language ? list(5,1,language) :
      category ? [...list(5,40,'es',+category),live(48,'pt',30,+category+1)] :
      after ? [live(24,'en',990),live(25,'es',5)] :
      [live(1,'es',8),live(2,'pt',50),live(3,'en',100),...list(21,4,'en')];
    return r.fulfill({headers,json:{data:{livestreams:items,pagination:{next_cursor:language || category || after ? null : 'next-page'}}}});
  });
  await page.route('https://kick.com/api/v1/subcategories?**',r=>{
    const id = Number(new URL(r.request().url()).searchParams.get('page'));
    calls.push(['catalog',id]);
    const row = i => ({id:i,name:'Categoria '+i,viewers:i*11,banner:{url:'https://files.kick.com/category-'+i+'.webp'}});
    return r.fulfill({status:categoryStatus,headers,json:{current_page:id,last_page:2,next_page_url:id === 1 ?
      'https://internal.example/api/v1/subcategories?page=2' : null,
    data:id === 1 ? Array.from({length:24},(_,i)=>row(i+15)) : [row(39)]}});
  });
  await page.route('https://web.kick.com/api/v1/events/browse?**',r=>{
    const p = new URL(r.request().url()).searchParams, status = p.get('status'), cursor = p.get('cursor');
    calls.push([status,cursor]);
    const items = status === 'upcoming' ? (upcoming ? [event('futuro','pre')] : []) :
      cursor ? [event('segundo','live')] : [event('atual','live'),{...event('sem-destino','live'),slug:null}];
    return r.fulfill({headers,json:{data:{events:items,next_cursor:status === 'live' && !cursor ? 'more-events' : null}}});
  });
  await page.route('https://web.kick.com/api/v1/events/*/streams?**',r=>{
    calls.push(['event-streams',new URL(r.request().url()).pathname]);
    return r.fulfill({headers,json:{data:{streams:[{
      channel:{id:121,slug:'canal121'},user:{username:'Participante'},
      livestream:{id:'live-121',view_count:3,show_view_count:true,title:'Live do evento'}
    },{channel:{slug:'offline'},livestream:null}]}}});
  });
  await page.route('https://kick.com/api/v2/channels/**',r=>{
    calls.push(['play',new URL(r.request().url()).pathname.split('/')[4]]);
    return r.fulfill({headers,json:{data:{id:999,playback_url:'https://test.playback.live-video.net/master.m3u8',viewers:7}}});
  });
  await page.route('https://test.playback.live-video.net/**',r=>r.fulfill({headers,body:'#EXTM3U\n#EXTINF:5,\nchunk.ts\n'}));
  const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2FcAAAAASUVORK5CYII=','base64');
  for (const host of ['files','content','cms']) await page.route('https://'+host+'.kick.com/**',r=>r.fulfill({contentType:'image/png',body:pixel}));
  await page.route('https://files.kick.com/category-*.webp',r=>{
    const square = r.request().url().endsWith('category-16.webp');
    return r.fulfill({contentType:'image/svg+xml',body:
      `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="${square ? 300 : 400}"><rect width="100%" height="100%" fill="#7255aa"/></svg>`});
  });
  await page.goto('/native-hls.html');
  await expect(page.locator('#browse-grid .browse-card')).toHaveCount(5);
  await expect(page.locator('#discovery-pane')).toBeFocused();
  return calls;
}

test('Início conserva en-IN e abrir o menu com o controle preserva a grade e as consultas',async ({page})=>{
  const calls = await fixture(page);
  await expect(page.locator('#browse-title')).toHaveText('Transmissões em Inglês (Índia)');
  await expect(page.locator('#highlight-slide')).toHaveText('Promoção');
  await expect(page.locator('#events-row .event-card')).toHaveCount(2);
  expect(calls.filter(call=>call[0] === 'home')).toEqual([['home',null,'en-IN']]);
  expect(calls.some(call=>['catalog','global','upcoming'].includes(call[0]))).toBe(false);
  await closed(page);
  const logo = page.locator('#home-page .home-header #home-brand');
  await expect(logo).toBeVisible();
  const brand = await logo.boundingBox();
  const form = await page.locator('#native-form').boundingBox();
  expect(brand.x+brand.width).toBeLessThan(form.x);
  expect(brand.y).toBeLessThan(100);
  await expect(menu(page).locator('#home-brand')).toHaveCount(0);
  const keyboard = visible => page.evaluate(visibility=>
    document.dispatchEvent(new CustomEvent('keyboardStateChange',{detail:{visibility}})),visible);
  await keyboard(true);
  await left(page);
  await closed(page);
  await keyboard(false);
  const homeCards = page.locator('#browse-grid .browse-card');
  const firstCard = await homeCards.first().boundingBox();
  const rail = await railCurrent(page).boundingBox();
  expect(rail.x + rail.width).toBeLessThan(firstCard.x);
  expect(brand.x).toBeLessThan(firstCard.x);
  await homeCards.first().focus();
  await press(page,'ArrowRight');
  await expect(homeCards.nth(1)).toBeFocused();
  await closed(page);
  await left(page);
  await expect(homeCards.first()).toBeFocused();
  const homeCard = await homeCards.first().elementHandle();
  const before = await scroll(page);
  await left(page);
  await inMenu(page,'Início');
  await press(page,'ArrowDown','ArrowDown','ArrowUp');
  await inMenu(page,'Ao Vivo');
  await expect(activePage(page,'home')).toHaveAttribute('aria-current','page');
  await expect(item(page,'Início')).toHaveCSS('color','rgb(83, 252, 24)');
  await expect(item(page,'Ao Vivo')).toHaveCSS('border-top-color','rgb(232, 238, 235)');
  await expect(page.locator('#discovery-pane')).toHaveJSProperty('inert',true);
  await homeCards.last().focus();
  await expect(item(page,'Ao Vivo')).toBeFocused();
  expect(calls.filter(call=>call[0] === 'global')).toHaveLength(0);
  await press(page,'ArrowRight');
  await closed(page);
  await expect(homeCards.first()).toBeFocused();
  expect(await homeCard.evaluate(el=>el === document.activeElement)).toBe(true);
  expect(await scroll(page)).toBe(before);
  await chooseFromHome(page,1);
  await section(page,'Transmissões ao vivo');
  await closed(page);
  await expect(activePage(page,'live')).toHaveAttribute('aria-current','page');
  await expect(cards(page)).toHaveCount(24);
  await expect(cards(page).first()).toBeFocused();
  await expect(cards(page).first()).toHaveAttribute('data-slug','canal4');
  await expect(cards(page).last()).toHaveAttribute('data-slug','canal1');
  expect(calls.filter(call=>call[0] === 'global')).toEqual([['global',null,null]]);
  await expect(page.locator('#home-page')).toHaveCount(0);

  await press(page,'ArrowDown','ArrowDown','ArrowDown','ArrowDown');
  const target = cards(page).nth(20);
  await expect(target).toBeFocused();
  const position = await scroll(page);
  expect(position).toBeGreaterThan(0);
  await press(page,'ArrowLeft','ArrowUp','Enter');
  await expect(homeCards.first()).toBeFocused();
  await chooseFromHome(page,1);
  await expect(cards(page)).toHaveCount(24);
  await expect(target).toBeFocused();
  expect(await scroll(page)).toBe(position);
  expect(calls.filter(call=>call[0] === 'global')).toHaveLength(1);
});

test('apontamento abre somente por clique e o menu não desloca nem reconstrói a grade',async ({page})=>{
  const calls = await fixture(page);
  await chooseFromHome(page,1);
  await expect(cards(page)).toHaveCount(24);
  await press(page,'ArrowDown','ArrowDown','ArrowDown','ArrowDown');
  const card = cards(page).nth(20);
  await expect(card).toBeFocused();
  await expect(card.locator('.browse-thumbnail img')).toBeVisible();
  const element = await card.elementHandle();
  const bounds = await card.boundingBox();
  const leftMargin = await scroll(page);
  const started = calls.length;
  await page.mouse.move(1,1045);
  await railCurrent(page).hover();
  await closed(page);
  await page.waitForLoadState('networkidle');
  const outgoing = [];
  page.on('request',request=>{
    if (request.url().startsWith('https://')) outgoing.push(request.resourceType());
  });
  const src = await card.locator('.browse-thumbnail img').getAttribute('src');
  await railCurrent(page).click();
  await inMenu(page,'Ao Vivo');
  expect(await card.boundingBox()).toEqual(bounds);
  await page.mouse.wheel(0,720);
  await expect.poll(()=>scroll(page)).toBe(leftMargin);
  await press(page,'ArrowDown','ArrowDown','Tab');
  await inMenu(page,'Início');
  await page.evaluate(()=>window.dispatchEvent(new KeyboardEvent('keydown',{keyCode:461,cancelable:true})));
  await closed(page);
  await expect(card).toBeFocused();
  expect(await element.evaluate(el=>el === document.activeElement)).toBe(true);
  expect(await scroll(page)).toBe(leftMargin);
  expect(calls).toHaveLength(started);
  await railCurrent(page).click();
  await item(page,'Ao Vivo').click();
  await closed(page);
  await expect(card).toBeFocused();
  expect(calls).toHaveLength(started);
  await railCurrent(page).click();
  await page.locator('.navigation-shade').click({position:{x:1500,y:300}});
  await closed(page);
  await expect(card).toBeFocused();
  await item(page,'Categorias').click();
  await inMenu(page,'Categorias');
  await item(page,'Categorias').click();
  await closed(page);
  await expect(cards(page).first()).toBeFocused();
  await section(page,'Categorias');
});

test('categoria, paginação, contexto e retorno do player e Teatro',async ({page})=>{
  const calls = await fixture(page);
  await chooseFromHome(page,2);
  await section(page,'Categorias');
  await expect(cards(page)).toHaveCount(24);
  const target = cards(page).nth(16);
  const grid = explore(page).locator('.explore-grid');
  const gap = await grid.evaluate(el=>parseFloat(getComputedStyle(el).columnGap));
  const home = page.locator('#home');
  await expect(cards(page).first().locator('img')).toBeVisible();
  await expect(cards(page).nth(1).locator('img')).toBeVisible();
  const boxes = await cards(page).evaluateAll(elements=>elements.slice(0,9).map(el=>{
    const {x,y,width,right} = el.getBoundingClientRect();
    return {x,y,width,right};
  }));
  for (let i = 1; i < 8; i++) {
    expect(boxes[i].y).toBe(boxes[0].y);
    expect(boxes[i].x-boxes[i-1].right).toBeCloseTo(gap,1);
  }
  expect(boxes[8].x).toBe(boxes[0].x);
  expect(boxes[8].y).toBeGreaterThan(boxes[0].y);
  expect(boxes[0].width).toBeLessThan(230);
  for (const card of [cards(page).first(),cards(page).nth(1)]) {
    const art = await card.locator('.catalog-art').boundingBox();
    const {width,height,ratio} = await card.locator('img').evaluate(image=>({
      width:image.getBoundingClientRect().width,height:image.getBoundingClientRect().height,
      ratio:image.naturalWidth/image.naturalHeight
    }));
    expect(art.width).toBe(width);
    expect(art.height).toBe(height);
    expect(width/height).toBeCloseTo(ratio,2);
  }
  expect(await home.evaluate(el=>el.scrollWidth)).toBe(1920);
  await press(page,'ArrowDown','ArrowDown');
  await expect(target).toBeFocused();
  const position = await scroll(page);
  expect(position).toBeGreaterThan(0);
  await press(page,'Enter');
  await section(page,'Categoria 31');
  await expect(explore(page).getByText('341 espectadores')).toBeVisible();
  await expect(cards(page)).toHaveCount(5);
  const back = explore(page).getByRole('button',{name:'Voltar às categorias'});
  await expect(back).toBeFocused();
  await left(page);
  await inMenu(page,'Categorias');
  await press(page,'Enter');
  await closed(page);
  await section(page,'Categoria 31');
  await expect(back).toBeFocused();
  await press(page,'ArrowDown','ArrowLeft','ArrowUp','Enter');
  await section(page,'Transmissões ao vivo');
  await expect(cards(page).first()).toBeFocused();
  await press(page,'ArrowLeft','ArrowDown','Enter');
  await section(page,'Categoria 31');
  await expect(cards(page).first()).toBeFocused();
  await press(page,'Enter');
  await expect(page.locator('#native-video-host video')).toHaveCount(1);
  await expect(page.locator('#native-playback')).toHaveAttribute('data-view-mode','fullscreen');
  await expect(page.getByRole('navigation',{name:'Páginas'})).toHaveCount(0);
  await press(page,'ArrowDown','ArrowLeft','ArrowLeft','Enter');
  await expect(page.locator('#native-playback')).toHaveAttribute('data-view-mode','theater');
  await expect(page.locator('#chat-panel')).toBeVisible();
  await expect(page.locator('#chat-state')).toHaveText('Conectado');
  await press(page,'Enter');
  await expect(page.locator('#chat-panel')).toBeHidden();
  await expect.poll(()=>page.evaluate(()=>window.chatCalls)).toContain('stop');
  await press(page,'Escape','Escape');
  await section(page,'Categoria 31');
  await expect(cards(page).first()).toBeFocused();
  await expect(page.locator('#native-video-host video')).toHaveCount(0);
  await press(page,'Escape');
  await section(page,'Categorias');
  await expect(target).toBeFocused();
  expect(await scroll(page)).toBe(position);
  await press(page,'ArrowDown','Enter');
  await expect(cards(page)).toHaveCount(25);
  await expect(cards(page).last()).toBeFocused();
  expect(calls.filter(call=>['category','catalog','play'].includes(call[0]))).toEqual([
    ['catalog',1],['category',null,'31'],['play','canal40'],['catalog',2]
  ]);
  await press(page,'Escape');
  await expect(page.locator('#recent-grid button')).toHaveAttribute('data-slug','canal40');
});

test('eventos preservam a consulta compartilhada, os destinos e o contexto da subpágina',async ({page})=>{
  const calls = await fixture(page);
  await chooseFromHome(page,3);
  await section(page,'Eventos');
  await expect(cards(page)).toHaveCount(2);
  expect(calls.filter(call=>call[0] === 'live')).toEqual([['live','']]);
  await expect(cards(page).first().locator('img')).toBeVisible();
  await press(page,'ArrowDown','ArrowRight');
  await expect(cards(page).nth(1)).toBeFocused();
  await press(page,'Enter');
  await section(page,'Eventos');
  expect(calls.some(call=>call[0] === 'event-streams')).toBe(false);
  await press(page,'ArrowLeft','Enter');
  await section(page,'Evento atual');
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toContainText('Participante');
  expect(calls.filter(call=>call[0] === 'event-streams')).toEqual([['event-streams','/api/v1/events/atual/streams']]);
  const back = explore(page).getByRole('button',{name:'Voltar aos eventos'});
  await expect(back).toBeFocused();
  await left(page);
  await inMenu(page,'Eventos');
  await press(page,'Escape');
  await expect(back).toBeFocused();
  await section(page,'Evento atual');
  await press(page,'Escape');
  await section(page,'Eventos');
  await expect(cards(page).first()).toBeFocused();
  await press(page,'ArrowDown','Enter');
  await expect(cards(page)).toHaveCount(3);
  expect(calls.filter(call=>call[0] === 'live')).toEqual([['live',''],['live','more-events']]);
  await explore(page).getByRole('button',{name:'Próximos'}).click();
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toHaveText(/Em breve.*Evento futuro/);
  await expect(cards(page).first()).toHaveJSProperty('tagName','ARTICLE');
});

test('menu contorna páginas carregando ou indisponíveis e não rouba foco quando chegam novos dados',async ({page})=>{
  let finishInitial, finishMore;
  const holdInitialGlobal = new Promise(resolve=>{ finishInitial = resolve; });
  const holdPage = new Promise(resolve=>{ finishMore = resolve; });
  const calls = await fixture(page,{categoryStatus:403,holdInitialGlobal,holdPage,upcoming:false});
  await chooseFromHome(page,1);
  await expect(explore(page).getByRole('status')).toHaveText('Carregando…');
  await left(page);
  await inMenu(page,'Ao Vivo');
  finishInitial();
  await expect(cards(page)).toHaveCount(24);
  await inMenu(page,'Ao Vivo');
  expect(calls.filter(call=>call[0] === 'global')).toHaveLength(1);
  await press(page,'Escape');
  await expect(cards(page).first()).toBeFocused();
  await press(page,'ArrowDown','ArrowDown','ArrowDown','ArrowDown','ArrowDown','Enter');
  await expect(explore(page).getByRole('status')).toHaveText('Carregando mais…');
  await left(page);
  await inMenu(page,'Ao Vivo');
  const position = await scroll(page);
  finishMore();
  await expect(cards(page)).toHaveCount(25);
  await inMenu(page,'Ao Vivo');
  const max = await page.locator('#home').evaluate(el=>el.scrollHeight - el.clientHeight);
  const clamped = Math.min(position,max);
  expect(await scroll(page)).toBe(clamped);
  await press(page,'ArrowRight');
  expect(await scroll(page)).toBe(clamped);
  await expect(explore(page).locator('.browse-card:focus')).toHaveCount(1);
  await railCurrent(page).click();
  await item(page,'Categorias').click();
  await expect(explore(page).getByRole('status')).toContainText('A Kick recusou');
  await expect(explore(page).getByRole('button',{name:'Tentar novamente'})).toBeFocused();
  await left(page);
  await inMenu(page,'Categorias');
  await press(page,'ArrowDown','Enter');
  await expect(cards(page)).toHaveCount(2);
  await explore(page).getByRole('button',{name:'Próximos'}).click();
  await expect(explore(page).getByRole('status')).toContainText('Nenhum evento programado');
  await press(page,'ArrowLeft','ArrowLeft');
  await inMenu(page,'Eventos');
  await press(page,'ArrowRight');
  expect(calls.filter(call=>call[0] === 'catalog')).toHaveLength(1);
});
