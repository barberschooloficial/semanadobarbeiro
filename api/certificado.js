// POST /api/certificado — gera a cobrança Asaas do Certificado e devolve o Pix para pagar na página
// GET  /api/certificado?t=<token> — situação do pagamento e preço atual (a página consulta enquanto mostra o QR Code)
// Preço: api/_lib/cert-preco.js (de R$ 47,70 por R$ 19,70 nas primeiras 24 h ou na última chance de 10 min, só Pix)
const { db, config, leadByToken, logEvento } = require('./_lib/db');
const { readJson, send, handler, fail, SITE_URL, APP_URL } = require('./_lib/http');
const { cpfValido } = require('./_lib/valida');
const asaas = require('./_lib/asaas');
const pag = require('./_lib/pagamento'); // Asaas ou Mercado Pago (escolhido no painel)
const manychat = require('./_lib/manychat');
const { comTimeout, agora, youtubeId } = require('./_lib/util');
const { precoCert, publico } = require('./_lib/cert-preco');
const { marcarPago, expirarSePreciso } = require('./_lib/cert-conferir');

// A tela do Pix consulta a cada poucos segundos: no máximo 1 consulta ao Asaas a cada 10 s por cobrança
// (a cota do Asaas é da conta inteira e outros sistemas usam a mesma conta)
const ultimaConsulta = new Map();
function podeConsultar(id) {
  const t = Date.now(), ult = ultimaConsulta.get(id) || 0;
  if (t - ult < 10_000) return false;
  ultimaConsulta.set(id, t);
  if (ultimaConsulta.size > 5000) ultimaConsulta.clear();
  return true;
}

const ymdBR = (ms) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);
const dig = (v) => String(v ?? '').replace(/\D/g, '');
// Número de cartão válido pelo algoritmo de Luhn (evita mandar ao Asaas um número digitado errado)
function luhn(n) {
  if (!/^\d{13,19}$/.test(n)) return false;
  let soma = 0;
  for (let i = 0; i < n.length; i++) { let d = Number(n[n.length - 1 - i]); if (i % 2) { d *= 2; if (d > 9) d -= 9; } soma += d; }
  return soma % 10 === 0;
}
const ipDe = (req) => String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
const mascaraWhats = (w) => { const d = dig(w).replace(/^55/, ''); return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : d; };

