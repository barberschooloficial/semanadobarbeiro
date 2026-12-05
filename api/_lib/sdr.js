// Funil comercial (Pipeline SDR) e personalização pelas respostas do 1º formulário (quiz)
const { APP_URL } = require('./http');
const { agora, youtubeId } = require('./util');
const { turmaDo, janela } = require('./turma');
const { PERGUNTAS, PERFIS } = require('./quiz-def');

const VIDEO_ABERTURA_YT = 'https://www.youtube.com/watch?v=laX8jsMqZnE';

const SDR_ETAPAS = [
  { id: 'novo', titulo: 'Novo Lead', cor: '#6f6556', desc: 'Cadastrou e ainda não teve contato do SDR' },
  { id: 'engajado', titulo: 'Engajado / Aulas', cor: '#1f4e8c', desc: 'Abriu o app ou assistiu às aulas' },
  { id: 'cert_aberto', titulo: 'Pix / Cert. em aberto', cor: '#b3261e', desc: 'Gerou cobrança do certificado e não pagou' },
  { id: 'em_contato', titulo: 'Em contato (SDR)', cor: '#8a6730', desc: 'SDR iniciou conversa / aguardando retorno' },
  { id: 'negociacao', titulo: 'Proposta / Desconto', cor: '#c47b19', desc: 'Recebeu link de desconto / em fechamento' },
  { id: 'ganho', titulo: 'Ganho (Comprou)', cor: '#1d7a46', desc: 'Matriculado no curso completo' },
  { id: 'perdido', titulo: 'Perdido', cor: '#575046', desc: 'Sem interesse no momento / encerrado' },
];

const ETAPAS_MAP = Object.fromEntries(SDR_ETAPAS.map(e => [e.id, e]));

const SDR_MSGS_PADRAO = {
  novo: `Oi, {{nome}}! Tudo bem? Aqui é da equipe da *Barber School* 💈

Vi seu cadastro na *Semana do Barbeiro*! Você já conseguiu acessar suas aulas gratuitas?

Seu link pessoal de acesso: {{app_link}}

Me conta aqui: o que mais te motivou a entrar?`,

  engajado: `Oi, {{nome}}! Tudo bem? Vi que você já começou na *Semana do Barbeiro* ({{aulas}}/10 aulas concluídas) 👏

{{dor}}

Se ficou com alguma dúvida nas aulas ou quiser saber como dar o próximo passo para o curso completo, me chama aqui!`,

  cert_aberto: `Oi, {{nome}}! Tudo bem? Aqui é da equipe da *Barber School*.

Vi que você gerou a cobrança do seu *Certificado de Participação* da Semana do Barbeiro, mas o pagamento ainda não foi confirmado.

Para garantir ou concluir agora antes que a condição saia do ar: {{cert_link}}

Se tiver qualquer dificuldade com o Pix ou cartão, me avisa aqui que eu te ajudo!`,

  em_contato: `Oi, {{nome}}! Tudo bem?

{{dor}}

Com o curso completo da *Barber School*, você aprende do zero ao avançado com certificado e acompanhamento. A condição com desconto de R$ {{preco_de}} por *R$ {{preco_por}}* é por tempo limitado ({{fim_oferta}}): {{desconto_link}}

Aproveita também para ver o vídeo de abertura da Barber School no YouTube: {{video_curso}}`,

  negociacao: `Oi, {{nome}}! Passando para lembrar da condição especial do curso completo da *Barber School* 🔥

De R$ {{preco_de}} por *R$ {{preco_por}}* — válida por tempo limitado ({{fim_oferta}}).

Seu link direto com desconto aplicado: {{desconto_link}}

Se ainda não assistiu por dentro da escola, dá uma olhada: {{video_curso}}

Qualquer dúvida sobre pagamento ou acesso, é só me responder aqui!`,

  ganho: `Parabéns pela matrícula na *Barber School*, {{nome}}! 💈👏

Seja muito bem-vindo(a)! Seu acesso ao curso completo chega no seu e-mail pela Hotmart.

Lembre-se também do seu bônus de *30 dias grátis na Barbeearia*: https://barbeearia.com.br/semanadobarbeiro?utm_source=semanadobarbeiro&utm_medium=sdr`,

  perdido: `Oi, {{nome}}, tudo bem?

Estou encerrando seu atendimento da *Semana do Barbeiro* por aqui para não te incomodar. Se decidir retomar o curso da Barber School depois, pode me chamar por aqui a qualquer momento. Sucesso! 💈`,
};

