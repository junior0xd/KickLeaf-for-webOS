(function (root) {
  'use strict';
  const numbers = new Intl.NumberFormat('pt-BR',{notation:'compact',maximumFractionDigits:1});
  const date = new Intl.DateTimeFormat('pt-BR',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});

  function period(item) {
    if (!item.start) return null;
    const start = new Date(item.start);
    const end = item.end && new Date(item.end);
    return end && end >= start ? date.formatRange(start,end) : `Desde ${date.format(start)}`;
  }

  function create({api,section,row,pagination,element,image,mountMedia,observeMedia,unmountMedia,setMedia,renderPagination,fallbackFocus}) {
    let items = [], page = 0, revision = 0, pending = false;
    const failedMedia = new Set();
    const pageCount = () => Math.ceil(items.length/2);
    const cards = () => section.hidden ? [] : Array.from(row.children);

    function card(item) {
      const node = element('article','event-card');
      node.tabIndex = 0;
      node.dataset.event = item.id;
      const backdrop = element('canvas','event-art-backdrop');
      backdrop.setAttribute('aria-hidden','true');
      const art = image();
      art.onload = () => {
        if (!node.isConnected || !art.hasAttribute('src')) return;
        art.hidden = false;
        const ratio = node.clientWidth / Math.max(1,node.clientHeight);
        backdrop.width = 256;
        backdrop.height = Math.max(1,Math.round(256 / Math.max(1,ratio)));
        const context = backdrop.getContext('2d');
        if (!context) return;
        const scale = Math.max(backdrop.width / art.naturalWidth,backdrop.height / art.naturalHeight);
        const width = art.naturalWidth * scale, height = art.naturalHeight * scale;
        context.drawImage(art,(backdrop.width-width)/2,(backdrop.height-height)/2,width,height);
      };
      art.onerror = () => {
        if (!node.isConnected || !art.hasAttribute('src')) return;
        failedMedia.add(item.image);
        items = items.filter(event=>event.id !== item.id);
        render();
      };
      const details = element('div','event-details');
      const metrics = element('div','event-metrics');
      metrics.append(element('span','event-live','Ao vivo'));
      if (item.viewers !== null) metrics.append(element('span',null,`${numbers.format(item.viewers)} espectadores`));
      details.append(metrics,element('h3','event-title',item.title));
      if (item.description) details.append(element('p','event-description',item.description));
      const when = period(item);
      if (item.category || when) {
        const meta = element('div','event-meta');
        if (item.category) meta.append(element('span',null,item.category));
        if (when) meta.append(element('span',null,when));
        details.append(meta);
      }
      node.append(backdrop,art,details);
      mountMedia(node,()=>{
        const width = node.clientWidth * (root.devicePixelRatio || 1);
        const variant = width <= 800 ? 800 : 1600;
        setMedia(art,`${item.image}?width=${variant},format=webp,quality=75`);
      });
      return node;
    }

    function render(focusIndex = null) {
      const focused = document.activeElement;
      const oldIndex = cards().indexOf(focused);
      const previousId = oldIndex < 0 ? null : focused.dataset.event;
      unmountMedia(row);
      section.hidden = !items.length;
      page = Math.max(0,Math.min(page,pageCount()-1));
      const first = Math.min(page*2,Math.max(0,items.length-2));
      const visible = items.slice(first,first+2).map(card);
      row.replaceChildren(...visible);
      visible.forEach(observeMedia);
      pagination.hidden = pageCount() < 2;
      pagination.setAttribute('aria-label',`Página ${page+1} de ${pageCount()}`);
      renderPagination(pagination,pageCount(),page);
      if (focusIndex !== null) visible[focusIndex]?.focus();
      else if (previousId) {
        const target = visible.find(node=>node.dataset.event === previousId) ?? visible[Math.min(oldIndex,visible.length-1)];
        if (target) target.focus({preventScroll:true});
        else fallbackFocus();
      }
    }

    async function refresh() {
      if (pending) return;
      pending = true;
      const ticket = revision;
      let result;
      try { result = await api.liveEventHighlights(); }
      catch (error) { if (error.code !== 'cancelled') result = []; }
      finally { if (ticket === revision) pending = false; }
      if (ticket !== revision || !result) return;
      result = result.filter(item=>!failedMedia.has(item.image));
      if (JSON.stringify(result) === JSON.stringify(items)) return;
      items = result;
      render();
    }

    return {
      cards,refresh,
      suspend:()=>{ revision++; pending = false; },
      advance:step=>{
        const target = page+step;
        if (target < 0 || target >= pageCount()) return;
        page = target;
        render(step > 0 ? 0 : 1);
      }
    };
  }

  root.KickEventHome = {create};
}(window));
