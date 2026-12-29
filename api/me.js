// GET /api/me — tudo que o app precisa: aulas liberadas/bloqueadas, progresso, oferta e status
const { db, config, leadByToken } = require('./_lib/db');
const { send, bearer, handler, fail } = require('./_lib/http');
const { primeiroNome } = require('./_lib/valida');
const { agora: relogio, youtubeId, sincronizarDuracoesAulas } = require('./_lib/util');
const { premio, urlBarbeearia } = require('./_lib/premios');
const { turmaDo, janela, textoLives } = require('./_lib/turma');
const { precoCert, abrirUltima, publico } = require('./_lib/cert-preco');
const { localDe } = require('./_lib/regiao');

module.exports = handler(['GET'], async (req, res) => {
  const lead = await leadByToken(bearer(req));
  if (!lead) throw fail(401, 'Acesso não encontrado.');
  // Funil da Aula Grátis: ?aula=1 é a página da aula (/assistir); sem a Semana paga, o app manda para lá
  const FA = require('./_lib/funil-aula');
  const qAula = new URL(req.url, 'http://x').searchParams.get('aula') === '1';
  if (qAula) return send(res, 200, await FA.estadoPagina(lead, await config(), true));
  const funil = FA.ehAula(lead);
  const semanaPaga = funil ? await FA.semanaPagaEm(lead) : null;
  if (funil && !semanaPaga && lead.curso_status !== 'pago') {
    return send(res, 200, { funil_aula: true, redirect: FA.linkAula(lead), aluno: { nome: lead.nome, primeiro_nome: primeiroNome(lead.nome), uf: lead.uf || null, cidade: lead.cidade || null, uf_sugerida: localDe(lead.whatsapp).uf || null } });
  }
  // Link da última chance (mandado pela Bia): abrir começa a contar os 10 min do preço promocional
  if (new URL(req.url, 'http://x').searchParams.get('oferta') === '1' && lead.cert_status !== 'pago') await abrirUltima(lead).catch(() => {});

  const [cfg, aulasRaw, prog, giros, dmBv, grupoTrilha] = await Promise.all([
    config(),
    db.select('sdb_aulas', 'ativo=eq.true&select=id,ordem,dia,titulo,descricao,youtube_id,duracao_min,libera_em&order=ordem.asc'),
    db.select('sdb_progresso', `lead_id=eq.${lead.id}&select=aula_id`),
    db.select('sdb_roleta', `lead_id=eq.${lead.id}&select=dia,premio,fatia&order=dia.asc`),
    db.one('sdb_wa_dm', `select=id&tipo=eq.bv&lead_id=eq.${lead.id}`).catch(() => null),
    db.one('sdb_trilha', `select=id&tipo=eq.grupo_clique&lead_id=eq.${lead.id}`).catch(() => null),
  ]);
  const aulas = await sincronizarDuracoesAulas(db, cfg, aulasRaw).catch(() => aulasRaw);
  const roleta = Object.fromEntries(giros.map(g => [g.dia, { fatia: g.fatia, premio: premio(g.premio, cfg) }]));
  const agora = relogio();
  const j = janela(turmaDo(lead, cfg), cfg);
  // certificado: +90 dias; curso: sem prazo; Semana comprada no funil da Aula Grátis: 30 dias do pagamento
  const fimAcesso = funil ? (lead.curso_status === 'pago' ? Infinity : FA.semanaAte(semanaPaga, cfg)) : require('./_lib/acesso').acessoAte(lead, j, cfg);
  const comprou = lead.curso_status === 'pago';
  const semAcesso = agora > fimAcesso;
  // expirou = a semana acabou e a pessoa não está nos 90 dias do certificado (quem comprou o curso segue com tudo aberto)
  const expirou = funil ? semAcesso : agora > j.fim && (comprou || semAcesso);
  const vistas = new Set(prog.map(p => p.aula_id));
  // Etapas antes da 1ª aula: (1) estado e cidade, na primeira entrada no app;
  // (2) vídeo de explicação, se estiver ligado no painel, antes de assistir à primeira aula.
  const introYt = youtubeId(cfg.video_boas_vindas_url);
  const introObrigatorio = !!introYt && cfg.video_boas_vindas_obrigatorio !== '0';
  const etapa = (!lead.uf || !lead.cidade) ? 'local'
    : (introObrigatorio && !lead.intro_vista_em && !vistas.size && !comprou) ? 'intro' : null;

  const lista = aulas.map(a => {
    const libera = j.libera(a.dia);
    const liberada = (agora >= libera || lead.cert_status === 'pago' || funil) && !semAcesso; // certificado pago ou Semana comprada: as 10 aulas abertas na hora
    return {
      id: a.id, ordem: a.ordem, dia: a.dia, titulo: a.titulo, descricao: a.descricao,
      duracao_min: a.duracao_min, libera_em: new Date(libera).toISOString(), liberada, capa: `/api/t?capa=${a.id}`,
      youtube_id: liberada && !etapa ? a.youtube_id : null,   // vídeo bloqueado (ou etapa pendente) nunca sai do servidor
      assistida: vistas.has(a.id),
    };
  });

  const abre = j.ofertaAbre, fecha = j.fim;
  const proximaLive = j.lives.find(l => l.fim > agora);
  // A oferta abre para a turma inteira no 5º dia (antes dependia de girar a roleta do módulo 5:
  // quem não chegava ao módulo 5 nunca via a oferta, nem vindo pelo e-mail da oferta)
  const ofertaAberta = funil ? !semAcesso : agora >= abre && agora <= fecha;
  const sck = `sdb_${lead.id}`;
  const checkout = funil ? FA.linkCurso(lead, cfg) : (() => {
    try {
      const u = new URL(cfg.hotmart_checkout_url);
      u.searchParams.set('name', lead.nome);
      u.searchParams.set('email', lead.email);
      u.searchParams.set('sck', sck);
      // src: origem da venda no relatório da Hotmart (campanha que trouxe a pessoa para a Semana)
      if (!u.searchParams.has('src')) u.searchParams.set('src', `sdb_${String(lead.utm_campaign || lead.utm_source || 'organico').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40)}`);
      if (roleta[4]?.premio?.cupom) u.searchParams.set('offDiscount', roleta[4].premio.cupom); // cupom do 4º dia já aplicado
      return u.toString();
    } catch { return null; }
  })();

  const precoPub = publico(await precoCert(lead, cfg));
  const total = lista.length, assistidas = lista.filter(a => a.assistida).length;

  await db.update('sdb_leads', `id=eq.${lead.id}`, { last_seen_at: new Date().toISOString() }).catch(() => {});

  send(res, 200, {
    aluno: { nome: lead.nome, primeiro_nome: primeiroNome(lead.nome), perfil: lead.perfil, quiz_ok: !!lead.quiz_at, uf: lead.uf || null, cidade: lead.cidade || null, uf_sugerida: localDe(lead.whatsapp).uf || null },
    etapa, // 'local' | 'intro' | null: o que falta antes de liberar os vídeos das aulas
    aulas: lista,
    roleta,
    progresso: { total, assistidas },
    expirou: !!expirou,
    agora: new Date(agora).toISOString(),
    oferta: {
      abre_em: new Date(funil ? agora : abre).toISOString(), fecha_em: new Date(funil && Number.isFinite(fimAcesso) ? fimAcesso : fecha).toISOString(),
      aberta: ofertaAberta, prorrogada: !!j.prorrogada, preco_de: funil ? FA.cfgAula(cfg).curso_de : cfg.curso_preco_de, preco_por: funil ? FA.cfgAula(cfg).curso_por : cfg.curso_preco_por,
      parcelas: funil ? FA.cfgAula(cfg).curso_parcelas || cfg.curso_parcelas : cfg.curso_parcelas, checkout: ofertaAberta ? checkout : null,
      desconto_url: funil ? (ofertaAberta ? checkout : null) : agora >= abre && agora <= fecha ? checkout : null,
    },
    certificado: {
      status: lead.cert_status, ...(() => { const p = precoPub; return { preco: p.valor, preco_cheio: p.cheio, promo: p.promo, promo_fase: p.fase, promo_ate: p.ate }; })(), expira: lead.cert_status === 'pendente' ? lead.cert_expira_em || null : null,
      invoice_url: lead.cert_status === 'pendente' ? lead.cert_invoice_url : null,
      liberado: lead.cert_status === 'pago' && assistidas >= total && total > 0,
    },
    curso: { status: lead.curso_status },
    // Bônus de quem pagou o certificado (a página de obrigado e o app mostram os botões); o curso com desconto abre já, sem esperar o 5º dia
    bonus: lead.cert_status === 'pago' ? {
      barbeearia_url: urlBarbeearia(cfg.premio_barbeearia_url), clube_url: cfg.premio_clube_url || 'https://clube.barberschool.com.br',
      grupo_url: cfg.grupo_whatsapp_url || null, curso_url: checkout, curso_de: cfg.curso_preco_de, curso_por: cfg.curso_preco_por,
    } : null,
    barberhub: { status: lead.barberhub_status, preco: cfg.barberhub_preco, ciclo: cfg.barberhub_ciclo, invoice_url: lead.barberhub_status === 'pendente' ? lead.barberhub_invoice_url : null },
    turma: { inicio: j.turma, fim: new Date(funil && Number.isFinite(fimAcesso) ? fimAcesso : j.fim).toISOString() },
    funil: funil ? 'aula' : 'semana',
    acesso_ate: Number.isFinite(fimAcesso) ? new Date(fimAcesso).toISOString() : null,
    live: {
      url: cfg.live_url, horario: textoLives(cfg),
      proxima: proximaLive ? { inicio: new Date(proximaLive.inicio).toISOString(), fim: new Date(proximaLive.fim).toISOString(), ao_vivo: agora >= proximaLive.inicio } : null,
    },
    grupo_whatsapp_url: cfg.grupo_whatsapp_url || null,
    entrou_grupo: !!(dmBv || grupoTrilha),
    boas_vindas_youtube_id: introYt,
    boas_vindas_obrigatorio: introObrigatorio && !lead.intro_vista_em && !vistas.size && !comprou,
    app_v: '20261206c',
  });
});