function dorPersonalizada(l = {}) {
  const q = l.quiz && typeof l.quiz === 'object' ? l.quiz : {};
  const exp = q.experiencia || (l.perfil === 'iniciante' ? 'nunca_cortei' : l.perfil === 'ja_corta' ? 'corto_amigos' : l.perfil === 'profissional' ? 'trabalho_barbearia' : '');
  const expTxt = {
    nunca_cortei: 'Vi no seu primeiro formulário que você **ainda não pegou numa máquina**. Eu sei como o medo de errar ou não saber por onde começar trava muita gente — por isso o curso completo começa literalmente do zero, mostrando postura, pegada e cada movimento passo a passo.',
    corto_amigos: 'Você respondeu no formulário que **já corta amigos e família**. Quem está nessa fase quase sempre sente insegurança na hora de acertar o degradê, fechar o acabamento sem marcas e começar a cobrar pelo próprio trabalho com confiança.',
    trabalho_barbearia: 'Você contou que **já trabalha em barbearia**. Sabe bem como é frustrante perder cliente na cadeira ou deixar de faturar mais por não dominar um degradê limpo, barba bem desenhada ou serviços de ticket maior.',
    tenho_barbearia: 'Você respondeu que **já tem a sua barbearia**. Sabe como manter padrão alto na cadeira, atualizar a técnica e aumentar o faturamento por atendimento faz toda a diferença no resultado do mês.',
  }[exp] || 'Vi no seu cadastro que você participou da Semana do Barbeiro buscando evoluir na barbearia sem depender de tentativa e erro.';

  const objTxt = {
    nova_profissao: 'O seu objetivo é **conquistar uma nova profissão** com independência e renda própria.',
    renda_extra: 'O seu objetivo é **fazer uma renda extra** atendendo no seu ritmo e nos seus horários.',
    melhorar_tecnica: 'O seu objetivo é **melhorar a sua técnica** para entregar cortes mais limpos, rápidos e valorizados.',
    abrir_barbearia: 'O seu objetivo é **abrir a sua própria barbearia** com base sólida para começar do jeito certo.',
    ...{
      cobrar_mais: 'O seu objetivo é **cobrar mais pelos seus cortes**, com acabamento que justifica o preço.',
      mais_clientes: 'O seu objetivo é **ter mais clientes na cadeira**, com um trabalho que gera indicação.',
      crescer: 'O seu objetivo é **crescer na carreira ou na sua barbearia**.',
    },
  }[q.objetivo_pro || q.objetivo] || '';

  const matTxt = {
    nao_tenho: 'E como você marcou que **ainda não tem material de corte**, lá dentro eu mostro exatamente o que comprar primeiro para não jogar dinheiro fora.',
    tenho_basico: 'Com o **material básico** que você já tem, já dá para treinar e evoluir desde as primeiras aulas.',
    tenho_completo: 'Como você **já tem o material completo**, vai conseguir aplicar as técnicas na cadeira imediatamente.',
  }[q.material] || '';

  const horTxt = q.horario === 'noite' || q.horario === 'qualquer'
    ? 'Tudo 100% online no celular, para assistir à noite ou quando der na sua rotina.'
    : '';

  return [expTxt, [objTxt, matTxt, horTxt].filter(Boolean).join(' ')].filter(Boolean).join('\n\n');
}

