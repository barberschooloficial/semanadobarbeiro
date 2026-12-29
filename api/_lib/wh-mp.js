// Webhook do Mercado Pago (chamado por /api/webhook?de=mp; a URL vai em cada cobrança como notification_url).
// Não confia no corpo da notificação: busca o pagamento na API do Mercado Pago com o nosso token e só então libera.
const { db, logEvento } = require('./db');
const { readJson, send, handler } = require('./http');
const mp = require('./mercadopago');

module.exports = handler(['GET', 'POST'], async (req, res) => {
  if (req.method === 'GET') return send(res, 200, { ok: true, pronto: true });
  const u = new URL(req.url, 'http://x');
  const b = await readJson(req).catch(() => ({}));
  const tipo = b.type || b.topic || u.searchParams.get('type') || u.searchParams.get('topic');
  const id = String(b.data?.id || u.searchParams.get('data.id') || u.searchParams.get('id') || '');
  if (tipo !== 'payment' || !/^\d+$/.test(id)) return send(res, 200, { ok: true, ignorado: true });

  const s = await mp.situacao(mp.PREFIXO + id).catch(() => null);
  if (!s) return send(res, 500, { erro: 'não consegui consultar o pagamento' }); // o Mercado Pago tenta de novo
  const sem = String(s.referencia || '').match(/^semana:([0-9a-f-]{36})$/);
  if (sem) { // Semana do Barbeiro por R$ 47 (funil da Aula Grátis)
    const S = require('./semana-checkout');
    if (s.pago) { await S.webhookPago(sem[1], mp.PREFIXO + id, { forma: s.forma }, await require('./db').config()); return send(res, 200, { ok: true, semana: true, pago: true }); }
    if (['refunded', 'charged_back'].includes(s.status)) await S.webhookEstorno(sem[1], mp.PREFIXO + id);
    return send(res, 200, { ok: true, semana: true, status: s.status });
  }
  const m = String(s.referencia || '').match(/^cert:([0-9a-f-]{36})$/);
  const lead = m ? await db.one('sdb_leads', `id=eq.${m[1]}&select=*`) : await db.one('sdb_leads', `cert_payment_id=eq.${encodeURIComponent(mp.PREFIXO + id)}&select=*`);
  if (!lead) return send(res, 200, { ok: true, semLead: true });

  if (s.pago) {
    if (lead.cert_status === 'pago') return send(res, 200, { ok: true, jaPago: true });
    const novo = await logEvento('mp_payment_approved', { chave: `mp:approved:${id}`, lead_id: lead.id, payload: { id, forma: s.forma } });
    if (!novo) return send(res, 200, { ok: true, duplicado: true });
    const { config } = require('./db');
    await require('./cert-conferir').marcarPago({ ...lead, cert_payment_id: mp.PREFIXO + id }, s.status, await config(), s.forma);
    return send(res, 200, { ok: true, pago: true });
  }
  // Estorno/cancelamento só mexe se for a cobrança atual do aluno
  if (s.cancelado && lead.cert_payment_id === mp.PREFIXO + id && lead.cert_status === 'pendente') {
    await db.update('sdb_leads', `id=eq.${lead.id}`, { cert_status: 'cancelado' });
  }
  if (['refunded', 'charged_back'].includes(s.status) && lead.cert_payment_id === mp.PREFIXO + id) {
    await db.update('sdb_leads', `id=eq.${lead.id}`, { cert_status: 'cancelado' });
    await logEvento('mp_estorno', { lead_id: lead.id, payload: { id, status: s.status } }).catch(() => {});
  }
  send(res, 200, { ok: true, status: s.status });
});
