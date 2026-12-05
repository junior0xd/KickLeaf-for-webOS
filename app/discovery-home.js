(function (root) {
  'use strict';
  const groupSize = 5;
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

  function makeStreamCard(item, mountMedia, setMedia) {
    const button = element('button','browse-card');
    button.type = 'button';
    button.dataset.slug = item.slug;
    button.kickStream = item.state === 'live' ? item : null;
    const name = item.name || item.slug;
    const media = element('span','browse-thumbnail');
    const thumb = image();
    const showCount = item.showViewerCount === true && item.viewers !== null;
    const badge = element('span','browse-live',showCount ? compact.format(item.viewers) : 'Ao vivo');
    if (showCount) {
      badge.setAttribute('role','img');
      badge.setAttribute('aria-label',`Ao vivo, ${number.format(item.viewers)} ${item.viewers === 1 ? 'espectador' : 'espectadores'}`);
    }
    media.append(thumb);
    if (item.state === 'live') media.append(badge);
    const avatarFrame = element('span','browse-avatar',name.charAt(0).toUpperCase());
    avatarFrame.setAttribute('aria-hidden','true');
    const avatar = image();
    avatarFrame.append(avatar);
    const title = element('span','browse-title',item.title || name);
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

  function create({api,home,input,watch,open}) {
    const byId = id => document.getElementById(id);
    const start = byId('discovery-pane'), browseTitle = byId('browse-title');
    const recent = byId('home-recent'), recentGrid = byId('recent-grid');
    const recentItems = [];
    let recentDirty = false;
    const grid = byId('browse-grid'), status = byId('browse-status');
    const position = byId('browse-position'), browsePagination = byId('browse-pagination'), retry = byId('browse-retry');
    const previous = byId('browse-prev'), next = byId('browse-next');
    const canRetry = () => !retry.hidden && retry.getAttribute('aria-disabled') !== 'true';
    const highlights = byId('home-highlights'), carousel = byId('highlights-carousel');
    const slide = byId('highlight-slide'), pagination = byId('highlight-pagination');
    const highlightStatus = byId('highlight-status');
    const categories = byId('home-categories'), categoryRows = byId('category-rows');
    const categoryMore = byId('category-more'), categoryStatus = byId('category-status');
    const sources = new WeakMap();
    let cards = [], group = 0, lastLive = 0, generation = 0, liveGeneration = 0, active = false;
    let failure = null, selected = null, renderedItems = null;
    let stopEvents, sourcePromos = null;
    let banners = [], highlightIndex = 0;
    let highlightTimer;
    let categoryFailed = false, categoryColumn = 0, scrollArmed = false;
    let scrollTop = 0;
    const mountedMedia = new Set();
    let firstGridMs = null;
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

    const makeCard = item => makeStreamCard(item,mountMedia,setMedia);

    function renderRecent() {
      recent.hidden = recentItems.length === 0;
      const oldFocus = recentGrid.contains(document.activeElement) ? document.activeElement.dataset.slug : null;
      const savedSlug = recentGrid.contains(selected) ? selected.dataset.slug : null;
      unmountMedia(recentGrid);
      const buttons = recentItems.map(makeCard);
      recentGrid.replaceChildren(...buttons);
      buttons.forEach(observeMedia);
      if (savedSlug) selected = buttons.find(button=>button.dataset.slug === savedSlug) ?? start;
      if (oldFocus) (buttons.find(button=>button.dataset.slug === oldFocus) || start).focus({preventScroll:true});
      recentDirty = false;
    }

    function updatePosition() {
      const {items,done} = api.snapshot('live');
      position.hidden = !cards.length;
      previous.hidden = group === 0;
      const nextFocused = document.activeElement === next;
      next.hidden = !cards.length || (done && items.length <= (group+1)*groupSize);
      if (next.hidden && nextFocused) cards[cards.length-1]?.focus();
      const count = Math.max(group+1,Math.ceil(items.length/groupSize));
      browsePagination.setAttribute('aria-label',done ?
        `Página ${group+1} de ${count}` : `Página ${group+1}, ${count} disponíveis`);
      renderPagination(browsePagination,count,group);
    }
    function showGroup(target, focusIndex) {
      const {items} = api.snapshot('live');
      const visible = items.slice(target*groupSize,(target+1)*groupSize);
      if (target !== group || visible.length !== renderedItems?.length || visible.some((item,i)=>item !== renderedItems[i])) {
        const previousFocus = cards.includes(document.activeElement) ? document.activeElement.dataset.slug : null;
        renderedItems = visible;
        const track = element('div','browse-track');
        if (cards.length) track.dataset.enter = target > group ? 'next' : 'previous';
        group = target;
        unmountMedia(grid);
        cards = visible.map(makeCard);
        track.append(...cards);
        grid.replaceChildren(track);
        cards.forEach(observeMedia);
        if (previousFocus && focusIndex === null) {
          (cards.find(card=>card.dataset.slug === previousFocus) || cards[0] || start).focus({preventScroll:true});
        }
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

    function hasGroup(target, {items,done}) {
      return items.length >= (target+1)*groupSize || (done && items.length > target*groupSize);
    }

    async function goTo(target, anchor = document.activeElement, retrying = false, refresh = false) {
      if (!active || target < 0) return;
      const before = api.snapshot('live');
      if (!before.selection) return;
      if (!refresh && hasGroup(target,before)) {
        showGroup(target,anchor ? (target < group ? -1 : 0) : null);
        return;
      }
      if (before.pending || (before.done && !refresh)) return;
      if (failure !== null && !retrying && !refresh) {
        if (anchor) retry.focus();
        return;
      }

      const ticket = liveGeneration;
      failure = null;
      retry.setAttribute('aria-disabled','true');
      status.textContent = before.items.length ? 'Carregando mais transmissões…' : 'Carregando transmissões…';
      try {
        const state = await api.ensureLive((target+1)*groupSize,{refresh});
        if (ticket !== liveGeneration) return;
        const stillFocused = anchor && document.activeElement === anchor;
        if (hasGroup(target,state) && (stillFocused || !cards.length)) showGroup(target,stillFocused ? 0 : null);
        else showGroup(Math.min(group,Math.max(0,Math.ceil(state.items.length/groupSize)-1)),null);
        if (document.activeElement === retry) (cards[lastLive] || start).focus();
        retry.hidden = true;
        status.textContent = !state.items.length ? `Nenhuma transmissão em ${state.selection.name} encontrada.` :
          state.issue ? 'A Kick repetiu os resultados. A paginação foi encerrada.' : '';
      } catch (error) {
        if (ticket !== liveGeneration || error.code === 'cancelled') return;
        failure = {target,refresh};
        status.textContent = (before.items.length ? 'Falha ao carregar mais transmissões. ' : '') + message(error);
        retry.hidden = false;
        if (document.activeElement === next) retry.focus();
      } finally {
        if (ticket === liveGeneration) retry.removeAttribute('aria-disabled');
      }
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
        if (document.activeElement === carousel) (cards[lastLive] || start).focus();
        highlights.hidden = true;
        slide.replaceChildren();
        pagination.replaceChildren();
        highlightStatus.textContent = '';
        return;
      }
      highlights.hidden = false;
      const frame = element('div','highlight-art');
      const media = image();
      media.onerror = () => {
        if (!active || !frame.isConnected) return;
        banners.splice(index,1);
        showHighlight(Math.min(index,banners.length-1));
      };
      frame.append(media,element('div','promo-announcement',item.title));
      slide.replaceChildren(frame);
      mountMedia(frame,()=>setMedia(media,item.image));
      observeMedia(frame);
      pagination.hidden = banners.length < 2;
      renderPagination(pagination,banners.length,index);
      highlightStatus.textContent = `${item.title}. Destaque ${index+1} de ${banners.length}.`;
    }

    async function refreshHighlights() {
      const ticket = generation;
      try {
        const items = await api.highlights();
        if (ticket !== generation || items === sourcePromos) return;
        sourcePromos = items;
        if (JSON.stringify(items) === JSON.stringify(banners)) return;
        const image = banners[highlightIndex]?.image;
        banners = [...items];
        showHighlight(Math.max(0,banners.findIndex(item=>item.image === image)));
      } catch (_) { /* Preserve the rendered snapshot. */ }
    }

    const events = root.KickEventHome.create({
      section:byId('home-events'), row:byId('events-row'), pagination:byId('events-pagination'),
      element,image,mountMedia,observeMedia,unmountMedia,setMedia,renderPagination,
      fallbackFocus:()=> (cards[lastLive] || start).focus()
    });

    function showEvents(state) { events.update(state.items,state.stale); }

    async function refreshEvents() {
      const ticket = generation;
      try { await api.events(); }
      catch (_) { /* The manager retains the last successful snapshot. */ }
      if (ticket === generation) showEvents(api.snapshot('calendar'));
    }

    function refreshSections() {
      void refreshHighlights();
      void refreshEvents();
    }

    async function loadCategory(retrying = false) {
      if (!active || !api.snapshot('live').selection || api.snapshot('categories').pending || categoryMore.hidden || (categoryFailed && !retrying)) return;
      const ticket = generation;
      categoryFailed = false;
      categoryMore.setAttribute('aria-busy','true');
      categoryStatus.textContent = 'Carregando categoria…';
      try {
        const row = await api.nextCategory();
        if (ticket !== generation) return;
        const state = api.snapshot('categories');
        if (row && !state.items.includes(row)) return;
        renderCategories(state,!!row);
        if (!row && document.activeElement === categoryMore) (cards[lastLive] || start).focus();
        categoryStatus.textContent = state.items.length ? '' : 'Nenhuma categoria ao vivo disponível.';
      } catch (error) {
        if (ticket !== generation || error.code === 'cancelled') return;
        categoryFailed = true;
        categoryMore.textContent = 'Tentar carregar categorias novamente';
        categoryStatus.textContent = 'Não foi possível carregar as categorias.';
      } finally {
        if (ticket === generation && !api.snapshot('categories').pending) categoryMore.removeAttribute('aria-busy');
      }
    }

    function renderCategories(state, focusNew = false) {
      for (const row of state.items.slice(categoryRows.childElementCount)) {
        const section = element('section','home-category'), grid = element('div','category-grid');
        const heading = element('h2',null,row.title);
        heading.id = 'category-' + row.id;
        section.setAttribute('aria-labelledby',heading.id);
        const buttons = row.items.map(makeCard);
        grid.append(...buttons);
        section.append(heading,grid);
        categoryRows.append(section);
        buttons.forEach(observeMedia);
        if (focusNew && document.activeElement === categoryMore) buttons[Math.min(categoryColumn,buttons.length-1)].focus();
      }
      categoryMore.hidden = state.done;
      if (state.items.length) categoryMore.textContent = 'Carregar próxima categoria';
    }

    function resetCategories() {
      const focused = categoryRows.contains(document.activeElement);
      if (categoryRows.contains(selected)) selected = categoryMore;
      unmountMedia(categoryRows);
      categoryRows.replaceChildren();
      categoryMore.hidden = false;
      categoryMore.removeAttribute('aria-busy');
      categoryMore.textContent = 'Explorar categorias';
      categoryStatus.textContent = '';
      categoryFailed = false;
      if (focused) categoryMore.focus({preventScroll:true});
    }

    function updateLiveLanguage() {
      const selection = api.snapshot('live').selection;
      liveGeneration++;
      browseTitle.textContent = `Transmissões em ${selection.name}`;
      failure = null;
      const focusedControl = [previous,next,retry].includes(document.activeElement);
      if (selected && grid.contains(selected)) selected = start;
      retry.hidden = true;
      retry.removeAttribute('aria-disabled');
      lastLive = 0;
      status.textContent = '';
      showGroup(0,null);
      if (focusedControl) start.focus({preventScroll:true});
      resetCategories();
      if (active) void goTo(0,null);
    }

    function suspend(keepCalendar = false) {
      if (!active) return;
      if (!selected && home.contains(document.activeElement)) selected = document.activeElement;
      scrollTop = home.scrollTop;
      scrollArmed = false;
      active = false;
      generation++;
      liveGeneration++;
      stopEvents?.();
      clearTimeout(highlightTimer);
      categoryMore.removeAttribute('aria-busy');
      if (categoryStatus.textContent === 'Carregando categoria…') categoryStatus.textContent = '';
      retry.removeAttribute('aria-disabled');
      if (status.textContent.startsWith('Carregando')) status.textContent = '';
      if (keepCalendar) ['live','categories','highlights'].forEach(name=>api.cancel(name));
      else api.cancel();
      observer?.disconnect();
      mountedMedia.forEach(clearSources);
    }

    function resume(restore = false) {
      if (active || home.hidden || document.hidden) return;
      active = true;
      scheduleHighlight();
      renderCategories(api.snapshot('categories'));
      mountedMedia.forEach(observeMedia);
      if (recentDirty) renderRecent();
      if (restore) {
        const target = selected?.isConnected && !selected.closest('[hidden]') ? selected : start;
        target.focus({preventScroll:true});
        home.scrollTop = scrollTop;
      }
      selected = null;
      const state = api.snapshot('live');
      if (!cards.length && failure === null && (!state.done || state.items.length)) void goTo(0,null);
      refreshSections();
      stopEvents = api.observeEvents(showEvents);
    }

    function select(event) {
      const button = event.target.closest('button[data-slug]');
      if (!button || !active) return;
      selected = button;
      api.selectStream(button.kickStream);
      input.value = button.dataset.slug;
      open(button);
    }
    [grid,recentGrid,categoryRows].forEach(row=>row.addEventListener('click',select));
    grid.addEventListener('focusin',event=>{ lastLive = cards.indexOf(event.target); });
    categoryMore.addEventListener('click',()=>void loadCategory(true));
    function armCategoryScroll() { scrollArmed = !api.snapshot('categories').pending; }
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
    previous.addEventListener('click',()=>void goTo(group-1));
    next.addEventListener('click',()=>void goTo(group+1));
    retry.addEventListener('click',()=>{
      if (failure !== null) void goTo(failure.target,retry,true,failure.refresh);
    });

    function arrow(code) {
      const focused = document.activeElement;
      if (focused === input && (code === 37 || code === 39)) return false;
      const isHorizontal = code === 37 || code === 39;
      const form = [input,watch];
      const liveRow = cards.length ? cards : canRetry() ? [retry] : [];
      const rows = [
        form, highlights.hidden ? [] : [carousel], events.cards(),
        liveRow, cards.length && canRetry() ? [retry] : [], Array.from(recentGrid.children),
        ...Array.from(categoryRows.querySelectorAll('.category-grid'),row=>Array.from(row.children)),
        !categories.hidden && !categoryMore.hidden ? [categoryMore] : []
      ].filter(row=>row.length);
      const rowIndex = rows.findIndex(row=>row.includes(focused) || (row === liveRow && [previous,next].includes(focused)));
      const row = rows[rowIndex];
      const index = row?.indexOf(focused) ?? -1;
      const step = code === 37 || code === 38 ? -1 : 1;
      if (!row) {
        if (code === 37) return false;
        if (code === 40 || code === 39) watch.focus();
      }
      else if (!isHorizontal) {
        const destination = rows[rowIndex+step];
        const column = destination === liveRow ? Math.max(0,lastLive) : Math.max(0,index);
        const target = destination?.[Math.min(column,destination.length-1)];
        if (row === form && (!target || target === categoryMore) && focused === input && code === 40) watch.focus();
        else if (row === form && (!target || target === categoryMore) && focused === watch && code === 38) input.focus();
        else if (target === categoryMore) {
          scrollArmed = false;
          categoryColumn = column;
          target.focus();
          void loadCategory();
        } else if (target) target.focus();
      } else if (focused === carousel && banners.length > 1 && (step > 0 || highlightIndex > 0)) {
        showHighlight((highlightIndex + step) % banners.length);
      } else if (row[index+step] && index >= 0) row[index+step].focus();
      else if (events.cards().includes(focused)) return events.advance(step) || step > 0;
      else if (cards.includes(focused) && (step > 0 || group > 0)) void goTo(group+step);
      else if (focused === next && step < 0 && cards.length) cards[cards.length-1].focus();
      else if (focused === previous && step > 0) cards[0]?.focus();
      else if (step < 0) return false;
      return true;
    }

    return {
      arrow,
      activate: repeat => {
        const focused = document.activeElement;
        if (!home.contains(focused) || focused.tagName !== 'BUTTON' || focused.getAttribute('aria-disabled') === 'true') return false;
        if (!repeat) focused.click();
        return true;
      },
      firstTarget: () => cards[0] ?? watch,
      suspend,
      resume,
      clearSelection: () => { selected = watch; api.selectStream(null); },
      recordChannel(slug,stream) {
        const index = recentItems.findIndex(item=>item.slug === slug);
        if (index >= 0) recentItems.splice(index,1);
        recentItems.unshift({...stream,slug,state:'recent',viewers:null,showViewerCount:false});
        if (recentItems.length > groupSize) recentItems.pop();
        recentDirty = true;
      },
      resetCategories,
      updateLiveLanguage,
      snapshot: () => ({
        active,busy:api.stats().active > 0,cards:cards.length,loaded:api.snapshot('live').items.length,
        group:group+1,pages:api.snapshot('live').pages,firstGridMs,
        images:grid.querySelectorAll('img[src]').length,dom:home.querySelectorAll('*').length})
    };
  }
  root.KickDiscoveryHome = {create,makeStreamCard};
}(window));
