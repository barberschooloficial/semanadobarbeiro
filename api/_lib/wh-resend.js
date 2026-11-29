// Webhook do Resend (chamado por /api/webhook?de=resend&k=<chave>): marca e-mail entregue, devolvido (bounce) ou denunciado como spam.
// Alimenta a régua dos disparos (enviados → entregues → abertos → cliques).
// Cadastre no Resend: Webhooks → Add endpoint → URL que aparece no painel (Configurações → Chaves de API),
// eventos email.delivered, email.bounced e email.complained.
const crypto = require('crypto');
const { db, logEvento } = require('./db');
const { readJson, send } = require('./http');

// Chave da URL derivada do CRON_SECRET (não precisa de variável nova na Vercel e não expõe o segredo em si)
function chave() {
  const s = process.env.CRON_SECRET || '';
  return s.length >= 16 ? crypto.createHash('sha256').update(`resend-webhook:${s}`).digest('hex').slice(0, 32) : '';
}
function chaveOk(req) {
  const esperado = chave(), recebido = String(new URL(req.url, 'http://x').searchParams.get('k') || '');
  return esperado.length > 0 && esperado.length === recebido.length && crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(recebido));
}
const url = (base, de = 'resend') => chave() ? `${base}/api/webhook?de=${de}&k=${chave()}` : null;

async function handler(req, res) {
  if (req.method === 'GET') return send(res, 200, { ok: true, pronto: true });
  if (!chaveOk(req)) return send(res, 401, { erro: 'chave inválida' });
  const b = await readJson(req);
  const id = String(b?.data?.email_id || '').slice(0, 80);
  const tipo = String(b?.type || '');
  if (!id || !/^[\w-]+$/.test(id)) return send(res, 200, { ok: true, ignorado: true });
  const r = await marcar(id, tipo === 'email.delivered' ? 'entregue' : tipo === 'email.bounced' || tipo === 'email.complained' ? 'devolvido'
    : tipo === 'email.failed' || tipo === 'email.suppressed' ? 'falhou' : null, tipo.replace('email.', ''), b?.data?.failed?.reason || b?.data?.reason);
  send(res, 200, r);
}

// Marca o envio pelo id do provedor (Resend: id puro; SES: "ses:<MessageId>").
// entregue → entregue_em; devolvido → devolvido + sai da lista; falhou → status falha (aparece em "Reenviar para quem não recebeu")
async function marcar(id, efeito, rotulo, motivo) {
  if (!efeito) return { ok: true, ignorado: true };
  const q = `resend_id=eq.${encodeURIComponent(id)}`;
  const patch = efeito === 'entregue' ? { entregue_em: new Date().toISOString() }
    : efeito === 'devolvido' ? { devolvido: true }
    : { status: 'falha', erro: `não entregue: ${String(motivo || rotulo).slice(0, 120)}` };
  const [c, l] = await Promise.all([
    db.update('sdb_contato_envios', q, patch).catch(() => []),
    db.update('sdb_disparo_envios', q, patch).catch(() => []),
  ]);
  // denúncia de spam ou endereço que não existe: não manda mais e-mail para essa pessoa
  if (efeito === 'devolvido') {
    for (const e of c || []) await db.update('sdb_contatos', `id=eq.${e.contato_id}`, { email_optout: true }).catch(() => {});
    for (const e of l || []) await db.update('sdb_leads', `id=eq.${e.lead_id}`, { email_optout: true }).catch(() => {});
  }
  if (efeito !== 'entregue') await logEvento(`${id.startsWith('ses:') ? 'ses' : 'resend'}_${rotulo}`, { payload: { id, motivo: motivo || null, contatos: (c || []).length, leads: (l || []).length } }).catch(() => {});
  return { ok: true };
}

module.exports = { handler, url, chaveOk, marcar };
