// POST /api/lead — cadastro gratuito na Semana do Barbeiro (ou, com funil: 'aula', no funil da Aula Grátis: api/_lib/funil-aula.js)
const { db, config, logEvento } = require('./_lib/db');
const { turmaParaCadastro, turmaDo, janela } = require('./_lib/turma');
const { readJson, send, handler, fail, APP_URL, SITE_URL } = require('./_lib/http');
const mailer = require('./_lib/email');
const { COPIES, ajustar } = require('./_lib/copies');
const { limpaTexto, normalizaWhats, normalizaEmail } = require('./_lib/valida');
const manychat = require('./_lib/manychat');
const { comTimeout, agora, decUtm } = require('./_lib/util');

// Lista de e-mails de teste (sdb_config.emails_teste, separados por vírgula)
const emailsTeste = (cfg) => String(cfg.emails_teste ?? 'lucianoleal.mkt@gmail.com').toLowerCase().split(/[,;\s]+/).filter(Boolean);

module.exports = handler(['POST'], async (req, res) => {
  const b = await readJson(req);
  if (b.hp_conf) return send(res, 200, { ok: true }); // honeypot anti-robô

  const nome = limpaTexto(b.nome, 80);
  const whatsapp = normalizaWhats(b.whatsapp);
  const email = normalizaEmail(b.email);
  if (nome.length < 2) throw fail(400, 'Digite seu nome.');
  if (!whatsapp) throw fail(400, 'WhatsApp inválido. Use DDD + número.');
  if (!email) throw fail(400, 'E-mail inválido.');
  if (!b.lgpd) throw fail(400, 'Marque a autorização para receber as aulas.');

  const utm = (k) => limpaTexto(decUtm(b[k]), 100) || null;
  const aula = b.funil === 'aula'; // funil da Aula Grátis: não entra em turma da Semana
  const cfg = await config();
  const t = agora();
  // E-mail de teste (Configurações → "E-mails de teste"): cada cadastro cria um aluno novo do zero.
  // Os cadastros de teste anteriores são arquivados (e-mail e WhatsApp trocados, sem receber nada) em vez de apagados.
  const teste = emailsTeste(cfg).includes(email);
  if (teste) {
    const antigos = await db.select('sdb_leads', `select=id,email,whatsapp&or=(email.eq.${encodeURIComponent(email)},whatsapp.eq.${whatsapp})`);
    if (antigos.some(l => l.email !== email)) throw fail(400, 'Este WhatsApp já é de um aluno de verdade. Para testar, use outro número.');
    for (const l of antigos) {
      await db.update('sdb_leads', `id=eq.${l.id}`, { email: `teste-arquivado-${l.id}@teste.invalid`, whatsapp: `arq${l.id}`, email_optout: true, manychat_id: null });
    }
    if (antigos.length) await logEvento('teste_reiniciado', { payload: { email, arquivados: antigos.map(l => l.id) } });
  }
  // Mesmo WhatsApp ou mesmo e-mail = mesma pessoa
  let lead = await db.one('sdb_leads', `whatsapp=eq.${whatsapp}&select=*`) || await db.one('sdb_leads', `email=eq.${encodeURIComponent(email)}&select=*`);
  let novo = false;
  if (lead) {
    // WhatsApp E e-mail iguais ao cadastro = a própria pessoa. Só um deles bate = pode ser outra pessoa digitando o número de alguém.
    const mesmo = lead.whatsapp === whatsapp && lead.email === email;
    // Quem já passou por uma Semana não entra numa turma nova
    const j = janela(turmaDo(lead, cfg), cfg);
    if (t > j.fim && !aula) { // no funil da Aula Grátis quem já fez a Semana pode ver a aula e as ofertas
      await logEvento('cadastro_repetido', { lead_id: lead.id, payload: { utm_source: utm('utm_source'), utm_campaign: utm('utm_campaign') } });
      return send(res, 200, { ok: false, ja_participou: true, nome: mesmo ? lead.nome.split(' ')[0] : null, comprou: mesmo && lead.curso_status === 'pago', curso_url: cfg.curso_site_url || 'https://www.barberschool.com.br' });
    }
    if (!mesmo) {
      // Não entrega o acesso aqui (quem soubesse o WhatsApp de alguém entraria na conta dele).
      // Manda o link para o e-mail do cadastro, no máximo uma vez a cada 15 minutos.
      const desde = new Date(Date.now() - 15 * 60e3).toISOString();
      const recente = await db.one('sdb_eventos', `select=id&tipo=eq.acesso_reenviado&lead_id=eq.${lead.id}&created_at=gte.${encodeURIComponent(desde)}`).catch(() => null);
      if (!recente) {
        await logEvento('acesso_reenviado', { lead_id: lead.id, payload: { por: lead.whatsapp === whatsapp ? 'whatsapp' : 'email' } });
        await comTimeout(require('./_lib/boasvindas').enviar(lead, cfg), 5000);
      }
      const [u, dom] = String(lead.email || '').split('@');
      return send(res, 200, { ok: true, ja_inscrito: true, email_mascara: u && dom ? `${u.slice(0, 2)}${'*'.repeat(Math.max(2, u.length - 2))}@${dom}` : null });
    }
    // Já cadastrado na turma atual ou na próxima: mantém os dados originais (não deixa terceiros trocarem nome/e-mail)
    if (!lead.lgpd_consent) [lead] = await db.update('sdb_leads', `id=eq.${lead.id}`, { lgpd_consent: true });
  } else {
    lead = await db.insert('sdb_leads', {
      nome, whatsapp, email, lgpd_consent: true, turma_inicio: aula ? null : turmaParaCadastro(t, cfg.inscricao_ate),
      utm_source: utm('utm_source'), utm_medium: utm('utm_medium'),
      utm_campaign: utm('utm_campaign'), utm_content: utm('utm_content'),
      origem: aula ? 'aula' : teste ? 'teste' : (utm('origem') || 'site'),
    });
    novo = true;
    // Veio de um convite (link com ?c=): liga o contato da lista ao cadastro
    if (/^[a-f0-9]{16,40}$/.test(String(b.contato || ''))) await db.update('sdb_contatos', `token=eq.${b.contato}`, { lead_id: lead.id }).catch(() => {});
  }

  const FA = require('./_lib/funil-aula');
  const ehFunil = FA.ehAula(lead);
  const app_link = ehFunil ? FA.linkAula(lead) : `${APP_URL()}/?t=${lead.token}`;
  const mcId = await comTimeout(manychat.sync(lead, ehFunil ? { tags: ['sdb_aula_cadastro'], campos: { app_link } } : { tags: ['sdb_cadastro'], campos: { app_link } }), 4000);
  if (mcId && mcId !== lead.manychat_id) await db.update('sdb_leads', `id=eq.${lead.id}`, { manychat_id: mcId });
  if (novo) {
    await logEvento('cadastro', { lead_id: lead.id, payload: { origem: lead.origem, funil: ehFunil ? 'aula' : 'semana', utm_source: lead.utm_source, utm_campaign: lead.utm_campaign, turma: lead.turma_inicio } });
    // E-mail de boas-vindas (biblioteca: api/_lib/copies.js → email_boas_vindas). Se falhar, o agendador reenvia.
    await comTimeout(require('./_lib/boasvindas').enviar(lead, cfg), 5000);
    // Meta (API de Conversões): mesmo event_id do Pixel do navegador, a Meta conta uma vez só. Teste não vai para a Meta.
    const eid = /^[\w.-]{8,80}$/.test(String(b.evento_id || '')) ? String(b.evento_id) : `lead_${lead.id}`;
    if (!teste) await comTimeout(require('./_lib/meta').evento('Lead', { lead, req, eventId: eid, fbp: b.fbp, fbc: b.fbc, url: `${SITE_URL()}/${ehFunil ? 'aula' : ''}` }), 3000);
  }

  send(res, 200, { ok: true, token: lead.token, app_link, novo, teste, funil: ehFunil ? 'aula' : 'semana', aula_link: aula ? FA.linkAula(lead) : undefined, turma: ehFunil ? null : turmaDo(lead, cfg) });
});