function dorWhatsApp(l = {}) {
  return dorPersonalizada(l).replace(/\*\*(.+?)\*\*/g, '*$1*');
}

function resumoQuiz(l = {}) {
  const q = l.quiz && typeof l.quiz === 'object' ? l.quiz : {};
  const map = Object.fromEntries(PERGUNTAS.map(p => [p.k, Object.fromEntries(p.o)]));
  const partes = ['experiencia', 'objetivo', 'objetivo_pro', 'material', 'dor_barbearia']
    .map(k => map[k]?.[q[k]])
    .filter(Boolean);
  if (partes.length) return partes.join(' · ');
  return PERFIS[l.perfil] || 'Não respondeu ao quiz';
}

function linkDesconto(l, cfg = {}) {
  const appLink = `${APP_URL()}/?t=${l.token}`;
  try {
    if (!cfg.hotmart_checkout_url) return appLink;
    const u = new URL(cfg.hotmart_checkout_url);
    if (l.nome) u.searchParams.set('name', l.nome);
    if (l.email) u.searchParams.set('email', l.email);
    u.searchParams.set('sck', `sdb_${l.id}`);
    if (!u.searchParams.has('src')) u.searchParams.set('src', `sdb_${String(l.utm_campaign || l.utm_source || 'organico').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40)}`);
    return u.toString();
  } catch { return appLink; }
}

function fimOfertaTexto(l, cfg = {}) {
  const j = janela(turmaDo(l, cfg), cfg);
  if (j.fim > agora()) {
    const d = new Date(j.fim - 60e3 - 3 * 3600e3);
    return `até ${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')} às 23h59`;
  }
  return 'válido por poucos dias';
}

function mensagensSdr(cfg = {}) {
  const out = {};
  for (const e of SDR_ETAPAS) {
    const custom = String(cfg[`sdr_msg_${e.id}`] || '').trim();
    out[e.id] = {
      id: e.id, titulo: e.titulo,
      texto: custom || SDR_MSGS_PADRAO[e.id],
      ajustada: !!custom,
      padrao: SDR_MSGS_PADRAO[e.id],
    };
  }
  return out;
}

function varsSdr(l, aulasAssistidas, cfg = {}) {
  const appLink = `${APP_URL()}/?t=${l.token}`;
  const videoCustom = youtubeId(cfg.video_boas_vindas_url);
  return {
    nome: String(l.nome || '').trim().split(/\s+/)[0] || 'barbeiro',
    nome_completo: String(l.nome || '').trim(),
    dor: dorWhatsApp(l),
    aulas: String(aulasAssistidas || 0),
    app_link: appLink,
    cert_link: `${appLink}&comprar=certificado`,
    desconto_link: linkDesconto(l, cfg),
    preco_de: cfg.curso_preco_de || '297',
    preco_por: cfg.curso_preco_por || '147',
    fim_oferta: fimOfertaTexto(l, cfg),
    video_curso: VIDEO_ABERTURA_YT,
    video_boas_vindas: videoCustom ? `https://youtu.be/${videoCustom}` : VIDEO_ABERTURA_YT,
  };
}

function preencherSdr(tpl, vars) {
  return String(tpl || '')
    .replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k) => (vars[k] != null ? String(vars[k]) : m))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function etapaAutomatica(l, aulasAssistidas, certGerou, clicouCheckout) {
  if (l.curso_status === 'pago') return 'ganho';
  if (certGerou && l.cert_status !== 'pago') return 'cert_aberto';
  if (clicouCheckout) return 'negociacao';
  if (aulasAssistidas > 0 || l.last_seen_at) return 'engajado';
  return 'novo';
}

module.exports = {
  VIDEO_ABERTURA_YT, SDR_ETAPAS, ETAPAS_MAP, SDR_MSGS_PADRAO,
  dorPersonalizada, dorWhatsApp, resumoQuiz, linkDesconto, fimOfertaTexto,
  mensagensSdr, varsSdr, preencherSdr, etapaAutomatica,
};
