(function (root) {
  'use strict';
  const http = typeof module === 'object' && module.exports ? require('./kick-http') : root.KickHTTP;
  const languageCatalog = typeof module === 'object' && module.exports ? require('./kick-language') : root.KickLanguage;
  const {failure} = http;
  const limits = Object.freeze({pageSize:24, pages:3, cachedPages:6, cachedChannels:144, ttl:60000, timeout:6500});
  const endpoint = 'https://web.kick.com/api/v1/livestreams';
  const web = new URL(endpoint).origin;
  const profileOrigin = 'https://kick.com';
  const homepage = new URL('/',profileOrigin);
  const highlightsTTL = 900000, eventsTTL = 300000, failureTTL = 60000;
  const images = ['images.kick.com','files.kick.com','cdn.kick.com'];
  const text = (value, max) => typeof value === 'string' && value.trim() ? value.trim().slice(0,max) : null;
  const integer = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const id = value => integer(value) ?? (typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : null);
  const categoryId = value => /^[1-9]\d{0,15}$/.test(String(value)) ? String(value) : null;
  const eventSlug = value => typeof value === 'string' && /^[a-z0-9][a-z0-9_-]{0,127}$/.test(value) ? value : null;
  const slug = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,25}$/.test(value) ? value.toLowerCase() : null;
  function imageURL(value, sizedThumbnail = false) {
    if (typeof value !== 'string' || value.length > 2048) return null;
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return null;
      if (images.includes(url.hostname) || (url.hostname === 'web.kick.com' &&
          /^\/api\/v1\/channels\/\d+\/thumbnail\.jpeg$/.test(url.pathname) &&
          (!url.search || (sizedThumbnail && /^\?height=(160|360|480|720|1080)$/.test(url.search)))) ||
          (url.hostname === 'content.kick.com' && !url.search &&
            /^\/public\/events\/(?:promo\/)?banners\/[a-f0-9-]{36}\.(?:png|jpe?g|webp)$/i.test(url.pathname))) return url.href;
    } catch (_) { /* An unavailable image leaves the card placeholder. */ }
    return null;
  }
  function thumbnail(value) {
    const src = imageURL(typeof value === 'string' ? value : value?.src ?? value?.url,true);
    const variants = new Map();
    if (typeof value?.srcset === 'string' && value.srcset.length <= 12000) {
      for (const entry of value.srcset.split(',')) {
        const match = /^\s*(\S+)\s+(\d{1,4})w\s*$/.exec(entry);
        const url = match && imageURL(match[1],true);
        if (url && +match[2] > 0 && +match[2] <= 1920 && variants.size < 8) variants.set(+match[2],url);
      }
    }
    if (!src && !variants.size) return null;
    return Object.freeze({src,variants:Object.freeze([...variants].sort((a,b)=>a[0]-b[0])
      .map(([width,url])=>Object.freeze({width,url})))});
  }
  function timestamp(value) {
    if (typeof value !== 'string' || value.length > 48 || !/^\d{4}-\d\d-\d\d[ T]/.test(value)) return null;
    let iso = value.replace(' ', 'T');
    if (!/(Z|[+-]\d\d:\d\d)$/i.test(iso)) iso += 'Z';
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  // A slug is required for opening a card. Playback knows it already from the request.
  function normalize(raw, knownSlug = null, obtainedAt = Date.now()) {
    if (!raw || typeof raw !== 'object') return null;
    const channel = raw.channel;
    const key = slug(knownSlug ?? channel?.slug ?? raw.slug);
    if (!key) return null;
    const category = raw.category ?? (Array.isArray(raw.categories) ? raw.categories[0] : null);
    return Object.freeze({
      channelId:id(channel?.id ?? raw.channel_id), streamId:id(raw.id), slug:key,
      idSource:knownSlug ? 'playback' : 'directory',
      name:text(channel?.username,80), avatar:imageURL(channel?.profile_pic),
      thumbnail:thumbnail(raw.thumbnail), title:text(raw.title ?? raw.session_title ?? raw.stream_title,1000),
      categoryId:id(category?.id), category:text(category?.name,120),
      description:text(raw.description,1000), language:text(raw.language,20),
      viewers:integer(raw.viewer_count) ?? integer(raw.viewers),
      showViewerCount:typeof raw.show_view_count === 'boolean' ? raw.show_view_count : null,
      startedAt:timestamp(raw.start_time ?? raw.created_at), state:'live', obtainedAt
    });
  }
  function merge(previous, next) {
    if (!previous) return next;
    if (!next) return previous;
    if (previous.slug !== next.slug) return next;
    const sameSource = previous.idSource === next.idSource;
    if (sameSource && previous.streamId !== null && next.streamId !== null &&
        String(previous.streamId) !== String(next.streamId)) return next;
    if (!sameSource && previous.startedAt && next.startedAt &&
        Math.abs(Date.parse(previous.startedAt) - Date.parse(next.startedAt)) > 60000) return next;
    const newer = previous.obtainedAt <= next.obtainedAt ? next : previous;
    const older = newer === next ? previous : next;
    const fields = {};
    for (const key of Object.keys(newer)) fields[key] = newer[key] ?? older[key];
    if (!sameSource && previous.idSource === 'directory' && previous.streamId !== null) {
      fields.streamId = previous.streamId;
      fields.idSource = previous.idSource;
    }
    if (older.thumbnail?.variants.length && !newer.thumbnail?.variants.length) fields.thumbnail = older.thumbnail;
    return Object.freeze(fields);
  }
  function cardInfo(stream) {
    if (!stream) return undefined;
    const {name, avatar, title, category, description, startedAt} = stream;
    return {name,avatar,title,category,description,startedAt,
      viewers:stream.showViewerCount === false ? null : stream.viewers};
  }
  function retryDeadline(header, now) {
    if (!header) return now + 60000;
    const time = /^\d+$/.test(header) ? now + Number(header)*1000 : Date.parse(header);
    return Number.isFinite(time) ? Math.max(time,now) : now + 60000;
  }
  function cmsBanner(value) {
    if (!value || value.length > 2048) return null;
    try {
      const url = new URL(value);
      if (url.origin === 'https://cms.kick.com' && !url.username && !url.password && !url.hash &&
          /^\/api\/event-banner-media\/file\/[^/]+\.(?:png|jpe?g|webp)$/i.test(url.pathname) &&
          !/%(?:2f|5c)/i.test(url.pathname) && url.search === '?prefix=media%2Fevent-banner') return url.href;
    } catch (_) { /* Ignore malformed media URLs. */ }
    return null;
  }
  function parseHighlights(html) {
    const template = root.document.createElement('template');
    template.innerHTML = html;
    const nodes = template.content.querySelectorAll('main [style*="/api/event-banner-media/file/"]');
    const items = [], seen = new Set();
    for (const node of nodes) {
      const background = /background-image\s*:\s*url\(\s*(["'])(.*?)\1\s*\)/i.exec(node.getAttribute('style'));
      const image = cmsBanner(background?.[2]);
      const title = text(node.querySelector('[aria-label="Announcement"], [aria-label="Event"]')?.textContent,160);
      if (!image || !title || seen.has(image)) continue;
      seen.add(image);
      items.push({image,title});
      if (items.length === 6) break;
    }
    return items;
  }
  function checkedCursor(value) {
    if (value == null || value === '') return null;
    if (typeof value !== 'string' || value.length > 2048) throw failure('invalid_contract','Cursor inválido.');
    return value;
  }
  function parseRows(rows, maximum, convert, allowFilteredEmpty = false) {
    if (!Array.isArray(rows) || rows.length > maximum) throw failure('invalid_contract','Formato da listagem desconhecido.');
    const items = rows.map(convert).filter(Boolean);
    if (!allowFilteredEmpty && rows.length && !items.length) throw failure('invalid_contract','A lista não trouxe registros válidos.');
    return items;
  }
  function normalizeEvent(event) {
    const key = id(event?.id);
    const title = text(event?.translated_title,160) ?? text(event?.title,160);
    if (key === null || !title || event.is_draft !== false || !['live','pre','post'].includes(event.phase)) return null;
    const promo = imageURL(event.assets?.promo_banner);
    return {
      id:key, slug:eventSlug(event.slug), phase:event.phase, promo, image:promo ?? imageURL(event.assets?.banner), title,
      viewers:integer(event.view_count), streams:integer(event.num_livestreams),
      description:text(event.translated_description,600) ?? text(event.description,600),
      category:text(event.category?.name,100), start:timestamp(event.start_time), end:timestamp(event.end_time)
    };
  }
  function normalizeCategory(row) {
    const key = categoryId(row?.id), name = text(row?.name,120);
    if (!key || !name) return null;
    const art = thumbnail({src:row.banner?.url,srcset:row.banner?.responsive});
    return {id:key,name,viewers:integer(row.viewers),art};
  }
  function create({request = http.request, now = Date.now, parsePromotions = parseHighlights} = {}) {
    const pages = new Map(), channels = new Map(), promotions = new Map(), calendar = new Map();
    const categoryPages = new Map(), eventStreamPages = new Map();
    const active = new Map(), retryAt = new Map(), denied = new Map();
    const scopes = ['live','categories','highlights','calendar','global','categoryStreams','categoryDirectory','eventStreams'];
    const metrics = Object.fromEntries(scopes.map(scope=>[scope,{
      httpStarted:0,httpResponses:0,httpNonOk:0,succeeded:0,failures:0,cacheHits:0,cacheMisses:0,
      cachedFailures:0,deduplicated:0,cancelled:0,requestInvalidations:0,cacheExpired:0,evictions:0,blocked:0
    }]));
    const metadataMetrics = {hits:0,misses:0,expired:0,evictions:0};
    function save(cache, key, value, capacity, expires, counts) {
      cache.delete(key);
      cache.set(key,{value,expires});
      if (cache.size > capacity) {
        cache.delete(cache.keys().next().value);
        counts.evictions++;
      }
    }
    function read(cache, key, onExpire) {
      const entry = cache.get(key);
      if (!entry) return null;
      cache.delete(key);
      if (now() >= entry.expires) {
        onExpire();
        return null;
      }
      cache.set(key,entry);
      return entry;
    }
    function cancel(scope) {
      for (const [key, pending] of active) {
        if (scope && scope !== pending.scope) continue;
        active.delete(key);
        metrics[pending.scope].cancelled++;
        pending.controller.abort();
      }
    }
    function fetchCached(url, {cache,capacity,ttl,parse,rateGroup,scope,circuit,retryDelay,requestOptions,reload = false}) {
      const key = url.href;
      const counts = metrics[scope];
      const inflight = active.get(key);
      if (inflight) {
        counts.deduplicated++;
        return inflight.promise;
      }
      if (reload && cache.delete(key)) counts.requestInvalidations++;
      const cached = read(cache,key,()=>{ counts.cacheExpired++; });
      if (cached) {
        counts.cacheHits++;
        if (cached.value.error) {
          counts.cachedFailures++;
          return Promise.reject(cached.value.error);
        }
        return Promise.resolve(cached.value);
      }
      counts.cacheMisses++;
      if (circuit && denied.has(circuit)) {
        counts.blocked++;
        return Promise.reject(failure(denied.get(circuit),'Consulta recusada.'));
      }
      if (now() < (retryAt.get(rateGroup) ?? 0)) {
        counts.blocked++;
        return Promise.reject(failure('http_429','Limite de consultas ativo.'));
      }
      const controller = new AbortController();
      const pending = {controller,scope,promise:null};
      active.set(key,pending);
      pending.promise = (async () => {
        try {
          await Promise.resolve();
          if (controller.signal.aborted) throw failure('cancelled','Consulta cancelada.');
          counts.httpStarted++;
          const response = await request(key,{
            signal:controller.signal,timeout:limits.timeout,...requestOptions,
            onStatus(status) {
              counts.httpResponses++;
              if (status < 200 || status >= 300) counts.httpNonOk++;
            }
          });
          if (controller.signal.aborted) throw failure('cancelled','Consulta cancelada.');
          const obtainedAt = now(), expires = obtainedAt + ttl;
          const parsed = parse(response,obtainedAt);
          const value = Object.freeze({...parsed,items:Object.freeze(parsed.items.map(Object.freeze)),obtainedAt,expires});
          save(cache,key,value,capacity,expires,counts);
          counts.succeeded++;
          return value;
        } catch (error) {
          if (controller.signal.aborted) throw failure('cancelled','Consulta cancelada.');
          counts.failures++;
          if (error.code === 'http_429' || error.retryAfter) {
            retryAt.set(rateGroup,Math.max(retryAt.get(rateGroup) ?? 0,retryDeadline(error.retryAfter,now())));
          }
          if (circuit && ['http_401','http_403'].includes(error.code)) denied.set(circuit,error.code);
          if (retryDelay) save(cache,key,{error},capacity,now() + retryDelay,counts);
          throw error;
        } finally {
          if (active.get(key) === pending) active.delete(key);
        }
      })();
      return pending.promise;
    }

    function metadataKey(language, value) { return `pt:${language ?? ''}:${value}`; }

    function page({language = null, categoryId:category = null, size = limits.pageSize, cursor = null, reload = false, scope:source = null} = {}) {
      const url = new URL(endpoint);
      const pageSize = Number.isSafeInteger(size) && size > 0 && size <= limits.pageSize ? size : limits.pageSize;
      const validCategory = categoryId(category);
      const contentLanguage = languageCatalog.exact(language)?.code ?? null;
      url.searchParams.set('limit',String(pageSize));
      url.searchParams.set('sort','viewer_count_desc');
      url.searchParams.set('display_language','pt');
      if (contentLanguage) url.searchParams.set('language',contentLanguage);
      if (validCategory) url.searchParams.set('category_id',validCategory);
      if (cursor) url.searchParams.set('after',cursor);
      const scope = source ?? (validCategory ? 'categories' : 'live');
      return fetchCached(url,{
        cache:pages,capacity:limits.cachedPages,ttl:limits.ttl,rateGroup:'directory',
        scope,reload,
        circuit:scope === 'categories' && contentLanguage ? 'filteredDirectory' :
          ['global','categoryStreams'].includes(scope) ? scope : null,
        parse(response,obtainedAt) {
          const data = response?.data, rows = data?.livestreams;
          const next = checkedCursor(data?.pagination?.next_cursor);
          if (!Array.isArray(rows) || rows.length > pageSize) {
            throw failure('invalid_contract','Formato da listagem desconhecido.');
          }
          const items = rows.map(row => normalize(row,null,obtainedAt)).filter(Boolean);
          if (rows.length && !items.length) throw failure('invalid_contract','A lista não trouxe canais válidos.');
          for (const item of items) {
            if (contentLanguage && languageCatalog.exact(item.language)?.code !== contentLanguage) continue;
            if (validCategory && String(item.categoryId) !== validCategory) continue;
            const key = metadataKey(contentLanguage,item.slug);
            const previous = read(channels,key,()=>{ metadataMetrics.expired++; });
            const combined = merge(previous?.value,item);
            const expires = obtainedAt + limits.ttl;
            save(channels,key,combined,limits.cachedChannels,
              combined !== item && previous ? Math.min(previous.expires,expires) : expires,metadataMetrics);
          }
          return {items,cursor:next || null};
        }
      });
    }
    function highlights() {
      return fetchCached(homepage,{
        cache:promotions,capacity:1,ttl:highlightsTTL,rateGroup:'highlights',scope:'highlights',
        circuit:'highlights',retryDelay:highlightsTTL,parse:html=>({items:parsePromotions(html)}),
        requestOptions:{type:'html',maxBytes:1048576}
      });
    }
    function categoryDirectory(pageNumber = 1, reload = false) {
      const url = new URL('/api/v1/subcategories',profileOrigin);
      url.searchParams.set('limit',String(limits.pageSize));
      url.searchParams.set('page',String(pageNumber));
      return fetchCached(url,{
        cache:categoryPages,capacity:8,ttl:eventsTTL,rateGroup:'categoryDirectory',scope:'categoryDirectory',
        circuit:'categoryDirectory',retryDelay:failureTTL,reload,
        parse(raw) {
          if (raw?.current_page !== pageNumber) throw failure('invalid_contract','Página de categorias inesperada.');
          const items = parseRows(raw.data,limits.pageSize,normalizeCategory);
          // The backend sometimes returns internal hosts in these links. Only use the local page number.
          const cursor = raw.next_page_url && (!Number.isSafeInteger(raw.last_page) || pageNumber < raw.last_page)
            ? pageNumber + 1 : null;
          return {items,cursor};
        }
      });
    }
    function eventDirectory(status = 'live', cursor = '', reload = false) {
      if (!['live','upcoming'].includes(status)) throw failure('invalid_contract','Estado do evento inválido.');
      const url = new URL('/api/v1/events/browse',web);
      url.search = new URLSearchParams({status,cursor,display_language:'pt'});
      return fetchCached(url,{
        cache:calendar,capacity:10,ttl:eventsTTL,rateGroup:'calendar',scope:'calendar',
        circuit:'calendar',retryDelay:failureTTL,reload,
        parse:raw=>({items:parseRows(raw?.data?.events,100,normalizeEvent,true),cursor:checkedCursor(raw?.data?.next_cursor)})
      });
    }
    const homeEvents = new WeakMap();
    async function liveEventHighlights() {
      const page = await eventDirectory();
      if (!homeEvents.has(page)) {
        const seen = new Set();
        const items = [];
        for (const item of page.items) {
          if (item.phase !== 'live' || !item.promo || seen.has(String(item.id))) continue;
          seen.add(String(item.id));
          const {id,title,description,category,start,end,viewers} = item;
          items.push(Object.freeze({id,title,description,category,start,end,viewers,image:item.promo}));
          if (items.length === 6) break;
        }
        homeEvents.set(page,Object.freeze({...page,items:Object.freeze(items)}));
      }
      return homeEvents.get(page);
    }
    function eventStreams(key, cursor = null, reload = false) {
      if (!eventSlug(key)) throw failure('invalid_contract','Identificador do evento inválido.');
      const url = new URL('/api/v1/events/' + key + '/streams',web);
      if (cursor !== null) url.searchParams.set('cursor',cursor);
      url.searchParams.set('display_language','pt');
      return fetchCached(url,{
        cache:eventStreamPages,capacity:8,ttl:limits.ttl,rateGroup:'calendar',scope:'eventStreams',
        circuit:'eventStreams',retryDelay:failureTTL,reload,
        parse(raw,obtainedAt) {
          const rows = raw?.data?.streams;
          if (!Array.isArray(rows) || rows.length > 100) throw failure('invalid_contract','Formato dos canais do evento desconhecido.');
          const items = parseRows(rows.filter(row=>row?.livestream),100,row=>{
            return normalize({...row.livestream,channel:{...row.channel,username:row.user?.username,
              profile_pic:row.user?.profile_picture_url}},null,obtainedAt);
          });
          return {items,cursor:checkedCursor(raw.data?.next_cursor)};
        }
      });
    }
    return {
      page,cancel,highlights,liveEventHighlights,categoryDirectory,eventDirectory,eventStreams,
      metadata(value, language = null) {
        const entry = read(channels,metadataKey(language,slug(value)),()=>{ metadataMetrics.expired++; });
        metadataMetrics[entry ? 'hits' : 'misses']++;
        return entry?.value ?? null;
      },
      metrics: () => ({
        resources:Object.fromEntries(scopes.map(scope=>[scope,{
          ...metrics[scope],active:[...active.values()].filter(pending=>pending.scope === scope).length
        }])),
        metadata:{...metadataMetrics}
      }),
      stats: () => ({pages:pages.size,channels:channels.size,active:active.size,highlights:promotions.size,events:calendar.size,categoryPages:categoryPages.size,eventStreamPages:eventStreamPages.size})
    };
  }
  const api = {create,normalize,merge,cardInfo,imageURL,limits};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KickDiscovery = api;
}(globalThis));
