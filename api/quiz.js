// POST /api/quiz — quiz de validação pós-cadastro (define o perfil do lead)
const { db, leadByToken, logEvento } = require('./_lib/db');
const { readJson, send, handler, fail } = require('./_lib/http');
const manychat = require('./_lib/manychat');
const { comTimeout } = require('./_lib/util');

// Respostas aceitas (iguais às opções da página /quiz); perguntas condicionais só entram quando se aplicam
const { PERGUNTAS, aplica, limpaTexto } = require('./_lib/quiz-def');

function perfilDe(r) {
  if (r.experiencia === 'tenho_barbearia' || r.experiencia === 'trabalho_barbearia') return 'profissional';
  if (r.experiencia === 'corto_amigos') return 'ja_corta';
  return 'iniciante';
}

module.exports = handler(['POST'], async (req, res) => {
  const b = await readJson(req);
  const lead = await leadByToken(b.token);
  if (!lead) throw fail(401, 'Cadastro não encontrado. Faça o cadastro de novo.');

  const r = {};
  for (const q of PERGUNTAS) {
    if (!aplica(q, r)) continue;
    const v = b.respostas?.[q.k];
    if (q.tipo === 'texto') {
      const t = limpaTexto(v);
      if (t.length < 2) throw fail(400, `Responda: ${q.p}`);
      r[q.k] = t;
    } else {
      if (!q.o.some(([op]) => op === v)) throw fail(400, 'Responda todas as perguntas.');
      r[q.k] = v;
    }
  }
  const perfil = perfilDe(r);
  await db.update('sdb_leads', `id=eq.${lead.id}`, { quiz: r, perfil, quiz_at: new Date().toISOString() });
  // Tags extras: como trabalha e o interesse em app de agenda (lista quente para a Barbeearia)
  const tags = ['sdb_quiz', `sdb_perfil_${perfil}`];
  if (r.trabalho) tags.push(`sdb_trabalho_${r.trabalho}`);
  if (r.app_agenda) tags.push(`sdb_app_agenda_${r.app_agenda}`);
  if (r.dor_barbearia) tags.push(`sdb_dor_${r.dor_barbearia}`);
  if (r.compromisso === 'curiosidade') tags.push('sdb_so_curiosidade');
  await comTimeout(manychat.sync(lead, { tags, campos: { perfil } }), 4000);
  await logEvento('quiz', { lead_id: lead.id, payload: { perfil, trabalho: r.trabalho || null, app_agenda: r.app_agenda || null } });

  send(res, 200, { ok: true, perfil });
});
