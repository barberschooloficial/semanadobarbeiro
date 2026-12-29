// GET /api/admin — painel (protegido pela senha ADMIN_KEY)
//   ?ver=resumo (padrão) → funil, aulas, origem, cadastros por dia
//   ?ver=enquete         → respostas do quiz agrupadas para os gráficos (total e por turma)
//   ?ver=alunos          → lista de cadastros (para filtrar e exportar os disparos)
//   ?ver=aluno&id=<uuid> → ficha completa de um aluno
const crypto = require('crypto');
const { db, logEvento } = require('./_lib/db');
const { send, readJson, handler, fail, SITE_URL, APP_URL } = require('./_lib/http');
const { PERGUNTAS, PERFIS } = require('./_lib/quiz-def');
const { premio } = require('./_lib/premios');
const { config, CHAVE_ERRADA } = require('./_lib/db');
const { turmaDo, segundaDa, em, ymd } = require('./_lib/turma');
const { agora, decUtm, sincronizarDuracoesAulas } = require('./_lib/util');
const mailer = require('./_lib/email');
const metaAds = require('./_lib/meta-ads');
const SDR = require('./_lib/sdr');
const G = require('./_lib/grupos');
const BV = require('./_lib/grupos-bv');
const roletaWa = require('./_lib/roleta-wa');

const COLS = 'id,nome,whatsapp,email,uf,cidade,perfil,quiz,quiz_at,origem,utm_source,utm_medium,utm_campaign,utm_content,cert_status,cert_criado_em,curso_status,barberhub_status,turma_inicio,last_seen_at,created_at';

// Canal de origem a partir do utm_source/utm_medium (o site preenche os dois mesmo sem UTM no link: ver assets/common.js)
function canal(x) {
  const s = String(x.utm_source || '').toLowerCase(), m = String(x.utm_medium || '').toLowerCase();
  if (!s) return 'Direto';
  if (/^(paid|cpc|ads?|pago|paid_social)$/.test(m) || /^(meta|fb_ads|facebook_ads|google_ads)$/.test(s)) return /^google/.test(s) ? 'Google Ads' : 'Anúncio Meta';
  if (m === 'convite') return s === 'whatsapp' ? 'WhatsApp (disparo)' : 'E-mail (disparo)';
  if (s === 'email') return 'E-mail';
  if (s === 'whatsapp') return m === 'grupo' ? 'WhatsApp (grupo)' : 'WhatsApp';
  if (s === 'instagram' || s === 'ig') return m === 'dm' ? 'Instagram (direct)' : 'Instagram orgânico';
  if (s === 'facebook') return 'Facebook orgânico';
  if (s === 'google' || s === 'bing') return 'Busca orgânica';
  if (s === 'youtube') return 'YouTube';
  if (s === 'tiktok') return 'TikTok';
  if (s === 'barberschool' || s === 'barbeearia' || s === 'semanadobarbeiro') return 'Sites da casa';
  return 'Outros';
}
const UUID = /^[0-9a-f-]{36}$/i;

// PostgREST devolve no máximo ~1000 linhas por chamada: pagina até trazer tudo
async function todos(table, query) {
  const out = [];
  for (let off = 0; off < 100000; off += 1000) {
    const rows = await db.select(table, `${query}&limit=1000&offset=${off}`);
    out.push(...rows);
    if (rows.length < 1000) break;
  }
  return out;
}
const conta = (arr, f) => arr.reduce((m, x) => { const v = f(x) || '(vazio)'; m[v] = (m[v] || 0) + 1; return m; }, {});
// Destaque para a equipe de vendas: guardado como evento (o último de cada aluno vale)
async function destaques() {
  const evs = await todos('sdb_eventos', 'select=lead_id,payload,created_at&tipo=eq.aluno_destaque&order=created_at.desc');
  const m = {};
  for (const e of evs) if (e.lead_id && !(e.lead_id in m)) m[e.lead_id] = e.payload?.on ? (e.created_at || true) : null;
  return m;
}
// Quem viu cada oferta (trilha do site/app + compras)
async function viuOfertas() {
  const [tr, vis] = await Promise.all([
    todos('sdb_trilha', 'select=lead_id,tipo&lead_id=not.is.null&tipo=in.(oferta_vista,upsell_curso_visto,cert_iniciar,cert_pix,cert_cartao)'),
    todos('sdb_trilha', 'select=lead_id&lead_id=not.is.null&tipo=eq.visita&pagina=eq.site/certificado'),
  ]);
  const curso = new Set(), cert = new Set(vis.map(v => v.lead_id));
  tr.forEach(t => (t.tipo === 'oferta_vista' || t.tipo === 'upsell_curso_visto' ? curso : cert).add(t.lead_id));
  return { curso, cert };
}
// Funil da Aula Grátis (/aula): números do período (dias=7|30|90|0 = tudo) para a página "Aula grátis" do painel
const ymdBR = (ms) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);
const periodoDe = (u) => { const dias = Number(u.searchParams.get('dias') ?? 30); return { dias, desde: dias > 0 ? new Date(Date.now() - dias * 864e5).toISOString() : '2000-01-01T00:00:00Z' }; };
// Meta Ads do período, com cada campanha marcada como 'aula' ou 'semana' (api/_lib/funil-aula.js → classificarCampanhas)
async function metaPorFunil(desde, leads, cfg) {
  const FA = require('./_lib/funil-aula');
  const primeiro = leads.reduce((m, l) => Math.min(m, Date.parse(l.created_at) || Infinity), Infinity);
  const since = desde.startsWith('2000') ? ymdBR(Number.isFinite(primeiro) ? primeiro : Date.now() - 30 * 864e5) : ymdBR(Date.parse(desde));
  const ma = await metaAds.buscarCampanhas({ since }).catch(e => ({ configurado: true, erro: e.message, campanhas: [] }));
  const camps = ma.campanhas?.length ? FA.classificarCampanhas(ma.campanhas, leads, cfg) : [];
  return {
    configurado: !!ma.configurado, erro: ma.erro || null, motivo: ma.motivo || null, periodo: ma.periodo || null,
    campanhas: camps,
    semana: FA.somarMeta(camps.filter(c => c.funil !== 'aula')),
    aula: FA.somarMeta(camps.filter(c => c.funil === 'aula')),
  };
}

