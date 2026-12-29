// Checkout da Semana do Barbeiro (10 aulas) por R$ 47, vendida no funil da Aula Grátis.
// Mesmo caminho de pagamento do certificado (Asaas ou Mercado Pago, escolhido no painel), sem coluna nova no banco:
// cada cobrança vira um evento 'semana_cobranca' e o pagamento confirmado vira 'semana_pago' (api/_lib/funil-aula.js).
// Chamado por /api/certificado com produto=semana (o plano Hobby da Vercel limita o número de funções).
const { db, logEvento } = require('./db');
const { send, fail, SITE_URL } = require('./http');
const { cpfValido } = require('./valida');
const asaas = require('./asaas');
const pag = require('./pagamento');
const manychat = require('./manychat');
const { comTimeout, agora } = require('./util');
const FA = require('./funil-aula');

const DESCR = 'Semana do Barbeiro — 10 aulas com o professor Cris Aita (Barber School)';
const dig = (v) => String(v ?? '').replace(/\D/g, '');
const ipDe = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
const mascaraWhats = (w) => { const d = dig(w).replace(/^55/, ''); return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : d; };
function luhn(n) {
  if (!/^\d{13,19}$/.test(n)) return false;
  let soma = 0;
  for (let i = 0; i < n.length; i++) { let d = Number(n[n.length - 1 - i]); if (i % 2) { d *= 2; if (d > 9) d -= 9; } soma += d; }
  return soma % 10 === 0;
}
const ultimaConsulta = new Map();
const podeConsultar = (id) => { const t = Date.now(); if (t - (ultimaConsulta.get(id) || 0) < 10_000) return false; ultimaConsulta.set(id, t); if (ultimaConsulta.size > 5000) ultimaConsulta.clear(); return true; };

const preco = (cfg) => { const c = FA.cfgAula(cfg); return { valor: c.semana_preco, cheio: c.semana_de > c.semana_preco ? c.semana_de : c.semana_preco, promo: c.semana_de > c.semana_preco, fase: 'semana', ate: null }; };

// Última cobrança da Semana deste aluno (ou null)
async function cobrancaAtual(l) {
  const ev = await db.one('sdb_eventos', `select=payload,created_at&tipo=eq.semana_cobranca&lead_id=eq.${l.id}&order=created_at.desc&limit=1`).catch(() => null);
  return ev?.payload?.payment ? { ...ev.payload, em: ev.created_at } : null;
}
async function registrar(l, cob) {
  await logEvento('semana_cobranca', { lead_id: l.id, payload: cob });
}
async function conferir(l, cob, cfg) {
  if (!cob?.payment) return false;
  const s = await comTimeout(pag.situacao(cob.payment), 6000).catch(() => null);
  if (!s?.pago) return false;
  await FA.marcarSemanaPago(l, { payment: cob.payment, valor: cob.valor, forma: s.forma || cob.forma }, cfg);
  return true;
}

async function get(req, res, cfg, l) {
  if (await FA.semanaPagaEm(l)) return send(res, 200, { status: 'pago', app: FA.linkApp(l) });
  const cob = await cobrancaAtual(l);
  if (cob && podeConsultar(cob.payment) && await conferir(l, cob, cfg)) return send(res, 200, { status: 'pago', app: FA.linkApp(l) });
  return send(res, 200, {
    produto: 'semana', status: cob ? 'pendente' : null, forma: cob?.forma || null, expira: null, preco: preco(cfg),
    dias: FA.cfgAula(cfg).semana_dias, aula: FA.linkAula(l),
    cliente: { nome: l.nome || '', email: l.email || '', whatsapp: mascaraWhats(l.whatsapp), tem_cpf: !!l.cpf },
    gateway: { pix: pag.gateway(cfg, 'pix'), cartao: pag.gateway(cfg, 'cartao'), mp_public_key: pag.gateway(cfg, 'cartao') === 'mercadopago' ? (cfg.mp_public_key || '') : '' },
  });
}

async function tentativasCartao(l) {
  const desde = new Date(agora() - 3600e3).toISOString();
  const t = await db.select('sdb_eventos', `select=id&tipo=eq.semana_cartao_tentativa&lead_id=eq.${l.id}&created_at=gte.${encodeURIComponent(desde)}&limit=6`).catch(() => []);
  return t.length;
}

