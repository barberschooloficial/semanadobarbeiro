// App de aulas da Semana do Barbeiro
(() => {
  const { api, store, qs, ir, caminho, token, maskWhats, maskCpf, toast, esc, quando, brl, pixel, C } = sdb;
  const promoNome = () => (typeof sdb.promo === "function" ? sdb.promo() : null); // Black Friday etc. (tolera common.js antigo em cache)
  // Etapas do funil que também vão para o Pixel da Meta (remarketing e otimização)
  const evMeta = (nome, params) => { try { pixel(); if (window.fbq) fbq('trackCustom', nome, params || {}); } catch {} };
  const $ = (id) => document.getElementById(id);
  let T = token();
  let estado = null;
  let desvio = 0; // diferença entre o relógio do servidor e o do celular
  const agora = () => Date.now() + desvio;
    const posHotmart = caminho().startsWith('/barberhub') || qs('pos') === 'hotmart';

  // ---------- Login ----------
  $('lnkCadastro').href = C.SITE_URL;
  maskWhats($('lw'));
  $('fLogin').addEventListener('submit', async (e) => {
    e.preventDefault(); $('lErro').textContent = '';
    try {
      const r = await api('entrar', { method: 'POST', body: { whatsapp: $('lw').value, email: $('le').value } });
      T = r.token; store.set('sdb_token', T); carregar();
    } catch (err) { $('lErro').textContent = err.message; }
  });

  function mostrarLogin() { $('main').hidden = true; $('appFooter').hidden = true; $('login').hidden = false; }

  function sair() {
    store.del('sdb_token');
    T = null; estado = null; modSel = null; aulaSel = null; playerChave = null;
    window.__roletaAutoDia = null; window.__bvMostrado = false;
    pararContagem('topo'); pararContagem('oferta'); pararContagem('cert'); pararPix();
    if ($('mBv').classList.contains('on')) fecharBv();
    if ($('mRoleta').classList.contains('on')) fecharRoletaPop();
    $('mCpf').classList.remove('on');
    $('player').innerHTML = ''; $('modAulas').innerHTML = '';
    $('lw').value = ''; $('le').value = ''; $('lErro').textContent = '';
    if (!sdb.DEMO && location.search) history.replaceState(null, '', location.pathname);
    mostrarLogin();
    toast('Você saiu da sua conta.');
  }
  if ($('btnSairRodape')) $('btnSairRodape').onclick = (e) => { e.preventDefault(); sair(); };

  // ---------- Carregar estado ----------
  async function carregar() {
    if (!T) return mostrarLogin();
    try {
      estado = await api(querOferta ? 'me?oferta=1' : 'me', { token: T }); // ?oferta=1: link da última chance (Bia)
      querOferta = false;
      desvio = Date.parse(estado.agora) - Date.now();
      if (!sdb.DEMO && estado.app_v && estado.app_v !== '20261204a') {
        const rk = 'sdb_v_' + estado.app_v;
        if (!sessionStorage.getItem(rk)) { sessionStorage.setItem(rk, '1'); location.reload(); return; }
      }
    } catch (err) {
      if (err.status === 401) { store.del('sdb_token'); T = null; return mostrarLogin(); }
      toast(err.message); return;
    }
    $('login').hidden = true; $('main').hidden = false; $('appFooter').hidden = false;
    render();
  }

  // ---------- Render ----------
  let modSel = null;      // módulo aberto nas abas
  let aulaSel = null;     // aula aberta no player
  let playerChave = null; // evita recarregar o vídeo a cada atualização
  const ticks = {};       // contadores ativos (topo e oferta)

  // Painel do topo: pode ser minimizado (fica só o progresso e um contador menor)
  function aplicarMini(mini) {
    $('painel').classList.toggle('mini', mini);
    $('btnMini').textContent = mini ? 'Expandir' : 'Minimizar';
    $('btnMini').setAttribute('aria-expanded', String(!mini));
  }
  aplicarMini(store.get('sdb_painel_mini') === '1');
  $('btnMini').onclick = () => { const mini = !$('painel').classList.contains('mini'); store.set('sdb_painel_mini', mini ? '1' : '0'); aplicarMini(mini); };

  function renderLive(s) {
    const lp = s?.live?.proxima;
    const t = agora();
    const aoVivo = !!(lp && (t >= Date.parse(lp.inicio) && t < Date.parse(lp.fim)));
    const card = $('liveCard'), btn = $('liveLink');
    if (card) card.classList.toggle('ao-vivo', aoVivo);
    $('liveProx').innerHTML = lp
      ? (aoVivo ? '<span class="live-badge"><i class="live-dot"></i> Ao vivo agora</span>' : `Próxima: <b>${esc(quando(lp.inicio))}</b>`)
      : '';
    btn.href = s?.live?.url || `https://www.instagram.com/${C.INSTAGRAM}/`;
    btn.dataset.track = 'live_clique';
    btn.className = aoVivo ? 'btn live-agora pulsa-cta' : 'btn';
    btn.textContent = aoVivo ? 'Ir para live' : 'Ir para o Instagram ↗';
  }

  function render() {
    const s = estado;
    $('ola').innerHTML = `<div class="ola-nome"><span>Olá,</span><b>${esc(s.aluno.primeiro_nome)}</b></div><button class="sair-btn" id="btnSair" type="button" aria-label="Sair da conta">Sair</button>`;
    $('btnSair').onclick = sair;
    $('progTxt').textContent = `${s.progresso.assistidas} de ${s.progresso.total} aulas`;
    $('progBar').style.width = `${s.progresso.total ? (s.progresso.assistidas / s.progresso.total) * 100 : 0}%`;
    $('liveHora').textContent = (s.live.horario || 'segunda e sexta, das 19h às 20h').replace(/^./, c => c.toUpperCase());
    renderLive(s);

    const grupoKey = 'sdb_grupo_entrou_' + (T ? T.slice(0, 12) : '1');
    const jaEntrouGrupo = !!(s.entrou_grupo || store.get(grupoKey));
    if (s.grupo_whatsapp_url && !jaEntrouGrupo) {
      $('grupoBox').hidden = false;
      $('grupoLink').href = s.grupo_whatsapp_url;
      $('grupoLink').onclick = () => { store.set(grupoKey, '1'); setTimeout(() => { $('grupoBox').hidden = true; }, 300); };
    } else {
      $('grupoBox').hidden = true;
    }

    renderModulos(s);
    renderProxima(s);
    renderOferta(s);
    renderSaibaMais(s);
    renderCert(s);
    renderBarberhub(s);
    renderPremios(s);
    renderBoasVindas(s);
    if (s.etapa === 'local' && !posHotmart) abrirLocal(s);
  }

  // ---------- Vídeo de boas-vindas (obrigatório antes da 1ª aula, se ligado no painel) ----------
  let bvChave = null, bvPlayer = null, bvTimer = null, bvLiberado = false;
  function carregarYT() {
    if (window.YT && window.YT.Player) return Promise.resolve(true);
    if (window.__ytPromessa) return window.__ytPromessa;
    window.__ytPromessa = new Promise((ok) => {
      const antes = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { if (antes) try { antes(); } catch {} ok(true); };
      const sc = document.createElement('script'); sc.src = 'https://www.youtube.com/iframe_api'; sc.onerror = () => ok(false);
      document.head.appendChild(sc);
      setTimeout(() => ok(!!(window.YT && window.YT.Player)), 8000);
    });
    return window.__ytPromessa;
  }
  function bvBotao(obrig) {
    const btn = $('bvFecharBtn');
    btn.disabled = obrig && !bvLiberado;
    btn.textContent = obrig && !bvLiberado ? 'Assista até o fim para liberar' : 'Ir para as aulas';
    $('bvAviso').textContent = obrig && !bvLiberado ? 'Este vídeo libera a sua primeira aula.' : 'Assista a este vídeo rápido antes de começar.';
  }
  async function liberarIntro() {
    if (bvLiberado) return;
    bvLiberado = true; bvBotao(true);
    sdb.track('boas_vindas_fim');
    try { await api('progresso', { method: 'POST', token: T, body: { acao: 'intro' } }); } catch {}
    toast('Pronto! Sua primeira aula está liberada.');
  }
  async function abrirBv(ytId, obrig = false) {
    if (!ytId) return;
    bvLiberado = false; bvBotao(obrig);
    $('mBv').classList.add('on');
    sdb.track('boas_vindas_video', obrig ? 'obrigatorio' : '');
    clearInterval(bvTimer);
    const iframeSimples = () => { $('bvVideo').innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(ytId)}?rel=0&modestbranding=1&playsinline=1" title="Boas-vindas — Semana do Barbeiro" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`; };
    if (!obrig) { iframeSimples(); return; }
    // Obrigatório: precisa do player do YouTube para saber quando o vídeo termina
    $('bvVideo').innerHTML = '<div id="bvPlayer"></div>';
    const ok = await carregarYT();
    if (!ok || !$('bvPlayer')) { // YouTube bloqueado: mostra o vídeo e libera depois de 90 s
      iframeSimples(); bvTimer = setTimeout(liberarIntro, 90000); return;
    }
    bvPlayer = new YT.Player('bvPlayer', {
      videoId: ytId, host: 'https://www.youtube-nocookie.com',
      playerVars: { rel: 0, modestbranding: 1, playsinline: 1 },
      events: { onStateChange: (e) => { if (e.data === YT.PlayerState.ENDED) liberarIntro(); } },
    });
    // Também libera quem chegou a 95% (alguns celulares não avisam o fim)
    bvTimer = setInterval(() => {
      try { const d = bvPlayer.getDuration(), t = bvPlayer.getCurrentTime(); if (d > 0 && t / d >= 0.95) { clearInterval(bvTimer); liberarIntro(); } } catch {}
    }, 2000);
  }
  function fecharBv() {
    const eraObrig = estado?.boas_vindas_obrigatorio;
    $('mBv').classList.remove('on');
    clearInterval(bvTimer); clearTimeout(bvTimer);
    try { bvPlayer?.destroy?.(); } catch {}
    bvPlayer = null;
    $('bvVideo').innerHTML = '';
    if (bvChave) store.set(bvChave, '1');
    if (eraObrig && bvLiberado) carregar(); // recarrega: os vídeos das aulas passam a vir do servidor
  }
  $('bvFechar').onclick = fecharBv;
  $('bvFecharBtn').onclick = () => { if (!$('bvFecharBtn').disabled) fecharBv(); };
  $('mBv').onclick = (e) => { if (e.target === $('mBv')) fecharBv(); };
  function renderBoasVindas(s) {
    const ytId = s.boas_vindas_youtube_id;
    if (!ytId) { $('bvReverWrap').hidden = true; return; }
    bvChave = 'sdb_bv_visto_' + (T ? T.slice(0, 12) : '1');
    $('bvReverWrap').hidden = false;
    $('btnBvRever').onclick = (e) => { e.preventDefault(); abrirBv(ytId, !!s.boas_vindas_obrigatorio); };
    if (s.etapa === 'local') return; // primeiro o estado e a cidade
    if (s.etapa === 'intro' && !window.__bvMostrado && !posHotmart) { window.__bvMostrado = true; abrirBv(ytId, true); return; }
    if (!store.get(bvChave) && !window.__bvMostrado && !posHotmart) {
      window.__bvMostrado = true;
      abrirBv(ytId);
    }
  }

  // ---------- Estado e cidade (primeira entrada no app) ----------
  const UFS = [['AC','Acre'],['AL','Alagoas'],['AP','Amapá'],['AM','Amazonas'],['BA','Bahia'],['CE','Ceará'],['DF','Distrito Federal'],['ES','Espírito Santo'],['GO','Goiás'],['MA','Maranhão'],['MT','Mato Grosso'],['MS','Mato Grosso do Sul'],['MG','Minas Gerais'],['PA','Pará'],['PB','Paraíba'],['PR','Paraná'],['PE','Pernambuco'],['PI','Piauí'],['RJ','Rio de Janeiro'],['RN','Rio Grande do Norte'],['RS','Rio Grande do Sul'],['RO','Rondônia'],['RR','Roraima'],['SC','Santa Catarina'],['SP','São Paulo'],['SE','Sergipe'],['TO','Tocantins']];
  const cidadesCache = {};
  async function carregarCidades(uf) {
    const inp = $('localCidade');
    inp.disabled = !uf; inp.placeholder = uf ? 'Digite a sua cidade' : 'Escolha o estado primeiro';
    $('localCidades').innerHTML = '';
    if (!uf) return;
    try {
      if (!cidadesCache[uf]) {
        const r = await fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${uf}/municipios?orderBy=nome`);
        cidadesCache[uf] = r.ok ? (await r.json()).map(c => c.nome) : [];
      }
      $('localCidades').innerHTML = cidadesCache[uf].map(n => `<option value="${esc(n)}">`).join('');
    } catch { /* sem a lista do IBGE a pessoa digita a cidade */ }
  }
  function abrirLocal(s) {
    if ($('mLocal').classList.contains('on')) return;
    const sel = $('localUf');
    if (sel.options.length < 2) sel.insertAdjacentHTML('beforeend', UFS.map(([v, n]) => `<option value="${v}">${n}</option>`).join(''));
    sel.value = s.aluno.uf || s.aluno.uf_sugerida || '';
    $('localCidade').value = s.aluno.cidade || '';
    carregarCidades(sel.value);
    sel.onchange = () => { $('localCidade').value = ''; carregarCidades(sel.value); };
    $('localErro').textContent = '';
    $('mLocal').classList.add('on');
    sdb.track('local_vista');
  }
  $('localForm').onsubmit = async (e) => {
    e.preventDefault();
    const uf = $('localUf').value, cidade = $('localCidade').value.replace(/\s+/g, ' ').trim();
    const lista = cidadesCache[uf];
    if (!uf) { $('localErro').textContent = 'Escolha o seu estado.'; return; }
    if (cidade.length < 2) { $('localErro').textContent = 'Escreva a sua cidade.'; return; }
    // Corrige maiúsculas/acentos pela lista do IBGE quando bate (ex.: "sao paulo" → "São Paulo")
    const norm = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const oficial = lista?.find(n => norm(n) === norm(cidade)) || cidade;
    const btn = $('localSalvar'); btn.disabled = true;
    try {
      await api('progresso', { method: 'POST', token: T, body: { acao: 'local', uf, cidade: oficial } });
      sdb.track('local_ok', uf);
      $('mLocal').classList.remove('on');
      await carregar();
    } catch (err) { $('localErro').textContent = err.message; }
    finally { btn.disabled = false; }
  };
  // O que falta antes da 1ª aula: abre a etapa pendente
  function abrirEtapa(s) {
    if (s.etapa === 'local') { abrirLocal(s); return true; }
    if (s.etapa === 'intro' && s.boas_vindas_youtube_id) { abrirBv(s.boas_vindas_youtube_id, true); return true; }
    return false;
  }

  // Agrupa as aulas em módulos (um por dia)
  function modulos(s) {
    const m = {};
    s.aulas.forEach(a => { (m[a.dia] = m[a.dia] || { dia: a.dia, aulas: [] }).aulas.push(a); });
    return Object.values(m).sort((x, y) => x.dia - y.dia).map(mod => {
      mod.abre = mod.aulas.map(a => a.libera_em).sort()[0];
      mod.liberado = mod.aulas.some(a => a.liberada);
      mod.feito = mod.aulas.every(a => a.assistida);
      mod.vistas = mod.aulas.filter(a => a.assistida).length;
      return mod;
    });
  }

  const dataCurta = (iso) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit' })
    .format(new Date(iso)).replace('.', '').replace(',', '');

  function renderModulos(s) {
    pararContagem('modulo');
    const mods = modulos(s);
    const liberados = mods.filter(m => m.liberado);
    if (modSel == null || !mods.find(m => m.dia === modSel)) modSel = (liberados.find(m => !m.feito) || liberados[0] || mods[0])?.dia;

    $('abas').innerHTML = mods.map(m => {
      const estadoAba = m.feito ? 'feito' : m.liberado ? '' : 'trancado';
      const sub = m.feito ? 'Concluídas' : m.liberado ? 'Liberadas' : dataCurta(m.abre);
      return `<button class="aba ${estadoAba}" role="tab" aria-selected="${m.dia === modSel}" data-mod="${m.dia}">
        <b>${String(m.dia).padStart(2, '0')}</b><span>${esc(sub)}</span></button>`;
    }).join('');
    $('abas').querySelectorAll('[data-mod]').forEach(b => b.onclick = () => { modSel = Number(b.dataset.mod); aulaSel = null; renderModulos(estado); });

    const m = mods.find(x => x.dia === modSel);
    let cab = '';
    if (s.expirou && s.curso.status !== 'pago') {
      // Semana encerrada: nada de módulo "abre em" no passado; só o encerramento e o caminho para o curso
      $('abas').innerHTML = '';
      $('modCab').innerHTML = `<div class="trancado-box"><h3>A Semana do Barbeiro terminou</h3><p class="muted small" style="margin:6px 0 0">As aulas grátis da sua turma saíram do ar em ${esc(quando(s.turma.fim))}. Você assistiu ${s.progresso.assistidas} de ${s.progresso.total} aulas. Obrigado por participar!</p>
        <p class="small muted" style="margin:10px 0 0">Quer continuar aprendendo? O curso completo da Barber School tem mais de 40h de aulas, do básico ao avançado, com certificado.</p></div>`;
      $('roletaChamada').innerHTML = ''; $('modAulas').innerHTML = ''; renderPlayer(null); return;
    }
    if (!m) { $('modCab').innerHTML = cab; $('roletaChamada').innerHTML = ''; $('modAulas').innerHTML = ''; renderPlayer(null); return; }
    cab += `<div class="modulo-cab"><div><span class="rotulo">Módulo ${m.dia} · ${esc(dataCurta(m.abre))}</span><h3>${esc(m.aulas[0].titulo)}</h3></div>
      ${m.liberado ? `<span class="pill ${m.feito ? 'ok' : ''}">${m.vistas} de ${m.aulas.length} concluídas</span>` : ''}</div>`;
    $('modCab').innerHTML = cab;

    if (!m.liberado) {
      renderPlayer(null);
      $('roletaChamada').innerHTML = '';
      $('modAulas').innerHTML = `<div class="trancado-box"><div class="cadeado">🔒</div><b>Este módulo abre ${esc(quando(m.abre))}</b>
        ${s.expirou ? '' : '<p class="rotulo" style="margin:14px 0 6px">Libera em</p><div class="countdown claro" id="cdModulo"></div>'}
        <p class="small muted" style="margin:10px 0 0">Você recebe o aviso no WhatsApp assim que ele for liberado.</p>
        <div class="lock-aulas">${m.aulas.map(a => `<div class="lock-aula"><span class="thumb" style="background-image:${capa(a)}"><i>🔒</i></span><span class="corpo"><span class="rotulo">Aula ${a.ordem}</span><b>${esc(a.titulo)}</b></span></div>`).join('')}</div></div>`;
      // contador do módulo aberto na aba (com dias se faltar mais de 24 h); ao zerar, recarrega e o módulo abre
      if ($('cdModulo')) contagem('modulo', m.abre, $('cdModulo'), Date.parse(m.abre) - agora() > 864e5, () => carregar());
      return;
    }
    // Depois de concluir as 2 aulas do módulo: mostra o convite pulsante e abre o pop-up animado da roleta
    if (m.feito && !s.roleta[m.dia]) {
      $('roletaChamada').innerHTML = `<div class="card gold roleta-aviso">
        <div><span class="rotulo">Módulo ${m.dia} concluído</span><h3>Sua roleta de prêmios está liberada!</h3></div>
        <button class="btn green pulsa-cta" id="btnAbrirRoleta" type="button">🎡 Girar roleta de hoje</button>
      </div>`;
      $('btnAbrirRoleta').onclick = () => abrirRoletaPop(m);
      if (window.__roletaAutoDia !== m.dia && !$('mRoleta').classList.contains('on')) {
        window.__roletaAutoDia = m.dia;
        abrirRoletaPop(m);
      }
    } else {
      $('roletaChamada').innerHTML = '';
    }
    // aula aberta: a escolhida, senão a primeira não assistida do módulo
    if (!m.aulas.some(a => a.id === aulaSel)) aulaSel = (m.aulas.find(a => !a.assistida && a.liberada) || m.aulas[0]).id;
    renderPlayer(m.aulas.find(a => a.id === aulaSel));

    $('modAulas').innerHTML = '<div class="aulas">' + m.aulas.map(a => `
      <button class="aula-item ${a.assistida ? 'ok' : ''} ${a.id === aulaSel ? 'atual' : ''}" data-aula="${a.id}" type="button">
        <span class="thumb" style="background-image:${capa(a)}"><span class="play"></span></span>
        <span class="corpo">
          <span class="rotulo">${a.id === aulaSel ? 'Assistindo agora' : `Aula ${a.ordem}`}</span>
          <b>${esc(a.titulo)}</b>
          <span class="meta">${a.duracao_min ? a.duracao_min + ' min' : ''}${a.assistida ? ' · ✓ concluída' : ''}</span>
        </span>
      </button>`).join('') + '</div>';
    $('modAulas').querySelectorAll('[data-aula]').forEach(b => b.onclick = () => abrirAula(Number(b.dataset.aula)));
  }

  // ---------- Roleta do dia ----------
  // Mesma ordem de fatias do servidor (api/_lib/premios.js). Desenhada em SVG, sem biblioteca.
  const FATIAS = [
    { codigo: 'barbeearia', l1: '30 dias', l2: 'Barbeearia', cor: '#15120e', tx: '#f3e6c8' },
    { codigo: 'nada', l1: 'Tente', l2: 'amanhã', cor: '#efe6d4', tx: '#3b342b' },
    { codigo: 'clube', l1: 'Clube do', l2: 'Barbeiro', cor: '#8a6730', tx: '#fff7e6' },
    { codigo: 'vitalicio', l1: 'Vitalício', l2: 'cupom', cor: '#15120e', tx: '#f3e6c8' },
    { codigo: 'curso', l1: 'Desconto', l2: 'no curso', cor: '#b3261e', tx: '#fff7e6' },
    { codigo: 'nada', l1: 'Tente', l2: 'amanhã', cor: '#efe6d4', tx: '#3b342b' },
  ];
  const N = FATIAS.length, PASSO = 360 / N;
  let giro = 0;

  function rodaSvg() {
    const C = 200, R = 168, ponto = (r, ang) => { const t = (ang - 90) * Math.PI / 180; return [C + r * Math.cos(t), C + r * Math.sin(t)]; };
    let fatias = '', textos = '', defs = '';
    FATIAS.forEach((f, i) => {
      const a0 = i * PASSO - PASSO / 2, a1 = a0 + PASSO;
      const [x0, y0] = ponto(R, a0), [x1, y1] = ponto(R, a1);
      fatias += `<path class="fatia" data-i="${i}" d="M${C} ${C}L${x0.toFixed(1)} ${y0.toFixed(1)}A${R} ${R} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}Z" fill="${f.cor}"/>`;
      // texto em arco perto da borda: lê certo quando a fatia para embaixo do ponteiro
      [[128, 'l1', 'g1'], [104, 'l2', 'g2']].forEach(([r, k, cls]) => {
        const [ax, ay] = ponto(r, a0 + 4), [bx, by] = ponto(r, a1 - 4);
        defs += `<path id="arc${i}${k}" d="M${ax.toFixed(1)} ${ay.toFixed(1)}A${r} ${r} 0 0 1 ${bx.toFixed(1)} ${by.toFixed(1)}"/>`;
        textos += `<text class="${cls}" fill="${f.tx}"><textPath href="#arc${i}${k}" startOffset="50%" text-anchor="middle">${esc(f[k])}</textPath></text>`;
      });
    });
    let divisores = '';
    for (let i = 0; i < N; i++) { const [x, y] = ponto(R, i * PASSO - PASSO / 2); divisores += `<line x1="${C}" y1="${C}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}"/>`; }
    let luzes = '';
    for (let i = 0; i < 24; i++) { const [x, y] = ponto(184, i * 15); luzes += `<circle class="luz${i % 2 ? ' b' : ''}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.2"/>`; }
    return `<svg class="roda-svg" viewBox="0 0 400 400" role="img" aria-label="Roleta de prêmios">
      <defs>${defs}<radialGradient id="brilho" cx="50%" cy="38%" r="62%"><stop offset="0" stop-color="#fff" stop-opacity=".16"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".22"/></radialGradient></defs>
      <circle cx="200" cy="200" r="198" fill="#15120e"/><circle cx="200" cy="200" r="194" fill="none" stroke="#8a6730" stroke-width="2"/>
      <circle cx="200" cy="200" r="171" fill="none" stroke="#8a6730" stroke-width="3"/>
      <g class="luzes">${luzes}</g>
      <g class="gira" id="giraRoda">${fatias}<g class="divisores">${divisores}</g>${textos}</g>
      <circle cx="200" cy="200" r="168" fill="url(#brilho)" pointer-events="none"/>
      <circle cx="200" cy="200" r="50" fill="#15120e"/><circle cx="200" cy="200" r="45" fill="none" stroke="#8a6730" stroke-width="2"/>
      <circle cx="200" cy="200" r="41" fill="#fffdf8"/>
      <image href="/assets/img/logo.png" x="163" y="163" width="74" height="74"/>
    </svg>`;
  }

  // Efeitos sonoros leves via Web Audio API (sem arquivo externo; ignora se bloqueado)
  let audioCtx = null;
  function somCtx() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return audioCtx;
    } catch { return null; }
  }
  function somNota(freq, dur, tipo = 'triangle', vol = 0.08, atraso = 0) {
    try {
      const ctx = somCtx(); if (!ctx) return;
      const t0 = ctx.currentTime + atraso;
      const osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = tipo; osc.frequency.setValueAtTime(freq, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(t0); osc.stop(t0 + dur + 0.02);
    } catch {}
  }
  function somAbrirRoleta() { somNota(523.25, 0.14, 'triangle', 0.08, 0); somNota(659.25, 0.18, 'triangle', 0.09, 0.09); somNota(783.99, 0.25, 'triangle', 0.09, 0.18); }
  function somGiroRoleta() {
    let t = 0.04;
    for (let i = 0; i < 26; i++) {
      const p = i / 25;
      somNota(950 - p * 380, 0.045, 'square', 0.045, t);
      t += 0.065 + Math.pow(p, 2.2) * 0.36;
    }
  }
  function somPremioRoleta(ganhou) {
    if (ganhou) [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => somNota(f, 0.28, 'triangle', 0.1, idx * 0.085));
    else { somNota(392, 0.16, 'sine', 0.07, 0); somNota(329.6, 0.22, 'sine', 0.06, 0.14); }
  }

  let roletaRaf = null;
  function pararRoletaRaf() { if (roletaRaf) { cancelAnimationFrame(roletaRaf); roletaRaf = null; } }
  function fecharRoletaPop() {
    pararRoletaRaf();
    $('mRoleta').classList.remove('on');
    $('roletaPopConteudo').innerHTML = '';
  }
  $('roletaFechar').onclick = fecharRoletaPop;
  $('mRoleta').onclick = (e) => { if (e.target === $('mRoleta')) fecharRoletaPop(); };

  function abrirRoletaPop(m) {
    renderRoleta(m);
    $('mRoleta').classList.add('on');
    somAbrirRoleta();
  }

  function renderRoleta(m) {
    giro = 0;
    $('roletaPopConteudo').innerHTML = `<div class="roleta" id="roletaBox" data-dia="${m.dia}">
      <div class="roleta-cab">
        <span class="rotulo-linha">Roleta · Módulo ${String(m.dia).padStart(2, '0')}</span>
        <h3 id="roletaTitulo">Gire e pegue<span class="script">seu prêmio de hoje</span></h3>
        <p>Você concluiu as 2 aulas de hoje! Um giro por módulo — cada dia tem um prêmio diferente.</p>
      </div>
      <div class="roda-area">
        <svg class="ponteiro" viewBox="0 0 40 52" aria-hidden="true"><path d="M20 50 4 14A17 17 0 1 1 36 14Z" fill="#b3261e" stroke="#15120e" stroke-width="3"/><circle cx="20" cy="17" r="6" fill="#f3e6c8" stroke="#15120e" stroke-width="2"/></svg>
        ${rodaSvg()}
      </div>
      <div id="roletaResultado" aria-live="polite"></div>
      <button class="btn btn-girar" id="btnGirar" type="button"><span>Girar a roleta</span></button>
      <p class="roleta-rodape">Módulo ${String(m.dia).padStart(2, '0')} concluído · giro liberado</p>
    </div>`;
    sdb.track('roleta_vista', `modulo ${m.dia}`);
    $('btnGirar').onclick = () => girar(m.dia);
  }

  async function girar(dia) {
    const btn = $('btnGirar'), box = $('roletaBox');
    btn.disabled = true; btn.innerHTML = '<span>Girando...</span>';
    somCtx();
    let r;
    try { r = await api('roleta', { method: 'POST', token: T, body: { dia } }); }
    catch (e) { toast(e.message); btn.disabled = false; btn.innerHTML = '<span>Girar a roleta</span>'; return; }
    const g = $('giraRoda');
    if (!g) return;
    // a fatia sorteada para no topo, com uma folga aleatória dentro dela
    const folga = (Math.random() - .5) * PASSO * .5;
    giro = 360 * 6 - r.fatia * PASSO - folga;
    box.classList.add('girando');
    if (navigator.vibrate) navigator.vibrate(20);
    somGiroRoleta();
    const fim = () => {
      roletaRaf = null;
      if (!$('roletaBox')) return;
      g.setAttribute('transform', `rotate(${giro.toFixed(2)} 200 200)`);
      box.classList.remove('girando'); box.classList.add('parou');
      g.querySelectorAll('.fatia').forEach(f => f.classList.toggle('apaga', Number(f.dataset.i) !== r.fatia));
      if (navigator.vibrate) navigator.vibrate([30, 40, 60]);
      const ganhou = r.premio?.codigo !== 'nada';
      somPremioRoleta(ganhou);
      if (ganhou) confete(box);
      mostrarPremio(r);
    };
    pararRoletaRaf();
    const dur = 5000, t0 = performance.now();
    const passo = (agoraMs) => {
      if (!$('giraRoda')) { roletaRaf = null; return; }
      const p = Math.min(1, (agoraMs - t0) / dur);
      const ease = 1 - Math.pow(1 - p, 4);
      g.setAttribute('transform', `rotate(${(giro * ease).toFixed(2)} 200 200)`);
      if (p < 1) roletaRaf = requestAnimationFrame(passo);
      else fim();
    };
    roletaRaf = requestAnimationFrame(passo);
  }

  function confete(box) {
    const cores = ['#b3261e', '#1f4e8c', '#8a6730', '#f3e6c8', '#15120e'];
    const camada = document.createElement('div'); camada.className = 'confete';
    for (let i = 0; i < 42; i++) {
      const s = document.createElement('i');
      s.style.cssText = `left:${50 + (Math.random() - .5) * 30}%;background:${cores[i % cores.length]};--x:${(Math.random() - .5) * 340}px;--y:${-120 - Math.random() * 220}px;--r:${Math.random() * 720}deg;animation-delay:${Math.random() * .15}s`;
      camada.appendChild(s);
    }
    box.querySelector('.roda-area').appendChild(camada);
    setTimeout(() => camada.remove(), 1800);
  }

  const premioImgHtml = (p) => p.codigo === 'barbeearia'
    ? '<img class="premio-preview-img" src="/assets/img/barbeearia-30dias.jpg" alt="Barbeearia — 30 dias grátis" width="1024" height="547">'
    : '';

  function mostrarPremio(r) {
    const p = r.premio || {};
    const ganhou = p.codigo !== 'nada';
    $('btnGirar').hidden = true;
    $('roletaResultado').innerHTML = `<div class="bilhete ${ganhou ? 'ganhou' : ''}">
      ${premioImgHtml(p)}
      <span class="script">${ganhou ? 'Você ganhou!' : 'Não foi dessa vez'}</span>
      <h3>${esc(ganhou ? p.titulo || '' : 'Amanhã tem nova chance')}</h3>
      <p>${esc(p.descricao || '')}</p>
      ${p.cupom ? cupomHtml(p.cupom) : ''}
      ${p.url ? `<a class="btn green" href="${esc(p.url)}" target="_blank" rel="noopener" data-track="premio_clique" data-track-detalhe="${esc(p.codigo || '')}" style="margin-bottom:8px">${esc(p.acao || 'Abrir')}</a>` : ''}
      <button class="btn ${p.url ? 'ghost' : ''}" id="btnLiberar" type="button">${r.dia === 5 ? 'Ver condição especial' : 'Continuar'}</button>
    </div>`;
    ligarCupom();
    $('btnLiberar').onclick = () => { fecharRoletaPop(); carregar(); };
    $('roletaResultado').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  const cupomHtml = (c) => `<div class="cupom"><code id="cupomTxt">${esc(c)}</code><button class="btn sm ghost" type="button" data-copiar="${esc(c)}">Copiar</button></div>`;
  function ligarCupom() {
    document.querySelectorAll('[data-copiar]').forEach(b => b.onclick = async () => {
      try { await navigator.clipboard.writeText(b.dataset.copiar); toast('Cupom copiado'); }
      catch { const t = b.previousElementSibling; const r = document.createRange(); r.selectNodeContents(t); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); toast('Cupom selecionado: copie com o celular'); }
    });
  }

  // Lateral: prêmios já ganhos
  function renderPremios(s) {
    const box = $('premiosBox');
    const lista = Object.entries(s.roleta || {}).map(([dia, g]) => ({ dia: Number(dia), ...g.premio })).filter(p => p.codigo !== 'nada');
    if (!lista.length) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = `<span class="rotulo">Roleta</span><h3 style="margin-top:6px">Meus prêmios</h3>
      <div class="premios-lista">${lista.map(p => `<div class="premio-item">
        ${premioImgHtml(p)}
        <b>${esc(p.titulo)}</b><span class="small muted">Módulo ${p.dia}</span>
        ${p.cupom ? cupomHtml(p.cupom) : ''}
        ${p.url ? `<a class="btn sm" href="${esc(p.url)}" target="_blank" rel="noopener" data-track="premio_clique" data-track-detalhe="${esc(p.codigo || '')}">${esc(p.acao || 'Abrir')}</a>` : ''}
        ${p.ancora === 'oferta' && s.oferta.aberta ? `<a class="btn sm green" href="#ofertaBox" data-rolar="ofertaBox">${esc(p.acao)}</a>` : ''}
      </div>`).join('')}</div>`;
    ligarCupom();
    box.querySelectorAll('[data-rolar]').forEach(a => a.onclick = (e) => { e.preventDefault(); $(a.dataset.rolar).scrollIntoView({ behavior: 'smooth' }); });
  }

  // Player na própria página (sem pop-up): carrega o vídeo só quando a pessoa toca no play
  function renderPlayer(a) {
    const box = $('player');
    if (!a) { box.innerHTML = ''; playerChave = null; return; }
    const proxima = proximaAula(a);
    const acoes = `
      ${a.assistida ? '<span class="pill ok">✓ Aula concluída</span>' : '<button class="btn green" id="btnConcluir" type="button">✓ Concluir Aula</button>'}
      ${proxima ? `<button class="btn ${a.assistida ? '' : 'ghost'}" id="btnProxima" type="button">Próxima aula →</button>` : ''}`;
    const chave = `${a.id}:${a.youtube_id || ''}`; // o vídeo chega depois do estado/cidade e do vídeo de boas-vindas
    if (playerChave === chave) { // mesmo vídeo: só atualiza os botões, sem reiniciar
      $('playerAcoes').innerHTML = acoes; ligarAcoes(a, proxima); return;
    }
    playerChave = chave;
    box.innerHTML = `<div class="player">
      <div class="video" id="video">
        <button class="vposter" id="poster" type="button" style="background-image:${capa(a)}" aria-label="Assistir à aula ${a.ordem}">
          <span class="play grande"></span><span class="poster-txt">Toque para assistir</span>
        </button>
      </div>
      <div class="player-info">
        <span class="rotulo">Aula ${a.ordem}${a.duracao_min ? ' · ' + a.duracao_min + ' min' : ''}</span>
        <h3>${esc(a.titulo)}</h3>
        <p class="small muted" style="margin:0">${esc(a.descricao || '')}</p>
        <div class="player-acoes" id="playerAcoes">${acoes}</div>
      </div>
    </div>`;
    $('poster').onclick = () => { sdb.track('aula_play', `aula ${a.ordem}`); evMeta('AulaIniciada', { aula: a.ordem }); tocar(a); };
    ligarAcoes(a, proxima);
  }

  function tocar(a) {
    const v = $('video');
    if (sdb.DEMO) {
      v.innerHTML = `<div class="video-aviso">Aqui toca o vídeo da aula no site publicado.<br>Na demonstração, marque como concluída para seguir.</div>`;
      return;
    }
    if (!a.youtube_id && estado?.etapa && abrirEtapa(estado)) return; // falta o estado/cidade ou o vídeo de boas-vindas
    if (!a.youtube_id) { toast('O vídeo desta aula está sendo publicado. Volte em alguns minutos.'); return; }
    v.innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(a.youtube_id)}?rel=0&modestbranding=1&playsinline=1&autoplay=1" title="${esc(a.titulo)}" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
  }

  function proximaAula(a) {
    const lista = estado.aulas.filter(x => x.liberada);
    const i = lista.findIndex(x => x.id === a.id);
    return i >= 0 ? lista[i + 1] || null : null;
  }

  function ligarAcoes(a, proxima) {
    const ok = $('btnConcluir');
    if (ok) ok.onclick = async () => {
      ok.disabled = true;
      try {
        await api('progresso', { method: 'POST', token: T, body: { aula_id: a.id } });
        toast('Aula concluída! 💈');
        const proxDoDia = estado.aulas.find(x => x.dia === a.dia && x.liberada && x.id !== a.id && !x.assistida);
        if (proxDoDia) aulaSel = proxDoDia.id;
        await carregar();
        const pr = estado && estado.progresso;
        evMeta('AulaConcluida', { aula: a.ordem, assistidas: pr ? pr.assistidas : null });
        if (pr && pr.total && pr.assistidas >= pr.total) evMeta('SemanaConcluida', { aulas: pr.total });
        const red = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
        if (proxDoDia && $('player')) $('player').scrollIntoView({ behavior: red, block: 'start' });
        else if ($('roletaBox')) $('roletaBox').scrollIntoView({ behavior: red, block: 'nearest' });
      }
      catch (e) { toast(e.message); } finally { if ($('btnConcluir')) $('btnConcluir').disabled = false; }
    };
    const px = $('btnProxima');
    if (px && proxima) px.onclick = () => abrirAula(proxima.id);
  }

  function abrirAula(id) {
    const a = estado.aulas.find(x => x.id === id);
    if (!a || !a.liberada) return;
    aulaSel = id; modSel = a.dia;
    renderModulos(estado);
    $('player').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }

  function renderProxima(s) {
    const mods = modulos(s);
    const prox = mods.find(m => !m.liberado);
    pararContagem('topo');
    $('cd').innerHTML = ''; $('proxInfo').textContent = '';
    if (prox && !s.expirou) {
      const comecou = mods.some(m => m.liberado);
      $('painel').style.display = comecou ? '' : 'none'; // antes de começar, o contador fica só no módulo trancado
      $('proxLabel').textContent = comecou ? 'Próximo módulo' : 'A Semana do Barbeiro começa';
      $('proxTitulo').textContent = `Módulo ${prox.dia}`;
      $('proxInfo').textContent = `Abre ${quando(prox.abre)}`;
      // O contador fica só no conteúdo central (módulo trancado); aqui só recarrega quando o módulo abrir
      clearTimeout(ticks.abrir);
      ticks.abrir = setTimeout(() => carregar(), Math.min(Math.max(Date.parse(prox.abre) - agora() + 1000, 1000), 2147483647));
    } else if (!s.expirou || s.curso.status === 'pago') {
      $('painel').style.display = '';
      $('proxLabel').textContent = 'Todos os módulos liberados';
      const extra = !s.expirou && s.acesso_ate && Date.parse(s.acesso_ate) > Date.parse(s.turma.fim); // 90 dias pelo certificado
      $('proxTitulo').textContent = s.expirou ? 'Suas aulas continuam abertas' : extra ? 'Acesso de 90 dias pelo certificado' : 'Assista até domingo';
      $('proxInfo').textContent = s.expirou ? 'Como aluno da Barber School, você segue com acesso às 10 aulas.' : `As aulas ficam no ar até ${quando(extra ? s.acesso_ate : s.turma.fim)}.`;
    } else {
      $('painel').style.display = '';
      $('proxLabel').textContent = 'Semana encerrada';
      $('proxTitulo').textContent = 'Obrigado por participar';
      $('proxInfo').textContent = `Sua turma terminou ${quando(s.turma.fim)}.`;
    }
  }

  function pararContagem(chave) { clearInterval(ticks[chave]); delete ticks[chave]; }

  function contagem(chave, alvoIso, el, comDias, aoZerar) {
    const alvo = Date.parse(alvoIso);
    const pinta = () => {
      let ms = alvo - agora();
      if (ms <= 0) { pararContagem(chave); el.innerHTML = ''; aoZerar && aoZerar(); return; }
      const d = comDias ? Math.floor(ms / 864e5) : 0; ms -= d * 864e5;
      const h = Math.floor(ms / 36e5); ms -= h * 36e5;
      const m = Math.floor(ms / 6e4); const sec = Math.floor((ms - m * 6e4) / 1e3);
      const p = (n) => String(n).padStart(2, '0');
      el.innerHTML = (comDias ? `<div><b>${d}</b><span>${d === 1 ? 'dia' : 'dias'}</span></div>` : '') + `<div><b>${p(h)}</b><span>horas</span></div><div><b>${p(m)}</b><span>min</span></div><div><b>${p(sec)}</b><span>seg</span></div>`;
    };
    pararContagem(chave);
    pinta(); ticks[chave] = setInterval(pinta, 1000);
  }

  // Oferta do curso: só no 5º dia (quando abre) e com destaque no topo
  function renderOferta(s) {
    const o = s.oferta, box = $('ofertaBox');
    pararContagem('oferta');
    if (s.curso.status === 'pago' || posHotmart) {
      box.innerHTML = s.curso.status === 'pago'
        ? `<div class="card gold" style="margin-bottom:18px"><span class="tag">✓ Matrícula confirmada</span><h3>Você agora é aluno da Barber School!</h3><p class="muted small" style="margin:0">O acesso ao curso completo chega no seu e-mail pela Hotmart.</p></div>`
        : `<div class="card gold" style="margin-bottom:18px"><span class="tag">Pedido recebido</span><h3>Obrigado pela sua matrícula!</h3><p class="muted small" style="margin:0">Assim que a Hotmart confirmar o pagamento, o acesso ao curso completo chega no seu e-mail.</p></div>`;
      return;
    }
    if (!(o.aberta && o.checkout)) { box.innerHTML = ''; return; }
    if (!window.__ofertaVista) { window.__ofertaVista = 1; sdb.track('oferta_vista'); pixel('ViewContent', { content_name: 'Curso Barber School', value: Number(o.preco_por), currency: 'BRL' }); }
    const itens = (C.CURSO_ITENS || []).map(i => `<li>${esc(i)}</li>`).join('');
    box.innerHTML = `<section class="oferta">
      <div class="foto-fundo" style="background-image:url('/assets/img/bancada.jpg')"></div>
      <div class="oferta-grid">
        <div>
          <span class="tag cheia">${promoNome() ? `${esc(promoNome())} · só para quem participou` : 'Condição de encerramento · só para quem participou'}</span>
          <h2>Curso completo<span class="script">Barber School</span></h2>
          <p style="color:#d9ccb2">Gostou das aulas da semana? No curso completo você aprende o resto, do básico ao avançado, no seu ritmo.</p>
          <ul class="list-ok">${itens}</ul>
        </div>
        <div>
          <span class="rotulo" style="color:#c9b994">Termina em</span>
          <div class="countdown" id="cdOferta" style="margin:8px 0 18px"></div>
          <div class="price"><s>${brl(o.preco_de)}</s>${brl(o.preco_por)}</div>
          <p class="small" style="color:#c9b994">${esc(o.parcelas || '')}</p>
          <a class="btn green" id="btnCurso" data-track="checkout_clique" href="${esc(o.checkout)}">Quero o curso por ${brl(o.preco_por)}</a>
          <p class="small" style="color:#a8997f;margin:10px 0 0">${promoNome() ? `Desconto de ${esc(promoNome())} até` : 'Até'} ${esc(quando(o.fecha_em))}. Depois volta para ${brl(o.preco_de)}.</p>
        </div>
      </div>
    </section>`;
    contagem('oferta', o.fecha_em, $('cdOferta'), true, () => carregar());
    $('btnCurso').onclick = () => pixel('InitiateCheckout', { value: Number(o.preco_por), currency: 'BRL', content_name: 'Curso Barber School' });
  }

  // Nos dias 1-4: convite compacto; a partir de sexta-feira: copy melhorada, vídeo do curso por dentro e link do desconto
  const VIDEO_CURSO_YT = 'laX8jsMqZnE';
  function renderSaibaMais(s) {
    const box = $('saibaMais');
    if (s.curso.status === 'pago' || posHotmart) { box.innerHTML = ''; return; }
    const abriu = !!(s.oferta?.abre_em && agora() >= Date.parse(s.oferta.abre_em));
    if (!abriu) {
      box.innerHTML = `<div class="saiba-mais">
        <img src="/assets/img/logo.png" alt="Barber School" width="52" height="52">
        <div class="saiba-mais-txt"><span class="rotulo">Barber School</span><h3>Quer ir além das 10 aulas?</h3>
          <p class="small muted">Conheça o curso completo de barbeiro do professor Cris Aita.</p></div>
        <a class="btn sm green pulsa-cta" data-track="saiba_mais_clique" data-track-detalhe="app" href="https://www.barberschool.com.br" target="_blank" rel="noopener">Saiba mais</a>
      </div>`;
      return;
    }
    if ($('cursoPorDentroVideo')?.querySelector('iframe')) return;
    const href = s.oferta?.desconto_url || s.oferta?.checkout || 'https://www.barberschool.com.br';
    const precoTxt = s.oferta?.preco_por ? ` por ${brl(s.oferta.preco_por)}` : '';
    box.innerHTML = `<div class="saiba-mais saiba-mais-oferta">
      <div class="saiba-mais-cab">
        <img src="/assets/img/logo.png" alt="Barber School" width="52" height="52">
        <div class="saiba-mais-txt">
          <span class="rotulo">Barber School · Condição especial</span>
          <h3>Quer ir muito além das 10 aulas e faturar mais?</h3>
        </div>
      </div>
      <div class="video saiba-mais-video" id="cursoPorDentroVideo">
        <button class="vposter" id="btnVideoCurso" type="button" style="background-image:url('https://i.ytimg.com/vi/${VIDEO_CURSO_YT}/hqdefault.jpg'), url('/assets/img/bancada.jpg')" aria-label="Assistir ao vídeo sobre o curso completo da Barber School">
          <span class="play grande"></span><span class="poster-txt">Conheça o curso por dentro</span>
        </button>
      </div>
      <p class="small muted" style="margin:0">Faça como milhares de barbeiros e seja um profissional 100% Certificado pela Barber School.</p>
      <p class="small" style="margin:0;font-weight:700;color:var(--tinta)">Aproveite o Desconto Agora mesmo!</p>
      <a class="btn green pulsa-cta" data-track="saiba_mais_clique" data-track-detalhe="desconto_sexta" href="${esc(href)}" target="_blank" rel="noopener">Aproveitar desconto${precoTxt} →</a>
    </div>`;
    $('btnVideoCurso').onclick = () => {
      sdb.track('saiba_mais_clique', 'video_curso');
      $('cursoPorDentroVideo').innerHTML = `<iframe src="https://www.youtube-nocookie.com/embed/${VIDEO_CURSO_YT}?rel=0&modestbranding=1&playsinline=1&autoplay=1" title="Barber School — Conheça o curso por dentro" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
    };
  }

  // Capa da aula: miniatura do próprio vídeo no YouTube (cai na imagem padrão se não houver)
  const capa = (a) => a && /^[\w-]{6,20}$/.test(a.youtube_id || '') ? `url('https://i.ytimg.com/vi/${a.youtube_id}/hqdefault.jpg'), url('/assets/img/aula.jpg')` : a && a.capa ? `url('${a.capa}'), url('/assets/img/aula.jpg')` : `url('/assets/img/aula.jpg')`;
  let querOferta = qs('oferta') === '1';
  let querCert = qs('comprar') === 'certificado' || querOferta;
  // Preço do certificado: de R$ 47,70 por R$ 19,70 (24 h do cadastro ou última chance de 10 min), no Pix ou no cartão
  function precoCertHtml(c) {
    if (!c.promo) return `<div class="price" style="font-size:2.4rem">${brl(c.preco || 19.7)}</div>`;
    const ult = c.promo_fase === 'ultima', bf = promoNome();
    const rotulo = ult ? 'Última chance' : bf ? `Desconto de ${esc(bf)} nas primeiras 24 horas` : 'Preço das primeiras 24 horas';
    return `<div class="cert-bf-box">
      <div class="cert-bf-top">${bf && !ult ? `<span class="bf-pill">${esc(bf)}</span>` : '<span class="bf-pill">OFERTA 24H</span>'}</div>
      <div class="price"><s>${brl(c.preco_cheio)}</s>${brl(c.preco)}</div>
      <p class="small"><b>${rotulo}</b>, no Pix ou no cartão. Oportunidade única — depois sai do ar.</p>
      ${c.promo_ate ? `<div class="countdown" id="cdCert"></div>` : ''}
    </div>`;
  }
  function contaCert(c) { if (c.promo && c.promo_ate && $('cdCert')) contagem('cert', c.promo_ate, $('cdCert'), false, () => carregar()); else pararContagem('cert'); }
  function renderCert(s) {
    const c = s.certificado, box = $('certBox');
    box.hidden = false;
    if (c.liberado) {
      box.innerHTML = `<img class="cert-preview-img" src="/assets/img/certificado-modelo.png" alt="Certificado Semana do Barbeiro" width="842" height="595"><span class="rotulo">Certificado</span><h3 style="margin-top:6px">Seu certificado está pronto</h3><p class="small muted">Parabéns por concluir as 10 aulas!</p><a class="btn" href="/certificado?t=${T}">Ver e baixar certificado</a>`;
    } else if (c.status === 'pago') {
      box.innerHTML = `<img class="cert-preview-img" src="/assets/img/certificado-modelo.png" alt="Certificado Semana do Barbeiro" width="842" height="595"><span class="rotulo">Certificado</span><h3 style="margin-top:6px">Pago ✓</h3><p class="small" style="margin:0 0 6px">🎁 Você tem <b>90 dias de acesso às aulas</b>${s.acesso_ate ? ` (até ${esc(quando(s.acesso_ate))})` : ''}.</p><p class="small muted">Ele libera aqui quando você concluir as 10 aulas (${s.progresso.assistidas}/${s.progresso.total}). Ao terminar cada aula, toque em "Concluir Aula".</p>${s.bonus ? `<div style="display:grid;gap:8px;margin-top:12px"><a class="btn green" target="_blank" rel="noopener" href="${esc(s.bonus.barbeearia_url)}">Ativar meus 30 dias da Barbeearia.app</a><a class="btn" target="_blank" rel="noopener" href="${esc(s.bonus.clube_url)}">Acessar o Clube do Barbeiro</a>${s.bonus.grupo_url ? `<a class="btn wa" target="_blank" rel="noopener" href="${esc(s.bonus.grupo_url)}">Grupo de dúvidas com o professor Cris Aita</a>` : ''}${s.bonus.curso_url && s.curso.status !== 'pago' ? `<a class="btn pulsa-cta" target="_blank" rel="noopener" href="${esc(s.bonus.curso_url)}">Curso Barber School com desconto${s.bonus.curso_por ? ` por R$ ${esc(s.bonus.curso_por)}` : ''}</a>` : ''}</div>` : ''}`;
    } else if (c.status === 'pendente' && c.invoice_url && c.promo) {
      box.innerHTML = `<img class="cert-preview-img" src="/assets/img/certificado-modelo.png" alt="Certificado Semana do Barbeiro" width="842" height="595"><span class="rotulo">Certificado</span><h3 style="margin-top:6px">Pagamento em aberto</h3>${precoCertHtml(c)}<p class="small muted">Assim que o pagamento cair, ele fica marcado como pago aqui.</p><button class="btn green pulsa-cta cta-forte" id="btnPagarCert">Pagar ${brl(c.preco)}</button><button class="btn ghost" style="margin-top:8px" id="btnRecarregar">Já paguei, atualizar</button>`;
      $('btnRecarregar').onclick = async () => { try { await api('certificado?t=' + T); } catch {} carregar(); };
      $('btnPagarCert').onclick = () => { abrirCpf('certificado'); cobrarCert({ token: T, origem: 'app' }); };
    } else if (!c.promo || (s.expirou && s.curso.status !== 'pago')) {
      box.innerHTML = ''; box.hidden = true; // fora das 24h promocionais (ou semana encerrada): o botão sai do ar
    } else {
      box.innerHTML = `<img class="cert-preview-img salta" src="/assets/img/certificado-modelo.png" alt="Modelo do Certificado Semana do Barbeiro" width="842" height="595"><span class="rotulo">Opcional · única oportunidade</span><h3 style="margin-top:6px">Certificado de Participação</h3><p class="small muted" style="margin-bottom:10px">Tenha na sua parede um <b>Certificado assinado por Cris Aita</b>, comprovando a sua participação na Semana do Barbeiro. Pendure, poste no Instagram e mostre para os seus clientes.</p><table class="cmp"><thead><tr><th></th><th>Sem</th><th class="com">Com certificado</th></tr></thead><tbody><tr><td>Aulas</td><td>1 módulo por dia</td><td class="com">Todas na hora</td></tr><tr><td>Prazo</td><td>7 dias</td><td class="com">90 dias</td></tr><tr><td>Certificado assinado</td><td class="nao">—</td><td class="com">✓</td></tr></tbody></table><div class="cert-bonus bonus-clube"><span class="rotulo">🎁 Bônus exclusivo do certificado</span><b>Acesso ao Clube do Barbeiro</b><span>Descontos em produtos e cursos para barbeiros, só para quem é do Clube.</span></div><p style="margin:4px 0 0;text-align:left"><b>Além de:</b></p><ul class="list-ok" style="margin:2px 0 12px;text-align:left;font-size:.93rem"><li><b>30 dias grátis</b> da Barbeearia.app</li><li><b>Desconto</b> no Curso Profissionalizante Barber School</li></ul>${precoCertHtml(c)}<button class="btn green pulsa-cta cta-forte" id="btnCert" style="margin-top:10px">Quero meu certificado${c.promo ? ` por ${brl(c.preco)}` : ''}</button>`;
      $('btnCert').onclick = () => abrirCpf('certificado');
    }
    setBarraCert(!!($('btnCert') || $('btnPagarCert')), c);
    contaCert(c);
    // Link direto de compra (?comprar=certificado, usado no catálogo do WhatsApp): depois do login já abre o pagamento
    if (querCert) {
      querCert = false;
      if ($('btnCert')) abrirCpf('certificado');
      else if (!box.hidden) box.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  // Barra fixa no rodapé do celular enquanto o certificado está à venda
  function setBarraCert(mostrar, c) {
    let bar = $('barraCert');
    if (!bar) {
      bar = document.createElement('div'); bar.id = 'barraCert'; bar.className = 'barra-cert';
      bar.innerHTML = '<span><b>Pague o certificado</b> e libere todas as aulas agora</span><button type="button" class="btn green pulsa-cta cta-forte" id="btnBarraCert"></button>';
      document.body.appendChild(bar);
      $('btnBarraCert').onclick = () => { const b = $('btnCert') || $('btnPagarCert'); if (b) b.click(); };
    }
    $('btnBarraCert').textContent = c && c.preco ? `Quero por ${brl(c.preco)}` : 'Quero agora';
    bar.classList.toggle('on', !!mostrar);
    document.body.classList.toggle('com-barra-cert', !!mostrar);
  }

  function renderBarberhub(s) {
    const b = s.barberhub, box = $('barberhubBox');
    const mostrar = s.curso.status === 'pago' || posHotmart;
    if (!mostrar || !b.preco) { box.innerHTML = ''; return; }
    if (b.status === 'pago') {
      box.innerHTML = `<div class="card" style="margin-bottom:16px"><h3>Barbeearia ✓ ativada</h3><p class="small muted">Você vai receber os dados de acesso da Barbeearia no seu WhatsApp.</p></div>`;
      return;
    }
    const ciclo = b.ciclo === 'UNICO' ? '' : '/mês';
    const recursos = (C.BARBERHUB_RECURSOS || []).map(i => `<li>${esc(i)}</li>`).join('');
    const pendente = b.status === 'pendente' && b.invoice_url;
    box.innerHTML = `<div class="card gold" style="margin-bottom:18px">
      <span class="tag">${posHotmart ? 'Parabéns pela matrícula! · ' : ''}Oferta só para alunos</span>
      <h2 style="margin-bottom:6px">Barbeearia<span class="script">o sistema da sua barbearia</span></h2>
      <p class="muted">Agora que você vai cortar de verdade, organize seus clientes e sua agenda desde o primeiro dia.</p>
      <ul class="list-ok">${recursos}</ul>
      <div class="price" style="font-size:2.6rem">${brl(b.preco)}<span style="font-size:1.2rem" class="muted">${ciclo}</span></div>
      ${pendente ? `<a class="btn green" href="${esc(b.invoice_url)}" style="margin-top:10px">Concluir pagamento</a>` : `<button class="btn green" id="btnHub" style="margin-top:10px">Quero a Barbeearia</button>`}
      ${posHotmart && !pendente ? `<a class="btn ghost" href="/" style="margin-top:8px">Agora não, voltar às aulas</a>` : ''}
    </div>`;
    if (!window.__hubVisto) { window.__hubVisto = 1; sdb.track('barberhub_vista'); pixel('ViewContent', { content_name: 'Barbeearia' }); }
    if (!pendente) $('btnHub').onclick = () => { sdb.track('barberhub_clique'); abrirCpf('barberhub'); };
  }

  // ---------- CPF / pagamentos Asaas ----------
  let produtoCpf = null;
  maskCpf($('cpf'));
  function abrirCpf(produto) {
    produtoCpf = produto; $('cpfErro').textContent = '';
    const s = estado;
    if (produto === 'certificado') {
      const c = s.certificado;
      $('cpfTitulo').textContent = c.promo ? `Certificado — de ${brl(c.preco_cheio)} por ${brl(c.preco)}` : `Certificado — ${brl(c.preco || 19.7)}`;
      $('cpfTexto').textContent = c.promo ? `Informe seu CPF para emitir a cobrança. ${promoNome() && c.promo_fase !== 'ultima' ? `Desconto de ${promoNome()}` : 'Preço promocional'}${c.promo_ate ? ` até ${quando(c.promo_ate)}` : ''}, no Pix ou no cartão.` : 'Informe seu CPF para emitir a cobrança. Você paga com Pix ou cartão.';
    } else {
      $('cpfTitulo').textContent = `Barbeearia — ${brl(s.barberhub.preco)}${s.barberhub.ciclo === 'UNICO' ? '' : '/mês'}`;
      $('cpfTexto').textContent = 'Informe seu CPF para emitir a cobrança. Você paga com Pix, cartão ou boleto.';
    }
    $('cpfForm').hidden = false; $('pixBox').hidden = true;
    $('mCpf').classList.add('on');
  }
  // ---------- Pix do certificado dentro do app ----------
  let pixTimer = null;
  const pararPix = () => { if (pixTimer) clearInterval(pixTimer); pixTimer = null; if (tempoTimer) clearInterval(tempoTimer); };

  // Contador até o Pix vencer (o Asaas devolve "AAAA-MM-DD HH:MM:SS" no horário de Brasília)
  let tempoTimer = null;
  function contador(expira, el) {
    if (tempoTimer) clearInterval(tempoTimer);
    const fim = expira ? Date.parse(String(expira).replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(expira) ? '' : '-03:00')) : NaN;
    if (!el) return;
    if (!fim) { el.hidden = true; return; }
    const pinta = () => {
      const r = Math.max(0, fim - Date.now()), h = Math.floor(r / 3600e3), m = Math.floor(r % 3600e3 / 60e3), s = Math.floor(r % 60e3 / 1e3);
      const dois = (n) => String(n).padStart(2, '0');
      el.hidden = false;
      el.innerHTML = r > 0 ? `Este Pix vence em <b>${h ? h + 'h ' : ''}${dois(m)}min ${dois(s)}s</b>` : '<b>Este Pix venceu.</b> Feche e gere um novo.';
      if (!r) clearInterval(tempoTimer);
    };
    pinta(); tempoTimer = setInterval(pinta, 1000);
  }
  function mostrarPix(r) {
    $('cpfForm').hidden = true; $('pixBox').hidden = false;
    $('cpfTexto').textContent = 'Abra o app do seu banco e pague com Pix. Assim que o pagamento cair, o certificado fica marcado como pago aqui.';
    $('pixValor').textContent = `Pague ${brl(estado?.certificado?.preco || 19.7)} pelo app do seu banco`;
    $('pixQr').src = 'data:image/png;base64,' + r.pix.qr;
    $('pixCopia').textContent = r.pix.copia;
    // Cartão: o servidor troca a mesma cobrança para cartão (boleto não é aceito) e abre a página de pagamento do Asaas
    $('pixOutro').href = '#';
    $('pixOutro').onclick = async (ev) => {
      ev.preventDefault();
      try { const c = await api('certificado', { method: 'POST', body: { token: T, forma: 'cartao', origem: 'app' } }); if (c.pago) { $('mCpf').classList.remove('on'); return carregar(); } if (c.invoiceUrl) location.href = c.invoiceUrl; }
      catch (e) { toast(e.message); }
    };
    if (r.preco) $('pixValor').textContent = `Pague ${brl(r.preco.valor)} pelo app do seu banco`;
    contador(r.pix.expira, $('pixTempo'));
    $('pixCopiar').onclick = async () => {
      try { await navigator.clipboard.writeText(r.pix.copia); toast('Código Pix copiado. Cole no app do seu banco.'); }
      catch { const rg = document.createRange(); rg.selectNodeContents($('pixCopia')); const se = getSelection(); se.removeAllRanges(); se.addRange(rg); toast('Código selecionado: copie e cole no banco.'); }
    };
    sdb.track('cert_pix', 'app');
    pararPix();
    let conferindo = false;
    const conferir = async () => {
      if (conferindo || !pixTimer) return; conferindo = true;
      try {
        const s = await api('certificado?t=' + T);
        if (s.status === 'pago') { pararPix(); document.removeEventListener('visibilitychange', aoVoltar); $('mCpf').classList.remove('on'); toast('Pagamento recebido! Certificado pago ✓', 6000); carregar(); }
      } catch {} finally { conferindo = false; }
    };
    // volta do app do banco: confere na hora, sem esperar o próximo ciclo
    const aoVoltar = () => { if (!document.hidden) conferir(); };
    document.addEventListener('visibilitychange', aoVoltar);
    // confere a cada 4 s com a tela aberta, por até 20 min (depois só ao voltar para a aba ou no "Já paguei")
    const inicioPix = Date.now();
    pixTimer = setInterval(() => { if (!document.hidden && Date.now() - inicioPix < 20 * 60e3) conferir(); }, 4000);
  }
  async function cobrarCert(body) {
    $('cpfErro').textContent = ''; $('cpfBtn').disabled = true;
    try {
      const r = await api('certificado', { method: 'POST', body });
      if (r.pago) { $('mCpf').classList.remove('on'); carregar(); return; }
      if (r.pix && r.pix.qr) { mostrarPix(r); carregar(); return; }
      ir(r.invoiceUrl); // conta sem chave Pix: paga na página do Asaas
    } catch (e) { $('cpfErro').textContent = e.message; } finally { $('cpfBtn').disabled = false; }
  }
  $('cpfFechar').onclick = () => { pararPix(); $('mCpf').classList.remove('on'); };
  $('cpfBtn').onclick = async () => {
    if (produtoCpf === 'certificado') { pixel('InitiateCheckout', { content_name: 'certificado' }); return cobrarCert({ token: T, cpf: $('cpf').value, origem: 'app' }); }
    $('cpfErro').textContent = ''; $('cpfBtn').disabled = true;
    try {
      const r = await api(produtoCpf, { method: 'POST', body: { token: T, cpf: $('cpf').value, origem: 'app' } });
      pixel('InitiateCheckout', { content_name: produtoCpf });
      if (r.pago) { $('mCpf').classList.remove('on'); carregar(); return; }
      ir(r.invoiceUrl);
    } catch (e) { if ($('cpfErro')) $('cpfErro').textContent = e.message; } finally { if ($('cpfBtn')) $('cpfBtn').disabled = false; }
  };

  // ---------- Início ----------
  const pago = qs('pago');
  if (pago === 'certificado') toast('Recebemos seu pagamento do certificado. A confirmação pode levar alguns minutos.', 6000);
  if (pago === 'barberhub') toast('Recebemos seu pedido da Barbeearia. Você recebe o acesso no WhatsApp.', 6000);
  if (qs('t') && !sdb.DEMO) history.replaceState(null, '', location.pathname); // tira o token da barra de endereço
  carregar();
  setInterval(() => { if (!document.hidden && T) carregar(); }, 120000);
  setInterval(() => { if (!document.hidden && estado) renderLive(estado); }, 15000);
})();
