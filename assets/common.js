// Funções compartilhadas pelo site e pelo app
(function () {
  const C = window.SDB || {};

  async function api(path, { method = 'GET', body, token } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const r = await fetch(`/api/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.erro || 'Algo deu errado. Tente de novo.'), { status: r.status, campo: data.campo || null });
    return data;
  }

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };

  // Navegação: no site real muda de página; na demonstração (artefato) troca a tela
  const DEMO = window.SDB_DEMO || null;
  const ir = (url) => { if (DEMO) DEMO.ir(url); else location.href = url; };
  const caminho = () => (DEMO ? DEMO.caminho() : location.pathname);
  const qs = (k) => new URLSearchParams(DEMO ? DEMO.busca() : location.search).get(k);

  // Token: vem pela URL (?t=) ou fica salvo no navegador
  function token() {
    const t = qs('t');
    if (t && /^[a-f0-9]{20,64}$/.test(t)) { store.set('sdb_token', t); return t; }
    const saved = store.get('sdb_token');
    if (saved && /^[a-f0-9]{20,64}$/.test(saved)) return saved;
    if (saved !== null) store.del('sdb_token');
    return null;
  }

  function maskWhats(el) {
    el.addEventListener('input', () => {
      let d = el.value.replace(/\D/g, '').slice(0, 11);
      if (d.length > 6) el.value = `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`;
      else if (d.length > 2) el.value = `(${d.slice(0, 2)}) ${d.slice(2)}`;
      else el.value = d;
    });
  }
  function maskCpf(el) {
    el.addEventListener('input', () => {
      const d = el.value.replace(/\D/g, '').slice(0, 11);
      el.value = d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
    });
  }

  function toast(msg, ms = 3500) {
    let t = document.querySelector('.toast');
    if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('on');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), ms);
  }

  function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function quando(iso) {
    return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      .format(new Date(iso)).replace(',', '').replace(/(\d{2}):(\d{2})/, (m, h, mi) => mi === '00' ? `${h}h` : `${h}h${mi}`);
  }

  function brl(v) { return Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }); }

  // Meta Pixel + GA4 (via GTM/gtag)
  const GA4_MAP = { Lead: 'generate_lead', InitiateCheckout: 'begin_checkout', ViewContent: 'view_item' };
  function pixel(ev, params, eventID) {
    if (/^\/admin/.test(location.pathname)) return; // painel não entra na medição
    // Tag Manager: o mesmo evento vai para o dataLayer (ex.: sdb_Lead, sdb_InitiateCheckout), com o mesmo event_id
    if (ev && window.dataLayer) window.dataLayer.push({ event: 'sdb_' + ev, sdb_event_id: eventID || null, ...(params || {}) });
    if (ev && typeof window.gtag === 'function') {
      const gaEv = GA4_MAP[ev] || ('sdb_' + ev);
      const gaP = { currency: params?.currency || 'BRL', value: Number(params?.value || 0), transport_type: 'beacon' };
      if (params?.content_name) gaP.items = [{ item_name: params.content_name }];
      if (eventID) gaP.event_id = eventID;
      window.gtag('event', gaEv, gaP);
    }
    if (!C.PIXEL_ID) return;
    if (!window.fbq) {
      !function (f, b, e, v, n, t, s) { if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments) }; if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = []; t = b.createElement(e); t.async = !0; t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s) }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
      fbq('init', C.PIXEL_ID); fbq('track', 'PageView');
    }
    if (ev) fbq('track', ev, params || {}, eventID ? { eventID } : undefined);
  }
  pixel();
  // Cookies da Meta (_fbp/_fbc) para a API de Conversões casar o cadastro com o clique no anúncio
  function cookieMeta() {
    const ck = (n) => { const m = document.cookie.match(new RegExp('(?:^|; )' + n + '=([^;]*)')); return m ? decodeURIComponent(m[1]) : undefined; };
    let fbc = ck('_fbc');
    const clid = qs('fbclid');
    if (!fbc && clid) fbc = `fb.1.${Date.now()}.${clid}`;
    return { fbp: ck('_fbp'), fbc };
  }

  // Links para os outros sites da casa (Barber School, Clube, Barbeearia) saem com UTM da Semana do Barbeiro,
  // para o Google Analytics/Pixel de lá saber que a pessoa veio daqui. Não mexe em link que já tem UTM.
  const CASA = /(^|\.)(barberschool\.com\.br|barbeearia\.com\.br)$/i;
  function comUtm(href, content) {
    try {
      const u = new URL(href, location.href);
      if (!CASA.test(u.hostname) || u.searchParams.has('utm_source')) return href;
      const area = document.getElementById('modAulas') || document.getElementById('fLogin') ? 'app' : 'site';
      u.searchParams.set('utm_source', 'semanadobarbeiro');
      u.searchParams.set('utm_medium', area);
      u.searchParams.set('utm_campaign', 'semana_do_barbeiro');
      if (content) u.searchParams.set('utm_content', String(content).slice(0, 60));
      return u.toString();
    } catch { return href; }
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (a && !document.getElementById('kpis')) { const n = comUtm(a.href, a.dataset.trackDetalhe || a.dataset.track || caminho()); if (n !== a.href) a.href = n; }
  }, true);

  // Número do suporte (Principal da roleta): vem do painel; o do config-publico.js é só reserva
  // Dados públicos do painel (WhatsApp do suporte, link do grupo...), buscados uma vez por página
  let cfgPromessa = null;
  function cfgPublica() {
    if (!cfgPromessa) cfgPromessa = fetch('/api/t?cfg=1', { cache: 'no-store' }).then(r => r.json()).catch(() => ({}));
    return cfgPromessa;
  }
  async function suporte() {
    const d = await cfgPublica();
    return (d && d.whatsapp) || C.WHATSAPP_NUMERO;
  }
  async function whatsLink(msg) {
    return `https://wa.me/${await suporte()}?text=${encodeURIComponent(msg || C.WHATSAPP_PALAVRA || 'SEMANA')}`;
  }
  // Preenche todo link marcado com data-suporte="mensagem"
  function ligarSuporte(raiz = document) {
    raiz.querySelectorAll('[data-suporte]').forEach(async (a) => { a.href = await whatsLink(a.dataset.suporte); a.target = '_blank'; a.rel = 'noopener'; });
  }
  setTimeout(() => ligarSuporte(), 0);

  // ---------- Rastreio (api/t): sessão anônima + campanha de origem ----------
  function limpaUtm(v) {
    if (!v) return null;
    let s = String(v).trim();
    if (/%[0-9a-f]{2}|\+\[|\]\+/i.test(s)) {
      s = s.replace(/\+/g, ' ');
      for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(s); i++) {
        try { const d = decodeURIComponent(s); if (d === s) break; s = d; } catch { break; }
      }
    }
    return s.replace(/\s+/g, ' ').trim() || null;
  }
  const UTM = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
  UTM.concat('origem').forEach(k => {
    const v = limpaUtm(qs(k));
    const ant = store.get('sdb_' + k);
    if (v && (!ant || /%[0-9a-f]{2}|\+\[/i.test(ant))) store.set('sdb_' + k, v);
  }); // primeira campanha que trouxe a pessoa (e corrige se ficou codificada no navegador)
  // Sem UTM no link: deduz a origem pelo link curto do canal (/ig, /dm, /zap...), pelo clique de anúncio (gclid/fbclid)
  // ou pelo site de onde a pessoa veio. Só na primeira visita (não sobrescreve uma origem já guardada).
  const CURTOS = { '/ig': ['instagram', 'bio'], '/dm': ['instagram', 'dm'], '/stories': ['instagram', 'stories'], '/yt': ['youtube', 'organico'], '/tt': ['tiktok', 'organico'], '/zap': ['whatsapp', 'grupo'], '/email': ['email', 'organico'] };
  function origemAuto() {
    if (qs('utm_source') || store.get('sdb_utm_source')) return null;
    const curto = CURTOS[location.pathname.replace(/\/+$/, '')];
    if (curto) return curto;
    if (qs('gclid')) return ['google', 'cpc'];
    let ref = '';
    try { ref = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, '') : ''; } catch {}
    if (/(^|\.)semanadobarbeiro\.com\.br$/.test(ref)) ref = '';
    const R = [[/(^|\.)instagram\.com$/, 'instagram'], [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'facebook'], [/(^|\.)google\./, 'google'], [/(^|\.)bing\.com$/, 'bing'],
      [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'], [/(^|\.)tiktok\.com$/, 'tiktok'], [/(^|\.)(whatsapp\.com|wa\.me)$/, 'whatsapp'], [/(^|\.)(t\.co|x\.com|twitter\.com)$/, 'twitter'],
      [/(^|\.)(linktr\.ee|lnk\.bio)$/, 'instagram'], [/(^|\.)barberschool\.com\.br$/, 'barberschool'], [/(^|\.)barbeearia\.com\.br$/, 'barbeearia']];
    for (const [re, src] of R) if (re.test(ref)) return [src, /linktr|lnk\.bio/.test(ref) ? 'bio' : 'organico'];
    if (qs('fbclid')) return ['instagram', 'organico']; // clique no app do Instagram/Facebook (o app não manda o site de origem)
    if (ref) return [ref.slice(0, 60), 'referral'];
    return null;
  }
  const auto = origemAuto();
  if (auto) { store.set('sdb_utm_source', auto[0]); store.set('sdb_utm_medium', auto[1]); }
  const cConvite = qs('c'); if (cConvite && /^[a-f0-9]{16,40}$/.test(cConvite)) store.set('sdb_contato', cConvite); // veio de um convite
  function sessao() {
    let s = store.get('sdb_sid');
    if (!s) { s = (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)).slice(0, 20); store.set('sdb_sid', s); }
    return s;
  }
  function track(tipo, detalhe) {
    try {
      if (document.getElementById('kpis')) return; // painel admin não entra no rastreio
      if (window.dataLayer) window.dataLayer.push({ event: 'sdb_' + tipo, sdb_detalhe: detalhe || null }); // Tag Manager (ex.: sdb_cta_clique)
      if (tipo !== 'visita' && typeof window.gtag === 'function') {
        window.gtag('event', 'sdb_' + tipo, { detail: detalhe || undefined, page_path: caminho(), transport_type: 'beacon' });
      }
      const area = document.getElementById('modAulas') || document.getElementById('fLogin') ? 'app' : 'site';
      const corpo = { tipo, sessao: sessao(), pagina: area + caminho(), detalhe: detalhe || null, token: store.get('sdb_token'), ref: document.referrer ? new URL(document.referrer).host : null };
      UTM.forEach(k => { corpo[k] = limpaUtm(qs(k) || store.get('sdb_' + k)); });
      const json = JSON.stringify(corpo);
      if (!DEMO && navigator.sendBeacon) navigator.sendBeacon('/api/t', new Blob([json], { type: 'application/json' }));
      else fetch('/api/t', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json, keepalive: true }).catch(() => {});
    } catch {}
  }
  // Visita de página (uma por carregamento) e cliques marcados com data-track="tipo"
  setTimeout(() => track('visita'), 0);
  document.addEventListener('click', (e) => { const el = e.target.closest && e.target.closest('[data-track]'); if (el) track(el.dataset.track, el.dataset.trackDetalhe || null); }, true);

  // Turma de quem se cadastra agora (mesma regra do servidor, api/_lib/turma.js): devolve a segunda-feira em UTC 00h
  function turma(ms = Date.now(), ate = 3) {
    const b = new Date(ms - 3 * 3600e3); // horário de Brasília
    const dow = b.getUTCDay(), seg = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate()) - ((dow + 6) % 7) * 864e5;
    return new Date(dow >= 1 && dow <= ate ? seg : seg + 7 * 864e5);
  }

  // Nome da promoção sazonal em vigor (ex.: "Black Friday") ou null quando acabou/não existe
  function promo() {
    const p = C.PROMO_SAZONAL;
    const fim = p && Date.parse(p.ate);
    return p && p.nome && Number.isFinite(fim) && Date.now() < fim ? String(p.nome) : null;
  }

  // Banner discreto de consentimento de cookies apenas nas páginas públicas (/site)
  (function initCookieBanner() {
    if (DEMO || store.get('sdb_cookies_ok') === '1' || token()) return; // quem já se cadastrou aceitou no formulário
    if (/^\/(app|admin)/.test(caminho())) return;
    const montar = () => {
      if (!document.body || document.getElementById('kpis') || document.getElementById('modAulas') || document.getElementById('fLogin') || document.getElementById('lgpd')) return;
      if (document.querySelector('.cookie-bar')) return;
      const bar = document.createElement('div');
      bar.className = 'cookie-bar';
      bar.setAttribute('role', 'dialog');
      bar.setAttribute('aria-label', 'Aviso de cookies');
      bar.innerHTML = '<span>Usamos cookies e identificadores de medição para melhorar sua experiência e acompanhar sua inscrição, conforme nossa <a href="/privacidade" target="_blank" rel="noopener">Política de privacidade</a> e <a href="/termos" target="_blank" rel="noopener">Termos de uso</a>.</span><button type="button" class="btn">Entendi</button>';
      bar.querySelector('button').onclick = () => { store.set('sdb_cookies_ok', '1'); bar.remove(); };
      document.body.appendChild(bar);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', montar, { once: true });
    else setTimeout(montar, 0);
  })();

  window.sdb = { cfgPublica, turma, track, cookieMeta, comUtm, api, store, qs, ir, caminho, DEMO, token, maskWhats, maskCpf, toast, esc, quando, brl, pixel, whatsLink, ligarSuporte, promo, C };
})();
