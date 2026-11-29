(function (root) {
  'use strict';

  const commonJS = typeof module === 'object' && module.exports;
  const adapter = commonJS ? require('./discovery-api') : root.KickDiscovery;
  const languageCatalog = commonJS ? require('./kick-language') : root.KickLanguage;
  const {limits} = adapter;
  const categorySize = 4, maxCategories = 8, refreshPeriod = 120000;
  const empty = Object.freeze([]);
  const explorePageLimit = 8, detailLimit = 4;
  const makeResource = () => ({
    items:empty, obtainedAt:null, expires:null, pending:null, error:null, revision:0,
    deduplicated:0, cancelled:0, invalidations:0, failures:0
  });
  const cancelled = () => Object.assign(new Error('Consulta cancelada.'),{code:'cancelled'});

  function create({now = Date.now, api = adapter.create({now}), preferences = null} = {}) {
    const resources = Object.fromEntries(['live','categories','highlights','calendar'].map(name=>[name,makeResource()]));
    const explore = new Map();
    const live = resources.live, categories = resources.categories;
    let language = null, liveGoal = 0, categoryQueue = null;
    function newFeed(selection = null) {
      return {selection,items:empty, pages:0, done:false, issue:null, cursor:null, cursorInvalid:false, cursors:new Set(),
        obtainedAt:null, expires:null};
    }
    let feed = newFeed();
    let preferenceChanges = 0;

    function snapshot(name) {
      const resource = resources[name];
      return Object.freeze({
        items:resource.items, obtainedAt:resource.obtainedAt, expires:resource.expires,
        stale:resource.expires !== null && now() >= resource.expires,
        pending:!!resource.pending, error:resource.error,
        ...(name === 'live' ? {selection:feed.selection,pages:feed.pages,done:feed.done,issue:feed.issue} : {}),
        ...(name === 'categories' ? {done:categoryQueue?.length === 0} : {})
      });
    }

    function run(resource, operation, result = value=>value) {
      if (resource.pending) {
        resource.deduplicated++;
        return resource.pending;
      }
      const check = () => { if (resource.pending !== pending) throw cancelled(); };
      const pending = Promise.resolve().then(() => {
        check();
        resource.error = null;
        return operation(check);
      }).catch(error => {
        check();
        if (error.code !== 'cancelled') {
          resource.error = error.code || 'unavailable';
          resource.failures++;
        }
        throw error;
      }).finally(() => {
        if (resource.pending === pending) resource.pending = null;
      }).then(result);
      resource.pending = pending;
      return pending;
    }

    function cancel(name) {
      for (const resource of name ? [resources[name]] : [...Object.values(resources),...explore.values()]) {
        if (resource.pending) resource.cancelled++;
        resource.pending = null;
      }
      api.cancel(name);
    }

    function publish(resource, items, obtainedAt, expires) {
      if (resource.items !== items || resource.obtainedAt !== obtainedAt) resource.revision++;
      resource.items = items;
      resource.obtainedAt = obtainedAt;
      resource.expires = expires;
    }

    function append(chain, page) {
      const slugs = new Set(chain.items.map(item=>item.slug));
      const streams = new Set(chain.items.filter(item=>item.streamId !== null).map(item=>String(item.streamId)));
      const items = page.items.filter(item=>{
        if (chain.selection && languageCatalog.exact(item.language)?.code !== chain.selection.code) return false;
        const id = item.streamId === null ? null : String(item.streamId);
        if (slugs.has(item.slug) || (id !== null && streams.has(id))) return false;
        slugs.add(item.slug);
        if (id !== null) streams.add(id);
        return true;
      });
      chain.issue = page.cursor && (chain.cursors.has(page.cursor) || !items.length) ? 'pagination_stalled' : null;
      const combined = [...chain.items,...items];
      if (chain.selection) combined.sort((a,b)=>(b.viewers ?? -1)-(a.viewers ?? -1));
      chain.items = Object.freeze(combined);
      if (!chain.pages) {
        chain.obtainedAt = page.obtainedAt;
        chain.expires = page.expires;
      }
      chain.pages++;
      chain.cursor = page.cursor;
      if (page.cursor) chain.cursors.add(page.cursor);
      chain.done = !!chain.issue || !page.cursor || chain.pages >= limits.pages;
    }

    function ensureLive(minimum = 1, {refresh = false} = {}) {
      const target = Math.max(1,Math.min(Number.isFinite(minimum) ? Math.ceil(minimum) : 1,limits.pageSize * limits.pages));
      if (live.pending) {
        liveGoal = Math.max(liveGoal,target);
        live.deduplicated++;
        return live.pending;
      }
      const stale = snapshot('live').stale;
      if (!(refresh && stale) && (feed.done || feed.items.length >= target)) return Promise.resolve(snapshot('live'));
      liveGoal = target;
      return run(live,async check=>{
        // Commit a replacement chain only after its requested range is available.
        const restart = stale || feed.cursorInvalid;
        const chain = restart ? newFeed(feed.selection) : feed;
        while (!chain.done && chain.items.length < liveGoal) {
          let page;
          try {
            page = await api.page({language:chain.selection?.code,cursor:chain.cursor,
              reload:feed.cursorInvalid || (restart && !!chain.cursor)});
          }
          catch (error) {
            check();
            if (chain.cursor && error.code === 'http_400' && !feed.cursorInvalid) {
              feed.cursorInvalid = true;
              live.invalidations++;
            }
            throw error;
          }
          check();
          append(chain,page);
          if (chain === feed) publish(live,chain.items,chain.obtainedAt,chain.expires);
        }
        if (restart && stale && !feed.cursorInvalid) live.invalidations++;
        feed = chain;
        publish(live,chain.items,chain.obtainedAt,chain.expires);
      },()=>snapshot('live'));
    }

    function setHomeLocale(locale) {
      const selection = languageCatalog.resolve(locale) ?? languageCatalog.exact('en');
      if (feed.selection === selection) return false;
      if (feed.pages || live.pending) live.invalidations++;
      cancel('live');
      feed = newFeed(selection);
      publish(live,empty,null,null);
      live.error = null;
      resetCategories();
      return true;
    }

    function matches(item, preferred) {
      return !!preferred && item.language?.toLowerCase().split('-')[0] === preferred;
    }

    function setPreferences(value) {
      const next = value?.language ?? null;
      if (language === next) return false;
      language = next;
      preferenceChanges++;
      resetCategories();
      return true;
    }
    function resetCategories() {
      if (categoryQueue !== null || categories.pending) categories.invalidations++;
      cancel('categories');
      categoryQueue = null;
      publish(categories,empty,null,null);
      categories.error = null;
    }
    setPreferences(preferences);

    function nextCategory() {
      if (!categoryQueue?.length && categoryQueue !== null) return Promise.resolve(null);
      return run(categories,async check=>{
        const filtered = language === 'pt';
        if (!categoryQueue) {
          const source = filtered && feed.selection?.code !== language
            ? await api.page({language,scope:'categories'})
            : await ensureLive();
          check();
          const candidates = source.items.slice(0,limits.pageSize);
          const ranked = filtered ? candidates.filter(item=>matches(item,language)) :
            [...candidates.filter(item=>matches(item,language)),...candidates.filter(item=>!matches(item,language))];
          const groups = new Map();
          for (const item of ranked) {
            if (!item.categoryId || !item.category) continue;
            const key = String(item.categoryId);
            if (!groups.has(key)) {
              if (groups.size >= maxCategories) continue;
              groups.set(key,[]);
            }
            const group = groups.get(key);
            if (group.length < categorySize && !group.some(current=>current.slug === item.slug)) group.push(item);
          }
          categoryQueue = [...groups.values()];
          publish(categories,categories.items,source.obtainedAt,source.expires);
        }
        const seed = categoryQueue[0];
        if (!seed) return null;
        const key = String(seed[0].categoryId);
        let items = seed;
        let issue = null;
        if (filtered && items.length < categorySize) {
          try {
            const page = await api.page({language,categoryId:key,size:categorySize});
            check();
            const bySlug = new Map();
            for (const item of [...page.items.filter(item=>matches(item,language) && String(item.categoryId) === key),...seed]) {
              if (!bySlug.has(item.slug)) bySlug.set(item.slug,item);
            }
            items = [...bySlug.values()].slice(0,categorySize);
          } catch (error) {
            check();
            issue = error.code || 'unavailable';
            categories.error = issue;
            categories.failures++;
          }
        }
        const row = Object.freeze({id:key,title:seed[0].category,items:Object.freeze(items),issue});
        categoryQueue.shift();
        publish(categories,Object.freeze([...categories.items,row]),categories.obtainedAt,categories.expires);
        return row;
      });
    }

    function refreshSection(name, fetch) {
      const resource = resources[name];
      if (resource.expires !== null && now() < resource.expires) return Promise.resolve(resource.items);
      return run(resource,async check=>{
        const value = await fetch();
        check();
        publish(resource,value.items,value.obtainedAt,value.expires);
        return value.items;
      });
    }

    const events = ()=>refreshSection('calendar',api.liveEventHighlights);
    function observeEvents(onUpdate) {
      let observing = true;
      const timer = setInterval(async()=>{
        try { await events(); }
        catch (_) { /* The last successful snapshot remains available. */ }
        if (observing) onUpdate(snapshot('calendar'));
      },refreshPeriod);
      return ()=>{
        observing = false;
        clearInterval(timer);
      };
    }

    function queryResource(query) {
      const key = query.id ? query.kind + ':' + query.id : query.kind;
      let resource = explore.get(key);
      explore.delete(key);
      if (!resource) resource = {...makeResource(),...newFeed(),kind:query.kind,limited:false};
      explore.set(key,resource);
      const details = [...explore].filter(([,entry])=>['categoryStreams','eventStreams'].includes(entry.kind));
      if (details.length > detailLimit) {
        const evicted = details.find(([,entry])=>!entry.pending);
        if (evicted) explore.delete(evicted[0]);
      }
      return resource;
    }

    const needsOrder = query => query.kind === 'global' || query.kind === 'categoryStreams';
    function fetchExplore(query, cursor, reload) {
      switch (query.kind) {
        case 'global': return api.page({cursor,reload,scope:'global'});
        case 'categoryStreams': return api.page({categoryId:query.id,cursor,reload,scope:'categoryStreams'});
        case 'categoryDirectory': return api.categoryDirectory(cursor ?? 1,reload);
        case 'liveEvents': return api.eventDirectory('live',cursor ?? '',reload);
        case 'upcomingEvents': return api.eventDirectory('upcoming',cursor ?? '',reload);
        case 'eventStreams': return api.eventStreams(query.id,cursor,reload);
        default: throw new TypeError('Consulta de exploração desconhecida.');
      }
    }
    function exploreView(resource) {
      const {items,obtainedAt,expires,pending,error,done,issue,limited,pages} = resource;
      return Object.freeze({items,obtainedAt,stale:expires !== null && now() >= expires,pending:!!pending,error,done,issue,limited,pages});
    }
    const inspectExplore = query => exploreView(queryResource(query));
    function loadExplore(query, {more = false} = {}) {
      const resource = queryResource(query);
      const current = exploreView(resource);
      // Refresh a stale first page on entry. Keep a longer explored snapshot intact while paging.
      const refresh = current.stale && current.pages <= 1 && !more;
      if (resource.pending) return run(resource);
      if (current.pages && !refresh && !resource.cursorInvalid && (!more || current.done)) return Promise.resolve(current);
      return run(resource,async check=>{
        const restart = refresh || resource.cursorInvalid;
        let page;
        try { page = await fetchExplore(query,restart ? null : resource.cursor,resource.cursorInvalid); }
        catch (error) {
          check();
          if (resource.cursor && error.code === 'http_400') {
            resource.cursorInvalid = true;
            resource.invalidations++;
          }
          throw error;
        }
        check();
        const chain = restart ? newFeed() : resource;
        const keys = new Set(chain.items.map(item=>String(item.slug ?? item.id)));
        const streams = new Set(chain.items.map(item=>item.streamId).filter(value=>value != null).map(String));
        const additions = [];
        for (const item of page.items) {
          if (query.kind === 'categoryStreams' && String(item.categoryId) !== query.id) continue;
          if (query.kind === 'liveEvents' && item.phase !== 'live') continue;
          if (query.kind === 'upcomingEvents' && item.phase !== 'pre') continue;
          const key = String(item.slug ?? item.id);
          const stream = item.streamId == null ? null : String(item.streamId);
          if (keys.has(key) || (stream !== null && streams.has(stream))) continue;
          keys.add(key);
          if (stream !== null) streams.add(stream);
          additions.push(item);
        }
        const items = [...chain.items,...additions];
        if (needsOrder(query)) items.sort((a,b)=>(b.viewers ?? -1)-(a.viewers ?? -1));
        const stalled = page.cursor !== null && (chain.cursors.has(page.cursor) || (!additions.length && chain.pages > 0));
        chain.cursors.add(page.cursor);
        resource.cursors = chain.cursors;
        resource.cursor = page.cursor;
        resource.cursorInvalid = false;
        resource.pages = chain.pages + 1;
        resource.issue = stalled ? 'pagination_stalled' : null;
        resource.limited = !stalled && page.cursor !== null && resource.pages >= explorePageLimit;
        resource.done = stalled || page.cursor === null || resource.limited;
        publish(resource,Object.freeze(items),chain.obtainedAt ?? page.obtainedAt,chain.expires ?? page.expires);
      },()=>exploreView(resource));
    }

    function cancelExplore(query, keepCalendar = false) {
      const resource = queryResource(query);
      const scope = ['liveEvents','upcomingEvents'].includes(query.kind) ? 'calendar' : query.kind;
      if (resource.pending) resource.cancelled++;
      resource.pending = null;
      if (!keepCalendar || scope !== 'calendar') api.cancel(scope);
    }

    // Retain only the selected stream for playback, even if its directory expires while resolving HLS.
    let selectedStream = null;

    function diagnostics() {
      const counters = api.metrics();
      const time = now();
      return {
        language:{effective:language,directory:feed.selection?.code ?? null,categories:language === 'pt' ? 'pt' : null,display:'pt',
          changes:preferenceChanges},
        resources:Object.fromEntries(Object.entries(resources).map(([name,resource])=>{
          const {items,obtainedAt,expires,pending,stale,error,pages,done,issue} = snapshot(name);
          return [name,{
            count:items.length, ageMs:obtainedAt === null ? null : Math.max(0,time-obtainedAt),
            expiresInMs:expires === null ? null : expires-time,
            status:pending ? 'loading' : error ? 'error' : obtainedAt === null ? 'idle' :
              stale ? 'stale' : items.length ? 'ready' : 'empty',
            error,stale,revision:resource.revision,
            ...(name === 'live' ? {
              pages,issue,
              matching:feed.selection ? items.filter(item=>languageCatalog.exact(item.language)?.code === feed.selection.code).length : null,
              descending:items.every((item,i)=>i === 0 || (items[i-1].viewers ?? -1) >= (item.viewers ?? -1))
            } : {}),
            ...(done === undefined ? {} : {done}),
            ...counters.resources[name],
            sharedOperations:resource.deduplicated,cancelledOperations:resource.cancelled,
            invalidations:resource.invalidations,operationFailures:resource.failures
          }];
        })),
        exploration:Object.fromEntries([...explore].map(([key,entry])=>[key,{
          count:entry.items.length,pages:entry.pages,done:entry.done,issue:entry.issue,
          pending:!!entry.pending,error:entry.error,deduplicated:entry.deduplicated,cancelled:entry.cancelled
        }])),
        cache:{...api.stats(),metadata:counters.metadata}
      };
    }

    return {
      snapshot,ensureLive,nextCategory,setPreferences,setHomeLocale,cancel,diagnostics,
      inspectExplore,loadExplore,cancelExplore,
      selectStream: item => { selectedStream = item; },
      highlights:()=>refreshSection('highlights',api.highlights),
      events,observeEvents,
      metadata:slug=>(selectedStream?.slug === slug ? selectedStream : null) ?? api.metadata(slug,feed.selection?.code) ?? (language === 'pt' && feed.selection?.code !== 'pt' ? api.metadata(slug,language) : null),
      stats:()=>({...api.stats(),live:live.items.length,categories:categories.items.length,
        categoryCards:categories.items.reduce((count,row)=>count + row.items.length,0),
        queuedCategoryCards:categoryQueue?.reduce((count,row)=>count + row.length,0) ?? 0})
    };
  }

  if (commonJS) module.exports = {create};
  else root.KickDiscoveryManager = {create};
}(globalThis));
