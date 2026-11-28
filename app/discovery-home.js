(function (root) {
  'use strict';
  const groupSize = 5, categorySize = 4, maxCategories = 8, refreshPeriod = 120000;
  const statusOrder = {live:0,offline:1,unknown:2};
  const listingPreference = 'kickleaf.liveListingEnabled';
  const number = new Intl.NumberFormat('pt-BR');
  const compact = new Intl.NumberFormat('pt-BR',{notation:'compact',maximumFractionDigits:1});

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function image() {
    const node = element('img');
    node.alt = '';
    node.decoding = 'async';
    node.referrerPolicy = 'no-referrer';
    node.hidden = true;
    node.onload = () => { if (node.hasAttribute('src')) node.hidden = false; };
    node.onerror = () => { node.hidden = true; };
    return node;
  }

  function create({api,home,input,watch,open}) {
    const byId = id => document.getElementById(id);
    const start = byId('home-start'), live = byId('home-live');
    const browse = byId('browse'), grid = byId('browse-grid'), status = byId('browse-status');
    const position = byId('browse-position'), browsePagination = byId('browse-pagination'), retry = byId('browse-retry');
    const previous = byId('browse-prev'), next = byId('browse-next');
    const highlights = byId('home-highlights'), carousel = byId('highlights-carousel');
    const slide = byId('highlight-slide'), pagination = byId('highlight-pagination');
    const highlightStatus = byId('highlight-status');
    const recent = byId('home-recent'), recentGrid = byId('recent-grid');
    const categories = byId('home-categories'), categoryRows = byId('category-rows');
    const categoryMore = byId('category-more'), categoryStatus = byId('category-status');
    let query = null;
    try {
      if (root.localStorage.getItem(listingPreference) === 'true') query = api.query();
    } catch (_) { /* Storage can be unavailable on this device. */ }
    browse.hidden = categories.hidden = !query;
    const catalogue = [];
    const history = [];
    const sources = new WeakMap();
    let cards = [], group = 0, lastLive = 0, generation = 0, active = false;
    let busy = false, failedGroup = null, selected = null;
    let refreshTimer, historyRefresh = false, highlightPending = false;
    let banners = [], highlightIndex = 0, highlightRatio = 1;
    const highlightRatios = new Map();
    let highlightController, highlightTimer;
    const recentCards = new Map();
    let categoryQueue = null, categoryBusy = false, categoryFailed = false, categoryColumn = 0, scrollArmed = false;
    let scrollTop = 0;
    const mountedMedia = new Set();
    let firstGridMs = null, pages = 0;
    const started = performance.now();

    function setMedia(node, url) {
      if (url && node.getAttribute('src') !== url) {
        node.hidden = true;
        node.src = url;
      }
    }
    const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
      if (!active) return;
      for (const {target,isIntersecting} of entries) {
        if (!isIntersecting || !mountedMedia.has(target)) continue;
        sources.get(target)();
        observer.unobserve(target);
      }
    },{root:home,threshold:.1}) : null;

    function observeMedia(target) {
      if (!active) return;
      if (observer) observer.observe(target);
      else {
        for (const node of target.querySelectorAll('img')) node.loading = 'lazy';
        sources.get(target)();
      }
    }
    function mountMedia(target, load) {
      sources.set(target,load);
      mountedMedia.add(target);
    }
    function clearSources(target) {
      for (const node of target.querySelectorAll('img[src]')) {
        node.hidden = true;
        node.removeAttribute('src');
      }
    }
    function unmountMedia(container) {
      for (const target of mountedMedia) {
        if (!container.contains(target)) continue;
        observer?.unobserve(target);
        mountedMedia.delete(target);
        clearSources(target);
      }
    }

    function makeCard(item, recentCard = false) {
      const button = element('button',recentCard ? 'browse-card recent-card' : 'browse-card');
      button.type = 'button';
      button.dataset.slug = item.slug;
      const name = item.name || item.slug;
      const media = element('span','browse-thumbnail');
      const thumb = image();
      const isLive = item.state === 'live';
      button.dataset.state = item.state;
      const showCount = isLive && item.showViewerCount === true && item.viewers !== null;
      const state = isLive ? 'Ao vivo' : item.state === 'offline' ? 'Offline' : 'Status indisponível';
      const badge = element('span','browse-live',showCount ? compact.format(item.viewers) : state);
      if (showCount) {
        badge.setAttribute('role','img');
        badge.setAttribute('aria-label',`Ao vivo, ${number.format(item.viewers)} ${item.viewers === 1 ? 'espectador' : 'espectadores'}`);
      }
      media.append(thumb,badge);
      const avatarFrame = element('span','browse-avatar',name.charAt(0).toUpperCase());
      avatarFrame.setAttribute('aria-hidden','true');
      const avatar = image();
      avatarFrame.append(avatar);
      const title = element('span','browse-title',item.title || (recentCard ? '@' + item.slug : name));
      title.title = title.textContent;
      const details = element('span','browse-text');
      details.append(element('span','browse-name',name),title,element('span','browse-category',item.category));
      const byline = element('span','browse-details');
      byline.append(avatarFrame,details);
      button.append(media,byline);
      mountMedia(button,()=>{
        const variants = item.thumbnail?.variants;
        const width = button.clientWidth * Math.min(root.devicePixelRatio || 1,1.25);
        setMedia(thumb,variants?.find(variant=>variant.width >= width)?.url ??
          variants?.[variants.length-1]?.url ?? item.thumbnail?.src);
        setMedia(avatar,item.avatar);
      });
      return button;
    }

    function updatePosition() {
      position.hidden = !cards.length;
      previous.hidden = group === 0;
      const nextFocused = document.activeElement === next;
      next.hidden = !cards.length || (query.done && catalogue.length <= (group+1)*groupSize);
      if (next.hidden && nextFocused) cards[cards.length-1]?.focus();
      const count = Math.max(group+1,Math.ceil(catalogue.length/groupSize));
      browsePagination.setAttribute('aria-label',query.done ?
        `Página ${group+1} de ${count}` : `Página ${group+1}, ${count} disponíveis`);
      renderPagination(browsePagination,count,group);
    }
    function showGroup(target, focusIndex) {
      if (target !== group || !cards.length) {
        const track = element('div','browse-track');
        if (cards.length) track.dataset.enter = target > group ? 'next' : 'previous';
        group = target;
        unmountMedia(grid);
        cards = catalogue.slice(group*groupSize,(group+1)*groupSize).map(item=>makeCard(item));
        track.append(...cards);
        grid.replaceChildren(track);
        cards.forEach(observeMedia);
        if (firstGridMs === null && cards.length) firstGridMs = Math.round(performance.now()-started);
      }
      updatePosition();
      if (focusIndex !== null && cards.length) {
        cards[focusIndex < 0 ? cards.length-1 : focusIndex]?.focus({preventScroll:true});
      }
    }

    function message(error) {
      if (error.code === 'http_429') return 'A Kick limitou as consultas. Aguarde antes de tentar novamente.';
      if (error.code === 'timeout') return 'A listagem demorou a responder.';
      if (error.code === 'network_or_cors') return 'A listagem está indisponível por uma falha de conexão.';
      if (['http_401','http_403'].includes(error.code)) return 'A Kick recusou a consulta da listagem.';
      if (['http_400','http_404','invalid_contract','invalid_json','body_too_large'].includes(error.code)) return 'A listagem da Kick está indisponível.';
      return 'Não foi possível carregar as transmissões.';
    }

    function hasGroup(target) {
      return catalogue.length >= (target+1)*groupSize ||
        (query.done && catalogue.length > target*groupSize);
    }

    async function goTo(target, anchor = document.activeElement, retrying = false) {
      if (!query || !active || target < 0) return;
      if (hasGroup(target)) {
        const direction = target < group ? -1 : 0;
        showGroup(target,anchor ? direction : null);
        return;
      }
      if (query.done || busy) return;
      if (failedGroup !== null && !retrying) {
        if (anchor) retry.focus();
        return;
      }

      const ticket = generation;
      failedGroup = null;
      busy = true;
      retry.setAttribute('aria-disabled','true');
      status.textContent = catalogue.length ? 'Carregando mais transmissões…' : 'Carregando transmissões…';
      try {
        let issue = null;
        while (!hasGroup(target) && !query.done) {
          const page = await query.next();
          if (ticket !== generation) return;
          catalogue.push(...page.items);
          pages++;
          issue = page.issue;
        }
        const stillFocused = anchor && document.activeElement === anchor;
        if (hasGroup(target) && (stillFocused || !cards.length)) showGroup(target,stillFocused ? 0 : null);
        else updatePosition();
        if (document.activeElement === retry) (cards[lastLive] || live).focus();
        retry.hidden = true;
        status.textContent = issue ? 'A Kick repetiu os resultados. A paginação foi encerrada.' :
          catalogue.length ? '' : 'Nenhuma transmissão ao vivo encontrada.';
      } catch (error) {
        if (ticket !== generation || error.code === 'cancelled') return;
        failedGroup = target;
        status.textContent = (catalogue.length ? 'Falha ao carregar mais transmissões. ' : '') + message(error);
        retry.hidden = false;
        if (document.activeElement === next) retry.focus();
      } finally {
        if (ticket === generation) {
          busy = false;
          retry.removeAttribute('aria-disabled');
        }
      }
    }

    function renderHistory() {
      const focused = document.activeElement?.closest('.recent-card');
      const sorted = [...history].sort((a,b)=>statusOrder[a.state] - statusOrder[b.state]);
      for (const [key,{button}] of recentCards) {
        if (history.some(item=>item.slug === key)) continue;
        observer?.unobserve(button);
        mountedMedia.delete(button);
        clearSources(button);
        button.remove();
        recentCards.delete(key);
      }
      recent.hidden = !sorted.length;
      sorted.forEach((item,index)=>{
        const {obtainedAt,...view} = item;
        const signature = JSON.stringify(view);
        let entry = recentCards.get(item.slug);
        if (entry?.signature !== signature) {
          const button = makeCard(item,true);
          if (entry) {
            observer?.unobserve(entry.button);
            mountedMedia.delete(entry.button);
            clearSources(entry.button);
            entry.button.replaceWith(button);
          }
          entry = {button,signature};
          recentCards.set(item.slug,entry);
        }
        if (recentGrid.children[index] !== entry.button) recentGrid.insertBefore(entry.button,recentGrid.children[index] ?? null);
        if (!entry.observed) {
          entry.observed = true;
          observeMedia(entry.button);
        }
      });
      if (focused && document.activeElement !== focused) {
        recentCards.get(focused.dataset.slug)?.button.focus({preventScroll:true});
      }
    }

    async function refreshHistory() {
      if (historyRefresh || !history.length) return;
      const ticket = generation;
      historyRefresh = true;
      try {
        for (const item of history) {
          let current;
          try { current = await api.channelStatus(item.slug,item); }
          catch (error) {
            if (error.code === 'cancelled') return;
            current = {slug:item.slug,state:'unknown'};
          }
          if (ticket !== generation) return;
          const index = history.indexOf(item);
          history[index] = {...current,name:current.name ?? item.name,avatar:current.avatar ?? item.avatar};
        }
        renderHistory();
      } finally {
        if (ticket === generation) historyRefresh = false;
      }
    }

    function paintHighlightBackdrop(canvas, media, ratio) {
      const context = canvas.getContext('2d');
      if (!context || !media.naturalWidth || !media.naturalHeight) return;
      canvas.width = Math.max(1,Math.round(256 / Math.max(1,ratio)));
      canvas.height = Math.max(1,Math.round(canvas.width * Math.min(ratio,256)));
      const scale = Math.max(canvas.width / media.naturalWidth,canvas.height / media.naturalHeight);
      const width = media.naturalWidth * scale, height = media.naturalHeight * scale;
      context.drawImage(media,(canvas.width-width)/2,(canvas.height-height)/2,width,height);
    }

    function renderPagination(node, count, current) {
      node.replaceChildren(...Array.from({length:count},(_,index)=>element('span',index===current ? 'is-current' : '')));
    }

    function scheduleHighlight() {
      clearTimeout(highlightTimer);
      if (!active || banners.length < 2) return;
      highlightTimer = setTimeout(()=>{
        const rect = carousel.getBoundingClientRect(), viewport = home.getBoundingClientRect();
        if (rect.bottom > viewport.top && rect.top < viewport.bottom) {
          showHighlight((highlightIndex+1)%banners.length);
        } else scheduleHighlight();
      },10000);
    }

    function showHighlight(index) {
      highlightIndex = index;
      scheduleHighlight();
      unmountMedia(slide);
      const item = banners[index];
      if (!item) {
        if (document.activeElement === carousel) (cards[lastLive] || live).focus();
        highlights.hidden = true;
        slide.replaceChildren();
        pagination.replaceChildren();
        highlightStatus.textContent = '';
        return;
      }
      highlights.hidden = false;
      const frame = element('div','highlight-art');
      const backdrop = element('canvas','highlight-backdrop');
      backdrop.setAttribute('aria-hidden','true');
      const media = image();
      media.onload = () => {
        if (!active || !frame.isConnected || !media.hasAttribute('src')) return;
        paintHighlightBackdrop(backdrop,media,highlightRatio);
        media.hidden = false;
      };
      media.onerror = () => {
        if (!active || !frame.isConnected) return;
        highlightRatios.set(item.image,0);
        banners.splice(index,1);
        showHighlight(Math.min(index,banners.length-1));
        if (!banners.length) void refreshHighlights();
      };
      frame.append(backdrop,media);
      slide.replaceChildren(frame);
      mountMedia(frame,()=>setMedia(media,item.image));
      observeMedia(frame);
      pagination.hidden = banners.length < 2;
      renderPagination(pagination,banners.length,index);
      highlightStatus.textContent = `${item.title}. Destaque ${index+1} de ${banners.length}.`;
    }

    function measureHighlight(url, signal) {
      if (highlightRatios.has(url)) return Promise.resolve(highlightRatios.get(url));
      return new Promise(resolve=>{
        const media = image();
        const finish = ratio => {
          clearTimeout(timeout);
          signal.removeEventListener('abort', cancel);
          media.onload = media.onerror = null;
          if (!signal.aborted) {
            if (highlightRatios.size >= 24) highlightRatios.delete(highlightRatios.keys().next().value);
            highlightRatios.set(url,ratio);
          }
          if (!ratio) media.removeAttribute('src');
          resolve(ratio);
        };
        const cancel = () => finish(0);
        const timeout = setTimeout(cancel,6500);
        signal.addEventListener('abort',cancel,{once:true});
        media.onload = () => finish(media.naturalWidth ? media.naturalHeight / media.naturalWidth : 0);
        media.onerror = cancel;
        media.src = url;
      });
    }

    async function refreshHighlights() {
      if (!active || !query || highlightPending) return;
      const ticket = generation;
      const {signal} = highlightController = new AbortController();
      highlightPending = true;
      async function read(source) {
        try {
          const items = await source();
          if (signal.aborted) return [];
          const measured = await Promise.all(items.map(async item=>({...item,ratio:await measureHighlight(item.image,signal)})));
          return measured.filter(item=>item.ratio > 0);
        } catch (_) {
          return [];
        }
      }
      try {
        let items = await read(api.highlights);
        if (signal.aborted) return;
        if (!items.length) items = await read(api.liveEventHighlights);
        if (signal.aborted || JSON.stringify(items) === JSON.stringify(banners)) return;
        const image = banners[highlightIndex]?.image;
        banners = items;
        if (banners.length) {
          highlightRatio = Math.max(...banners.map(banner=>banner.ratio));
          slide.style.aspectRatio = String(1 / highlightRatio);
        }
        showHighlight(Math.max(0,banners.findIndex(item=>item.image === image)));
      } finally {
        if (ticket === generation) highlightPending = false;
      }
    }

    function portuguese(item) { return /^pt(?:-|$)/i.test(item.language ?? ''); }

    async function loadCategory(retrying = false) {
      if (!active || !query || categoryBusy || categoryMore.hidden || (categoryFailed && !retrying)) return;
      const ticket = generation;
      categoryBusy = true;
      categoryFailed = false;
      categoryMore.setAttribute('aria-busy','true');
      categoryStatus.textContent = 'Carregando categoria…';
      try {
        if (!categoryQueue) {
          const {items} = await api.query({language:'pt'}).next();
          if (ticket !== generation) return;
          const groups = new Map();
          for (const item of items.filter(portuguese)) {
            if (!item.categoryId || !item.category) continue;
            const key = String(item.categoryId);
            if (!groups.has(key)) groups.set(key,[]);
            groups.get(key).push(item);
          }
          categoryQueue = [...groups.values()].slice(0,maxCategories);
        }
        const seed = categoryQueue[0];
        let items = seed?.slice(0,categorySize) ?? [];
        if (seed && items.length < categorySize) {
          try {
            const {items:matches} = await api.query({language:'pt',categoryId:seed[0].categoryId,size:categorySize}).next();
            if (ticket !== generation) return;
            const bySlug = new Map();
            for (const item of matches) {
              if (portuguese(item) && String(item.categoryId) === String(seed[0].categoryId) && !bySlug.has(item.slug)) {
                bySlug.set(item.slug,item);
              }
            }
            items = [...bySlug.values()].slice(0,categorySize);
          } catch (error) {
            if (ticket !== generation || error.code === 'cancelled') return;
          }
        }
        if (ticket !== generation) return;
        if (seed) categoryQueue.shift();
        if (items.length) {
          const section = element('section','home-category'), grid = element('div','category-grid');
          const heading = element('h2',null,seed[0].category);
          heading.id = 'category-' + categoryRows.childElementCount;
          section.setAttribute('aria-labelledby',heading.id);
          const buttons = items.map(item=>makeCard(item));
          grid.append(...buttons);
          section.append(heading,grid);
          categoryRows.append(section);
          buttons.forEach(observeMedia);
          if (document.activeElement === categoryMore) buttons[Math.min(categoryColumn,buttons.length-1)].focus();
        } else if (!categoryQueue.length && document.activeElement === categoryMore) {
          (recentGrid.lastElementChild || cards[lastLive] || live).focus();
        }
        categoryMore.hidden = !categoryQueue.length;
        categoryMore.textContent = 'Carregar próxima categoria';
        categoryStatus.textContent = items.length ? '' : categoryQueue.length ? 'Nenhuma transmissão disponível nesta categoria.' :
          categoryRows.childElementCount ? '' : 'Nenhuma categoria ao vivo em português.';
      } catch (error) {
        if (ticket !== generation || error.code === 'cancelled') return;
        categoryFailed = true;
        categoryMore.textContent = 'Tentar carregar categorias novamente';
        categoryStatus.textContent = 'Não foi possível carregar as categorias.';
      } finally {
        if (ticket === generation) {
          categoryBusy = false;
          categoryMore.removeAttribute('aria-busy');
        }
      }
    }

    function suspend() {
      if (!active) return;
      if (!selected && home.contains(document.activeElement)) selected = document.activeElement;
      scrollTop = home.scrollTop;
      scrollArmed = false;
      active = false;
      generation++;
      busy = historyRefresh = highlightPending = categoryBusy = false;
      clearInterval(refreshTimer);
      clearTimeout(highlightTimer);
      categoryMore.removeAttribute('aria-busy');
      if (categoryStatus.textContent === 'Carregando categoria…') categoryStatus.textContent = '';
      retry.removeAttribute('aria-disabled');
      if (status.textContent === 'Carregando mais transmissões…') status.textContent = '';
      highlightController?.abort();
      api.cancel();
      observer?.disconnect();
      mountedMedia.forEach(clearSources);
    }

    function resume(restore = false) {
      if (active || home.hidden || document.hidden) return;
      active = true;
      scheduleHighlight();
      renderHistory();
      mountedMedia.forEach(observeMedia);
      if (restore) {
        const original = selected?.closest('.recent-card') ? recentCards.get(selected.dataset.slug)?.button : selected;
        const target = original?.isConnected && !original.closest('[hidden]') ? original : start;
        target.focus({preventScroll:true});
        home.scrollTop = scrollTop;
      }
      selected = null;
      if (query && !cards.length && failedGroup === null && !query.done) void goTo(0,null);
      void refreshHistory();
      void refreshHighlights();
      refreshTimer = setInterval(()=>{
        void refreshHistory();
      },refreshPeriod);
    }

    function select(event) {
      const button = event.target.closest('button[data-slug]');
      if (!button || !active) return;
      selected = button;
      input.value = button.dataset.slug;
      open();
    }
    [grid,recentGrid,categoryRows].forEach(row=>row.addEventListener('click',select));
    grid.addEventListener('focusin',event=>{ lastLive = cards.indexOf(event.target); });
    start.addEventListener('click',()=>{
      home.scrollTop = 0;
      start.focus({preventScroll:true});
      void refreshHistory();
      void refreshHighlights();
    });
    categoryMore.addEventListener('click',()=>void loadCategory(true));
    function armCategoryScroll() { scrollArmed = !categoryBusy; }
    home.addEventListener('wheel',armCategoryScroll,{passive:true});
    home.addEventListener('touchmove',armCategoryScroll,{passive:true});
    home.addEventListener('scroll',()=>{
      if (!scrollArmed || categories.hidden || home.scrollTop === 0 || categoryMore.hidden || !active) return;
      const sentinel = categoryMore.getBoundingClientRect(), viewport = home.getBoundingClientRect();
      if (sentinel.top < viewport.bottom && sentinel.bottom > viewport.top) {
        scrollArmed = false;
        void loadCategory();
      }
    },{passive:true});
    live.addEventListener('click',()=>{
      if (!query) {
        query = api.query();
        browse.hidden = categories.hidden = false;
        void refreshHighlights();
        try { root.localStorage.setItem(listingPreference,'true'); }
        catch (_) { /* The list stays enabled for this session. */ }
        void goTo(0,null);
      }
      (cards[lastLive] || cards[0] || (!retry.hidden ? retry : live)).focus();
    });
    previous.addEventListener('click',()=>void goTo(group-1));
    next.addEventListener('click',()=>void goTo(group+1));
    retry.addEventListener('click',()=>{
      if (failedGroup !== null) void goTo(failedGroup,retry,true);
    });

    function arrow(code) {
      const focused = document.activeElement;
      if (![37,38,39,40].includes(code) || (focused === input && (code === 37 || code === 39))) return false;
      const isHorizontal = code === 37 || code === 39;
      const header = [start,live,input,watch];
      const liveRow = cards.length ? cards : retry.hidden ? [] : [retry];
      const rows = [
        header, highlights.hidden ? [] : [carousel],
        liveRow, cards.length && !retry.hidden ? [retry] : [], Array.from(recentGrid.children),
        ...Array.from(categoryRows.querySelectorAll('.category-grid'),row=>Array.from(row.children)),
        !categories.hidden && !categoryMore.hidden ? [categoryMore] : []
      ].filter(row=>row.length);
      const rowIndex = rows.findIndex(row=>row.includes(focused) || (row === liveRow && [previous,next].includes(focused)));
      const row = rows[rowIndex];
      const index = row?.indexOf(focused) ?? -1;
      const step = code === 37 || code === 38 ? -1 : 1;
      if (!row) start.focus();
      else if (!isHorizontal) {
        const destination = rows[rowIndex+step];
        const column = destination === liveRow ? Math.max(0,lastLive) : Math.max(0,index);
        const target = destination === header ? live : destination?.[Math.min(column,destination.length-1)];
        if (target === categoryMore) {
          scrollArmed = false;
          categoryColumn = column;
          target.focus();
          void loadCategory();
        } else if (target) target.focus();
        else if (row === header && !destination) {
          if (focused === input && code === 40) watch.focus();
          else if (focused === watch && code === 38) input.focus();
        }
      } else if (focused === carousel && banners.length > 1) {
        showHighlight((highlightIndex + step + banners.length) % banners.length);
      } else if (row[index+step] && index >= 0) row[index+step].focus();
      else if (cards.includes(focused)) void goTo(group+step);
      else if (focused === next && step < 0) cards[cards.length-1]?.focus();
      else if (focused === previous && step > 0) cards[0]?.focus();
      return true;
    }

    return {
      arrow,
      activate: repeat => {
        const focused = document.activeElement;
        if (!home.contains(focused) || focused.tagName !== 'BUTTON') return false;
        if (!repeat) focused.click();
        return true;
      },
      back: () => {
        if (!home.contains(document.activeElement) || document.activeElement === start) return false;
        start.click();
        return true;
      },
      start,
      suspend,
      resume,
      clearSelection: () => { selected = watch; },
      recordChannel: (slug, stream) => {
        const index = history.findIndex(item=>item.slug === slug);
        const previous = index < 0 ? null : history.splice(index,1)[0];
        history.unshift({...stream,slug,name:stream?.name ?? previous?.name,avatar:stream?.avatar ?? previous?.avatar,
          state:stream?.state ?? 'unknown'});
        if (history.length > groupSize) history.pop();
      },
      snapshot: () => ({active,busy:api.busy(),cards:cards.length,loaded:catalogue.length,group:group+1,pages,firstGridMs,
        images:grid.querySelectorAll('img[src]').length,dom:home.querySelectorAll('*').length})
    };
  }
  root.KickDiscoveryHome = {create};
}(window));
