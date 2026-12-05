// Até quando o aluno pode assistir às aulas da Semana do Barbeiro:
// - comprou o curso completo: sem prazo;
// - comprou o certificado: 90 dias contados do pagamento (Configurações: cert_acesso_dias), nunca antes do fim da turma;
// - os demais: até o fim da turma (domingo 23h59, ou a data de prorrogação).
const DIA = 864e5;

function acessoAte(lead, j, cfg = {}) {
  if (lead?.curso_status === 'pago') return Infinity;
  let fim = j.fim;
  if (lead?.cert_status === 'pago') {
    const dias = Number(cfg.cert_acesso_dias) > 0 ? Number(cfg.cert_acesso_dias) : 90;
    const pago = Date.parse(lead.cert_paid_at || '') || j.fim;
    fim = Math.max(fim, pago + dias * DIA);
  }
  return fim;
}

module.exports = { acessoAte };
