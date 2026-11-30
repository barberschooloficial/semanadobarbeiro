// Amazon SES (API v2) para volume: e-mails das aulas para a turma inteira e convites para listas.
// Sem SDK: assinatura AWS SigV4 feita aqui com o crypto do Node.
// Variáveis na Vercel: AWS_SES_REGION (ex.: sa-east-1), AWS_SES_ACCESS_KEY_ID, AWS_SES_SECRET_ACCESS_KEY
// e, para saber o que foi entregue, AWS_SES_CONFIG_SET (configuration set com destino SNS → /api/webhook?de=ses&k=...).
const crypto = require('crypto');

const cfg = () => ({
  region: (process.env.AWS_SES_REGION || '').trim(),
  id: (process.env.AWS_SES_ACCESS_KEY_ID || '').trim(),
  secret: (process.env.AWS_SES_SECRET_ACCESS_KEY || '').trim(),
  configSet: (process.env.AWS_SES_CONFIG_SET || '').trim(),
});
const ativo = () => { const c = cfg(); return !!(c.region && c.id && c.secret); };

const hmac = (k, s) => crypto.createHmac('sha256', k).update(s, 'utf8').digest();
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

async function chamar(path, body) {
  const c = cfg();
  const host = `email.${c.region}.amazonaws.com`;
  const payload = JSON.stringify(body);
  const amz = new Date().toISOString().replace(/[:-]|\.\d{3}/g, ''); // 20261129T120000Z
  const dia = amz.slice(0, 8);
  const headers = { 'content-type': 'application/json', host, 'x-amz-content-sha256': sha(payload), 'x-amz-date': amz };
  const nomes = Object.keys(headers).sort();
  const canon = ['POST', path, '', ...nomes.map(h => `${h}:${headers[h]}`), '', nomes.join(';'), headers['x-amz-content-sha256']].join('\n');
  const escopo = `${dia}/${c.region}/ses/aws4_request`;
  const assinar = ['AWS4-HMAC-SHA256', amz, escopo, sha(canon)].join('\n');
  const chave = hmac(hmac(hmac(hmac(`AWS4${c.secret}`, dia), c.region), 'ses'), 'aws4_request');
  const assinatura = crypto.createHmac('sha256', chave).update(assinar, 'utf8').digest('hex');
  const r = await fetch(`https://${host}${path}`, {
    method: 'POST',
    headers: { ...headers, Authorization: `AWS4-HMAC-SHA256 Credential=${c.id}/${escopo}, SignedHeaders=${nomes.join(';')}, Signature=${assinatura}` },
    body: payload,
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(d.message || d.Message || `SES ${r.status}`); e.status = r.status; e.tipo = d.__type || ''; throw e; }
  return d;
}

// Um e-mail. m = { from, para, assunto, html, text, reply_to, headers: {Nome: valor} }
async function enviarUm(m) {
  const c = cfg();
  const body = {
    FromEmailAddress: m.from,
    Destination: { ToAddresses: [m.para] },
    Content: { Simple: {
      Subject: { Data: m.assunto, Charset: 'UTF-8' },
      Body: { Html: { Data: m.html, Charset: 'UTF-8' }, Text: { Data: m.text, Charset: 'UTF-8' } },
      Headers: Object.entries(m.headers || {}).map(([Name, Value]) => ({ Name, Value })),
    } },
  };
  if (m.reply_to) body.ReplyToAddresses = [m.reply_to];
  if (c.configSet) body.ConfigurationSetName = c.configSet;
  const d = await chamar('/v2/email/outbound-emails', body);
  return d.MessageId;
}

// Lote no mesmo formato do Resend: { ok: [ref], falhas: [{ref, erro}], ids: {ref: 'ses:<id>'}, parar }
// Envia 8 por vez (o limite padrão do SES em produção é 14 por segundo).
async function enviarLote(msgs) {
  const ok = [], falhas = [], ids = {};
  let parar = false;
  for (let i = 0; i < msgs.length && !parar; i += 8) {
    const t0 = Date.now();
    const res = await Promise.all(msgs.slice(i, i + 8).map(async (m) => {
      try { return { m, id: await enviarUm(m) }; } catch (e) { return { m, e }; }
    }));
    for (const { m, id, e } of res) {
      if (id) { ok.push(m.ref); ids[m.ref] = `ses:${id}`; continue; }
      falhas.push({ ref: m.ref, erro: `SES: ${e.message}`.slice(0, 200) });
      // credencial errada, conta em sandbox para endereço não verificado, cota diária do SES ou envio pausado
      if (e.status === 403 || /SendingPaused|AccountSuspended|LimitExceeded|Daily message quota/i.test(`${e.tipo} ${e.message}`)) parar = true;
    }
    const passou = Date.now() - t0;
    if (passou < 650) await new Promise(r => setTimeout(r, 650 - passou));
  }
  return { ok, falhas, ids, parar, via: 'ses' };
}

module.exports = { ativo, enviarLote, enviarUm };
