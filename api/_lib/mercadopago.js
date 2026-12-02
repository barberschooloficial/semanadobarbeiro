// Integração Mercado Pago (API REST v1, sem SDK): Pix e cartão do certificado.
// Variável na Vercel: MP_ACCESS_TOKEN (Access Token de produção da conta Mercado Pago).
// A Public Key (pública por natureza) fica no painel: Configurações → Pagamento do certificado.
// Os ids gravados no banco levam o prefixo "mp:" para o sistema saber qual gateway consultar.
const crypto = require('crypto');

const BASE = 'https://api.mercadopago.com';
const ativo = () => !!String(process.env.MP_ACCESS_TOKEN || '').trim();
const PREFIXO = 'mp:';
const ehMp = (id) => String(id || '').startsWith(PREFIXO);
const idMp = (id) => String(id || '').slice(PREFIXO.length);

async function mp(path, { method = 'GET', body, idem } = {}) {
  const token = String(process.env.MP_ACCESS_TOKEN || '').trim();
  if (!token) throw Object.assign(new Error('MP_ACCESS_TOKEN não configurado'), { publicMessage: 'Pagamento indisponível no momento.' });
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  if (method === 'POST') headers['X-Idempotency-Key'] = idem || crypto.randomUUID();
  const r = await fetch(`${BASE}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = data?.cause?.[0]?.description || data?.message || `Mercado Pago ${r.status}`;
    throw Object.assign(new Error(msg), { httpStatus: 400, publicMessage: msg, mp: data });
  }
  return data;
}

// "2026-12-01T18:30:00.000-03:00" (formato que o Mercado Pago aceita em date_of_expiration)
function isoBR(ms) {
  return new Date(ms - 3 * 3600e3).toISOString().replace('Z', '-03:00');
}

function pagador(lead, cpf) {
  const partes = String(lead.nome || '').trim().split(/\s+/);
  return {
    email: lead.email,
    first_name: partes[0] || 'Aluno',
    last_name: partes.slice(1).join(' ') || partes[0] || 'Aluno',
    identification: { type: 'CPF', number: cpf },
  };
}

const notificacao = () => {
  const base = require('./http').SITE_URL();
  return `${base}/api/webhook?de=mp`;
};

function pixDe(p) {
  const td = p?.point_of_interaction?.transaction_data || {};
  return td.qr_code ? { qr: td.qr_code_base64, copia: td.qr_code, expira: p.date_of_expiration || null } : null;
}

// Pix: cria a cobrança e já devolve o QR Code (mesmo formato do asaas.pix)
async function cobrancaPix({ lead, cpf, valor, descricao, referencia, expiraMs }) {
  const corpo = {
    transaction_amount: Number(Number(valor).toFixed(2)),
    description: descricao.slice(0, 250),
    payment_method_id: 'pix',
    payer: pagador(lead, cpf),
    external_reference: referencia,
    notification_url: notificacao(),
    statement_descriptor: 'BARBERSCHOOL',
  };
  // Pix do Mercado Pago vale 24 h por padrão; o promocional vence junto com a oferta (mínimo 30 min)
  if (expiraMs) corpo.date_of_expiration = isoBR(Math.max(expiraMs, Date.now() + 31 * 60e3));
  const p = await mp('/v1/payments', { method: 'POST', body: corpo, idem: `${referencia}:pix:${Date.now()}` });
  return { id: PREFIXO + p.id, invoiceUrl: p.point_of_interaction?.transaction_data?.ticket_url || null, pix: pixDe(p), status: p.status };
}

// Cartão: o número nunca passa pelo nosso servidor. O Card Payment Brick (na página) gera o token.
async function cartao({ lead, cpf, valor, descricao, referencia, token, metodo, emissor, parcelas, email, documento }) {
  const corpo = {
    transaction_amount: Number(Number(valor).toFixed(2)),
    token, description: descricao.slice(0, 250),
    installments: Math.max(1, Number(parcelas) || 1),
    payment_method_id: metodo,
    payer: { ...pagador(lead, cpf), email: email || lead.email, ...(documento?.number ? { identification: documento } : {}) },
    external_reference: referencia,
    notification_url: notificacao(),
    statement_descriptor: 'BARBERSCHOOL',
    binary_mode: false,
  };
  if (emissor) corpo.issuer_id = Number(emissor) || emissor;
  try {
    const p = await mp('/v1/payments', { method: 'POST', body: corpo, idem: `${referencia}:card:${token}` });
    const ok = p.status === 'approved' || p.status === 'in_process' || p.status === 'authorized';
    if (!ok) return { ok: false, recusado: true, erro: motivoRecusa(p.status_detail), status: p.status, id: PREFIXO + p.id };
    return { ok: true, id: PREFIXO + p.id, status: p.status, pago: p.status === 'approved', invoiceUrl: null };
  } catch (e) {
    return { ok: false, erro: e.publicMessage || e.message };
  }
}

// Mensagens em português para as recusas mais comuns (status_detail do Mercado Pago)
function motivoRecusa(d) {
  const m = {
    cc_rejected_insufficient_amount: 'Cartão sem limite suficiente. Tente outro cartão ou o Pix.',
    cc_rejected_bad_filled_security_code: 'Código de segurança (CVV) incorreto.',
    cc_rejected_bad_filled_date: 'Data de validade incorreta.',
    cc_rejected_bad_filled_card_number: 'Número do cartão incorreto.',
    cc_rejected_bad_filled_other: 'Confira os dados do cartão.',
    cc_rejected_call_for_authorize: 'O banco pediu autorização: ligue para o banco ou use o Pix.',
    cc_rejected_card_disabled: 'Cartão desativado: ligue para o banco ou use outro cartão.',
    cc_rejected_duplicated_payment: 'Pagamento repetido: este valor já foi pago com este cartão.',
    cc_rejected_high_risk: 'Pagamento recusado por segurança. Use o Pix.',
    cc_rejected_max_attempts: 'Limite de tentativas atingido. Use outro cartão ou o Pix.',
  };
  return m[d] || 'O cartão foi recusado. Tente outro cartão ou pague pelo Pix.';
}

async function situacao(id) {
  const p = await mp(`/v1/payments/${encodeURIComponent(idMp(id))}`);
  const s = String(p?.status || '');
  return {
    pago: s === 'approved',
    cancelado: ['cancelled', 'rejected', 'refunded', 'charged_back'].includes(s),
    status: s,
    forma: p?.payment_type_id === 'credit_card' ? 'CREDIT_CARD' : p?.payment_method_id === 'pix' ? 'PIX' : (p?.payment_type_id || null),
    invoiceUrl: p?.point_of_interaction?.transaction_data?.ticket_url || null,
    referencia: p?.external_reference || null,
  };
}

async function pix(id) {
  try { return pixDe(await mp(`/v1/payments/${encodeURIComponent(idMp(id))}`)); } catch { return null; }
}

async function cancelar(id) {
  return mp(`/v1/payments/${encodeURIComponent(idMp(id))}`, { method: 'PUT', body: { status: 'cancelled' } });
}

module.exports = { ativo, ehMp, idMp, PREFIXO, cobrancaPix, cartao, situacao, pix, cancelar, motivoRecusa };
