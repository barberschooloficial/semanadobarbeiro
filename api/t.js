// POST /api/t — rastreio de ações (visitas, cliques, vídeos, oferta) com a campanha de origem.
// GET  /api/t?o=<token>              — pixel de abertura dos convites (listas importadas)
// GET  /api/t?r=<token>&d=<disparo>&ch=e|w — clique no link do convite: marca e redireciona
// Público e leve: aceita só tipos conhecidos e corta os textos.
const { db, config, leadByToken } = require('./_lib/db');
const { readJson, handler, SITE_URL } = require('./_lib/http');
const { decUtm } = require('./_lib/util');
const roletaWa = require('./_lib/roleta-wa');

const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const TOKEN_C = /^[a-f0-9]{16,40}$/;
const agoraIso = () => new Date().toISOString();
const slug = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60);

// O Gmail (e alguns antivírus de e-mail) baixa as imagens segundos depois da entrega, antes de a pessoa abrir.
// Pixel chamado até 60 s depois do envio é essa leitura automática: não conta como abertura.
const JANELA_AUTO_MS = 60e3;
async function aberturaAutomatica(c, u) {
  const s = Number(u.searchParams.get('s'));
  let enviado = Number.isFinite(s) && s > 1e9 ? s * 1000 : 0;
  if (!enviado) { // convites enviados antes da hora ir no pixel: usa a hora gravada do último envio
    const e = await db.one('sdb_contato_envios', `select=enviado_em&contato_id=eq.${c.id}&status=eq.enviado&order=enviado_em.desc`).catch(() => null);
    enviado = e ? Date.parse(e.enviado_em) : 0;
  }
  const dt = Date.now() - enviado;
  return enviado > 0 && dt >= -5e3 && dt < JANELA_AUTO_MS;
}

