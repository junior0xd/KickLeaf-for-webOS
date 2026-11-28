const {test,expect}=require('@playwright/test');
const listing='https://web.kick.com/api/v1/livestreams?';
const playback='https://test.playback.live-video.net/master.m3u8';
const headers={'Access-Control-Allow-Origin':'*'};
const items=(start,count)=>Array.from({length:count},(_,index)=>{
  const id=start+index;
  return {id:'stream-'+id,title:'Transmissão '+id+' '+('título longo '.repeat(30)),
    channel:{id,slug:'canal'+id,username:'Canal '+id,profile_pic:`https://images.kick.com/avatar-${id}.webp`},
    category:id===3 ? null : {id:15,name:'Conversas'},
    thumbnail:{src:`https://images.kick.com/thumb-${id}-1280.webp`,
      srcset:`https://images.kick.com/thumb-${id}-480.webp 480w, https://images.kick.com/thumb-${id}-1280.webp 1280w`},
    viewer_count:id===1 ? 1200 : id===3 ? 0 : 500-id,show_view_count:id!==2};
});
const directory=(livestreams,next_cursor)=>({data:{livestreams,pagination:{next_cursor}}});
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2FcAAAAASUVORK5CYII=','base64');
async function configure(page,listingEnabled=true) {
  await page.addInitScript(listingEnabled=>{
    if (listingEnabled) localStorage.setItem('kickleaf.liveListingEnabled','true');
    HTMLMediaElement.prototype.load=function(){};
    HTMLMediaElement.prototype.pause=function(){};
    HTMLMediaElement.prototype.play=function(){queueMicrotask(()=>this.dispatchEvent(new Event('playing')));return Promise.resolve();};
  },listingEnabled);
  await page.route('https://web.kick.com/api/v1/events/browse?**',r=>r.fulfill({headers,json:{data:{events:[]}}}));
  await page.route('https://kick.com/',r=>r.fulfill({headers,contentType:'text/html',body:'<main></main>'}));
  await page.route('https://kick.com/api/v2/channels/**',r=>r.fulfill({headers,json:{data:{id:999,playback_url:playback,viewers:7}}}));
  await page.route('https://test.playback.live-video.net/**',r=>r.fulfill({headers,body:'#EXTM3U\n#EXTINF:5,\nchunk.ts\n'}));
  await page.route('https://images.kick.com/**',r=>r.fulfill({contentType:'image/png',body:pixel}));
}
async function press(page,key,count) {
  for(let i=0;i<count;i++) await page.keyboard.press(key);
}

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
  await expect(page.locator('#home-start')).toBeFocused();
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

  await page.keyboard.press('ArrowDown');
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
  await expect(page.locator('#home-recent')).toContainText('Canal 25');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.recent-card')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(cards.last()).toBeFocused();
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
  await page.keyboard.press('ArrowDown');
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
  await expect(page.locator('#browse-status')).toHaveText('Nenhuma transmissão ao vivo encontrada.');
  await page.locator('#channel').fill('manual');
  await page.keyboard.press('Enter');
  await expect(page.locator('video')).toHaveCount(1);
  expect(count).toBe(2);
});

test('entrada por slug cancela a listagem pendente e registra o canal acessado',async({page})=>{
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
  await expect(page.locator('.recent-card')).toHaveAttribute('data-slug','manual');
  await expect(page.locator('#browse-grid .browse-card')).toHaveCount(5);
});

test('OK abre card e a negativa de audiência permanece durante atualização do chat',async({page})=>{
  await configure(page);
  await page.route(listing+'**',r=>r.fulfill({headers,json:directory(items(1,3),null)}));
  await page.goto('/');
  const cards=page.locator('#browse-grid .browse-card');
  await expect(cards).toHaveCount(3);
  await page.keyboard.press('ArrowDown');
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
  await press(page,'ArrowRight',2);
  await expect(page.locator('#channel')).toBeFocused();
  await page.evaluate(()=>document.dispatchEvent(new CustomEvent('keyboardStateChange',{detail:{visibility:true}})));
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#channel')).toBeFocused();
  await page.evaluate(()=>document.dispatchEvent(new CustomEvent('keyboardStateChange',{detail:{visibility:false}})));
  await page.keyboard.press('ArrowDown');
  await expect(cards.first()).toBeFocused();
});

test('Ao vivo habilita a listagem sem parâmetros e mantém a escolha após reabrir', async ({page})=>{
  await configure(page,false);
  let calls=0;
  await page.route(listing+'**',r=>{calls++;return r.fulfill({headers,json:directory(items(1,5),null)});});
  await page.goto('/');
  await expect(page.locator('#browse')).toBeHidden();
  expect(calls).toBe(0);
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('#home-live')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#browse-grid .browse-card')).toHaveCount(5);
  expect(calls).toBe(1);
  await page.goto('/');
  await expect(page.locator('#browse-grid .browse-card')).toHaveCount(5);
  expect(calls).toBe(2);
});


