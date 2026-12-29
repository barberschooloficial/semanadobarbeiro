// Funil "Aula Grátis" (/aula): cadastro → enquete → 1 aula (30 min de urgência, até 24 h para assistir) →
// oferta do curso completo da Barber School → se recusar, a Semana do Barbeiro (10 aulas) por R$ 47.
// Separado da Semana: o lead tem origem 'aula', não entra nas turmas nem nas mensagens da Semana.
// Tudo que é do funil fica em sdb_eventos (sem coluna nova no banco):
//   aula_aberta   (chave aula_aberta:<lead>)  → primeira vez que abriu a página da aula: começa a contar o prazo
//   aula_gratis_vista (chave aula_vista:<lead>) → assistiu até o fim (ou 90%)
//   semana_cobranca → cobrança do Pix/cartão da Semana (payload: payment, valor, forma, invoiceUrl, expira)
//   semana_pago (chave semana_pago:<lead>:<cobrança>) / semana_estorno → compra da Semana por R$ 47
const { db, logEvento } = require('./db');
const { youtubeId } = require('./util');
const { SITE_URL, APP_URL } = require('./http');

const DIA = 864e5;
const ehAula = (l) => String(l?.origem || '') === 'aula';
const num = (v, pad) => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : pad; };

// Configurações do funil (Painel → Configurações → Funil Aula Grátis)
function cfgAula(cfg = {}) {
  return {
    video_url: cfg.aula_video_url || '',
    titulo: cfg.aula_titulo || '',
    urgencia_min: num(cfg.aula_urgencia_min, 30),
    horas: num(cfg.aula_horas, 24),
    oferta_pct: Math.min(100, num(cfg.aula_oferta_pct, 90)),
    curso_de: num(cfg.aula_curso_de, 297),
    curso_por: num(cfg.aula_curso_por, 197),
    curso_parcelas: cfg.aula_curso_parcelas || '',
    curso_link: cfg.aula_curso_link || cfg.hotmart_checkout_url || '',
    semana_preco: num(cfg.semana_preco, 47),
    semana_de: num(cfg.semana_preco_de, 0),
    semana_dias: num(cfg.semana_acesso_dias, 30),
  };
}

// Compra da Semana (R$ 47): data do pagamento ou null. Guarda no próprio objeto para não consultar 2 vezes.
async function semanaPagaEm(l) {
  if (!l?.id) return null;
  if ('_semana_paga_em' in l) return l._semana_paga_em;
  const evs = await db.select('sdb_eventos', `select=tipo,created_at&lead_id=eq.${l.id}&tipo=in.(semana_pago,semana_estorno)&order=created_at.desc&limit=1`).catch(() => []);
  l._semana_paga_em = evs[0]?.tipo === 'semana_pago' ? evs[0].created_at : null;
  return l._semana_paga_em;
}
async function semanaPagos(ids) { // Set de leads com a Semana paga (para listas do painel)
  const evs = [];
  for (let i = 0; i < ids.length; i += 200) {
    const lote = ids.slice(i, i + 200);
    if (lote.length) evs.push(...await db.select('sdb_eventos', `select=lead_id,tipo,created_at&tipo=in.(semana_pago,semana_estorno)&lead_id=in.(${lote.join(',')})&order=created_at.asc`).catch(() => []));
  }
  const m = new Map(); evs.forEach(e => m.set(e.lead_id, e.tipo === 'semana_pago' ? e.created_at : null));
  return new Map([...m].filter(([, v]) => v));
}

// Até quando quem comprou a Semana por R$ 47 assiste às 10 aulas
const semanaAte = (pagoEm, cfg) => pagoEm ? Date.parse(pagoEm) + cfgAula(cfg).semana_dias * DIA : 0;

// Primeira abertura da página da aula (começa o relógio). Se ainda não abriu e marcar=true, registra agora.
async function abertura(l, marcar = false) {
  const ev = await db.one('sdb_eventos', `select=created_at&tipo=eq.aula_aberta&lead_id=eq.${l.id}&order=created_at.asc&limit=1`).catch(() => null);
  if (ev) return Date.parse(ev.created_at);
  if (!marcar) return null;
  await logEvento('aula_aberta', { lead_id: l.id, chave: `aula_aberta:${l.id}` });
  return Date.now();
}

