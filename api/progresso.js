// POST /api/progresso — marca uma aula liberada como assistida
// { acao: 'local', uf, cidade } grava estado/cidade; { acao: 'intro' } marca o vídeo de explicação como assistido
const { db, config, leadByToken, logEvento } = require('./_lib/db');
const { readJson, send, bearer, handler, fail } = require('./_lib/http');
const manychat = require('./_lib/manychat');
const { comTimeout, agora } = require('./_lib/util');
const { turmaDo, janela } = require('./_lib/turma');

const UFS = ['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];

module.exports = handler(['POST'], async (req, res) => {
  const lead = await leadByToken(bearer(req));
  if (!lead) throw fail(401, 'Acesso não encontrado.');
  const b = await readJson(req);

  // Estado e cidade (pedido na primeira entrada no app, antes das aulas)
  if (b.acao === 'local') {
    const uf = String(b.uf || '').toUpperCase();
    const cidade = String(b.cidade || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!UFS.includes(uf)) throw fail(400, 'Escolha o seu estado.');
    if (cidade.length < 2) throw fail(400, 'Escreva a sua cidade.');
    await db.update('sdb_leads', `id=eq.${lead.id}`, { uf, cidade, local_at: new Date().toISOString() });
    await logEvento('local_informado', { lead_id: lead.id, payload: { uf, cidade } });
    return send(res, 200, { ok: true });
  }
  // Vídeo de explicação assistido até o fim (libera a primeira aula)
  if (b.acao === 'intro') {
    if (!lead.intro_vista_em) {
      await db.update('sdb_leads', `id=eq.${lead.id}`, { intro_vista_em: new Date().toISOString() });
      await logEvento('intro_assistida', { lead_id: lead.id, chave: `intro:${lead.id}` });
    }
    return send(res, 200, { ok: true });
  }

  // Aula Grátis (/assistir) assistida até o fim: abre as ofertas e entra nos números do funil
  if (b.acao === 'aula_gratis') {
    const novo = await logEvento('aula_gratis_vista', { lead_id: lead.id, chave: `aula_vista:${lead.id}`, payload: { pct: Number(b.pct) || null } });
    if (novo) await comTimeout(manychat.sync(lead, { tags: ['sdb_aula_vista'] }), 3000);
    return send(res, 200, { ok: true });
  }

  const aulaId = Number(b.aula_id);
  if (!Number.isInteger(aulaId)) throw fail(400, 'Aula inválida.');

  const aula = await db.one('sdb_aulas', `id=eq.${aulaId}&ativo=eq.true&select=id,ordem,dia`);
  const cfg = await config();
  const j = janela(turmaDo(lead, cfg), cfg);
  // Funil da Aula Grátis: quem comprou a Semana (R$ 47) tem as 10 aulas abertas por 30 dias do pagamento
  const FA = require('./_lib/funil-aula');
  const funil = FA.ehAula(lead);
  const pagoEm = funil ? await FA.semanaPagaEm(lead) : null;
  if (funil && !pagoEm && lead.curso_status !== 'pago') throw fail(400, 'Esta aula faz parte da Semana do Barbeiro.');
  if (!aula || (!funil && agora() < j.libera(aula.dia) && lead.cert_status !== 'pago')) throw fail(400, 'Esta aula ainda não foi liberada.');
  const fim = funil ? (lead.curso_status === 'pago' ? Infinity : FA.semanaAte(pagoEm, cfg)) : require('./_lib/acesso').acessoAte(lead, j, cfg);
  if (agora() > fim) throw fail(400, 'O seu acesso à Semana do Barbeiro terminou.');

  await db.upsert('sdb_progresso', { lead_id: lead.id, aula_id: aulaId }, 'lead_id,aula_id');
  const novo = await logEvento('aula_assistida', { lead_id: lead.id, chave: `aula:${lead.id}:${aulaId}`, payload: { ordem: aula.ordem } });
  // Tag por dia: permite lembrar no WhatsApp só quem ainda não assistiu (ex.: sdb_assistiu_d1)
  if (novo) await comTimeout(manychat.sync(lead, { tags: [`sdb_assistiu_d${aula.dia}`] }), 3000);
  send(res, 200, { ok: true });
});
