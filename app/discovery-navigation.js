(function (root) {
  'use strict';
  const {makeStreamCard} = root.KickDiscoveryHome;
  const numbers = new Intl.NumberFormat('pt-BR');
  const date = new Intl.DateTimeFormat('pt-BR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  const elapsed = item => {
    if (!item.start) return item.end ? 'Até ' + date.format(new Date(item.end)) : null;
    const start = new Date(item.start), end = item.end && new Date(item.end);
    if (end && end >= start) return date.formatRange(start,end);
    return (item.phase === 'live' ? 'Desde ' : 'Início em ') + date.format(start);
  };
  const spectators = value => value === null ? null :
    numbers.format(value) + (value === 1 ? ' espectador' : ' espectadores');
  const node = (tag,className,label) => {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (label) element.textContent = label;
    return element;
  };
  const button = (label,className) => Object.assign(node('button',className,label),{type:'button'});

  function create({api,home,input,watch,open}) {
    const curated = root.KickDiscoveryHome.create({api,home,input,watch,open});
    const pane = document.getElementById('discovery-pane');
    const homePage = document.getElementById('home-page');
    const layer = document.getElementById('navigation-layer');
    const menuItems = Array.from(document.querySelectorAll('#navigation-menu button'));
    const message = document.getElementById('message');
    const routes = {
      home:{page:'home'},
      live:{page:'live',kind:'global',title:'Transmissões ao vivo'},
      categories:{page:'categories',kind:'categoryDirectory',title:'Categorias'},
      events:{page:'events',kind:'liveEvents',title:'Eventos'}
    };
    const upcoming = {page:'events',kind:'upcomingEvents',title:'Eventos'};
    const destinations = {...routes};
    let route = routes.home, view = null, active = false, homeFocus = null, menuContext = null;
    const activeItem = () => menuItems.find(control=>control.dataset.page === route.page);
    const focusable = target => target?.isConnected && !target.disabled && !target.closest('[hidden],[inert]');
    const contentTarget = key => key && Array.from(pane.querySelectorAll('[data-focus]'))
      .find(target=>target.dataset.focus === key && focusable(target));
    const firstTarget = () => view
      ? view.toolbar[0] ?? view.grid.firstElementChild ?? (!view.more.hidden ? view.more : pane)
      : curated.firstTarget();

    function rememberFocus(target) {
      if (!target || !pane.contains(target)) return null;
      if (target.id) return {target, selector:'#' + CSS.escape(target.id)};
      if (target.dataset.focus) return {target, key:target.dataset.focus};
      const field = target.dataset.slug ? 'slug' : target.dataset.event ? 'event' : null;
      if (!field) return {target};
      return {target, selector:'#' + CSS.escape(target.parentElement.closest('[id]').id) +
        ' [data-' + field + '="' + CSS.escape(target.dataset[field]) + '"]'};
    }

    function findFocus(saved) {
      if (focusable(saved?.target)) return saved.target;
      if (saved?.key) return contentTarget(saved.key);
      const replacement = saved?.selector && pane.querySelector(saved.selector);
      return focusable(replacement) ? replacement : null;
    }

    function showMenu(target = activeItem()) {
      if (!active || menuContext) return;
      menuContext = {
        focused:rememberFocus(document.activeElement) ??
          (view ? rememberFocus(contentTarget(view.focusKey)) : homeFocus),
        scroll:home.scrollTop
      };
      layer.setAttribute('role','dialog');
      layer.setAttribute('aria-modal','true');
      layer.setAttribute('aria-label','Menu principal');
      layer.classList.add('is-open');
      menuItems.forEach(control=>{ control.tabIndex = 0; });
      target.focus({preventScroll:true});
      pane.inert = true;
    }

    function hideMenu(restore = true) {
      if (!menuContext) return;
      const previous = menuContext;
      menuContext = null;
      pane.inert = false;
      layer.removeAttribute('role');
      layer.removeAttribute('aria-modal');
      layer.removeAttribute('aria-label');
      layer.classList.remove('is-open');
      updateMenuItems();
      if (restore) {
        home.scrollTop = previous.scroll;
        const saved = findFocus(previous.focused);
        const target = saved && saved !== pane ? saved : visibleTarget();
        (target ?? pane).focus({preventScroll:true});
      }
    }

    function updateMenuItems() {
      const current = activeItem();
      menuItems.forEach(control=>{
        if (control === current) control.setAttribute('aria-current','page');
        else control.removeAttribute('aria-current');
        control.tabIndex = control === current ? 0 : -1;
      });
    }

    function visibleTarget() {
      if (!view) return null;
      const {top,bottom} = home.getBoundingClientRect();
      return exploreRows().flat().find(target=>{
        const rect = target.getBoundingClientRect();
        return rect.top >= top && rect.bottom <= bottom;
      });
    }

    function menuKey(event) {
      if (!menuContext) return false;
      const code = event.keyCode;
      if (![9,13,37,38,39,40,461].includes(code) && event.key !== 'Escape') return false;
      event.preventDefault();
      const index = menuItems.indexOf(document.activeElement);
      if (code === 39 || code === 461 || event.key === 'Escape') {
        if (!event.repeat) hideMenu();
      } else if (code === 13) {
        if (!event.repeat) (menuItems[index] ?? activeItem()).click();
      } else if (code !== 37) {
        const step = code === 38 || (code === 9 && event.shiftKey) ? -1 : 1;
        const next = code === 9
          ? (index + step + menuItems.length) % menuItems.length
          : index + step;
        (index < 0 ? activeItem() : menuItems[next])?.focus({preventScroll:true});
      }
      return true;
    }

    function reveal(target) {
      if (!target) return;
      target.focus({preventScroll:true});
      if (target === pane) return;
      const rect = target.getBoundingClientRect();
      const viewport = home.getBoundingClientRect();
      const top = viewport.top + 12;
      const bottom = viewport.bottom - 12;
      if (rect.top < top) home.scrollTop += rect.top - top;
      else if (rect.bottom > bottom) home.scrollTop += rect.bottom - bottom;
    }

    function addImage(container,art,preferredSize) {
      const image = Object.assign(node('img'),{alt:'',decoding:'async',referrerPolicy:'no-referrer',hidden:true});
      image.onload = () => { if (image.hasAttribute('src')) image.hidden = false; };
      image.onerror = () => { image.hidden = true; };
      container.append(image);
      mountMedia(container,()=>{
        const width = container.clientWidth * Math.min(root.devicePixelRatio || 1,1.25);
        const variants = art?.variants;
        const url = preferredSize ? preferredSize(width) :
          variants?.find(value=>value.width >= width)?.url ?? variants?.at(-1)?.url ?? art?.src;
        setMedia(image,url);
      });
    }

    function setMedia(image,url) {
      if (url && url !== image.getAttribute('src')) image.src = url;
    }

    function mountMedia(target,load) {
      const current = view;
      current.media.set(target,load);
      current.observer.observe(target);
    }

    function releaseMedia(current,target) {
      if (!current.media.delete(target)) return;
      current.observer.unobserve(target);
      for (const image of target.querySelectorAll('img[src]')) {
        image.hidden = true;
        image.removeAttribute('src');
      }
    }

    function play(item, card) {
      api.selectStream(item);
      input.value = item.slug;
      open(card);
    }

    function categoryCard(item) {
      const card = button(null,'browse-card catalog-card');
      const art = node('span','catalog-art');
      const details = node('span','catalog-details');
      details.append(node('strong',null,item.name));
      if (item.viewers !== null) details.append(node('span',null,spectators(item.viewers)));
      card.append(art,details);
      addImage(art,item.art);
      card.addEventListener('click',()=>change({
        page:'categories',kind:'categoryStreams',id:item.id,title:item.name,category:item,parent:route
      },{focus:'parent'}));
      return card;
    }

    function eventCard(item,stale) {
      const destination = item.phase === 'live' && item.slug && item.streams !== 0;
      const card = destination ? button(null,'explore-event') : node('article','explore-event');
      if (!destination) card.tabIndex = 0;
      const art = node('span','explore-event-art');
      if (item.image) addImage(art,null,width=>
        item.image + '?width=' + (width <= 800 ? 800 : 1600) + ',format=webp,quality=75');
      const details = node('span','explore-event-details');
      const status = stale ? 'Status desatualizado' : item.phase === 'live' ? 'Ao vivo' : 'Em breve';
      const audience = !stale && item.phase === 'live' ? spectators(item.viewers) : null;
      details.append(node('span','explore-event-status',[status,audience].filter(Boolean).join(' · ')));
      details.append(node(destination ? 'strong' : 'h3','explore-event-title',item.title));
      if (item.description) details.append(node('span','explore-event-description',item.description));
      const info = [item.category,elapsed(item)].filter(Boolean).join(' · ');
      if (info) details.append(node('span','explore-meta',info));
      card.append(art,details);
      if (destination) card.addEventListener('click',()=>change({
        page:'events',kind:'eventStreams',id:item.slug,title:item.title,event:item,parent:route
      },{focus:'parent'}));
      return card;
    }

    function teardown() {
      if (!view) return;
      const current = view;
      view = null;
      current.observer.disconnect();
      for (const target of current.media.keys()) releaseMedia(current,target);
      pane.replaceChildren();
    }

    function viewState() {
      return {
        scroll:home.scrollTop,
        focus:view?.focusKey ?? route.saved?.focus
      };
    }

    function successMessage(state) {
      if (state.issue) return 'A listagem parou de avançar.';
      if (state.limited) return 'Limite de páginas desta variante atingido.';
      if (state.items.length) return '';
      if (route.kind === 'categoryDirectory') return 'Nenhuma categoria disponível.';
      if (route.kind === 'liveEvents') return 'Nenhum evento ao vivo disponível.';
      if (route.kind === 'upcomingEvents') return 'Nenhum evento programado disponível.';
      return 'Nenhuma transmissão ao vivo disponível.';
    }

    function errorMessage(error,items) {
      const reason = {
        http_429:'A Kick limitou as consultas. Aguarde antes de tentar novamente.',
        timeout:'A listagem demorou a responder.',
        http_403:'A Kick recusou a consulta.',
        network_or_cors:'Falha de conexão com a Kick.'
      }[error] ?? 'A listagem está indisponível.';
      return items.length ? 'Os resultados anteriores foram mantidos. ' + reason : reason;
    }

    function render(state) {
      const {grid,more,status,entries} = view;
      const focused = document.activeElement;
      const oldKey = grid.contains(focused) ? focused.dataset.focus : null;
      const oldIndex = oldKey ? Array.from(grid.children).indexOf(focused) : -1;
      const offset = oldKey ? focused.getBoundingClientRect().top : null;
      const keys = new Set();
      state.items.forEach((item,index)=>{
        const key = 'item:' + (item.slug ?? item.id);
        keys.add(key);
        const previous = entries.get(key);
        const stale = view.layout === 'events' && state.stale;
        let card = previous?.card;
        if (!previous || previous.item !== item || previous.stale !== stale) {
          if (view.layout === 'categories') card = categoryCard(item);
          else if (view.layout === 'events') card = eventCard(item,stale);
          else {
            card = makeStreamCard(item,mountMedia,setMedia);
            card.addEventListener('click',event=>play(item,event.currentTarget));
          }
          card.dataset.focus = key;
          if (previous) {
            for (const target of view.media.keys()) if (previous.card.contains(target)) releaseMedia(view,target);
            previous.card.remove();
          }
          entries.set(key,{card,item,stale});
        }
        if (grid.children[index] !== card) grid.insertBefore(card,grid.children[index] ?? null);
      });
      for (const [key,{card}] of entries) {
        if (keys.has(key)) continue;
        for (const target of view.media.keys()) if (card.contains(target)) releaseMedia(view,target);
        card.remove();
        entries.delete(key);
      }
      more.hidden = state.pending ? more.hidden : !state.error && (!state.pages || state.done);
      if (!state.pending) more.textContent = state.error ? 'Tentar novamente' : 'Carregar mais';
      status.textContent = state.pending ? (state.items.length ? 'Carregando mais…' : 'Carregando…') :
        state.error ? errorMessage(state.error,state.items) : state.pages ? successMessage(state) : '';
      if (oldKey) {
        const target = entries.get(oldKey)?.card ?? grid.children[Math.min(oldIndex,grid.children.length-1)];
        if (target) {
          if (document.activeElement !== target) target.focus({preventScroll:true});
          home.scrollTop += target.getBoundingClientRect().top - offset;
        } else (more.hidden ? pane : more).focus({preventScroll:true});
      }
    }

    async function load(more = false) {
      const current = view, query = route;
      const before = api.inspectExplore(query);
      if (current.loading) return;
      const anchor = document.activeElement;
      const oldItems = new Set(before.items.map(item=>item.slug ?? item.id));
      current.loading = true;
      current.more.setAttribute('aria-busy','true');
      const pending = api.loadExplore(query,{more});
      render(api.inspectExplore(query));
      try { await pending; }
      catch (_) { /* The manager retains last good data and records failures. */ }
      if (current !== view) return;
      current.loading = false;
      current.more.removeAttribute('aria-busy');
      const state = api.inspectExplore(query);
      render(state);
      if (anchor === current.more && (document.activeElement === anchor ||
          (current.more.hidden && document.activeElement === document.body)) && !state.error) {
        const added = state.items.find(item=>!oldItems.has(item.slug ?? item.id));
        reveal(current.entries.get('item:' + (added?.slug ?? added?.id))?.card ??
          current.grid.lastElementChild ?? pane);
      } else if (!menuContext && document.activeElement === pane) {
        reveal(firstTarget());
      }
    }

    function mount(restore,focus = null) {
      const region = node('section','explore-page');
      const heading = node('div','explore-heading');
      const title = node('h1',null,route.title);
      title.id = 'explore-title';
      region.setAttribute('aria-labelledby',title.id);
      heading.append(title);
      const category = route.category;
      const layout = route.kind === 'categoryDirectory' ? 'categories' :
        ['liveEvents','upcomingEvents'].includes(route.kind) ? 'events' : 'streams';
      const grid = node('div','explore-grid');
      grid.dataset.layout = layout;
      const more = button('Carregar mais','explore-more');
      more.hidden = true;
      more.dataset.focus = 'more';
      const status = node('p','explore-status');
      status.setAttribute('role','status');
      const toolbar = [];
      if (route.parent) {
        const back = button(route.page === 'events' ? 'Voltar aos eventos' : 'Voltar às categorias');
        back.dataset.focus = 'parent';
        back.addEventListener('click',()=>change(route.parent));
        toolbar.push(back);
      }
      if (layout === 'events') {
        for (const [label,destination] of [['Ao vivo',routes.events],['Próximos',upcoming]]) {
          const tab = button(label);
          tab.dataset.focus = destination.kind;
          tab.setAttribute('aria-pressed',String(route === destination));
          tab.addEventListener('click',()=>change(destination,{focus:destination.kind}));
          toolbar.push(tab);
        }
      }
      const actions = node('div','explore-actions');
      actions.append(...toolbar);
      if (toolbar.length) heading.prepend(actions);
      const meta = category ? spectators(category.viewers) : route.event?.category;
      if (meta) heading.append(node('p','explore-meta',meta));
      if (route.event?.description) heading.append(node('p','explore-meta',route.event.description));
      region.append(heading,grid,status,more);

      const media = new Map();
      const observer = new IntersectionObserver(entries=>{
        for (const {target,isIntersecting} of entries) {
          if (!isIntersecting || !media.has(target)) continue;
          media.get(target)();
          observer.unobserve(target);
        }
      },{root:home,rootMargin:'0px 0px 120px'});
      view = {grid,more,status,toolbar,layout,media,observer,entries:new Map(),loading:false,focusKey:route.saved?.focus};
      if (category?.art) {
        const figure = node('span','explore-category-art');
        heading.prepend(figure);
        addImage(figure,category.art);
      }
      more.addEventListener('click',()=>void load(true));
      pane.replaceChildren(region);
      render(api.inspectExplore(route));
      if (restore) restoreFocus(focus ?? route.saved?.focus);
      else home.scrollTop = 0;
      void load();
    }

    function restoreFocus(key) {
      const target = contentTarget(key);
      home.scrollTop = route.saved?.scroll ?? 0;
      if (target) target.focus({preventScroll:true});
      else reveal(firstTarget());
    }

    function change(next,{focus = null} = {}) {
      if (next === route) {
        if (focus) contentTarget(focus)?.focus({preventScroll:true});
        return;
      }
      const previous = route;
      if (previous === routes.home) {
        curated.suspend(next === routes.events);
        homePage.remove();
      } else {
        route.saved = viewState();
        const reuseCalendar = previous === routes.events && next === routes.home;
        api.cancelExplore(route,reuseCalendar);
        teardown();
      }
      route = next;
      destinations[next.page] = next;
      message.textContent = '';
      updateMenuItems();
      if (next === routes.home) {
        const previousFocus = homeFocus;
        pane.replaceChildren(homePage);
        curated.resume(true);
        const target = findFocus(previousFocus);
        if (target) target.focus({preventScroll:true});
        else reveal(firstTarget());
      } else {
        mount(true,focus);
      }
    }

    pane.addEventListener('focusin',event=>{
      if (route === routes.home && event.target !== pane) homeFocus = rememberFocus(event.target);
      else if (view && event.target.dataset.focus) view.focusKey = event.target.dataset.focus;
    });
    layer.querySelector('.navigation-shade').addEventListener('click',()=>hideMenu());
    layer.addEventListener('mousedown',event=>{ if (!menuContext && event.button === 0) event.preventDefault(); });
    layer.addEventListener('wheel',event=>{ if (menuContext) event.preventDefault(); },{passive:false});
    layer.addEventListener('touchmove',event=>{ if (menuContext) event.preventDefault(); },{passive:false});
    menuItems.forEach(control=>control.addEventListener('click',()=>{
      if (!menuContext) { showMenu(control); return; }
      const samePage = control.dataset.page === route.page;
      hideMenu(samePage);
      if (!samePage) change(destinations[control.dataset.page]);
    }));

    function exploreRows() {
      const {grid,toolbar,more} = view;
      const columns = Number(getComputedStyle(grid).getPropertyValue('--columns'));
      const cards = Array.from(grid.children);
      const rows = [toolbar];
      for (let index = 0; index < cards.length; index += columns) rows.push(cards.slice(index,index+columns));
      if (!more.hidden) rows.push([more]);
      return rows.filter(row=>row.length);
    }

    function arrow(code) {
      if (code < 37 || code > 40) return false;
      if (!view) {
        if (curated.arrow(code)) return true;
        if (code !== 37) return false;
        showMenu();
        return true;
      }
      const rows = exploreRows();
      const focused = document.activeElement;
      const rowIndex = rows.findIndex(row=>row.includes(focused));
      if (code === 37 && (rowIndex === -1 || rows[rowIndex][0] === focused)) {
        showMenu();
        return true;
      }
      if (rowIndex === -1) {
        reveal(firstTarget());
        return true;
      }
      const column = rows[rowIndex].indexOf(focused);
      if (code === 37 || code === 39) reveal(rows[rowIndex][column + (code === 37 ? -1 : 1)]);
      else {
        const row = rows[rowIndex + (code === 38 ? -1 : 1)];
        if (row) reveal(row[Math.min(column,row.length-1)]);
      }
      return true;
    }

    function back() {
      if (route.parent) { change(route.parent); return true; }
      if (route !== routes.home) { change(routes.home); return true; }
      if (document.activeElement === pane) return false;
      home.scrollTop = 0;
      pane.focus({preventScroll:true});
      return true;
    }

    return {
      ...curated,arrow,back,menuKey,
      activate(repeat) {
        const focused = document.activeElement;
        if (!home.contains(focused) || focused.disabled) return false;
        if (view || layer.contains(focused)) {
          if (focused.tagName !== 'BUTTON') return false;
          if (!repeat) focused.click();
          return true;
        }
        return curated.activate(repeat);
      },
      suspend() {
        if (!active) return;
        hideMenu();
        active = false;
        if (!view) curated.suspend();
        else {
          route.saved = viewState();
          api.cancelExplore(route);
          teardown();
        }
      },
      resume(restore = false) {
        if (active || document.hidden || home.hidden) return;
        active = true;
        if (route === routes.home) {
          curated.resume(restore);
          if (!restore) pane.focus({preventScroll:true});
        } else mount(restore);
      },
      snapshot:()=>({...curated.snapshot(),page:route.page,query:route.kind ?? null,menuOpen:!!menuContext,
        visibleCards:view?.grid.childElementCount ?? 0,media:view?.media.size ?? 0})
    };
  }
  root.KickDiscoveryNavigation = {create};
}(window));