// Vídeo da aula grátis: o link do painel ou, vazio, a Aula 1 da Semana
async function videoAula(cfg) {
  const c = cfgAula(cfg);
  const yt = youtubeId(c.video_url);
  if (yt) return { youtube_id: yt, titulo: c.titulo || 'Aula grátis com o professor Cris Aita' };
  const a = await db.one('sdb_aulas', 'ativo=eq.true&select=id,titulo,descricao,youtube_id,duracao_min&order=ordem.asc&limit=1').catch(() => null);
  return { youtube_id: a?.youtube_id || null, titulo: c.titulo || a?.titulo || 'Aula grátis', descricao: a?.descricao || '', duracao_min: a?.duracao_min || null };
}

// Link da oferta do curso (Hotmart) com nome, e-mail e o rastreio do funil
function linkCurso(l, cfg) {
  const c = cfgAula(cfg);
  try {
    const u = new URL(c.curso_link);
    u.searchParams.set('name', l.nome || ''); u.searchParams.set('email', l.email || '');
    u.searchParams.set('sck', `sdb_${l.id}`);
    if (!u.searchParams.has('src')) u.searchParams.set('src', 'sdb_aula_gratis');
    return u.toString();
  } catch { return null; }
}

const linkAula = (l) => `${SITE_URL()}/assistir?t=${l.token}`;
const linkCheckoutSemana = (l) => `${SITE_URL()}/checkout?p=semana&t=${l.token}`;
const linkApp = (l) => `${APP_URL()}/?t=${l.token}`;

// Libera a Semana para quem pagou os R$ 47 (webhook do Asaas/Mercado Pago ou consulta da página)
async function marcarSemanaPago(l, { payment, valor, forma } = {}, cfg = {}) {
  const novo = await logEvento('semana_pago', { lead_id: l.id, chave: `semana_pago:${l.id}:${payment || "x"}`, payload: { payment, valor, forma } });
  if (!novo) return false; // já liberado
  const { comTimeout } = require('./util');
  await comTimeout(require('./manychat').sync(l, { tags: ['sdb_semana_paga'], campos: { app_link: linkApp(l) } }), 4000);
  await comTimeout(require('./meta').evento('Purchase', { lead: l, eventId: `semana_${l.id}`, valor: valor || cfgAula(cfg).semana_preco, url: `${SITE_URL()}/checkout?p=semana` }), 3000);
  // e-mail com o acesso às 10 aulas
  try {
    const mailer = require('./email');
    const dias = cfgAula(cfg).semana_dias;
    const nome = String(l.nome || '').split(' ')[0];
    await comTimeout(mailer.enviarLote([{
      ref: l.id, para: l.email, assunto: `${nome}, suas 10 aulas da Semana do Barbeiro estão liberadas`,
      texto: `Olá, ${nome}! Aqui é o professor Cris Aita.\n\nSeu pagamento foi confirmado e as **10 aulas da Semana do Barbeiro** já estão abertas para você, por ${dias} dias.\n\n[Abrir minhas aulas](${linkApp(l)})\n\nSe pedir login, entre com o WhatsApp e o e-mail do cadastro.\n\nBons estudos!\nCris Aita · Barber School`,
      descadastro: `${SITE_URL()}/api/disparos?acao=descadastro&t=${l.token}`,
    }], 'boasvindas'), 6000);
  } catch (e) { console.error('semana email', e.message); }
  return true;
}