// Funil da Aula Grátis (/aula): números do período (dias=7|30|90|0 = tudo) para a página "Aula grátis" do painel
async function funilAula(u, cfg, { semMeta = false } = {}) {
  const FA = require('./_lib/funil-aula');
  const { dias, desde } = periodoDe(u);
  const dt = encodeURIComponent(desde);
  const [leads, evs, trilha] = await Promise.all([
    todos('sdb_leads', `select=id,origem,quiz_at,curso_status,curso_paid_at,utm_source,utm_campaign,created_at&origem=eq.aula&created_at=gte.${dt}&order=created_at.asc`),
    todos('sdb_eventos', `select=lead_id,tipo,payload,created_at&tipo=in.(aula_aberta,aula_gratis_vista,semana_cobranca,semana_pago,semana_estorno)&created_at=gte.${dt}`),
    todos('sdb_trilha', `select=sessao,lead_id,tipo,pagina,created_at&created_at=gte.${dt}&or=(pagina.eq.site/aula,pagina.eq.site/assistir,tipo.like.aula_*)`),
  ]);
  const ids = new Set(leads.map(l => l.id));
  const comEv = (tipo) => [...new Set(evs.filter(e => e.tipo === tipo && ids.has(e.lead_id)).map(e => e.lead_id))];
  const comTr = (tipo) => [...new Set(trilha.filter(t => t.tipo === tipo && ids.has(t.lead_id)).map(t => t.lead_id))];
  const pagos = await FA.semanaPagos([...ids]);
  const semana = [...pagos.keys()];
  const curso = leads.filter(l => l.curso_status === 'pago').map(l => l.id);
  const c = FA.cfgAula(cfg);
  const valorSemana = evs.filter(e => e.tipo === 'semana_pago' && pagos.has(e.lead_id)).reduce((s, e) => s + (Number(e.payload?.valor) || c.semana_preco), 0);
  const visitasLp = new Set(trilha.filter(t => t.tipo === 'visita' && t.pagina === 'site/aula').map(t => t.sessao)).size;
  const etapas = [
    ['Visitaram a página /aula', visitasLp, []],
    ['Cadastraram', leads.length, leads.map(l => l.id)],
    ['Responderam a enquete', leads.filter(l => l.quiz_at).length, leads.filter(l => l.quiz_at).map(l => l.id)],
    ['Abriram a aula', comEv('aula_aberta').length, comEv('aula_aberta')],
    ['Assistiram até o fim', comEv('aula_gratis_vista').length, comEv('aula_gratis_vista')],
    ['Viram a oferta do curso', comTr('aula_oferta_curso').length, comTr('aula_oferta_curso')],
    ['Clicaram em comprar o curso', comTr('aula_curso_clique').length, comTr('aula_curso_clique')],
    ['Compraram o curso', curso.length, curso],
    ['Recusaram o curso', comTr('aula_recusou_curso').length, comTr('aula_recusou_curso')],
    ['Viram a Semana por R$ ' + c.semana_preco, comTr('aula_oferta_semana').length, comTr('aula_oferta_semana')],
    ['Geraram Pix/cartão da Semana', comEv('semana_cobranca').length, comEv('semana_cobranca')],
    ['Compraram a Semana', semana.length, semana],
  ].map(([nome, v, lista]) => ({ nome, v, ids: lista }));
  const porDia = {};
  leads.forEach(l => { const d = new Date(Date.parse(l.created_at) - 3 * 3600e3).toISOString().slice(0, 10); porDia[d] = (porDia[d] || 0) + 1; });
  const receitaTotal = Math.round((valorSemana + curso.length * c.curso_por) * 100) / 100;
  // Tráfego pago do funil: campanhas do Meta que levam para /aula
  let trafego = null;
  if (!semMeta) {
    const outros = await todos('sdb_leads', `select=origem,utm_campaign,created_at&created_at=gte.${dt}`).then(ls => ls.filter(l => l.origem !== 'aula')).catch(() => []);
    const m = await metaPorFunil(desde, [...leads, ...outros], cfg);
    const camps = m.campanhas.filter(x => x.funil === 'aula').sort((a, b) => b.spend - a.spend);
    trafego = {
      configurado: m.configurado, erro: m.erro, motivo: m.motivo, periodo: m.periodo,
      gasto: m.aula.spend, cliques: m.aula.clicks, impressoes: m.aula.impressions,
      cpl: m.aula.spend && leads.length ? m.aula.spend / leads.length : null,
      roas: m.aula.spend ? receitaTotal / m.aula.spend : null,
      campanhas: camps.map(x => ({ nome: x.nome, status: x.status, conta: x.conta_nome || x.conta_id, gasto: x.spend, cliques: x.clicks, cadastros: x.cad_aula, cpl: x.cad_aula ? x.spend / x.cad_aula : null })),
    };
  }
  return {
    dias, etapas, por_dia: porDia, trafego,
    receita: { semana: Math.round(valorSemana * 100) / 100, curso_estimada: curso.length * c.curso_por, total: receitaTotal, vendas_semana: semana.length, vendas_curso: curso.length },
    config: { video: !!c.video_url, curso_link: !!c.curso_link, curso_de: c.curso_de, curso_por: c.curso_por, semana_preco: c.semana_preco, horas: c.horas, urgencia_min: c.urgencia_min },
  };
}

// Semana × Aula Grátis no mesmo período (cadastros criados no período): página "Comparar funis" do painel
async function compararFunis(u, cfg) {
  const { dias, desde } = periodoDe(u);
  const dt = encodeURIComponent(desde);
  const [todosLeads, prog, trilha, aula] = await Promise.all([
    todos('sdb_leads', `select=id,origem,quiz_at,last_seen_at,cert_status,cert_valor,curso_status,barberhub_status,utm_campaign,created_at&created_at=gte.${dt}&order=created_at.asc`),
    todos('sdb_progresso', 'select=lead_id'),
    todos('sdb_trilha', `select=sessao,tipo,pagina,created_at&tipo=eq.visita&created_at=gte.${dt}`),
    funilAula(u, cfg, { semMeta: true }),
  ]);
  const sem = todosLeads.filter(l => l.origem !== 'aula');
  const assistiu = new Set(prog.map(p => p.lead_id));
  const ehLanding = (p) => /^site\/($|ig$|dm$|stories$|yt$|tt$|zap$|email$)/.test(String(p || ''));
  const sessoes = (f) => new Set(trilha.filter(t => f(t.pagina)).map(t => t.sessao)).size;
  const preco = { cert: Number(cfg.cert_preco || 19.7), curso: Number(cfg.curso_preco_por || 147), hub: Number(cfg.barberhub_preco || 0) };
  const certs = sem.filter(l => l.cert_status === 'pago'), cursosS = sem.filter(l => l.curso_status === 'pago'), hubs = sem.filter(l => l.barberhub_status === 'pago');
  const recSemana = certs.reduce((s, l) => s + (Number(l.cert_valor) || preco.cert), 0) + cursosS.length * preco.curso + hubs.length * preco.hub;
  const m = await metaPorFunil(desde, todosLeads, cfg);
  const et = (nome) => (aula.etapas.find(e => e.nome.startsWith(nome)) || {}).v || 0;
  const montar = (o) => ({ ...o,
    taxa_cadastro: o.visitas ? o.cadastros / o.visitas : null, taxa_engajou: o.cadastros ? o.engajaram / o.cadastros : null,
    taxa_compra: o.cadastros ? o.compradores / o.cadastros : null,
    cpl: o.gasto && o.cadastros ? o.gasto / o.cadastros : null, receita_por_cadastro: o.cadastros ? o.receita / o.cadastros : null,
    roas: o.gasto ? o.receita / o.gasto : null, resultado: o.receita - (o.gasto || 0) });
  const compradoresSemana = new Set([...certs, ...cursosS, ...hubs].map(l => l.id)).size;
  return {
    dias, meta: { configurado: m.configurado, erro: m.erro, motivo: m.motivo, periodo: m.periodo, campanhas: m.campanhas.map(c => ({ nome: c.nome, funil: c.funil, gasto: c.spend })) },
    funis: [
      montar({ id: 'semana', nome: 'Semana do Barbeiro', pagina: '/', visitas: sessoes(ehLanding), cadastros: sem.length, engajaram: sem.filter(l => assistiu.has(l.id)).length, rotulo_engajou: 'Assistiram 1+ aula',
        vendas: [['Certificado', certs.length], ['Curso', cursosS.length], ['Barbeearia', hubs.length]], compradores: compradoresSemana, receita: Math.round(recSemana * 100) / 100, gasto: m.semana.spend }),
      montar({ id: 'aula', nome: 'Aula Grátis', pagina: '/aula', visitas: et('Visitaram'), cadastros: et('Cadastraram'), engajaram: et('Assistiram'), rotulo_engajou: 'Assistiram a aula até o fim',
        vendas: [['Curso', aula.receita.vendas_curso], ['Semana R$ ' + require('./_lib/funil-aula').cfgAula(cfg).semana_preco, aula.receita.vendas_semana]], compradores: aula.receita.vendas_curso + aula.receita.vendas_semana, receita: aula.receita.total, gasto: m.aula.spend }),
    ],
  };
}

