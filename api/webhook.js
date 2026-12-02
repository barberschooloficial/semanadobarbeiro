// POST /api/webhook?de=asaas | mp | hotmart | resend | ses | asaas-saque — um endpoint só (limite de funções do plano Hobby)
// (os endereços antigos /api/webhook-asaas e /api/webhook-hotmart são redirecionados para cá no vercel.json)
const asaas = require('./_lib/wh-asaas');
const hotmart = require('./_lib/wh-hotmart');
const saque = require('./_lib/wh-asaas-saque');
const resend = require('./_lib/wh-resend');
const ses = require('./_lib/wh-ses');
const mp = require('./_lib/wh-mp');

module.exports = (req, res) => {
  const de = new URL(req.url, 'http://x').searchParams.get('de');
  if (de === 'asaas') return asaas(req, res);
  if (de === 'hotmart') return hotmart(req, res);
  if (de === 'resend') return resend.handler(req, res); // entregue / devolvido / spam dos e-mails
  if (de === 'ses') return ses.handler(req, res);       // o mesmo para o Amazon SES (via SNS)
  if (de === 'mp') return mp(req, res);           // Mercado Pago (certificado)
  if (de === 'asaas-saque') return saque(req, res); // trava: recusa qualquer saque/transferência pedido pela API
  res.statusCode = 404; res.setHeader('Content-Type', 'application/json'); res.end('{"erro":"gateway desconhecido"}');
};