async function post(req, res, cfg, l, b) {
  if (await FA.semanaPagaEm(l)) return send(res, 200, { ok: true, pago: true, app: FA.linkApp(l) });
  const p = preco(cfg);
  const ref = `semana:${l.id}`;
  const atual = await cobrancaAtual(l);
  // Uma cobrança anterior pode ter sido paga nesse meio tempo: nunca cobra 2 vezes
  if (atual && await conferir(l, atual, cfg)) return send(res, 200, { ok: true, pago: true, app: FA.linkApp(l) });
  const pago = async (r, forma, extra = {}) => {
    const cob = { payment: r.id, valor: p.valor, forma, invoiceUrl: r.invoiceUrl || null, gateway: pag.mp.ehMp(r.id) ? 'mp' : 'asaas', ...extra };
    await registrar(l, cob);
    if (r.pago) { await FA.marcarSemanaPago(l, { payment: r.id, valor: p.valor, forma }, cfg); return send(res, 200, { ok: true, pago: true, app: FA.linkApp(l) }); }
    return null;
  };

  // ===== Cartão pelo Mercado Pago (Card Payment Brick) =====
  if (b.forma === 'cartao' && b.mp && typeof b.mp === 'object') {
    if (pag.gateway(cfg, 'cartao') !== 'mercadopago') return send(res, 409, { erro: 'Atualize a página para pagar com cartão.' });
    const cpf = cpfValido(b.cpf || b.mp.payer?.identification?.number || l.cpf);
    if (!cpf) return send(res, 422, { erro: 'CPF inválido. Confira os 11 dígitos.', campo: 'cpf' });
    const token = String(b.mp.token || ''), metodo = String(b.mp.payment_method_id || '');
    if (!/^[\w-]{10,}$/.test(token) || !/^[a-z_]{2,30}$/.test(metodo)) return send(res, 422, { erro: 'Dados do cartão incompletos. Preencha de novo.' });
    if (await tentativasCartao(l) >= 5) return send(res, 429, { erro: 'Muitas tentativas no cartão. Pague pelo Pix ou tente de novo em 1 hora.' });
    await logEvento('semana_cartao_tentativa', { lead_id: l.id, payload: { gateway: 'mp', metodo } }).catch(() => {});
    const r = await pag.mp.cartao({ lead: l, cpf, valor: p.valor, descricao: DESCR, referencia: ref, token, metodo, emissor: b.mp.issuer_id, parcelas: 1, email: String(b.mp.payer?.email || l.email || '').slice(0, 120) });
    if (!r.ok) { await logEvento('semana_cartao_recusado', { lead_id: l.id, payload: { gateway: 'mp', erro: String(r.erro).slice(0, 160) } }).catch(() => {}); return send(res, 402, { erro: r.erro, recusado: true }); }
    if (!l.cpf) await db.update('sdb_leads', `id=eq.${l.id}`, { cpf }).catch(() => {});
    if (atual?.payment && atual.payment !== r.id && atual.forma === 'PIX') await pag.cancelar(atual.payment).catch(() => {});
    return (await pago(r, 'CREDIT_CARD')) || send(res, 200, { ok: true, pago: false, analise: true, preco: p });
  }

  // ===== Cartão digitado (Asaas, transparente) =====
  if (b.forma === 'cartao' && b.cartao && typeof b.cartao === 'object') {
    const erro = (campo, msg) => send(res, 422, { erro: msg, campo });
    const cpf = cpfValido(b.cpf || l.cpf);
    if (!cpf) return erro('cpf', 'CPF inválido. Confira os 11 dígitos.');
    const c = b.cartao, en = b.endereco && typeof b.endereco === 'object' ? b.endereco : {};
    const numero = dig(c.numero), cvv = dig(c.cvv), val = dig(c.validade), cep = dig(en.cep);
    const nomeCartao = String(c.nome || '').replace(/[^\p{L}\s'.-]/gu, '').trim().toUpperCase().slice(0, 60);
    const numEnd = String(en.numero || '').trim().slice(0, 10);
    if (!luhn(numero)) return erro('numero', 'Número do cartão inválido.');
    if (nomeCartao.split(/\s+/).length < 2) return erro('nome_cartao', 'Escreva o nome como está no cartão.');
    if (val.length !== 4 && val.length !== 6) return erro('validade', 'Validade no formato MM/AA.');
    const mes = val.slice(0, 2), ano = val.length === 4 ? '20' + val.slice(2) : val.slice(2);
    const hoje = new Date(agora() - 3 * 3600e3);
    if (Number(mes) < 1 || Number(mes) > 12) return erro('validade', 'Mês da validade inválido.');
    if (Number(ano) < hoje.getUTCFullYear() || (Number(ano) === hoje.getUTCFullYear() && Number(mes) < hoje.getUTCMonth() + 1)) return erro('validade', 'Este cartão está vencido.');
    if (cvv.length < 3 || cvv.length > 4) return erro('cvv', 'Código de segurança inválido.');
    if (cep.length !== 8) return erro('cep', 'CEP com 8 dígitos.');
    if (!numEnd) return erro('numero_end', 'Número do endereço da fatura.');
    if (await tentativasCartao(l) >= 5) return send(res, 429, { erro: 'Muitas tentativas no cartão. Pague pelo Pix ou tente de novo em 1 hora.' });
    await logEvento('semana_cartao_tentativa', { lead_id: l.id, payload: { final: numero.slice(-4) } }).catch(() => {});
    const r = await asaas.cartao({
      lead: l, cpf, valor: p.valor, referencia: ref, ip: ipDe(req), descricao: DESCR,
      cartao: { nome: nomeCartao, numero, mes, ano, cvv },
      titular: { nome: l.nome, email: l.email, cep, numero: numEnd, telefone: dig(l.whatsapp).replace(/^55/, '') },
    });
    if (!r.ok) { await logEvento('semana_cartao_recusado', { lead_id: l.id, payload: { erro: String(r.erro).slice(0, 160) } }).catch(() => {}); return send(res, 402, { erro: r.erro, recusado: true }); }
    if (!l.cpf) await db.update('sdb_leads', `id=eq.${l.id}`, { cpf }).catch(() => {});
    if (atual?.payment && atual.payment !== r.id && atual.forma === 'PIX') await pag.cancelar(atual.payment).catch(() => {});
    return (await pago(r, 'CREDIT_CARD')) || send(res, 200, { ok: true, pago: false, analise: true, preco: p });
  }

  // ===== Pix =====
  // Pix em aberto com o mesmo valor: devolve o mesmo QR Code
  if (atual?.forma === 'PIX' && Math.abs(Number(atual.valor) - p.valor) < 0.01) {
    const pix = await pag.pix(atual.payment).catch(() => null);
    if (pix) return send(res, 200, { ok: true, invoiceUrl: atual.invoiceUrl, pix, preco: p });
  }
  const cpf = cpfValido(b.cpf || l.cpf);
  if (!cpf) throw fail(400, 'CPF inválido. Ele é exigido para emitir a cobrança.');
  if (!l.cpf) await db.update('sdb_leads', `id=eq.${l.id}`, { cpf }).catch(() => {});
  if (atual?.payment && atual.forma === 'PIX') await pag.cancelar(atual.payment).catch(() => {}); // o valor mudou: troca a cobrança

  if (pag.gateway(cfg, 'pix') === 'mercadopago') {
    const cob = await pag.mp.cobrancaPix({ lead: l, cpf, valor: p.valor, descricao: DESCR, referencia: ref, expiraMs: null });
    await registrar(l, { payment: cob.id, valor: p.valor, forma: 'PIX', invoiceUrl: cob.invoiceUrl, gateway: 'mp' });
    await comTimeout(manychat.sync(l, { tags: ['sdb_semana_pendente'], campos: { cert_link: FA.linkCheckoutSemana(l) } }), 4000);
    return send(res, 200, { ok: true, invoiceUrl: cob.invoiceUrl, pix: cob.pix, preco: p });
  }
  const cob = await asaas.cobranca({ lead: l, cpf, valor: p.valor, descricao: DESCR, referencia: ref, successUrl: FA.linkApp(l), forma: 'PIX', vence: null });
  await registrar(l, { payment: cob.id, valor: p.valor, forma: 'PIX', invoiceUrl: cob.invoiceUrl, gateway: 'asaas' });
  await comTimeout(manychat.sync(l, { tags: ['sdb_semana_pendente'], campos: { cert_link: FA.linkCheckoutSemana(l) } }), 4000);
  const pix = await asaas.pix(cob.id);
  send(res, 200, { ok: true, invoiceUrl: cob.invoiceUrl, pix, preco: p });
}

// Webhooks: o pagamento de uma cobrança da Semana (referência semana:<lead>)
async function webhookPago(leadId, payment, { valor, forma } = {}, cfg = {}) {
  const l = await db.one('sdb_leads', `id=eq.${leadId}&select=*`);
  if (!l) return false;
  await FA.marcarSemanaPago(l, { payment, valor, forma }, cfg);
  return true;
}
async function webhookEstorno(leadId, payment) {
  const pagoEv = await db.one('sdb_eventos', `select=payload&tipo=eq.semana_pago&lead_id=eq.${leadId}&limit=1`).catch(() => null);
  if (pagoEv?.payload?.payment && pagoEv.payload.payment !== payment) return false; // estorno de uma cobrança antiga
  await logEvento('semana_estorno', { lead_id: leadId, payload: { payment } });
  return true;
}

module.exports = { get, post, webhookPago, webhookEstorno, cobrancaAtual };