const so = (o, cols) => Object.fromEntries(cols.split(',').map(c => [c, o[c] ?? null]));

module.exports = handler(['GET', 'POST'], async (req, res) => {
  const esperado = process.env.ADMIN_KEY || '';
  const recebido = String(req.headers['x-admin-key'] || '');
  if (esperado.length < 8 || esperado.length !== recebido.length || !crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(recebido))) {
    return send(res, 401, { erro: 'Senha inválida' });
  }
  if (CHAVE_ERRADA) return send(res, 500, { erro: CHAVE_ERRADA });
  const u = new URL(req.url, 'http://x');
  const ver = u.searchParams.get('ver') || 'resumo';

  if (ver === 'resumo') {
    const cfg = await config();
    const turma = /^\d{4}-\d{2}-\d{2}$/.test(u.searchParams.get('turma') || '') ? u.searchParams.get('turma') : '';
    const campanha = (u.searchParams.get('campanha') || '').slice(0, 100);
    const [leadsTodos, prog, trilha, aulas] = await Promise.all([
      // funil da Aula Grátis fica de fora dos números da Semana (tem a página própria: ?ver=funil_aula)
      todos('sdb_leads', 'select=id,origem,perfil,uf,cidade,turma_inicio,utm_source,utm_medium,utm_campaign,quiz_at,last_seen_at,cert_status,cert_criado_em,cert_valor,curso_status,barberhub_status,created_at&order=created_at.asc').then(ls => ls.filter(l => l.origem !== 'aula')),
      todos('sdb_progresso', 'select=lead_id,aula_id'),
      todos('sdb_trilha', 'select=sessao,lead_id,tipo,pagina,detalhe,utm_source,utm_medium,utm_campaign,ref,created_at&order=id.asc'),
      db.select('sdb_aulas', 'select=id,ordem,titulo&ativo=eq.true&order=ordem.asc'),
    ]);
    const decCamp = (x) => {
      const c = decUtm(x.utm_campaign), s = decUtm(x.utm_source);
      return c || (s ? `(${s} sem campanha)` : '(direto / orgânico)');
    };
    const todosNomes = [...new Set([...leadsTodos.map(decCamp), ...trilha.map(decCamp)])].sort((a, b) => b.length - a.length);
    const campCache = new Map();
    const camp = (x) => {
      const raw = decCamp(x);
      if (campCache.has(raw)) return campCache.get(raw);
      let out = raw;
      if (raw.length >= 40) {
        const hit = todosNomes.find(n => n.length > raw.length && n.startsWith(raw));
        if (hit) out = hit;
      }
      campCache.set(raw, out);
      return out;
    };
    leadsTodos.forEach(l => { l.turma = turmaDo(l, cfg); l.camp = camp(l); });
    const leads = leadsTodos.filter(l => (!turma || l.turma === turma) && (!campanha || l.camp === campanha));
    const ids = new Set(leads.map(l => l.id));
    const nAulas = {}; prog.forEach(p => { nAulas[p.lead_id] = (nAulas[p.lead_id] || 0) + 1; });
    // Visitas do site: sessões únicas; com turma, conta as visitas do período de captação dela (quinta anterior a quarta)
    const capIni = turma ? em(turma, -4) : 0, capFim = turma ? em(turma, 3) : Infinity;
    const trilhaF = trilha.filter(t => {
      if (t.lead_id && (turma || campanha)) return ids.has(t.lead_id);
      const ms = Date.parse(t.created_at);
      if (ms < capIni || ms >= capFim) return false;
      if (campanha && camp(t) !== campanha) return false;
      return true;
    });
    const ehLanding = (p) => /^site\/($|ig$|dm$|stories$|yt$|tt$|zap$|email$)/.test(String(p || ''));
    const visitas = trilhaF.filter(t => t.tipo === 'visita' && String(t.pagina || '').startsWith('site/'));
    const sess = (arr) => new Set(arr.map(t => t.sessao)).size;
    const sessDe = (fn) => new Set(trilhaF.filter(fn).map(t => t.sessao)).size;
    const leadsCom = (tipo) => new Set(trilha.filter(t => t.tipo === tipo && ids.has(t.lead_id)).map(t => t.lead_id)).size;
    const leadsDe = (f) => leads.filter(f).map(l => l.id);
    const trilhaIdsDe = (f) => [...new Set(trilha.filter(t => t.lead_id && ids.has(t.lead_id) && f(t)).map(t => t.lead_id))];
    const total = aulas.length || 10;
    const n = (f) => leads.filter(f).length;
    const etapas = [
      ['Visitaram o site', sess(visitas), []],
      ['Cadastraram', leads.length, leads.map(l => l.id)],
      ['Responderam a enquete', n(l => l.quiz_at), leadsDe(l => l.quiz_at)],
      ['Abriram o app', n(l => l.last_seen_at), leadsDe(l => l.last_seen_at)],
      ['Assistiram 1+ aula', n(l => nAulas[l.id] > 0), leadsDe(l => nAulas[l.id] > 0)],
      ['Assistiram as 10 aulas', n(l => nAulas[l.id] >= total), leadsDe(l => nAulas[l.id] >= total)],
      ['Viram a oferta', leadsCom('oferta_vista'), trilhaIdsDe(t => t.tipo === 'oferta_vista')],
      ['Clicaram em comprar', leadsCom('checkout_clique'), trilhaIdsDe(t => t.tipo === 'checkout_clique')],
      ['Compraram o curso', n(l => l.curso_status === 'pago'), leadsDe(l => l.curso_status === 'pago')],
    ].map(([nome, v, idsEtapa]) => ({ nome, v, ids: idsEtapa }));

    // Fluxo detalhado página a página do site e do app (mostra onde os visitantes param)
    const vLanding = sessDe(t => t.tipo === 'visita' && ehLanding(t.pagina));
    const vFoco = Math.max(sessDe(t => t.tipo === 'form_foco' || t.tipo === 'cta_clique'), leads.length);
    const vQuizIni = Math.max(sessDe(t => (t.tipo === 'visita' && t.pagina === 'site/quiz') || t.tipo === 'quiz_inicio'), n(l => l.quiz_at));
    const vCertPag = Math.max(sessDe(t => (t.tipo === 'visita' && t.pagina === 'site/certificado') || t.tipo === 'cert_iniciar' || t.tipo === 'cert_pix'), n(l => l.cert_status));
    const vCertCob = Math.max(n(l => l.cert_status === 'pendente' || l.cert_status === 'pago'), leadsCom('cert_pix') + leadsCom('cert_cartao'));
    const vObrig = sessDe(t => t.tipo === 'visita' && t.pagina === 'site/obrigado');
    const fluxo_site = [
      ['Landing (/) — acessos únicos', vLanding || sess(visitas), []],
      ['Interagiram no formulário / CTA', vFoco, trilhaIdsDe(t => t.tipo === 'form_foco' || t.tipo === 'cta_clique')],
      ['Concluíram cadastro (Lead)', leads.length, leads.map(l => l.id)],
      ['Abriram o Quiz (/quiz)', vQuizIni, [...new Set([...leadsDe(l => l.quiz_at), ...trilhaIdsDe(t => (t.tipo === 'visita' && t.pagina === 'site/quiz') || t.tipo === 'quiz_inicio')])]],
      ['Concluíram o Quiz', n(l => l.quiz_at), leadsDe(l => l.quiz_at)],
      ['Viram oferta do Certificado (/certificado)', vCertPag, [...new Set([...leadsDe(l => l.cert_status || l.cert_criado_em), ...trilhaIdsDe(t => (t.tipo === 'visita' && t.pagina === 'site/certificado') || t.tipo === 'cert_iniciar' || t.tipo === 'cert_pix')])]],
      ['Geraram cobrança do Certificado', vCertCob, [...new Set([...leadsDe(l => l.cert_status === 'pendente' || l.cert_status === 'pago' || l.cert_criado_em), ...trilhaIdsDe(t => t.tipo === 'cert_pix' || t.tipo === 'cert_cartao')])]],
      ['Pagaram o Certificado', n(l => l.cert_status === 'pago'), leadsDe(l => l.cert_status === 'pago')],
      ['Chegaram no Obrigado (/obrigado)', vObrig, trilhaIdsDe(t => t.tipo === 'visita' && t.pagina === 'site/obrigado')],
      ['Abriram o App (app/)', Math.max(n(l => l.last_seen_at), sessDe(t => t.tipo === 'visita' && String(t.pagina || '').startsWith('app/'))), [...new Set([...leadsDe(l => l.last_seen_at), ...trilhaIdsDe(t => t.tipo === 'visita' && String(t.pagina || '').startsWith('app/'))])]],
      ['Assistiram 1+ aula', n(l => nAulas[l.id] > 0), leadsDe(l => nAulas[l.id] > 0)],
      ['Viram oferta do Curso', leadsCom('oferta_vista'), trilhaIdsDe(t => t.tipo === 'oferta_vista')],
      ['Clicaram em comprar Curso', leadsCom('checkout_clique'), trilhaIdsDe(t => t.tipo === 'checkout_clique')],
      ['Compraram o Curso', n(l => l.curso_status === 'pago'), leadsDe(l => l.curso_status === 'pago')],
    ].map(([nome, v, idsFluxo]) => ({ nome, v, ids: idsFluxo }));

    // Acessos por página (visualizações e sessões únicas)
    const pagMap = {};
    trilhaF.filter(t => t.tipo === 'visita').forEach(t => {
      const p = t.pagina || '(desconhecida)';
      if (!pagMap[p]) pagMap[p] = { pagina: p, views: 0, sessoes: new Set() };
      pagMap[p].views++;
      pagMap[p].sessoes.add(t.sessao);
    });
    const paginas = Object.values(pagMap).map(x => ({ pagina: x.pagina, views: x.views, sessoes: x.sessoes.size })).sort((a, b) => b.sessoes - a.sessoes || b.views - a.views);

    // Onde param no Quiz (etapas 1 a 5)
    const quiz_passos = [
      { etapa: 'Abriram /quiz', v: vQuizIni },
      ...PERGUNTAS.map((q, idx) => ({
        etapa: `${idx + 1}. ${q.p}${q.se ? ' (só para quem se aplica)' : ''}`,
        v: q.se ? sessDe(t => t.tipo === 'quiz_passo' && String(t.detalhe || '').endsWith(`_${q.k}`))
          : Math.max(sessDe(t => t.tipo === 'quiz_passo' && String(t.detalhe || '').endsWith(`_${q.k}`)), n(l => l.quiz_at)),
      })),
      { etapa: 'Concluíram o quiz', v: n(l => l.quiz_at) },
    ];

    // Ações, cliques e erros de formulário
    const acMap = {};
    const errosFormMap = {};
    trilhaF.filter(t => t.tipo !== 'visita').forEach(t => {
      if (!acMap[t.tipo]) acMap[t.tipo] = { tipo: t.tipo, total: 0, sessoes: new Set() };
      acMap[t.tipo].total++;
      acMap[t.tipo].sessoes.add(t.sessao);
      if (t.tipo === 'form_erro') {
        const d = t.detalhe || '(sem detalhe)';
        errosFormMap[d] = (errosFormMap[d] || 0) + 1;
      }
    });
    const acoes = Object.values(acMap).map(x => ({ tipo: x.tipo, total: x.total, sessoes: x.sessoes.size })).sort((a, b) => b.total - a.total);
    const erros_form = Object.entries(errosFormMap).map(([motivo, total]) => ({ motivo, total })).sort((a, b) => b.total - a.total).slice(0, 12);

    // Acessos por dia, por hora (Brasília) e referrers
    const diasAcc = {};
    const horasAcc = Array.from({ length: 24 }, (_, h) => ({ hora: `${String(h).padStart(2, '0')}h`, views: 0, sessoes: new Set() }));
    const refMap = {};
    trilhaF.filter(t => t.tipo === 'visita').forEach(t => {
      const dt = new Date(t.created_at);
      const dia = dt.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
      if (!diasAcc[dia]) diasAcc[dia] = { dia, views: 0, sessoes: new Set() };
      diasAcc[dia].views++;
      diasAcc[dia].sessoes.add(t.sessao);
      const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hour12: false }).format(dt)) % 24;
      horasAcc[h].views++;
      horasAcc[h].sessoes.add(t.sessao);
      const rf = t.ref || '(direto / app / sem referrer)';
      if (!refMap[rf]) refMap[rf] = { ref: rf, views: 0, sessoes: new Set() };
      refMap[rf].views++;
      refMap[rf].sessoes.add(t.sessao);
    });
    const acessos_por_dia = Object.values(diasAcc).map(x => ({ dia: x.dia, views: x.views, sessoes: x.sessoes.size }));
    const acessos_por_hora = horasAcc.map(x => ({ hora: x.hora, views: x.views, sessoes: x.sessoes.size }));
    const referrers = Object.values(refMap).map(x => ({ ref: x.ref, views: x.views, sessoes: x.sessoes.size })).sort((a, b) => b.sessoes - a.sessoes).slice(0, 15);
    const rastreamento = {
      gtm: 'GTM-MCJXCLHW',
      ga4: 'G-JEHPETJGDR',
      clarity: 'zjhvbjorkp',
      capi: !!(process.env.META_PIXEL_ID && process.env.META_CAPI_TOKEN),
      meta_ads: metaAds.configMetaAds().ok,
      eventos_trilha: trilhaF.length,
      sessoes_unicas: sess(trilhaF),
    };
    const preco = { cert: Number(cfg.cert_preco || 19.7), curso: Number(cfg.curso_preco_por || 147), hub: Number(cfg.barberhub_preco || 0) };
    const receitaDe = (L) => L.filter(l => l.cert_status === 'pago').reduce((s, l) => s + (Number(l.cert_valor) || preco.cert), 0) + L.filter(l => l.curso_status === 'pago').length * preco.curso + L.filter(l => l.barberhub_status === 'pago').length * preco.hub;
    // Campanhas (sempre dentro do filtro de turma)
    const baseTurma = leadsTodos.filter(l => !turma || l.turma === turma);
    const vTurma = trilha.filter(t => t.tipo === 'visita' && String(t.pagina || '').startsWith('site/') && Date.parse(t.created_at) >= capIni && Date.parse(t.created_at) < capFim);
    const nomes = new Set([...baseTurma.map(l => l.camp), ...vTurma.map(camp)]);
    const campanhas = [...nomes].map(c => {
      const L = baseTurma.filter(l => l.camp === c);
      return {
        campanha: c, visitas: sess(vTurma.filter(t => camp(t) === c)), cadastros: L.length,
        assistiram: L.filter(l => nAulas[l.id] > 0).length, certificados: L.filter(l => l.cert_status === 'pago').length,
        cursos: L.filter(l => l.curso_status === 'pago').length, barbeearia: L.filter(l => l.barberhub_status === 'pago').length, receita: receitaDe(L),
      };
    }).sort((a, b) => b.cadastros - a.cadastros || b.visitas - a.visitas);
    const since = turma ? ymd(capIni) : (leadsTodos[0] ? ymd(Date.parse(leadsTodos[0].created_at)) : undefined);
    const until = turma ? ymd(capFim) : undefined;
    const meta_ads = await metaAds.buscarCampanhas({ since, until }).catch(e => ({ configurado: true, erro: e.message, campanhas: [] }));
    const normCamp = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (meta_ads?.campanhas?.length) {
      // Separa o gasto por funil: as campanhas da Aula Grátis não entram no custo por cadastro da Semana
      const FA = require('./_lib/funil-aula');
      const aulaLeads = await todos('sdb_leads', 'select=id,origem,utm_campaign&origem=eq.aula').catch(() => []);
      meta_ads.campanhas = FA.classificarCampanhas(meta_ads.campanhas, [...leadsTodos, ...aulaLeads], cfg);
      meta_ads.totais_todos = meta_ads.totais;
      meta_ads.totais = FA.somarMeta(meta_ads.campanhas.filter(c => c.funil !== 'aula'));
      meta_ads.totais_aula = FA.somarMeta(meta_ads.campanhas.filter(c => c.funil === 'aula'));
      const gastoPorId = new Map();
      const gastoPorNorm = new Map();
      meta_ads.campanhas.filter(m => m.funil !== 'aula').forEach(m => {
        if (m.id) gastoPorId.set(m.id, (gastoPorId.get(m.id) || 0) + m.spend);
        const k = normCamp(m.nome);
        if (k) gastoPorNorm.set(k, (gastoPorNorm.get(k) || 0) + m.spend);
      });
      campanhas.forEach(c => {
        const gasto = gastoPorId.get(c.campanha) ?? gastoPorNorm.get(normCamp(c.campanha));
        if (gasto != null) {
          c.gasto_meta = gasto;
          c.cpl = c.cadastros ? gasto / c.cadastros : null;
          c.roas = gasto ? c.receita / gasto : null;
        }
      });
    }
    // Canais (anúncio, Instagram orgânico, direct, e-mail, WhatsApp...) pelo utm_source/utm_medium
    const canaisNomes = new Set([...baseTurma.map(canal), ...vTurma.map(canal)]);
    const canais = [...canaisNomes].map(c => {
      const L = baseTurma.filter(l => canal(l) === c);
      return {
        canal: c, visitas: sess(vTurma.filter(t => canal(t) === c)), cadastros: L.length,
        assistiram: L.filter(l => nAulas[l.id] > 0).length, certificados: L.filter(l => l.cert_status === 'pago').length,
        cursos: L.filter(l => l.curso_status === 'pago').length, barbeearia: L.filter(l => l.barberhub_status === 'pago').length, receita: receitaDe(L),
      };
    }).sort((a, b) => b.cadastros - a.cadastros || b.visitas - a.visitas);
    const turmas = [...new Set(leadsTodos.map(l => l.turma))].sort().reverse().map(t => {
      const L = leadsTodos.filter(l => l.turma === t);
      return { turma: t, cadastros: L.length, assistiram: L.filter(l => nAulas[l.id] > 0).length, cursos: L.filter(l => l.curso_status === 'pago').length, receita: receitaDe(L) };
    });
    // Comparativo dos últimos 4 lançamentos (turmas), sempre sem filtro de campanha
    const porTipo = {};
    trilha.forEach(x => { if (!x.lead_id) return; const k = x.tipo === 'visita' ? `v:${x.pagina}` : x.tipo; (porTipo[k] = porTipo[k] || new Set()).add(x.lead_id); });
    const tem = (k, id) => !!porTipo[k] && porTipo[k].has(id);
    const turmaHoje = segundaDa(agora());
    const comparativo = [...new Set(leadsTodos.map(l => l.turma))].sort().reverse().slice(0, 4).reverse().map(t => {
      const L = leadsTodos.filter(l => l.turma === t);
      const ini = em(t, -4), fim = em(t, 3);
      const visitasT = new Set(trilha.filter(x => { if (x.tipo !== 'visita' || !String(x.pagina || '').startsWith('site/')) return false; const ms = Date.parse(x.created_at); return ms >= ini && ms < fim; }).map(x => x.sessao)).size;
      const c = (f) => L.filter(f).length;
      return {
        turma: t, atual: t === turmaHoje, fase: t > turmaHoje ? 'captando' : t === turmaHoje ? 'em andamento' : 'encerrada', receita: receitaDe(L),
        v: {
          visitas: visitasT, cadastros: L.length, quiz: c(l => l.quiz_at), app: c(l => l.last_seen_at),
          aula1: c(l => nAulas[l.id] > 0), aulas10: c(l => nAulas[l.id] >= total),
          cert_viu: c(l => l.cert_status || l.cert_criado_em || tem('v:site/certificado', l.id) || tem('cert_iniciar', l.id)),
          cert_cobranca: c(l => l.cert_status === 'pendente' || l.cert_status === 'pago' || l.cert_criado_em || tem('cert_pix', l.id) || tem('cert_cartao', l.id)),
          cert_pago: c(l => l.cert_status === 'pago'),
          curso_viu: c(l => tem('oferta_vista', l.id) || tem('upsell_curso_visto', l.id)),
          curso_clique: c(l => tem('checkout_clique', l.id) || tem('upsell_curso_clique', l.id)),
          curso_pago: c(l => l.curso_status === 'pago'),
        },
      };
    });
    // Mapa: cadastros por estado e cidade (respeita os filtros de turma e campanha)
    const mapa = {}; let semUf = 0;
    leads.forEach(l => {
      const uf = String(l.uf || '').trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(uf)) { semUf++; return; }
      const m = mapa[uf] = mapa[uf] || { n: 0, cert: 0, cidades: {} };
      m.n++; if (l.cert_status === 'pago') m.cert++;
      const c = String(l.cidade || '').trim() || '(cidade não informada)';
      m.cidades[c] = (m.cidades[c] || 0) + 1;
    });
    const vistosPorAula = {}; prog.filter(p => ids.has(p.lead_id)).forEach(p => { vistosPorAula[p.aula_id] = (vistosPorAula[p.aula_id] || 0) + 1; });
    return send(res, 200, {
      filtro: { turma, campanha }, turma_atual: segundaDa(agora()), comparativo, mapa, mapa_sem_uf: semUf,
      etapas, fluxo_site, paginas, quiz_passos, acoes, erros_form,
      acessos_por_dia, acessos_por_hora, referrers, rastreamento, meta_ads,
      extras: { certificados: n(l => l.cert_status === 'pago'), barbeearia: n(l => l.barberhub_status === 'pago'), receita: receitaDe(leads) },
      campanhas, canais, turmas, lista_campanhas: [...new Set(leadsTodos.map(l => l.camp))].sort(),
      aulas: aulas.map(a => ({ ordem: a.ordem, titulo: a.titulo, assistiram: vistosPorAula[a.id] || 0 })),
      por_origem: conta(leads, l => l.utm_source),
      por_perfil: conta(leads, l => PERFIS[l.perfil] || l.perfil),
      cadastros_por_dia: conta(leads, l => new Date(l.created_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' })),
    });
  }

  if (ver === 'enquete') {
    const cfg = await config();
    const leads = await todos('sdb_leads', 'select=quiz,perfil,utm_source,quiz_at,turma_inicio,created_at&order=created_at.desc');
    leads.forEach(l => { l.turma = turmaDo(l, cfg); });
    const resp = leads.filter(l => l.quiz_at && l.quiz);
    // Contagem total e por turma (lançamento) de cada resposta, para filtrar e comparar no painel
    const porTurma = (f) => resp.reduce((m, l) => { if (f(l)) m[l.turma] = (m[l.turma] || 0) + 1; return m; }, {});
    const opc = (v, t, f) => { const por = porTurma(f); return { v, t, n: Object.values(por).reduce((s, x) => s + x, 0), por }; };
    return send(res, 200, {
      cadastros: leads.length,
      responderam: resp.length,
      turma_atual: segundaDa(agora()),
      turmas: [...new Set(leads.map(l => l.turma))].sort().reverse().map(t => ({ turma: t, cadastros: leads.filter(l => l.turma === t).length, responderam: resp.filter(l => l.turma === t).length })),
      perguntas: [
        { k: 'perfil', p: 'Perfil (calculado pelo quiz)', o: Object.entries(PERFIS).map(([v, t]) => opc(v, t, l => l.perfil === v)) },
        ...PERGUNTAS.filter(q => q.tipo !== 'texto').map(q => ({ k: q.k, p: q.p, o: q.o.map(([v, t]) => opc(v, t, l => l.quiz[q.k] === v)) })),
      ],
      origem: conta(leads, l => l.utm_source),
    });
  }

  if (ver === 'funil_aula') return send(res, 200, await funilAula(u, await config()));
  if (ver === 'funis') return send(res, 200, await compararFunis(u, await config()));

  if (ver === 'alunos') {
    const cfgA = await config();
    const [leads, prog, roleta, certEvs, dest, vo] = await Promise.all([
      todos('sdb_leads', `select=${COLS}&order=created_at.desc`),
      todos('sdb_progresso', 'select=lead_id,aula_id'),
      todos('sdb_roleta', 'select=lead_id,dia,premio'),
      todos('sdb_eventos', 'select=lead_id&tipo=eq.cert_cobranca'),
      destaques(),
      viuOfertas(),
    ]);
    const aulas = conta(prog, p => p.lead_id);
    const giros = conta(roleta, r => r.lead_id);
    const certGerouSet = new Set(certEvs.map(e => e.lead_id).filter(Boolean));
    const semPagas = await require('./_lib/funil-aula').semanaPagos(leads.filter(l => l.origem === 'aula').map(l => l.id));
    return send(res, 200, {
      perguntas: PERGUNTAS.map(q => ({ k: q.k, p: q.p, o: Object.fromEntries(q.o) })),
      perfis: PERFIS,
      alunos: leads.map(l => ({ ...so(l, COLS), turma: l.origem === 'aula' ? null : turmaDo(l, cfgA), funil: l.origem === 'aula' ? 'aula' : 'semana', semana_paga: semPagas.has(l.id), aulas: aulas[l.id] || 0, giros: giros[l.id] || 0, cert_gerou: !!(l.cert_criado_em || certGerouSet.has(l.id)),
        destaque: dest[l.id] || null,
        viu_curso: vo.curso.has(l.id) || l.curso_status === 'pago',
        viu_cert: vo.cert.has(l.id) || !!l.cert_status || !!l.cert_criado_em || certGerouSet.has(l.id) })),
    });
  }

  if (ver === 'aluno') {
    const id = u.searchParams.get('id') || '';
    if (!UUID.test(id)) throw fail(400, 'Aluno inválido');
    const lead = await db.one('sdb_leads', `select=*&id=eq.${id}`);
    if (!lead) throw fail(404, 'Aluno não encontrado');
    const [aulas, prog, roleta, eventos, trilha, cfgRows] = await Promise.all([
      db.select('sdb_aulas', 'select=id,ordem,dia,titulo&order=ordem.asc'),
      db.select('sdb_progresso', `select=aula_id,assistiu_em&lead_id=eq.${id}`),
      db.select('sdb_roleta', `select=dia,premio,created_at&lead_id=eq.${id}&order=dia.asc`),
      db.select('sdb_eventos', `select=tipo,created_at&lead_id=eq.${id}&order=created_at.desc&limit=60`),
      db.select('sdb_trilha', `select=tipo,pagina,detalhe,utm_campaign,created_at&lead_id=eq.${id}&order=id.desc&limit=80`),
      db.select('sdb_config', 'select=chave,valor'),
    ]);
    const cfg = Object.fromEntries(cfgRows.map(r => [r.chave, r.valor]));
    const visto = Object.fromEntries(prog.map(p => [p.aula_id, p.assistiu_em]));
    const dados = so(lead, COLS + ',cert_paid_at,cert_forma,cert_valor,cert_criado_em,cert_expira_em,curso_paid_at,barberhub_paid_at,lgpd_consent,manychat_id');
    const dEv = await db.select('sdb_eventos', `select=payload,created_at&tipo=eq.aluno_destaque&lead_id=eq.${id}&order=created_at.desc&limit=1`).catch(() => []);
    dados.destaque = dEv[0]?.payload?.on ? dEv[0].created_at : null;
    dados.cpf = lead.cpf ? `***.${String(lead.cpf).slice(3, 6)}.***-${String(lead.cpf).slice(-2)}` : null;
    return send(res, 200, {
      aluno: dados,
      quiz: lead.quiz ? PERGUNTAS.filter(q => !q.se || lead.quiz[q.k] != null).map(q => ({ p: q.p, r: Object.fromEntries(q.o)[lead.quiz[q.k]] || lead.quiz[q.k] || '—' })) : null,
      perfil: PERFIS[lead.perfil] || lead.perfil || null,
      aulas: aulas.map(a => ({ ordem: a.ordem, dia: a.dia, titulo: a.titulo, assistiu_em: visto[a.id] || null })),
      roleta: roleta.map(r => ({ dia: r.dia, premio: premio(r.premio, cfg)?.titulo || r.premio, em: r.created_at })),
      eventos, trilha, turma: turmaDo(lead, cfg),
    });
  }

  if (ver === 'certificado_pdf') {
    const id = u.searchParams.get('id') || '';
    if (!UUID.test(id)) throw fail(400, 'Aluno inválido');
    const [lead, cfg, aulasRaw] = await Promise.all([
      db.one('sdb_leads', `select=*&id=eq.${id}`),
      config(),
      db.select('sdb_aulas', 'ativo=eq.true&select=id,ordem,dia,titulo,youtube_id,duracao_min&order=ordem.asc'),
    ]);
    if (!lead) throw fail(404, 'Aluno não encontrado');
    if (lead.cert_status !== 'pago') throw fail(400, 'Este aluno ainda não comprou o certificado.');
    const { gerarCertificadoPdf } = require('./_lib/cert-pdf');
    const aulas = await sincronizarDuracoesAulas(db, cfg, aulasRaw).catch(() => aulasRaw);
    const pdf = await gerarCertificadoPdf({ nome: lead.nome, turmaInicio: turmaDo(lead, cfg), aulas });
    const slug = String(lead.nome || 'aluno').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'aluno';
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="certificado-${slug}.pdf"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.end(pdf);
  }

  if (ver === 'certificado_enviar' && req.method === 'POST') {
    const id = u.searchParams.get('id') || '';
    if (!UUID.test(id)) throw fail(400, 'Aluno inválido');
    const [lead, cfg, aulasRaw] = await Promise.all([
      db.one('sdb_leads', `select=*&id=eq.${id}`),
      config(),
      db.select('sdb_aulas', 'ativo=eq.true&select=id,ordem,dia,titulo,youtube_id,duracao_min&order=ordem.asc'),
    ]);
    if (!lead) throw fail(404, 'Aluno não encontrado');
    if (!lead.email) throw fail(400, 'Este aluno não possui e-mail cadastrado.');
    if (lead.cert_status !== 'pago') throw fail(400, 'Este aluno ainda não comprou o certificado.');
    const { gerarCertificadoPdf } = require('./_lib/cert-pdf');
    const aulas = await sincronizarDuracoesAulas(db, cfg, aulasRaw).catch(() => aulasRaw);
    const pdf = await gerarCertificadoPdf({ nome: lead.nome, turmaInicio: turmaDo(lead, cfg), aulas });
    const primeiro = String(lead.nome || '').trim().split(/\s+/)[0] || 'barbeiro';
    const slug = String(lead.nome || 'aluno').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'aluno';
    const r = await mailer.enviarLote([{
      ref: lead.id,
      para: lead.email,
      assunto: 'Seu Certificado da Semana do Barbeiro — Barber School',
      texto: `Olá, ${primeiro}!\n\nSegue em anexo o seu **Certificado de Participação da Semana do Barbeiro** (Barber School) em PDF.\n\nVocê também pode acessar e baixar quando quiser pelo seu app de aulas:\n\n[Abrir meu app de aulas](${APP_URL()}/?t=${lead.token})\n\nSucesso na sua caminhada!`,
      descadastro: `${SITE_URL()}/api/disparos?acao=descadastro&t=${lead.token}`,
      attachments: [{ filename: `certificado-${slug}.pdf`, content: pdf.toString('base64') }],
    }]);
    if (r.falhas?.length) throw fail(502, r.falhas[0].erro || 'Falha ao enviar e-mail');
    await logEvento('certificado_enviado', { lead_id: lead.id, payload: { email: lead.email, simulado: !!r.simulado } });
    return send(res, 200, { ok: true, email: lead.email, simulado: !!r.simulado });
  }

  if (ver === 'aulas') {
    const aulas = await db.select('sdb_aulas', 'ativo=eq.true&select=id,ordem,dia,titulo,youtube_id,duracao_min&order=ordem.asc');
    return send(res, 200, { aulas });
  }

  if (ver === 'aulas_sincronizar' && req.method === 'POST') {
    const [cfg, aulasRaw] = await Promise.all([
      config(),
      db.select('sdb_aulas', 'ativo=eq.true&select=id,ordem,dia,titulo,youtube_id,duracao_min&order=ordem.asc'),
    ]);
    const aulas = await sincronizarDuracoesAulas(db, cfg, aulasRaw, true);
    config.limpar?.();
    return send(res, 200, { ok: true, aulas });
  }

  if (ver === 'aula_salvar' && req.method === 'POST') {
    const b = await readJson(req);
    const id = Number(b.id), dur = Number(b.duracao_min);
    if (!Number.isInteger(id) || id < 1) throw fail(400, 'Aula inválida');
    if (!Number.isInteger(dur) || dur < 1 || dur > 600) throw fail(400, 'Duração em minutos inválida (1 a 600)');
    await db.update('sdb_aulas', `id=eq.${id}`, { duracao_min: dur });
    return send(res, 200, { ok: true, id, duracao_min: dur });
  }

  if (ver === 'sdr_pipeline') {
    const cfgS = await config();
    const [leads, prog, sdrEvs, certEvs, checkoutTr, destS] = await Promise.all([
      todos('sdb_leads', 'select=id,token,nome,whatsapp,email,perfil,quiz,quiz_at,utm_source,utm_campaign,cert_status,cert_criado_em,cert_valor,curso_status,curso_paid_at,barberhub_status,turma_inicio,last_seen_at,created_at&order=created_at.desc'),
      todos('sdb_progresso', 'select=lead_id,aula_id'),
      todos('sdb_eventos', 'select=lead_id,tipo,payload,created_at&tipo=in.(sdr_etapa,sdr_msg)&order=created_at.desc'),
      todos('sdb_eventos', 'select=lead_id&tipo=eq.cert_cobranca'),
      todos('sdb_trilha', 'select=lead_id&tipo=eq.checkout_clique'),
      destaques(),
    ]);
    const aulasN = conta(prog, p => p.lead_id);
    const certGerouSet = new Set(certEvs.map(e => e.lead_id).filter(Boolean));
    const checkoutSet = new Set(checkoutTr.map(t => t.lead_id).filter(Boolean));
    const ultEtapa = {}, msgCount = {};
    for (const ev of sdrEvs) {
      if (!ev.lead_id) continue;
      if (ev.tipo === 'sdr_etapa' && !ultEtapa[ev.lead_id]) ultEtapa[ev.lead_id] = { ...(ev.payload || {}), em: ev.created_at };
      if (ev.tipo === 'sdr_msg') msgCount[ev.lead_id] = (msgCount[ev.lead_id] || 0) + 1;
    }
    const items = leads.map(l => {
      const aulas = aulasN[l.id] || 0;
      const certGerou = !!(l.cert_criado_em || certGerouSet.has(l.id));
      const certAberto = certGerou && l.cert_status !== 'pago';
      const man = ultEtapa[l.id];
      const autoEtapa = SDR.etapaAutomatica(l, aulas, certGerou, checkoutSet.has(l.id));
      let etapa = man?.etapa && SDR.ETAPAS_MAP[man.etapa] ? man.etapa : autoEtapa;
      if (l.curso_status === 'pago' && (!man || (l.curso_paid_at && Date.parse(l.curso_paid_at) > Date.parse(man.em)))) etapa = 'ganho';
      const vars = SDR.varsSdr(l, aulas, cfgS);
      return {
        id: l.id, nome: l.nome, primeiro_nome: vars.nome, whatsapp: l.whatsapp, email: l.email,
        perfil: l.perfil, perfil_nome: PERFIS[l.perfil] || l.perfil || '',
        turma: turmaDo(l, cfgS), aulas, cert_status: l.cert_status, cert_gerou: certGerou, cert_aberto: certAberto,
        curso_status: l.curso_status, created_at: l.created_at, last_seen_at: l.last_seen_at,
        quiz_resumo: SDR.resumoQuiz(l),
        etapa, etapa_origem: man ? 'manual' : 'auto',
        destaque: destS[l.id] || null,
        nota: man?.nota || '', sdr_em: man?.em || null, sdr_envios: msgCount[l.id] || 0,
        vars,
      };
    });
    return send(res, 200, {
      etapas: SDR.SDR_ETAPAS,
      mensagens: SDR.mensagensSdr(cfgS),
      turmas: [...new Set(items.map(i => i.turma).filter(Boolean))].sort().reverse(),
      perfis: PERFIS,
      leads: items,
    });
  }

  if (ver === 'aluno_destaque' && req.method === 'POST') {
    const b = await readJson(req);
    const ids = (Array.isArray(b.ids) ? b.ids : [b.lead_id]).map(String).filter(x => UUID.test(x)).slice(0, 500);
    if (!ids.length) throw fail(400, 'Aluno inválido');
    const on = !!b.on;
    await db.insert('sdb_eventos', ids.map(lead_id => ({ tipo: 'aluno_destaque', lead_id, payload: { on } })));
    return send(res, 200, { ok: true, ids, on, em: on ? new Date().toISOString() : null });
  }

  if (ver === 'sdr_mover' && req.method === 'POST') {
    const b = await readJson(req);
    const id = String(b.lead_id || '');
    const etapa = String(b.etapa || '');
    if (!UUID.test(id)) throw fail(400, 'Aluno inválido');
    if (!SDR.ETAPAS_MAP[etapa]) throw fail(400, 'Etapa inválida');
    const nota = String(b.nota ?? '').trim().slice(0, 600);
    await logEvento('sdr_etapa', { lead_id: id, payload: { etapa, nota, em: new Date().toISOString() } });
    return send(res, 200, { ok: true, lead_id: id, etapa, nota });
  }

  if (ver === 'sdr_msgs_salvar' && req.method === 'POST') {
    const b = await readJson(req);
    const etapa = String(b.etapa || '');
    if (!SDR.ETAPAS_MAP[etapa]) throw fail(400, 'Etapa inválida');
    const texto = String(b.texto ?? '').trim().slice(0, 4000);
    await G.cfgSet(`sdr_msg_${etapa}`, texto);
    return send(res, 200, { ok: true, etapa, mensagens: SDR.mensagensSdr(await config()) });
  }

  if (ver === 'sdr_enviar' && req.method === 'POST') {
    const b = await readJson(req);
    const id = String(b.lead_id || '');
    const canalEnvio = String(b.canal || '');
    const etapa = String(b.etapa || 'em_contato');
    if (!UUID.test(id)) throw fail(400, 'Aluno inválido');
    if (!['whatsapp_web', 'bia', 'email'].includes(canalEnvio)) throw fail(400, 'Canal inválido');
    const lead = await db.one('sdb_leads', `select=*&id=eq.${id}`);
    if (!lead) throw fail(404, 'Aluno não encontrado');
    const cfgS = await config();
    const prog = await db.select('sdb_progresso', `select=aula_id&lead_id=eq.${id}`);
    const vars = SDR.varsSdr(lead, prog.length, cfgS);
    const tpl = String(b.texto || '').trim() || SDR.mensagensSdr(cfgS)[etapa]?.texto || '';
    const textoFinal = SDR.preencherSdr(tpl, vars);
    if (!textoFinal) throw fail(400, 'Escreva a mensagem antes de enviar');

    let info = {};
    if (canalEnvio === 'whatsapp_web') {
      const fone = String(lead.whatsapp || '').replace(/\D/g, '');
      if (!fone) throw fail(400, 'Aluno sem WhatsApp cadastrado');
      info.wa_url = `https://wa.me/${fone}?text=${encodeURIComponent(textoFinal)}`;
    } else if (canalEnvio === 'bia') {
      const fone = String(lead.whatsapp || '').replace(/\D/g, '');
      if (!fone) throw fail(400, 'Aluno sem WhatsApp cadastrado');
      await db.insert('sdb_wa_dm', {
        chave: `sdr:${lead.id}:${Date.now()}`, tipo: 'sdr', grupo_id: null,
        para: `${fone}@c.us`, pn: fone, lead_id: lead.id, nome_wa: vars.nome,
        texto: textoFinal, status: 'pendente', agendar_em: new Date().toISOString(),
      });
      info.enfileirado = true;
    } else if (canalEnvio === 'email') {
      if (!lead.email) throw fail(400, 'Aluno sem e-mail cadastrado');
      const assunto = String(b.assunto || '').trim() || `${vars.nome}, sobre a Semana do Barbeiro — Barber School`;
      const textoEmail = textoFinal.replace(/\*([^*\n]+)\*/g, '**$1**');
      const r = await mailer.enviarLote([{
        ref: lead.id, para: lead.email, assunto, texto: textoEmail,
        descadastro: `${SITE_URL()}/api/disparos?acao=descadastro&t=${lead.token}`,
      }]);
      if (r.falhas?.length) throw fail(502, r.falhas[0].erro || 'Falha ao enviar e-mail');
      info.simulado = !!r.simulado;
    }

    await logEvento('sdr_msg', { lead_id: lead.id, payload: { canal: canalEnvio, etapa, trecho: textoFinal.slice(0, 120) } });
    if (b.mover_para && SDR.ETAPAS_MAP[b.mover_para]) {
      await logEvento('sdr_etapa', { lead_id: lead.id, payload: { etapa: b.mover_para, nota: String(b.nota || '').trim().slice(0, 600), em: new Date().toISOString() } });
    }
    return send(res, 200, { ok: true, texto: textoFinal, ...info });
  }

  if (ver === 'wa_roleta') {
    const cfgR = await config();
    return send(res, 200, {
      ...roletaWa.configRoleta(cfgR),
      ext_numero: cfgR.wa_ext_numero || '',
      ext_online: !!(cfgR.wa_ext_visto && agora() - Date.parse(cfgR.wa_ext_visto) < 3 * 60e3),
      fila_nav: await BV.filaNavegador(25).catch(() => []),
    });
  }

  if (ver === 'wa_roleta_salvar' && req.method === 'POST') {
    const b = await readJson(req);
    const lista = Array.isArray(b.numeros) ? b.numeros.slice(0, 12) : [];
    const limpos = lista.map((x, i) => ({
      id: String(x?.id || `num_${i + 1}`).slice(0, 30),
      nome: String(x?.nome || `Número ${i + 1}`).trim().slice(0, 50),
      numero: roletaWa.digitos(x?.numero),
      ativo: !!x?.ativo,
      principal: !!x?.principal,
      bloqueado: !!x?.bloqueado,
      obs: String(x?.obs || '').trim().slice(0, 120),
    }));
    while (limpos.length < roletaWa.MIN_NUMEROS) {
      const idx = limpos.length + 1;
      limpos.push({ id: `num_${idx}`, nome: idx === 1 ? 'Número Principal' : `Reserva ${idx - 1}`, numero: '', ativo: false, principal: false, bloqueado: false, obs: '' });
    }
    const preenchidos = limpos.filter(x => x.numero && !x.bloqueado);
    const ativos = limpos.filter(x => x.ativo && x.numero && !x.bloqueado);
    if (limpos.filter(x => x.numero).length < roletaWa.MIN_NUMEROS && !b.permitir_parcial) {
      throw fail(400, `Preencha no mínimo ${roletaWa.MIN_NUMEROS} números na roleta para manter backup caso o Meta bloqueie um.`);
    }
    if (preenchidos.length && !ativos.length) throw fail(400, 'Mantenha pelo menos 1 número ativo na roleta.');
    let pri = ativos.find(x => x.principal);
    if (!pri && ativos.length) { ativos[0].principal = true; pri = ativos[0]; }
    limpos.forEach(x => { if (!x.numero || x.bloqueado) x.ativo = false; x.principal = !!(pri && x.id === pri.id); });

    const modo = b.modo === 'roleta' ? 'roleta' : 'principal';
    const canal = ['extensao', 'navegador', 'ambos'].includes(b.canal) ? b.canal : 'ambos';
    const apenasPri = b.apenasPrincipalExt ? '1' : '0';
    await G.cfgSet('wa_numeros_roleta', JSON.stringify(limpos));
    await G.cfgSet('wa_roleta_modo', modo);
    await G.cfgSet('wa_roleta_canal', canal);
    await G.cfgSet('wa_ext_apenas_principal', apenasPri);
    if (pri?.numero) await G.cfgSet('whatsapp_suporte', pri.numero);
    const cfgR = await config();
    return send(res, 200, { ok: true, ...roletaWa.configRoleta(cfgR), fila_nav: await BV.filaNavegador(25).catch(() => []) });
  }

  if (ver === 'wa_dm_nav' && req.method === 'POST') {
    const b = await readJson(req);
    const id = Number(b.id);
    if (!Number.isInteger(id)) throw fail(400, 'Mensagem inválida');
    const st = b.acao === 'cancelar' ? 'cancelado' : 'enviado';
    await db.update('sdb_wa_dm', `id=eq.${id}`, {
      status: st,
      ...(st === 'enviado' ? { enviado_em: new Date().toISOString(), erro: null } : { erro: 'Cancelado no painel' }),
    });
    return send(res, 200, { ok: true, fila_nav: await BV.filaNavegador(25).catch(() => []) });
  }

  throw fail(400, 'Visão inválida');
});