async function contatoGet(req, res) {
  const u = new URL(req.url, 'http://x');
  const o = u.searchParams.get('o'), r = u.searchParams.get('r');
  // Miniatura da aula (módulos ainda trancados): o servidor busca a imagem, o link do vídeo nunca vai para o aluno
  const capaId = u.searchParams.get('capa');
  if (capaId) {
    const a = /^\d{1,9}$/.test(capaId) ? await db.one('sdb_aulas', `id=eq.${capaId}&ativo=eq.true&select=youtube_id`).catch(() => null) : null;
    const yt = a && /^[\w-]{6,20}$/.test(a.youtube_id || '') ? a.youtube_id : null;
    if (yt) {
      try {
        const img = await fetch(`https://i.ytimg.com/vi/${yt}/hqdefault.jpg`);
        if (img.ok) {
          const buf = Buffer.from(await img.arrayBuffer());
          res.statusCode = 200; res.setHeader('Content-Type', 'image/jpeg'); res.setHeader('Cache-Control', 'public, max-age=86400');
          return res.end(buf);
        }
      } catch { /* cai na imagem padrão */ }
    }
    res.statusCode = 302; res.setHeader('Location', '/assets/img/aula.jpg'); res.setHeader('Cache-Control', 'public, max-age=300');
    return res.end();
  }
  // Dados públicos que mudam pelo painel (Roleta de Números): número Principal para recebimento (/obrigado e suporte no app)
  if (u.searchParams.get('cfg')) {
    const cfg = await config().catch(() => ({}));
    const n = roletaWa.numeroPrincipal(cfg);
    res.statusCode = 200; res.setHeader('Content-Type', 'application/json; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
    const g = String(cfg.grupo_whatsapp_url || '').trim();
    return res.end(JSON.stringify({ whatsapp: n || null, inscricao_ate: Number(cfg.inscricao_ate || 3), grupo: /^https:\/\/chat\.whatsapp\.com\//.test(g) ? g : null }));
  }
  // /suporte — redireciona para o número Principal selecionado na roleta de números
  if (u.searchParams.get('zap')) {
    const cfg = await config().catch(() => ({}));
    const n = roletaWa.numeroPrincipal(cfg);
    const msg = encodeURIComponent('Oi! Preciso de ajuda com a Semana do Barbeiro.');
    res.statusCode = 302; res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Location', n ? `https://wa.me/${n}?text=${msg}` : SITE_URL() + '/');
    return res.end();
  }
  if (o != null) {
    if (TOKEN_C.test(o)) {
      const c = await db.one('sdb_contatos', `select=id,aberto_em&token=eq.${o}`).catch(() => null);
      if (c && !c.aberto_em && !(await aberturaAutomatica(c, u))) await db.update('sdb_contatos', `id=eq.${c.id}`, { aberto_em: agoraIso() }).catch(() => {});
    }
    res.statusCode = 200; res.setHeader('Content-Type', 'image/gif'); res.setHeader('Cache-Control', 'no-store'); return res.end(GIF);
  }
  let destino = SITE_URL() + '/';
  if (TOKEN_C.test(r || '')) {
    const c = await db.one('sdb_contatos', `select=id,lista,bloco,aberto_em,clicado_em,token&token=eq.${r}`).catch(() => null);
    const dId = Number(u.searchParams.get('d'));
    const d = Number.isInteger(dId) ? await db.one('sdb_disparos', `select=link_tipo,canal&id=eq.${dId}`).catch(() => null) : null;
    const ch = u.searchParams.get('ch') === 'w' ? 'whatsapp' : 'email';
    if (c) {
      const patch = {}; if (!c.clicado_em) patch.clicado_em = agoraIso(); if (!c.aberto_em) patch.aberto_em = agoraIso();
      if (Object.keys(patch).length) await db.update('sdb_contatos', `id=eq.${c.id}`, patch).catch(() => {});
      const utm = `utm_source=${ch}&utm_medium=convite&utm_campaign=${encodeURIComponent(slug(`${c.lista} ${c.bloco || ''}`))}`;
      if (d?.link_tipo === 'barbeearia') {
        const cfg = await config();
        const base = cfg.barbeearia_convite_url || 'https://barbeearia.com.br/cadastro?codigo=ALUNOBS30';
        destino = `${base}${base.includes('?') ? '&' : '?'}c=${c.token}&${utm}`;
      } else destino = `${SITE_URL()}/?c=${c.token}&${utm}`;
    }
  }
  res.statusCode = 302; res.setHeader('Location', destino); res.setHeader('Cache-Control', 'no-store'); return res.end();
}

const TIPOS = new Set([
  'visita', 'cta_clique', 'form_foco', 'form_erro', 'quiz_inicio', 'quiz_passo', 'quiz_fim',
  'cert_iniciar', 'cert_pix', 'cert_cartao', 'cert_recusou', 'whatsapp_clique', 'instagram_clique',
  'app_aberto', 'roleta_vista', 'aula_play', 'oferta_vista', 'checkout_clique', 'saiba_mais_clique',
  'live_clique', 'grupo_clique', 'barberhub_vista', 'barberhub_clique', 'ja_participou', 'ja_inscrito', 'barberschool_clique', 'premio_clique', 'boas_vindas_video',
  'vsl_aberto', 'vsl_fim', 'vsl_fechou', 'cert_quero', 'checkout_visto', 'checkout_forma', 'passo_obrigado',
  // funil da Aula Grátis
  'aula_gratis_play', 'aula_oferta_curso', 'aula_curso_clique', 'aula_recusou_curso', 'aula_oferta_semana', 'aula_semana_clique', 'aula_recusou_semana',
]);
const corta = (v, n = 120) => (v == null ? null : String(v).replace(/[\u0000-\u001f]/g, '').slice(0, n) || null);

module.exports = handler(['GET', 'POST'], async (req, res) => {
  if (req.method === 'GET') return contatoGet(req, res);
  const b = await readJson(req);
  const tipo = String(b.tipo || '');
  const sessao = String(b.sessao || '');
  res.statusCode = 204;
  if (!TIPOS.has(tipo) || !/^[a-z0-9]{8,40}$/i.test(sessao)) return res.end();
  const lead = b.token ? await leadByToken(String(b.token)).catch(() => null) : null;
  await db.insert('sdb_trilha', {
    sessao, lead_id: lead?.id || null, tipo, pagina: corta(b.pagina, 80), detalhe: corta(b.detalhe, 120),
    utm_source: corta(decUtm(b.utm_source), 100), utm_medium: corta(decUtm(b.utm_medium), 100), utm_campaign: corta(decUtm(b.utm_campaign), 100), utm_content: corta(decUtm(b.utm_content), 100),
    ref: corta(b.ref, 120),
  }).catch(e => console.error('trilha', e.message));
  res.end();
});
