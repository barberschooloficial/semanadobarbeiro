// Eventos do Amazon SES via SNS (chamado por /api/webhook?de=ses&k=<chave>).
// Configuração na AWS: SES → Configuration sets → (o de AWS_SES_CONFIG_SET) → Event destinations → SNS,
// eventos Delivery, Bounce, Complaint e Reject. No tópico SNS, assinatura HTTPS com a URL que aparece no painel.
// A assinatura é confirmada sozinha aqui (só aceita o link de confirmação vindo de sns.<região>.amazonaws.com).
const { readJson, send } = require('./http');
const { chaveOk, marcar } = require('./wh-resend');

async function handler(req, res) {
  if (req.method === 'GET') return send(res, 200, { ok: true, pronto: true });
  if (!chaveOk(req)) return send(res, 401, { erro: 'chave inválida' });
  const b = await readJson(req); // o SNS manda JSON com Content-Type text/plain
  if (b.Type === 'SubscriptionConfirmation') {
    let u; try { u = new URL(b.SubscribeURL); } catch { return send(res, 400, { erro: 'link inválido' }); }
    if (u.protocol !== 'https:' || !/^sns\.[a-z0-9-]+\.amazonaws\.com$/.test(u.hostname)) return send(res, 400, { erro: 'origem inválida' });
    const r = await fetch(u.toString());
    return send(res, 200, { ok: r.ok, confirmado: r.ok });
  }
  if (b.Type !== 'Notification') return send(res, 200, { ok: true, ignorado: true });
  let m; try { m = JSON.parse(b.Message || '{}'); } catch { return send(res, 200, { ok: true, ignorado: true }); }
  const tipo = String(m.eventType || m.notificationType || '');
  const msgId = String(m.mail?.messageId || '').slice(0, 80);
  if (!msgId || !/^[\w.-]+$/.test(msgId)) return send(res, 200, { ok: true, ignorado: true });
  // Bounce temporário (caixa cheia etc.) não tira a pessoa da lista: só marca que não chegou
  const permanente = m.bounce?.bounceType === 'Permanent';
  const efeito = tipo === 'Delivery' ? 'entregue'
    : tipo === 'Complaint' || (tipo === 'Bounce' && permanente) ? 'devolvido'
    : tipo === 'Bounce' || tipo === 'Reject' || tipo === 'Rendering Failure' ? 'falhou' : null;
  send(res, 200, await marcar(`ses:${msgId}`, efeito, tipo.toLowerCase().replace(/\s+/g, '_'), m.bounce?.bouncedRecipients?.[0]?.diagnosticCode || m.reject?.reason));
}

module.exports = { handler };