test('histórico atualiza perfis, mantém identidade e foco e agrupa estados por recência',async({page})=>{
  await page.clock.install();
  await configure(page,false);
  const profiles=[];
  await page.route('https://kick.com/api/v2/channels/**',r=>{
    const parts=new URL(r.request().url()).pathname.split('/');
    const slug=parts[4];
    if (parts[5]==='livestream') return r.fulfill({headers,json:{data:{id:12,playback_url:playback,
      session_title:'Primeira live de '+slug,channel:{username:'Nome '+slug,profile_pic:'https://images.kick.com/avatar.webp'}}}});
    profiles.push(slug);
    if (slug==='indisponivel') return r.fulfill({headers,status:404});
    return r.fulfill({headers,json:{id:15,slug,user:{username:'Nome '+slug,profile_pic:'https://images.kick.com/avatar.webp'},
      livestream:slug==='offline' ? null : {id:13,is_live:true,session_title:'Nova live de '+slug,
        show_view_count:true,viewer_count:27,categories:[{id:91,name:'Nova categoria'}],
        thumbnail:{url:'https://images.kick.com/live.webp'}}}});
  });
  await page.goto('/');
  for (const slug of ['antigo','online','offline','indisponivel']) {
    await page.locator('#channel').fill(slug);
    await page.keyboard.press('Enter');
    await expect(page.locator('video')).toHaveAttribute('src',playback);
    await page.keyboard.press('Escape');
    await expect(page.locator('.recent-card').first()).toHaveAttribute('data-slug',slug);
  }
  const recent=page.locator('.recent-card');
  await expect(recent.first()).toContainText('Primeira live de indisponivel');
  expect(profiles).toEqual([]);
  await recent.first().focus();
  await page.clock.fastForward(120_000);
  await expect(recent.nth(0)).toContainText('Nova live de online');
  await expect(recent.nth(0)).toContainText('Nova categoria');
  await expect(recent.nth(1)).toContainText('Nova live de antigo');
  await expect(recent.nth(2)).toHaveAttribute('data-state','offline');
  await expect(recent.nth(2)).toContainText('Offline');
  await expect(recent.nth(2)).toContainText('Nome offline');
  await expect(recent.nth(3)).toHaveAttribute('data-state','unknown');
  await expect(recent.nth(3)).toContainText('Status indisponível');
  await expect(recent.nth(3)).toContainText('Nome indisponivel');
  await expect(recent.nth(3)).toBeFocused();
  expect(profiles).toEqual(['indisponivel','offline','online','antigo']);
  await page.locator('#home-start').click();
  expect(profiles).toHaveLength(4);
  await recent.first().press('Enter');
  await expect(page.locator('video')).toHaveAttribute('src',playback);
  await page.clock.fastForward(120_000);
  expect(profiles).toHaveLength(4);
});

