// Integração Asaas: cliente + cobrança (certificado) e cobrança/assinatura (Barbeearia)
const BASE = process.env.ASAAS_BASE_URL || (process.env.ASAAS_ENV === 'producao' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3');

async function asaas(path, { method = 'GET', body } = {}) {
  const key = process.env.ASAAS_API_KEY;
  if (!key) throw Object.assign(new Error('ASAAS_API_KEY não configurada'), { publicMessage: 'Pagamento indisponível no momento.' });
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: { access_token: key, 'Content-Type': 'application/json', 'User-Agent': 'semanadobarbeiro' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msg = data?.errors?.[0]?.description || `Asaas ${r.status}`;
    throw Object.assign(new Error(msg), { httpStatus: 400, publicMessage: msg });
  }
  return data;
}

// Notificações do Asaas (e-mail + SMS) custam R$ 0,99 por cobrança paga; as nossas mensagens já avisam o aluno.
// Por isso todo cliente fica com as notificações do Asaas desligadas.
async function silenciarCliente(id, jaDesligado = false) {
  if (!jaDesligado) await asaas(`/customers/${encodeURIComponent(id)}`, { method: 'PUT', body: { notificationDisabled: true } }).catch(e => console.error('asaas silenciar cliente', e.message));
  const lista = await asaas(`/customers/${encodeURIComponent(id)}/notifications`).catch(() => null);
  const ligadas = (lista?.data || []).filter(n => n.enabled);
  if (ligadas.length) {
    await asaas('/notifications/batch', { method: 'PUT', body: { customer: id, notifications: ligadas.map(n => ({ id: n.id, enabled: false })) } })
      .catch(e => console.error('asaas silenciar notificações', e.message));
  }
  return ligadas.length;
}

// Desliga as notificações de todos os clientes já existentes (roda sozinho no agendador até terminar)
async function silenciarTodos({ offset = 0, limiteMs = 20000 } = {}) {
  const t0 = Date.now();
  let n = 0;
  for (;;) {
    const pag = await asaas(`/customers?limit=100&offset=${offset}`);
    for (const c of pag.data || []) {
      if (Date.now() - t0 > limiteMs) return { fim: false, offset, n };
      await silenciarCliente(c.id, c.notificationDisabled === true);
      offset++; n++;
    }
    if (!pag.hasMore) return { fim: true, offset, n };
  }
}

async function garanteCliente(lead, cpf) {
  const achado = await asaas(`/customers?cpfCnpj=${cpf}&limit=1`);
  if (achado?.data?.[0]?.id) {
    const c = achado.data[0];
    if (!c.notificationDisabled) await silenciarCliente(c.id).catch(() => {});
    return c.id;
  }
  const c = await asaas('/customers', {
    method: 'POST',
    body: {
      name: lead.nome, cpfCnpj: cpf, email: lead.email,
      mobilePhone: lead.whatsapp.replace(/^55/, ''),
      externalReference: lead.id, notificationDisabled: true,
    },
  });
  return c.id;
}

function hojeMais(dias) {
  const d = new Date(Date.now() - 3 * 3600_000 + dias * 86400_000); // horário de Brasília
  return d.toISOString().slice(0, 10);
}

// Cobrança avulsa: Pix, boleto ou cartão (o cliente escolhe na fatura)
async function cobranca({ lead, cpf, valor, descricao, referencia, successUrl, forma = 'UNDEFINED', vence = null }) {
  const customer = await garanteCliente(lead, cpf);
  const corpo = {
    // forma: PIX, CREDIT_CARD, BOLETO ou UNDEFINED (o cliente escolhe na fatura). O certificado usa PIX ou CREDIT_CARD, nunca boleto.
    customer, billingType: forma, value: Number(valor), dueDate: vence || hojeMais(1),
    description: descricao, externalReference: referencia,
    callback: successUrl ? { successUrl, autoRedirect: true } : undefined,
  };
  let p;
  try { p = await asaas('/payments', { method: 'POST', body: corpo }); }
  catch (e) {
    // O Asaas só aceita a volta automática para o site se o domínio estiver cadastrado em Minha Conta → Informações.
    // Sem isso, cobra do mesmo jeito (o webhook confirma o pagamento), só não redireciona sozinho no fim.
    if (!corpo.callback || !/dom[ií]nio/i.test(e.message)) throw e;
    console.warn('asaas: domínio não cadastrado, cobrança sem redirecionamento');
    p = await asaas('/payments', { method: 'POST', body: { ...corpo, callback: undefined } });
  }
  return { id: p.id, invoiceUrl: p.invoiceUrl };
}

// QR Code Pix de uma cobrança (para pagar na própria página). Se a conta não tiver chave Pix, devolve null.
async function pix(paymentId) {
  try {
    const q = await asaas(`/payments/${encodeURIComponent(paymentId)}/pixQrCode`);
    return q?.payload ? { qr: q.encodedImage, copia: q.payload, expira: q.expirationDate || null } : null;
  } catch { return null; }
}

// Assinatura mensal (cartão/Pix/boleto) — retorna a 1ª cobrança para redirecionar
async function assinatura({ lead, cpf, valor, descricao, referencia }) {
  const customer = await garanteCliente(lead, cpf);
  const s = await asaas('/subscriptions', {
    method: 'POST',
    body: {
      customer, billingType: 'UNDEFINED', value: Number(valor), nextDueDate: hojeMais(0),
      cycle: 'MONTHLY', description: descricao, externalReference: referencia,
    },
  });
  const pays = await asaas(`/subscriptions/${s.id}/payments`);
  const first = pays?.data?.[0];
  return { id: s.id, invoiceUrl: first?.invoiceUrl };
}

// Situação de uma cobrança direto no Asaas (usado enquanto a tela do Pix espera, sem depender do webhook)
async function situacao(paymentId) {
  const p = await asaas(`/payments/${encodeURIComponent(paymentId)}`);
  const s = String(p?.status || '');
  return { pago: ['RECEIVED', 'CONFIRMED', 'RECEIVED_IN_CASH'].includes(s), cancelado: ['REFUNDED', 'DELETED'].includes(s) || !!p?.deleted, status: s, forma: p?.billingType || null, invoiceUrl: p?.invoiceUrl || null };
}

// Troca a forma de pagamento de uma cobrança ainda não paga (PIX <-> CREDIT_CARD). O Asaas exige valor e vencimento juntos.
async function trocarForma(paymentId, forma) {
  const p = await asaas(`/payments/${encodeURIComponent(paymentId)}`);
  if (p.billingType === forma) return { invoiceUrl: p.invoiceUrl, forma };
  const n = await asaas(`/payments/${encodeURIComponent(paymentId)}`, { method: 'PUT', body: { billingType: forma, value: p.value, dueDate: p.dueDate } });
  return { invoiceUrl: n.invoiceUrl || p.invoiceUrl, forma: n.billingType || forma };
}

// Cartão direto pela API (checkout transparente, mesmo padrão do Lead Milionário):
// o cartão vai na própria criação da cobrança e não é guardado em lugar nenhum.
// Recusa ou erro de dados vêm como 400 do Asaas: devolve { ok:false, erro, recusado } em vez de lançar.
async function cartao({ lead, cpf, valor, descricao, referencia, cartao: c, titular, ip }) {
  const customer = await garanteCliente(lead, cpf);
  try {
    const p = await asaas('/payments', {
      method: 'POST',
      body: {
        customer, billingType: 'CREDIT_CARD', value: Number(valor), dueDate: hojeMais(0),
        description: descricao, externalReference: referencia,
        creditCard: { holderName: c.nome, number: c.numero, expiryMonth: c.mes, expiryYear: c.ano, ccv: c.cvv },
        creditCardHolderInfo: {
          name: titular.nome, email: titular.email, cpfCnpj: cpf, postalCode: titular.cep,
          addressNumber: titular.numero, mobilePhone: titular.telefone, phone: titular.telefone,
        },
        remoteIp: ip || undefined,
      },
    });
    const s = String(p?.status || '');
    return { ok: true, id: p.id, status: s, pago: ['CONFIRMED', 'RECEIVED'].includes(s), invoiceUrl: p.invoiceUrl || null };
  } catch (e) {
    return { ok: false, erro: e.publicMessage || 'O cartão não foi aprovado.', recusado: e.httpStatus === 400 };
  }
}

// Exclui uma cobrança ainda não paga (preço promocional que venceu). Não é estorno: não mexe em dinheiro recebido.
async function cancelar(paymentId) {
  return asaas(`/payments/${encodeURIComponent(paymentId)}`, { method: 'DELETE' });
}

module.exports = { pix, cobranca, cartao, assinatura, situacao, cancelar, trocarForma, silenciarCliente, silenciarTodos };
