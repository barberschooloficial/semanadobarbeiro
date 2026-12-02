// Gateway do certificado: Asaas ou Mercado Pago, escolhido no painel (Configurações → Pagamento do certificado).
// Pix e cartão podem usar gateways diferentes. O id da cobrança diz de onde ela veio ("mp:" = Mercado Pago),
// então consultar/cancelar uma cobrança antiga sempre vai ao gateway certo, mesmo depois de trocar no painel.
const asaas = require('./asaas');
const mp = require('./mercadopago');

const de = (id) => (mp.ehMp(id) ? mp : asaas);

// 'asaas' | 'mercadopago' para a forma pedida; cai no Asaas se o Mercado Pago não estiver configurado
function gateway(cfg, forma) {
  const g = forma === 'cartao' ? cfg.cert_gateway_cartao : cfg.cert_gateway_pix;
  return g === 'mercadopago' && mp.ativo() ? 'mercadopago' : 'asaas';
}

module.exports = {
  gateway,
  situacao: (id) => de(id).situacao(id),
  cancelar: (id) => de(id).cancelar(id),
  pix: (id) => de(id).pix(id),
  trocarForma: (id, forma) => (mp.ehMp(id) ? Promise.resolve(null) : asaas.trocarForma(id, forma)),
  asaas, mp,
};