test('destaques alternam a cada dez segundos e pelo controle',async({page})=>{
  await page.clock.install();
  await configure(page);
  let homeRequests=0, calendarRequests=0;
  const requested=[];
  const imageA='https://cms.kick.com/api/event-banner-media/file/banner%20(1).png?prefix=media%2Fevent-banner';
  const imageB='https://content.kick.com/public/events/banners/01a1e6f0-de90-7eb2-838c-50ac88505f31.png';
  const announcement=`<div style="background-image:url('${imageA}')"><p aria-label="Announcement">Oferta &amp; notícia</p></div>`;
  await page.route('https://kick.com/',r=>{
    homeRequests++;
    return r.fulfill({headers,contentType:'text/html',body:`<main>${announcement}${announcement}
      <section><img src="${imageB}" alt="Torneio"><h2>Torneio</h2></section>
      <section><img src="https://evil.test/image.png"><h2>Imagem externa</h2></section>
      <script>window.upstreamScriptExecuted=true</script></main>`});
  });
  await page.route('https://web.kick.com/api/v1/events/browse?**',r=>{calendarRequests++;return r.abort();});
  await page.route('https://**.kick.com/**',async r=>{
    if(![imageA,imageB].includes(r.request().url())) return r.fallback();
    requested.push(r.request().url());
    const height=r.request().url()===imageA ? 50 : 100;
    return r.fulfill({contentType:'image/svg+xml',body:`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="${height}"/>`});
  });
  await page.route(listing+'**',r=>r.fulfill({headers,json:directory(items(1,5),null)}));
  await page.goto('/');
  const carousel=page.locator('#highlights-carousel');
  await expect(carousel).toBeVisible();
  await expect(carousel.locator('img')).toHaveCount(1);
  await expect(carousel.locator('img')).toHaveAttribute('src',imageA);
  await expect(carousel.locator('#highlight-status')).toContainText('Oferta & notícia');
  await expect(carousel.locator('#highlight-pagination span')).toHaveCount(2);
  expect(new Set(requested)).toEqual(new Set([imageA,imageB]));
  const firstArt=await carousel.locator('.highlight-art').boundingBox();
  expect(firstArt.height/firstArt.width).toBeCloseTo(.25,2);
  await expect(carousel.locator('.highlight-caption, button, a')).toHaveCount(0);
  const backdrop=carousel.locator('canvas');
  await expect(backdrop).toHaveAttribute('width','256');
  await expect(backdrop).toHaveAttribute('height','64');
  await expect(backdrop).toHaveCSS('filter',/blur.*brightness/);
  await expect(carousel.locator('img')).toHaveCSS('object-fit','contain');
  expect(await page.evaluate(()=>window.upstreamScriptExecuted)).toBeUndefined();
  await page.keyboard.press('ArrowDown');
  await expect(carousel).toBeFocused();
  await page.clock.fastForward(10_000);
  await expect(carousel.locator('#highlight-pagination .is-current')).toHaveCount(1);
  await expect(carousel.locator('#highlight-status')).toContainText('Torneio');
  await expect(carousel).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(carousel.locator('#highlight-status')).toContainText('Oferta & notícia');
  await page.keyboard.press('ArrowRight');
  await expect(carousel.locator('img')).toHaveAttribute('src',imageB);
  await expect(carousel.locator('#highlight-status')).toContainText('Torneio');
  expect((await carousel.locator('.highlight-art').boundingBox()).height).toBe(firstArt.height);
  await expect(carousel.locator('img')).toHaveCount(1);
  await expect(carousel.locator('#highlight-pagination span').nth(1)).toHaveClass('is-current');
  await page.keyboard.press('ArrowLeft');
  await expect(carousel.locator('#highlight-status')).toContainText('Oferta & notícia');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#browse-grid button').first()).toBeFocused();
  await page.keyboard.press('Escape');
  expect(homeRequests).toBe(1);
  expect(calendarRequests).toBe(0);
});

test('HTML indisponível oculta destaques e mantém a listagem geral',async({page})=>{
  await configure(page);
  await page.route('https://kick.com/',r=>r.fulfill({headers,status:403}));
  await page.route(listing+'**',r=>r.fulfill({headers,json:directory(items(1,5),null)}));
  await page.goto('/');
  await expect(page.locator('#browse-grid button')).toHaveCount(5);
  await expect(page.locator('#home-highlights')).toBeHidden();
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#browse-grid button').first()).toBeFocused();
});

test('falha da inicial usa apenas banners de eventos ativos como fallback',async({page})=>{
  await configure(page);
  let calls=0;
  const img='https://content.kick.com/public/events/banners/01a1e6f0-de90-7eb2-838c-50ac88505f31.png';
  await page.route('https://kick.com/',r=>r.fulfill({headers,status:503}));
  await page.route('https://content.kick.com/**',r=>r.fulfill({contentType:'image/png',body:pixel}));
  await page.route('https://web.kick.com/api/v1/events/browse?**',r=>{
    calls++;
    return r.fulfill({headers,json:{data:{events:[
      {phase:'upcoming',is_draft:false,title:'Futuro',assets:{banner:img}},
      {phase:'live',is_draft:false,translated_title:'Evento ao vivo',assets:{banner:img}}
    ]}}});
  });
  await page.route(listing+'**',r=>r.fulfill({headers,json:directory(items(1,5),null)}));
  await page.goto('/');
  await expect(page.locator('#highlight-status')).toContainText('Evento ao vivo');
  await expect(page.locator('#highlight-pagination')).toBeHidden();
  await page.locator('#home-start').click();
  expect(calls).toBe(1);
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
  expect(queries).toEqual([[null,null,'24']]);
  await press(page,'ArrowDown',2);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Categoria inédita A');
  await expect(rows.first().locator('button')).toHaveCount(4);
  const firstGrid=rows.first().locator('.category-grid');
  await expect(firstGrid).toHaveCSS('display','grid');
  const fourWidths=await firstGrid.locator('button').evaluateAll(buttons=>buttons.map(button=>button.getBoundingClientRect().width));
  expect(Math.max(...fourWidths)-Math.min(...fourWidths)).toBeLessThan(1);
  await expect(rows.first().locator('button').first()).toBeFocused();
  expect(queries).toEqual([[null,null,'24'],['pt',null,'24']]);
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
  expect(queries).toHaveLength(4);
});