module.exports = handler(['GET', 'POST'], async (req, res) => {
  const cfg = await config();
  if (req.method === 'GET') {
    const u = new URL(req.url, 'http://x');
    const t = u.searchParams.get('t');
    let l = await leadByToken(t);
    if (!l) throw fail(401, 'Cadastro não encontrado.');
    // Semana do Barbeiro por R$ 47 (funil da Aula Grátis): checkout próprio, mesmo gateway
    if (u.searchParams.get('produto') === 'semana') return require('./_lib/semana-checkout').get(req, res, cfg, l);
    l = await expirarSePreciso(l, cfg);
    if (u.searchParams.get('pdf') === '1') {
      if (l.cert_status !== 'pago') throw fail(403, 'Certificado ainda não pago.');
      const [aulas, prog] = await Promise.all([
        db.select('sdb_aulas', 'ativo=eq.true&select=id,ordem,dia,titulo,duracao_min&order=ordem.asc'),
        db.select('sdb_progresso', `lead_id=eq.${l.id}&select=aula_id`),
      ]);
      const vistas = new Set(prog.map(p => p.aula_id));
      if (!aulas.length || aulas.some(a => !vistas.has(a.id))) throw fail(403, 'Conclua todas as aulas para baixar o certificado.');
      const { gerarCertificadoPdf } = require('./_lib/cert-pdf');
      const pdf = await gerarCertificadoPdf({ nome: l.nome, turmaInicio: l.turma_inicio, aulas });
      const slug = String(l.nome || 'aluno').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'aluno';
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="certificado-${slug}.pdf"`);
      res.setHeader('Cache-Control', 'no-store');
      return res.end(pdf);
    }
    // Pendente: confere no Asaas (o webhook pode atrasar ou não estar configurado)
    if (l.cert_status === 'pendente' && l.cert_payment_id && podeConsultar(l.cert_payment_id)) {
      const s = await comTimeout(pag.situacao(l.cert_payment_id), 6000).catch(() => null);
      if (s?.pago) { await marcarPago(l, s.status, cfg, s.forma); return send(res, 200, { status: 'pago' }); }
    }
    return send(res, 200, { status: l.cert_status || null, forma: l.cert_forma || null, expira: l.cert_expira_em || null, preco: publico(await precoCert(l, cfg)), vsl_youtube_id: youtubeId(cfg.vsl_obrigado_url),
      cliente: { nome: l.nome || '', email: l.email || '', whatsapp: mascaraWhats(l.whatsapp), tem_cpf: !!l.cpf },
      gateway: { pix: pag.gateway(cfg, 'pix'), cartao: pag.gateway(cfg, 'cartao'), mp_public_key: pag.gateway(cfg, 'cartao') === 'mercadopago' ? (cfg.mp_public_key || '') : '' } });
  }

  const b = await readJson(req);
  let lead = await leadByToken(b.token);
  if (!lead) throw fail(401, 'Cadastro não encontrado.');
  if (b.produto === 'semana') return require('./_lib/semana-checkout').post(req, res, cfg, lead, b);
  if (lead.cert_status === 'pago') return send(res, 200, { ok: true, pago: true });
  lead = await expirarSePreciso(lead, cfg);
  if (lead.cert_status === 'pago') return send(res, 200, { ok: true, pago: true });
  const p = await precoCert(lead, cfg);

  const descricaoCert = `Certificado de Participação — Semana do Barbeiro (Barber School)${p.promo ? ` · promocional de R$ ${p.cheio.toFixed(2).replace('.', ',')} por R$ ${p.valor.toFixed(2).replace('.', ',')}` : ''}`;

  // ===== Cartão pelo Mercado Pago (Card Payment Brick na página gera o token; o número não passa por aqui) =====
  if (b.forma === 'cartao' && b.mp && typeof b.mp === 'object') {
    if (pag.gateway(cfg, 'cartao') !== 'mercadopago') return send(res, 409, { erro: 'Atualize a página para pagar com cartão.' });
    const cpf = cpfValido(b.cpf || b.mp.payer?.identification?.number || lead.cpf);
    if (!cpf) return send(res, 422, { erro: 'CPF inválido. Confira os 11 dígitos.', campo: 'cpf' });
    const token = String(b.mp.token || ''), metodo = String(b.mp.payment_method_id || '');
    if (!/^[\w-]{10,}$/.test(token) || !/^[a-z_]{2,30}$/.test(metodo)) return send(res, 422, { erro: 'Dados do cartão incompletos. Preencha de novo.' });
    const desde = new Date(agora() - 3600e3).toISOString();
    const tentativas = await db.select('sdb_eventos', `select=id&tipo=eq.cert_cartao_tentativa&lead_id=eq.${lead.id}&created_at=gte.${encodeURIComponent(desde)}&limit=6`).catch(() => []);
    if (tentativas.length >= 5) return send(res, 429, { erro: 'Muitas tentativas no cartão. Pague pelo Pix ou tente de novo em 1 hora.' });
    await logEvento('cert_cartao_tentativa', { lead_id: lead.id, payload: { gateway: 'mp', metodo } }).catch(() => {});
    if (lead.cert_status === 'pendente' && lead.cert_payment_id) {
      const s = await comTimeout(pag.situacao(lead.cert_payment_id), 6000).catch(() => null);
      if (s?.pago) { await marcarPago(lead, s.status, cfg, s.forma); return send(res, 200, { ok: true, pago: true }); }
    }
    const r = await pag.mp.cartao({
      lead, cpf, valor: p.valor, descricao: descricaoCert, referencia: `cert:${lead.id}`,
      token, metodo, emissor: b.mp.issuer_id, parcelas: 1,
      email: String(b.mp.payer?.email || lead.email || '').slice(0, 120),
    });
    if (!r.ok) {
      await logEvento('cert_cartao_recusado', { lead_id: lead.id, payload: { gateway: 'mp', erro: String(r.erro).slice(0, 160) } }).catch(() => {});
      return send(res, 402, { erro: r.erro, recusado: true });
    }
    if (lead.cert_status === 'pendente' && lead.cert_payment_id && lead.cert_payment_id !== r.id) {
      await pag.cancelar(lead.cert_payment_id).catch(e => console.error('cert cancelar pix', e.message));
    }
    const upd = { cpf, cert_status: 'pendente', cert_payment_id: r.id, cert_invoice_url: null, cert_valor: p.valor, cert_expira_em: null, cert_criado_em: new Date().toISOString(), cert_forma: 'CREDIT_CARD' };
    await db.update('sdb_leads', `id=eq.${lead.id}`, upd);
    await logEvento('cert_cobranca', { lead_id: lead.id, payload: { payment: r.id, valor: p.valor, fase: p.fase, forma: 'CREDIT_CARD', gateway: 'mp', status: r.status } });
    if (r.pago) { await marcarPago({ ...lead, ...upd }, r.status, cfg, 'CREDIT_CARD'); return send(res, 200, { ok: true, pago: true }); }
    return send(res, 200, { ok: true, pago: false, analise: true, preco: publico(p) });
  }

  // ===== Cartão digitado no checkout do site (transparente, padrão do Lead Milionário) =====
  // O cartão vai direto na criação da cobrança no Asaas e não é gravado nem registrado em log.
  if (b.forma === 'cartao' && b.cartao && typeof b.cartao === 'object') {
    const erro = (campo, msg) => send(res, 422, { erro: msg, campo });
    const cpf = cpfValido(b.cpf || lead.cpf);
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
    // Trava: no máximo 5 tentativas de cartão por cadastro por hora (barra teste de cartões roubados)
    const desde = new Date(agora() - 3600e3).toISOString();
    const tentativas = await db.select('sdb_eventos', `select=id&tipo=eq.cert_cartao_tentativa&lead_id=eq.${lead.id}&created_at=gte.${encodeURIComponent(desde)}&limit=6`).catch(() => []);
    if (tentativas.length >= 5) return send(res, 429, { erro: 'Muitas tentativas no cartão. Pague pelo Pix ou tente de novo em 1 hora.' });
    await logEvento('cert_cartao_tentativa', { lead_id: lead.id, payload: { final: numero.slice(-4) } }).catch(() => {});

    // Já existe uma cobrança em aberto (Pix): se ela foi paga nesse meio tempo, não cobra o cartão
    if (lead.cert_status === 'pendente' && lead.cert_payment_id) {
      const s = await comTimeout(pag.situacao(lead.cert_payment_id), 6000).catch(() => null);
      if (s?.pago) { await marcarPago(lead, s.status, cfg, s.forma); return send(res, 200, { ok: true, pago: true }); }
    }
    const r = await asaas.cartao({
      lead, cpf, valor: p.valor, referencia: `cert:${lead.id}`, ip: ipDe(req),
      descricao: `Certificado de Participação — Semana do Barbeiro (Barber School)${p.promo ? ` · promocional de R$ ${p.cheio.toFixed(2).replace('.', ',')} por R$ ${p.valor.toFixed(2).replace('.', ',')}` : ''}`,
      cartao: { nome: nomeCartao, numero, mes, ano, cvv },
      titular: { nome: lead.nome, email: lead.email, cep, numero: numEnd, telefone: dig(lead.whatsapp).replace(/^55/, '') },
    });
    if (!r.ok) {
      await logEvento('cert_cartao_recusado', { lead_id: lead.id, payload: { erro: String(r.erro).slice(0, 160) } }).catch(() => {});
      return send(res, 402, { erro: r.erro, recusado: true });
    }
    // a cobrança Pix antiga sai do caminho (o cartão já foi aceito numa cobrança nova)
    if (lead.cert_status === 'pendente' && lead.cert_payment_id && lead.cert_payment_id !== r.id) {
      await pag.cancelar(lead.cert_payment_id).catch(e => console.error('cert cancelar pix', e.message));
    }
    const upd = { cpf, cert_status: 'pendente', cert_payment_id: r.id, cert_invoice_url: r.invoiceUrl, cert_valor: p.valor, cert_expira_em: null, cert_criado_em: new Date().toISOString(), cert_forma: 'CREDIT_CARD' };
    await db.update('sdb_leads', `id=eq.${lead.id}`, upd);
    await logEvento('cert_cobranca', { lead_id: lead.id, payload: { payment: r.id, valor: p.valor, fase: p.fase, forma: 'CREDIT_CARD', status: r.status } });
    if (r.pago) { await marcarPago({ ...lead, ...upd }, r.status, cfg, 'CREDIT_CARD'); return send(res, 200, { ok: true, pago: true }); }
    // aprovado mas em análise: a página consulta até confirmar
    await comTimeout(manychat.sync(lead, { tags: ['sdb_cert_pendente'], campos: { cert_link: r.invoiceUrl || '' } }), 4000);
    return send(res, 200, { ok: true, pago: false, analise: true, preco: publico(p) });
  }

  // Formas aceitas no certificado: Pix (padrão, QR na própria página) ou cartão. Boleto não.
  const forma = b.forma === 'cartao' ? 'CREDIT_CARD' : 'PIX';

  // Cobrança em aberto com o preço de agora: devolve a mesma (trocando a forma se a pessoa pediu cartão,
  // ou tirando o "cliente escolhe" das cobranças antigas, que deixava pagar com boleto)
  if (lead.cert_status === 'pendente' && lead.cert_invoice_url) {
    const mesmoPreco = (!lead.cert_valor || Math.abs(Number(lead.cert_valor) - p.valor) < 0.01)
      && !(forma === 'CREDIT_CARD' && pag.mp.ehMp(lead.cert_payment_id)); // Pix do Mercado Pago não vira cartão: gera outra
    if (mesmoPreco) {
      let invoiceUrl = lead.cert_invoice_url;
      if (lead.cert_forma !== forma) {
        const t = await pag.trocarForma(lead.cert_payment_id, forma).catch(e => { console.error('cert forma', e.message); return null; });
        if (t) {
          invoiceUrl = t.invoiceUrl || invoiceUrl;
          await db.update('sdb_leads', `id=eq.${lead.id}`, { cert_forma: forma, cert_invoice_url: invoiceUrl });
          await logEvento('cert_forma', { lead_id: lead.id, payload: { payment: lead.cert_payment_id, forma } }).catch(() => {});
        }
      }
      if (forma === 'CREDIT_CARD') return send(res, 200, { ok: true, invoiceUrl, cartao: true, preco: publico(p) });
      const pix = await pag.pix(lead.cert_payment_id);
      if (pix && lead.cert_expira_em) pix.expira = lead.cert_expira_em;
      return send(res, 200, { ok: true, invoiceUrl, pix, preco: publico(p) });
    }
    // o preço mudou (ex.: abriu a última chance): troca a cobrança antiga pela nova
    const s = await comTimeout(pag.situacao(lead.cert_payment_id), 6000).catch(() => null);
    if (s?.pago) { await marcarPago(lead, s.status, cfg, s.forma); return send(res, 200, { ok: true, pago: true }); }
    await pag.cancelar(lead.cert_payment_id).catch(e => console.error('cert cancelar', e.message));
  }

  const cpf = cpfValido(b.cpf || lead.cpf);
  if (!cpf) throw fail(400, 'CPF inválido. Ele é exigido para emitir a cobrança.');

  // Pix pelo Mercado Pago (quando escolhido no painel): o QR Code já vem na criação
  if (forma === 'PIX' && pag.gateway(cfg, 'pix') === 'mercadopago') {
    const expiraMs = p.promo && p.ate ? Number(new Date(p.ate)) : null;
    const cob = await pag.mp.cobrancaPix({ lead, cpf, valor: p.valor, descricao: descricaoCert, referencia: `cert:${lead.id}`, expiraMs });
    const expira = expiraMs ? new Date(expiraMs).toISOString() : null;
    await db.update('sdb_leads', `id=eq.${lead.id}`, { cpf, cert_status: 'pendente', cert_payment_id: cob.id, cert_invoice_url: cob.invoiceUrl, cert_valor: p.valor, cert_expira_em: expira, cert_criado_em: new Date().toISOString(), cert_forma: 'PIX' });
    await comTimeout(manychat.sync(lead, { tags: ['sdb_cert_pendente'], campos: { cert_link: `${SITE_URL()}/checkout?t=${lead.token}` } }), 4000);
    await logEvento('cert_cobranca', { lead_id: lead.id, payload: { payment: cob.id, valor: p.valor, fase: p.fase, forma: 'PIX', gateway: 'mp' } });
    await require('./_lib/grupos-bv').lembreteCert(lead, cob.id).catch(e => console.error('lembrete cert', e.message));
    const pix = cob.pix;
    if (pix && expira) pix.expira = expira;
    return send(res, 200, { ok: true, invoiceUrl: cob.invoiceUrl, pix, preco: publico(p) });
  }

  const voltaPara = b.origem === 'app' ? `${APP_URL()}/?t=${lead.token}&pago=certificado` : `${SITE_URL()}/obrigado?t=${lead.token}&pago=1`;
  const cob = await asaas.cobranca({
    lead, cpf, valor: p.valor,
    descricao: `Certificado de Participação — Semana do Barbeiro (Barber School)${p.promo ? ` · promocional de R$ ${p.cheio.toFixed(2).replace('.', ',')} por R$ ${p.valor.toFixed(2).replace('.', ',')}` : ''}`,
    referencia: `cert:${lead.id}`, successUrl: voltaPara,
    forma, vence: p.promo && p.ate ? ymdBR(p.ate) : null,
  });
  const expira = p.promo && p.ate ? new Date(p.ate).toISOString() : null;

  await db.update('sdb_leads', `id=eq.${lead.id}`, { cpf, cert_status: 'pendente', cert_payment_id: cob.id, cert_invoice_url: cob.invoiceUrl, cert_valor: p.valor, cert_expira_em: expira, cert_criado_em: new Date().toISOString(), cert_forma: forma });
  await comTimeout(manychat.sync(lead, { tags: ['sdb_cert_pendente'], campos: { cert_link: cob.invoiceUrl } }), 4000);
  await logEvento('cert_cobranca', { lead_id: lead.id, payload: { payment: cob.id, valor: p.valor, fase: p.fase, forma } });
  // 5 min depois, se não pagou, a Bia lembra no WhatsApp (pela extensão)
  await require('./_lib/grupos-bv').lembreteCert(lead, cob.id).catch(e => console.error('lembrete cert', e.message));

  if (forma === 'CREDIT_CARD') return send(res, 200, { ok: true, invoiceUrl: cob.invoiceUrl, cartao: true, preco: publico(p) });
  const pix = await asaas.pix(cob.id);
  if (pix && expira) pix.expira = expira;
  send(res, 200, { ok: true, invoiceUrl: cob.invoiceUrl, pix, preco: publico(p) });
});

