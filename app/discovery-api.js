(function (root) {
  'use strict';
  const http = typeof module === 'object' && module.exports ? require('./kick-http') : root.KickHTTP;
  const {failure} = http;
  const limits = Object.freeze({pageSize:24, pages:3, cachedPages:6, cachedChannels:144, ttl:60000, timeout:6500});
  const endpoint = 'https://web.kick.com/api/v1/livestreams';
  const web = new URL(endpoint).origin;
  const profileOrigin = 'https://kick.com';
  const calendarURL = new URL('/api/v1/events/browse?status=live&cursor=&display_language=pt',web);
  const homepage = new URL('/',profileOrigin);
  const historyTTL = 60000, highlightsTTL = 900000, failureTTL = 60000;
  const images = ['images.kick.com','files.kick.com','cdn.kick.com'];
  const text = (value, max) => typeof value === 'string' && value.trim() ? value.trim().slice(0,max) : null;
  const integer = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
  const id = value => integer(value) ?? (typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : null);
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
            /^\/public\/events\/banners\/[a-f0-9-]{36}\.(?:png|jpe?g|webp)$/i.test(url.pathname))) return url.href;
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
  function normalizeProfile(raw, key, obtainedAt) {
    if (slug(raw?.slug) !== key || !Object.hasOwn(raw, 'livestream')) {
      throw failure('invalid_contract', 'Formato do perfil desconhecido.');
    }
    const name = text(raw.user?.username,80), avatar = imageURL(raw.user?.profile_pic);
    if (raw.livestream === null) return {slug:key,name,avatar,state:'offline',obtainedAt};
    const live = raw.livestream;
    if (live?.is_live !== true || id(live.id) === null) {
      throw failure('invalid_contract', 'Estado da transmissão desconhecido.');
    }
    const channelId = integer(raw.id);
    const stream = normalize({...live,channel:{id:channelId,username:name,profile_pic:avatar},
      language:live.lang_iso ?? live.language},key,obtainedAt);
    if (stream.thumbnail || channelId === null) return stream;
    const src = web + '/api/v1/channels/' + channelId + '/thumbnail.jpeg?height=360';
    return Object.freeze({...stream,thumbnail:thumbnail(src)});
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
  function calendarHighlights(raw) {
    const rows = raw?.data?.events;
    if (!Array.isArray(rows) || rows.length > 100) throw failure('invalid_contract','Formato dos eventos desconhecido.');
    const seen = new Set(), items = [];
    for (const event of rows) {
      if (event?.phase !== 'live' || event.is_draft !== false) continue;
      const image = event.assets?.promo_banner;
      const validImage = typeof image === 'string' &&
        /^https:\/\/content\.kick\.com\/public\/events\/promo\/banners\/[a-f0-9-]{36}\.(?:png|jpe?g|webp)$/i.test(image);
      const key = id(event.id);
      const title = text(event.translated_title,160) ?? text(event.title,160);
      if (!validImage || key === null || !title || seen.has(key)) continue;
      seen.add(key);
      items.push({id:key,image,title,viewers:integer(event.view_count),
        description:text(event.translated_description,600) ?? text(event.description,600),
        category:text(event.category?.name,100), start:timestamp(event.start_time), end:timestamp(event.end_time)});
      if (items.length === 5) break;
    }
    return items;
  }
  function create({request = http.request, now = Date.now} = {}) {
    const pages = new Map(), channels = new Map(), statuses = new Map(), promotions = new Map(), calendar = new Map();
    const active = new Map(), retryAt = new Map(), denied = new Map();
    let revision = 0;
    function read(cache, key) {
      const entry = cache.get(key);
      if (!entry) return null;
      cache.delete(key);
      if (now() >= entry.expires) return null;
      cache.set(key,entry);
      return entry.value;
    }
    function save(cache, key, value, capacity, expires) {
      cache.delete(key);
      cache.set(key,{value,expires});
      if (cache.size > capacity) cache.delete(cache.keys().next().value);
    }
    function cancel() {
      revision++;
      for (const pending of active.values()) pending.controller.abort();
      active.clear();
    }
    function fetchCached(url, cache, capacity, ttl, parse, rateGroup, circuit = null, onFailure = null, requestOptions = {}) {
      const key = url.href;
      const inflight = active.get(key);
      if (inflight) return inflight.promise;
      const cached = read(cache,key);
      if (cached) return Promise.resolve(cached);
      if (circuit && denied.has(circuit)) return Promise.reject(failure(denied.get(circuit),'Consulta recusada.'));
      if (now() < (retryAt.get(rateGroup) ?? 0)) return Promise.reject(failure('http_429','Limite de consultas ativo.'));
      const controller = new AbortController();
      const pending = {controller,promise:null};
      active.set(key,pending);
      pending.promise = (async () => {
        try {
          const response = await request(key,{signal:controller.signal,timeout:limits.timeout,...requestOptions});
          if (controller.signal.aborted) throw failure('cancelled','Consulta cancelada.');
          const obtainedAt = now(), expires = obtainedAt + ttl;
          const value = parse(response,obtainedAt,expires);
          save(cache,key,value,capacity,expires);
          return value;
        } catch (error) {
          if (controller.signal.aborted) throw failure('cancelled','Consulta cancelada.');
          if (error.code === 'http_429' || error.retryAfter) {
            retryAt.set(rateGroup,Math.max(retryAt.get(rateGroup) ?? 0,retryDeadline(error.retryAfter,now())));
          }
          if (circuit && ['http_401','http_403'].includes(error.code)) denied.set(circuit,error.code);
          if (!onFailure) throw error;
          const value = onFailure();
          save(cache,key,value,capacity,now() + (requestOptions.type === 'html' ? ttl : failureTTL));
          return value;
        } finally {
          if (active.get(key) === pending) active.delete(key);
        }
      })();
      return pending.promise;
    }
    function fetchPage(url, size) {
      return fetchCached(url,pages,limits.cachedPages,limits.ttl,(response,obtainedAt,expires)=>{
        const data = response?.data, rows = data?.livestreams;
        const cursor = data?.pagination?.next_cursor ?? null;
        if (!Array.isArray(rows) || rows.length > size ||
            (cursor !== null && (typeof cursor !== 'string' || cursor.length > 2048))) {
          throw failure('invalid_contract','Formato da listagem desconhecido.');
        }
        const items = rows.map(row => normalize(row,null,obtainedAt)).filter(Boolean);
        if (rows.length && !items.length) throw failure('invalid_contract','A lista não trouxe canais válidos.');
        for (const item of items) {
          const previous = read(channels,item.slug);
          const combined = merge(previous,item);
          const validity = combined !== item && previous ? Math.min(expires,channels.get(item.slug).expires) : expires;
          save(channels,item.slug,combined,limits.cachedChannels,validity);
        }
        return {items,cursor:cursor || null,expires};
      },'directory',url.searchParams.has('language') ? 'filteredDirectory' : null);
    }
    function channelStatus(value, observed) {
      const key = slug(value);
      if (!key) return Promise.reject(failure('invalid_contract','Canal inválido.'));
      const url = new URL('/api/v2/channels/' + key,profileOrigin);
      const cached = read(statuses,url.href);
      const directory = read(channels,key);
      const newest = [observed,directory,cached].reduce((best,item) =>
        item?.slug === key && item.obtainedAt > (best?.obtainedAt ?? -Infinity) ? item : best,null);
      if (newest && now() - newest.obtainedAt < historyTTL) return Promise.resolve(newest);
      return fetchCached(url,statuses,5,historyTTL,(raw,obtainedAt)=>normalizeProfile(raw,key,obtainedAt),'profiles','profiles',()=>({slug:key,state:'unknown',obtainedAt:now()}));
    }
    function highlights() {
      return fetchCached(homepage,promotions,1,highlightsTTL,parseHighlights,'highlights','highlights',()=>[],
        {type:'html',maxBytes:1048576});
    }
    function liveEventHighlights() {
      return fetchCached(calendarURL,calendar,1,300000,calendarHighlights,'calendar','calendar',()=>[]);
    }
    function query({displayLanguage = 'pt', language = null, categoryId = null, size = limits.pageSize} = {}) {
      const base = new URL(endpoint);
      const validLanguage = value => typeof value === 'string' && /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,2}$/i.test(value);
      const pageSize = Number.isSafeInteger(size) && size > 0 && size <= limits.pageSize ? size : limits.pageSize;
      base.searchParams.set('limit',String(pageSize));
      base.searchParams.set('sort','viewer_count_desc');
      base.searchParams.set('display_language',validLanguage(displayLanguage) ? displayLanguage : 'pt');
      if (validLanguage(language)) base.searchParams.set('language',language);
      if (/^[1-9]\d{0,15}$/.test(String(categoryId))) base.searchParams.set('category_id',String(categoryId));
      const slugs = new Set(), streams = new Set(), cursors = new Set();
      let count = 0, cursor = null, done = false, pending = null, expires = 0;
      return {
        get done() { return done; },
        get expires() { return expires; },
        next() {
          if (pending?.revision === revision) return pending.promise;
          if (done) return Promise.resolve({items:[],done:true,issue:null});
          const url = new URL(base);
          if (cursor) url.searchParams.set('after',cursor);
          const result = fetchPage(url,pageSize);
          const attempt = {revision,promise:null};
          pending = attempt;
          attempt.promise = result.then(page => {
            if (revision !== attempt.revision) throw failure('cancelled','Consulta cancelada.');
            const items = page.items.filter(item => {
              const key = item.streamId === null ? null : String(item.streamId);
              if (slugs.has(item.slug) || (key !== null && streams.has(key))) return false;
              slugs.add(item.slug);
              if (key !== null) streams.add(key);
              return true;
            });
            const issue = page.cursor && (cursors.has(page.cursor) || !items.length) ? 'pagination_stalled' : null;
            if (!count) expires = page.expires;
            count++;
            cursor = page.cursor;
            if (cursor) cursors.add(cursor);
            done = !!issue || !cursor || count >= limits.pages;
            return {items,done,issue};
          }).finally(() => { if (pending === attempt) pending = null; });
          return attempt.promise;
        }
      };
    }
    return {query,cancel,channelStatus,highlights,liveEventHighlights,metadata: value => read(channels,value), busy: () => active.size > 0};
  }
  const api = {create,normalize,merge,cardInfo,imageURL,limits};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.KickDiscovery = api;
}(globalThis));