// Tudo que a página da aula (/assistir) precisa. marcar=true: a primeira abertura começa a contar o prazo.
async function estadoPagina(l, cfg, marcar = false) {
  const { agora: relogio } = require('./util');
  const { primeiroNome } = require('./valida');
  const c = cfgAula(cfg), t = relogio();
  const [ini0, video, vista, pagoEm] = await Promise.all([
    abertura(l, marcar),
    videoAula(cfg),
    db.one('sdb_eventos', `select=id&tipo=eq.aula_gratis_vista&lead_id=eq.${l.id}&limit=1`).catch(() => null),
    semanaPagaEm(l),
  ]);
  const ini = ini0 || t;
  const urgAte = ini + c.urgencia_min * 60e3, ate = ini + c.horas * 3600e3;
  const expirada = t > ate && l.curso_status !== 'pago' && !pagoEm;
  const iso = (ms) => new Date(ms).toISOString();
  return {
    agora: iso(t),
    aluno: { nome: l.nome, primeiro_nome: primeiroNome(l.nome), quiz_ok: !!l.quiz_at },
    aula: { titulo: video.titulo, descricao: video.descricao || '', duracao_min: video.duracao_min || null, youtube_id: expirada ? null : video.youtube_id },
    prazo: { aberto_em: iso(ini), urgencia_ate: iso(urgAte), ate: iso(ate), expirada, urgencia_min: c.urgencia_min, horas: c.horas },
    oferta_pct: c.oferta_pct,
    assistida: !!vista,
    curso: { status: l.curso_status || null, de: c.curso_de, por: c.curso_por, parcelas: c.curso_parcelas, link: linkCurso(l, cfg) },
    semana: { paga: !!pagoEm, preco: c.semana_preco, de: c.semana_de || null, dias: c.semana_dias, checkout: linkCheckoutSemana(l), app: pagoEm ? linkApp(l) : null },
  };
}

// Gasto do Meta Ads por funil: cada campanha vai para 'aula' ou 'semana'.
// 1) nome da campanha com o texto do painel (aula_campanha_texto, padrão "aula gratis") → Aula Grátis;
// 2) senão, pelo funil da maioria dos cadastros que chegaram com aquela utm_campaign (id ou nome da campanha);
// 3) sem cadastros e sem o texto no nome → Semana (o funil antigo).
const normC = (s) => String(s || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '');
function classificarCampanhas(campanhas = [], leads = [], cfg = {}) {
  const { decUtm } = require('./util');
  const cont = new Map();
  leads.forEach(l => {
    const k = normC(decUtm(l.utm_campaign)); if (!k) return;
    const c = cont.get(k) || { aula: 0, semana: 0 }; c[ehAula(l) ? 'aula' : 'semana']++; cont.set(k, c);
  });
  const chave = normC(cfg.aula_campanha_texto ?? 'aula gratis');
  const achar = (m) => {
    const id = normC(m.id), nome = normC(m.nome);
    if (cont.has(id)) return cont.get(id);
    if (cont.has(nome)) return cont.get(nome);
    for (const [k, c] of cont) if (k.length >= 20 && nome.startsWith(k)) return c; // utm cortada
    return null;
  };
  return campanhas.map(m => {
    const c = achar(m);
    const funil = chave && normC(m.nome).includes(chave) ? 'aula' : c && c.aula > c.semana ? 'aula' : 'semana';
    return { ...m, funil, cad_aula: c?.aula || 0, cad_semana: c?.semana || 0 };
  });
}
function somarMeta(rows) {
  const t = rows.reduce((s, r) => ({ spend: s.spend + (r.spend || 0), impressions: s.impressions + (r.impressions || 0), reach: s.reach + (r.reach || 0), clicks: s.clicks + (r.clicks || 0), leads_meta: s.leads_meta + (r.leads_meta || 0) }), { spend: 0, impressions: 0, reach: 0, clicks: 0, leads_meta: 0 });
  return { ...t, ctr: t.impressions ? t.clicks / t.impressions * 100 : 0, cpc: t.clicks ? t.spend / t.clicks : 0, cpm: t.impressions ? t.spend / t.impressions * 1000 : 0, cpl_meta: t.leads_meta ? t.spend / t.leads_meta : null };
}

module.exports = { classificarCampanhas, somarMeta, estadoPagina, ehAula, cfgAula, semanaPagaEm, semanaPagos, semanaAte, abertura, videoAula, linkCurso, linkAula, linkCheckoutSemana, linkApp, marcarSemanaPago, DIA };
