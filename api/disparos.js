// /api/disparos — disparos de e-mail (Resend) e WhatsApp (ManyChat) com fila e agendamento.
// Grupos do WhatsApp:    ?acao=wa_* (ver _lib/grupos.js; a extensão usa x-ext-key)
// Painel (x-admin-key):  GET ?acao=lista · POST ?acao=contar|criar|semana|cancelar|teste|processar
// Agendador:            GET/POST ?acao=tick (pg_cron do Supabase a cada 5 min, sem senha, com trava de 4 min)
//                        POST ?acao=processar com x-cron-key também funciona
// Público:               GET/POST ?acao=descadastro&t=<token>  (link "não quero mais receber")
const { db, config, logEvento } = require('./_lib/db');
const { readJson, send, handler, fail, SITE_URL, APP_URL } = require('./_lib/http');
const { adminOk, cronOk } = require('./_lib/admin-auth');
const { carregar, filtrar, aptos, descrever, SITUACOES } = require('./_lib/publico');
const { enviarLote, preencher, layout, corpoHtml, rota } = require('./_lib/email');
const { enviarFluxo, garantirContato } = require('./_lib/manychat');
const C = require('./_lib/contatos');
const { normalizaWhats, normalizaEmail } = require('./_lib/valida');
const { COPIES, dataDe, ajustar } = require('./_lib/copies');
const { COPIES_GRUPO } = require('./_lib/copies-grupo');
const { PERGUNTAS, PERFIS } = require('./_lib/quiz-def');
const { agora, youtubeId } = require('./_lib/util');
const { segundaDa, em, ymd, rotulo, DIA, janela, turmaDo, prazoTexto } = require('./_lib/turma');
const { VIDEO_ABERTURA_YT, dorPersonalizada, linkDesconto, fimOfertaTexto } = require('./_lib/sdr');
const G = require('./_lib/grupos');

// Configurações que o painel pode alterar (aba Configurações). Segredos não entram aqui.
const CAMPOS_CFG = [
  { titulo: 'Atendimento', campos: [
    { chave: 'whatsapp_suporte', rotulo: 'WhatsApp do suporte', tipo: 'fone', ajuda: 'Número que abre nos botões de WhatsApp do site e do app. Se a Meta bloquear o número, troque aqui: vale em até 1 minuto.' },
    { chave: 'grupo_whatsapp_url', rotulo: 'Link do grupo ou canal de avisos', tipo: 'url', opcional: true, ajuda: 'Aparece no app como "Entrar no grupo de avisos". Vazio esconde o botão.' },
    { chave: 'live_url', rotulo: 'Onde acontece a live', tipo: 'url' },
  ] },
  { titulo: 'Vídeos (YouTube)', campos: [
    { chave: 'vsl_obrigado_url', rotulo: 'Vídeo do pop-up depois do cadastro (YouTube)', tipo: 'url', opcional: true, ajuda: 'Cole o link do YouTube (ex.: https://youtu.be/...). Abre num pop-up logo depois do cadastro; a oferta do certificado só aparece quando o vídeo termina ou a pessoa fecha. Vazio: vai direto para a oferta.' },
    { chave: 'video_boas_vindas_url', rotulo: 'Vídeo de boas-vindas do app e WhatsApp (YouTube)', tipo: 'url', opcional: true, ajuda: 'Cole o link do YouTube. Abre na primeira visita ao app e é enviado na resposta automática do WhatsApp ("SEMANA - quero receber as aulas").' },
    { chave: 'emails_teste', rotulo: 'E-mails de teste', tipo: 'texto', opcional: true, ajuda: 'Separados por vírgula. Cada cadastro com um destes e-mails cria um aluno novo do zero (o anterior é arquivado), para testar o fluxo quantas vezes quiser. Não manda o cadastro para a Meta.' },
    { chave: 'video_boas_vindas_obrigatorio', rotulo: 'Obrigar a assistir ao vídeo de boas-vindas antes da 1ª aula', tipo: 'bool', ajuda: 'Ligado: a primeira aula só abre depois que a pessoa assiste ao vídeo de boas-vindas até o fim. Sem vídeo cadastrado, não bloqueia nada.' },
  ] },
  { titulo: 'Pagamento do certificado', campos: [
    { chave: 'cert_gateway_pix', rotulo: 'Pix do certificado sai por', tipo: 'sel', opcoes: [['asaas', 'Asaas (padrão)'], ['mercadopago', 'Mercado Pago']], ajuda: 'Vale para os próximos Pix. Os que já foram gerados continuam valendo no gateway em que nasceram. Mercado Pago só funciona com MP_ACCESS_TOKEN na Vercel; sem ele, usa o Asaas.' },
    { chave: 'cert_gateway_cartao', rotulo: 'Cartão do certificado sai por', tipo: 'sel', opcoes: [['asaas', 'Asaas (padrão)'], ['mercadopago', 'Mercado Pago']], ajuda: 'No Mercado Pago o formulário do cartão é o do próprio Mercado Pago (o número do cartão não passa pelo nosso site).' },
    { chave: 'mp_public_key', rotulo: 'Mercado Pago: Public Key', tipo: 'texto', opcional: true, ajuda: 'Em mercadopago.com.br/developers → Suas integrações → Credenciais de produção → Public Key (começa com APP_USR-). É pública. O Access Token NÃO vai aqui: vai na Vercel como MP_ACCESS_TOKEN.' },
  ] },
  { titulo: 'Curso e oferta', campos: [
    { chave: 'hotmart_checkout_url', rotulo: 'Link do checkout da Hotmart (oferta)', tipo: 'url', ajuda: 'Link da oferta com o código (?off=...). Nome, e-mail e o cupom da roleta são acrescentados sozinhos.' },
    { chave: 'curso_preco_de', rotulo: 'Preço cheio (R$)', tipo: 'num' },
    { chave: 'curso_preco_por', rotulo: 'Preço da oferta (R$)', tipo: 'num' },
    { chave: 'curso_parcelas', rotulo: 'Texto do parcelamento', tipo: 'texto' },
    { chave: 'curso_site_url', rotulo: 'Site do curso', tipo: 'url', ajuda: 'Para onde vai quem já fez uma Semana e tenta se cadastrar de novo.' },
  ] },
  { titulo: 'Funil Aula Grátis (/aula)', campos: [
    { chave: 'aula_video_url', rotulo: 'Vídeo da aula grátis (link do YouTube)', tipo: 'url', opcional: true, ajuda: 'Vazio usa a Aula 1 da Semana. A página da aula é semanadobarbeiro.com.br/assistir (o link chega no e-mail e no WhatsApp depois do cadastro em /aula).' },
    { chave: 'aula_titulo', rotulo: 'Título da aula grátis', tipo: 'texto', opcional: true, ajuda: 'Vazio usa o título da Aula 1.' },
    { chave: 'aula_urgencia_min', rotulo: 'Contador de urgência (minutos)', tipo: 'int', ajuda: 'O primeiro contador no topo da aula. Padrão 30. Quando acaba, a página avisa que ainda dá para assistir até o fim do prazo abaixo.' },
    { chave: 'aula_horas', rotulo: 'Prazo para assistir (horas)', tipo: 'int', ajuda: 'Conta da primeira vez que a pessoa abre a aula. Padrão 24. Depois disso o vídeo sai do ar e ficam só as ofertas.' },
    { chave: 'aula_oferta_pct', rotulo: 'Mostrar a oferta com quanto do vídeo assistido (%)', tipo: 'int', ajuda: 'Padrão 90. A oferta também aparece quando o vídeo termina.' },
    { chave: 'aula_curso_link', rotulo: 'Oferta 1: link do checkout do curso (Hotmart)', tipo: 'url', opcional: true, ajuda: 'Link da oferta com desconto (?off=...). Vazio usa o mesmo link da oferta da Semana. Nome e e-mail entram sozinhos.' },
    { chave: 'aula_curso_de', rotulo: 'Oferta 1: preço cheio do curso (R$)', tipo: 'num', ajuda: 'Padrão 297.' },
    { chave: 'aula_curso_por', rotulo: 'Oferta 1: preço com desconto (R$)', tipo: 'num', ajuda: 'Padrão 197. Precisa ser o mesmo preço da oferta da Hotmart do link acima.' },
    { chave: 'aula_curso_parcelas', rotulo: 'Oferta 1: texto do parcelamento', tipo: 'texto', opcional: true, ajuda: 'Ex.: 12x de R$ 20,37. Vazio não mostra.' },
    { chave: 'semana_preco', rotulo: 'Oferta 2: preço da Semana do Barbeiro, 10 aulas (R$)', tipo: 'num', ajuda: 'Para quem recusou o curso. Padrão 47. Pix ou cartão pelo mesmo gateway do certificado.' },
    { chave: 'semana_preco_de', rotulo: 'Oferta 2: preço "de" riscado (R$)', tipo: 'num', opcional: true, ajuda: 'Opcional. Vazio não mostra preço riscado.' },
    { chave: 'semana_acesso_dias', rotulo: 'Oferta 2: dias de acesso às 10 aulas', tipo: 'int', ajuda: 'Padrão 30, contados do pagamento. As 10 aulas abrem na hora.' },
    { chave: 'aula_campanha_texto', rotulo: 'Campanhas do Meta deste funil: texto no nome', tipo: 'texto', opcional: true, ajuda: 'O gasto de toda campanha com este texto no nome conta para a Aula Grátis (padrão: aula gratis; maiúsculas e acentos não importam). Sem o texto, a campanha vai para o funil de onde vieram os cadastros dela (pela utm_campaign) e, sem cadastros, para a Semana.' },
  ] },
  { titulo: 'Certificado e Barbeearia', campos: [
    { chave: 'cert_preco', rotulo: 'Preço promocional do certificado (R$)', tipo: 'num', ajuda: 'Vale nas primeiras horas depois do cadastro (abaixo) e na última chance mandada pela Bia. Só no Pix.' },
    { chave: 'cert_preco_cheio', rotulo: 'Preço cheio do certificado (R$)', tipo: 'num', ajuda: 'Aparece riscado ("de") durante a promoção e vale depois dela. Igual ao promocional desliga a promoção.' },
    { chave: 'cert_promo_horas', rotulo: 'Horas de preço promocional depois do cadastro', tipo: 'int' },
    { chave: 'cert_ultima_min', rotulo: 'Minutos da última chance (link da Bia)', tipo: 'int' },
    { chave: 'cert_lembrete_ativo', rotulo: 'Lembrete no WhatsApp para quem gerou e não pagou', tipo: 'bool', ajuda: 'A Bia chama no privado pela extensão, só se a cobrança continuar em aberto e dentro do horário das boas-vindas.' },
    { chave: 'cert_lembrete_min', rotulo: 'Lembrete: minutos depois de gerar a cobrança', tipo: 'int' },
    { chave: 'barberhub_preco', rotulo: 'Preço da Barbeearia no app (R$)', tipo: 'num' },
    { chave: 'barberhub_ciclo', rotulo: 'Cobrança da Barbeearia', tipo: 'sel', opcoes: [['MONTHLY', 'Assinatura mensal'], ['UNICO', 'Pagamento único']] },
    { chave: 'barbeearia_convite_url', rotulo: 'Link do convite de 30 dias da Barbeearia', tipo: 'url' },
  ] },
  { titulo: 'Prêmios da roleta', campos: [
    { chave: 'premio_barbeearia_url', rotulo: 'Dia 1: link dos 30 dias da Barbeearia', tipo: 'url' },
    { chave: 'premio_clube_url', rotulo: 'Dia 3: link do Clube do Barbeiro', tipo: 'url' },
    { chave: 'premio_vitalicio_cupom', rotulo: 'Dia 4: cupom do curso vitalício', tipo: 'texto', ajuda: 'O cupom precisa existir na Hotmart.' },
  ] },
  { titulo: 'Turma e lives', campos: [
    { chave: 'inscricao_ate', rotulo: 'Quem se cadastra até este dia entra na turma da semana', tipo: 'sel', opcoes: [['3', 'Quarta (padrão)'], ['4', 'Quinta'], ['5', 'Sexta'], ['6', 'Sábado']], ajuda: 'Depois desse dia, o cadastro vai para a turma da próxima segunda. Quem entra tarde vê todos os módulos já liberados.' },
    { chave: 'aula_hora', rotulo: 'Hora em que o módulo abre', tipo: 'hora' },
    { chave: 'live_dias', rotulo: 'Dias das lives', tipo: 'dias', ajuda: '1 = segunda ... 7 = domingo. Ex.: 1,5' },
    { chave: 'live_inicio', rotulo: 'Início da live', tipo: 'hora' },
    { chave: 'live_fim', rotulo: 'Fim da live', tipo: 'hora' },
  ] },
  { titulo: 'Automação', campos: [
    { chave: 'disparos_auto', rotulo: 'Programar sozinho os e-mails e WhatsApps de cada turma', tipo: 'bool' },
    { chave: 'grupos_auto', rotulo: 'Programar sozinho os avisos nos grupos', tipo: 'bool' },
    { chave: 'wa_limite_dia', rotulo: 'Máximo de avisos por grupo por dia', tipo: 'int' },
    { chave: 'wa_intervalo_min', rotulo: 'Extensão: espera mínima entre grupos (segundos)', tipo: 'int' },
    { chave: 'wa_intervalo_max', rotulo: 'Extensão: espera máxima entre grupos (segundos)', tipo: 'int' },
    { chave: 'wa_bv_ativo', rotulo: 'Boas-vindas da Bia no privado para quem entra nos grupos da Semana', tipo: 'bool', ajuda: 'A extensão manda uma mensagem no privado para cada pessoa que entra num grupo marcado como "Semana do Barbeiro", uma vez por pessoa. Textos na aba Mensagens.' },
    { chave: 'wa_bv_limite_dia', rotulo: 'Boas-vindas: máximo por dia', tipo: 'int', ajuda: 'O que passar fica para o dia seguinte. Protege o número contra bloqueio.' },
    { chave: 'wa_bv_inicio', rotulo: 'Boas-vindas: a partir de', tipo: 'hora' },
    { chave: 'wa_bv_fim', rotulo: 'Boas-vindas: até', tipo: 'hora', ajuda: 'Quem entra fora desse horário recebe na manhã seguinte.' },
    { chave: 'wa_palavra_ativo', rotulo: 'Bia responde quem manda "SEMANA - quero receber as aulas" no privado', tipo: 'bool', ajuda: 'É a mensagem do botão de WhatsApp da página de obrigado. A resposta sai em até 1 a 2 minutos, a qualquer hora, uma vez por pessoa por dia. Texto na aba Mensagens.' },
    { chave: 'wa_saiu_ativo', rotulo: 'Bia chama no privado quem sai dos grupos da Semana', tipo: 'bool', ajuda: 'A extensão envia a mensagem de saída no privado quando alguém sai de um grupo marcado como "Semana do Barbeiro" (no horário das boas-vindas). Texto na aba Mensagens.' },
    { chave: 'wa_suporte_barberschool', rotulo: 'WhatsApp do suporte da Barber School', tipo: 'texto', opcional: true, ajuda: 'Dúvidas sobre o curso completo vão para este número. A Bia nunca responde nem chama este número. Vazio usa 5551926366047; "-" desliga.' },
    { chave: 'wa_ignorar', rotulo: 'Números que a Bia ignora', tipo: 'texto', opcional: true, ajuda: 'Equipe e parceiros, separados por vírgula. A Bia não responde nem manda boas-vindas para eles.' },
    { chave: 'email_aquecimento', rotulo: 'Aquecer o envio de convites por e-mail', tipo: 'bool', ajuda: 'Convites para listas importadas começam pequenos e dobram a cada dia (50, 100, 200...) até o teto abaixo. Protege o domínio no Resend.' },
    { chave: 'email_aquecimento_inicio', rotulo: 'Convites no primeiro dia', tipo: 'int' },
    { chave: 'email_convite_dia', rotulo: 'Teto de convites por e-mail por dia', tipo: 'int', ajuda: 'O que passar fica para o dia seguinte sozinho. E-mails das aulas para quem se cadastrou não entram nesse limite.' },
  ] },
  { titulo: 'Convites automáticos (aba Leads)', campos: [
    { chave: 'conv_auto_ativo', rotulo: 'Convidar as listas sozinho, bloco por bloco', tipo: 'bool', ajuda: 'A cada 5 min: termina o bloco que parou, faz o reenvio para quem não abriu e, sem pendência, monta o próximo bloco e convida. Um convite por vez, dentro da cota do dia.' },
    { chave: 'conv_auto_listas', rotulo: 'Listas que entram', tipo: 'texto', opcional: true, ajuda: 'Separe com vírgula (ex.: semana_2020, barbearias_maps). Vazio = todas.' },
    { chave: 'conv_auto_bloco', rotulo: 'Tamanho de cada bloco novo', tipo: 'int' },
    { chave: 'conv_auto_reenvio_dias', rotulo: 'Reenvio para quem não abriu: dias depois do convite', tipo: 'int', ajuda: '0 desliga. Não vale para barbearias (um convite só).' },
    { chave: 'conv_auto_inicio', rotulo: 'Convites: a partir de', tipo: 'hora' },
    { chave: 'conv_auto_fim', rotulo: 'Convites: até', tipo: 'hora' },
    { chave: 'email_gmail_dia', rotulo: 'Convites pelo Gmail: máximo por dia', tipo: 'int', ajuda: 'Vale quando GMAIL_USER e GMAIL_APP_PASSWORD estão na Vercel: os convites de captação saem pelo Gmail e não gastam o Resend. Padrão 300. O Google bloqueia o envio por 24h se passar de ~500 numa conta @gmail.com.' },
    { chave: 'email_resend_dia', rotulo: 'Limite diário do plano do Resend', tipo: 'int', ajuda: 'Grátis: 100 por dia (3.000 no mês). Plano pago: escreva 0 (sem limite diário).' },
    { chave: 'email_reserva_aulas', rotulo: 'E-mails do dia guardados para as aulas', tipo: 'int', ajuda: 'Os convites param antes, para sobrar cota para quem já se cadastrou.' },
    { chave: 'conv_auto_wa', rotulo: 'WhatsApp pela API para quem abriu ou clicou no convite', tipo: 'bool', ajuda: 'Só funciona com o fluxo do ManyChat preenchido abaixo (template aprovado pela Meta). Nunca usa a extensão: mensagem fria pelo WhatsApp Web bloqueia o número.' },
    { chave: 'mc_flow_convite', rotulo: 'ID do fluxo do ManyChat do convite (WhatsApp)', tipo: 'texto', opcional: true },
    { chave: 'conv_auto_wa_dia', rotulo: 'WhatsApp de convite: máximo por dia', tipo: 'int' },
  ] },
  { titulo: 'Prospecção de barbearias (Apify)', campos: [
    { chave: 'prosp_ativo', rotulo: 'Buscar barbearias todo mês', tipo: 'bool', ajuda: 'Começa no dia 1, uma cidade por vez, e para no teto de gasto. Precisa da chave APIFY_TOKEN na Vercel.' },
    { chave: 'prosp_cidades', rotulo: 'Cidades (separe com ponto e vírgula)', tipo: 'texto', ajuda: 'Ex.: São Paulo, SP; Curitiba, PR' },
    { chave: 'prosp_por_cidade', rotulo: 'Barbearias por cidade no mês', tipo: 'int' },
    { chave: 'prosp_teto_usd', rotulo: 'Teto de gasto na Apify por mês (US$)', tipo: 'num', ajuda: 'O plano grátis dá US$ 5 por mês. Deixe abaixo disso para nunca pagar.' },
    { chave: 'prosp_contatos', rotulo: 'Buscar e-mail e Instagram no site da barbearia', tipo: 'bool', ajuda: 'Custa mais crédito por barbearia, mas sem e-mail não dá para convidar.' },
    { chave: 'prosp_busca', rotulo: 'Termo de busca no Google Maps', tipo: 'texto' },
  ] },
];

const TOKEN = /^[a-f0-9]{20,64}$/;
const espera = (ms) => new Promise(r => setTimeout(r, ms));
function varsDe(l, cfg = {}) {
  return {
    nome: String(l.nome || '').split(' ')[0],
    app_link: `${APP_URL()}/?t=${l.token}`,
    desconto_link: linkDesconto(l, cfg),
    preco_de: cfg.curso_preco_de || '297',
    preco_por: cfg.curso_preco_por || '147',
    fim_oferta: fimOfertaTexto(l, cfg),
    dor_personalizada: dorPersonalizada(l),
    video_abertura_url: VIDEO_ABERTURA_YT,
    // {{oferta_link}} abre o app já na oferta; {{prazo}} = fim da oferta da turma (respeita prorrogação)
    oferta_link: `${APP_URL()}/?t=${l.token}&ver=oferta`,
    prazo: prazoTexto(janela(turmaDo(l, cfg), cfg).fim, agora()),
  };
}
// Variáveis de um contato de lista: o link passa pelo /api/t (marca o clique) e segue para a Semana ou para a Barbeearia
const slug = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60);
function varsContato(c, d, ch) {
  const link = `${SITE_URL()}/api/t?r=${c.token}&d=${d.id}&ch=${ch}`;
  const nome = /^barbearias/.test(String(c.lista || '')) ? String(c.nome || 'sua barbearia') : (String(c.nome || '').split(' ')[0] || 'barbeiro'); // barbearia: nome completo da empresa
  return { nome, link, app_link: link, cidade: c.cidade || '' };
}
// Dados de exemplo para a prévia e o e-mail de teste (inclui {{link}} dos convites, que antes ficava sem preencher)
function exemploVars(b = {}, cfg = {}) {
  const barbearia = /^barbearias/.test(String(b.filtro?.lista || b.lista || ''));
  const link = `${SITE_URL()}/?utm_source=email&utm_medium=teste`;
  const ex = { nome: 'Rafael', quiz: { experiencia: 'corto_amigos', objetivo: 'nova_profissao', material: 'tenho_basico', horario: 'noite' } };
  return {
    nome: barbearia ? 'Barbearia do Rafael' : 'Rafael',
    link,
    app_link: `${APP_URL()}/?t=exemplo`,
    desconto_link: cfg.hotmart_checkout_url || `${APP_URL()}/?t=exemplo`,
    preco_de: cfg.curso_preco_de || '297',
    preco_por: cfg.curso_preco_por || '147',
    fim_oferta: 'até domingo às 23h59',
    dor_personalizada: dorPersonalizada(ex),
    video_abertura_url: VIDEO_ABERTURA_YT,
    oferta_link: `${APP_URL()}/?t=exemplo&ver=oferta`,
    prazo: 'domingo (06/12) às 23h59',
    cidade: 'Curitiba',
  };
}
const linkSair = (l) => `${SITE_URL()}/api/disparos?acao=descadastro&t=${l.token}`;

function limpaFiltro(f = {}) {
  const out = {};
  if (/^\d{4}-\d{2}-\d{2}$/.test(f.turma || '')) out.turma = f.turma;
  if (f.perfil && PERFIS[f.perfil]) out.perfil = f.perfil;
  if (f.sit && SITUACOES[f.sit] !== undefined) out.sit = f.sit;
  if (f.resp?.k && PERGUNTAS.some(q => q.k === f.resp.k)) out.resp = { k: f.resp.k, v: String(f.resp.v || ''), t: String(f.resp.t || '').slice(0, 80) };
  if (f.sem_curso) out.sem_curso = true;
  if (Number(f.dia_sem_aula) >= 1 && Number(f.dia_sem_aula) <= 7) out.dia_sem_aula = Number(f.dia_sem_aula);
  return out;
}

const REGIOES_OK = ['Sudeste', 'Sul', 'Nordeste', 'Centro-Oeste', 'Norte'];
function limpaFiltroC(f = {}) {
  const out = {};
  const t = (v, n = 60) => String(v || '').trim().slice(0, n);
  if (t(f.lista)) out.lista = t(f.lista);
  if (REGIOES_OK.includes(f.regiao)) out.regiao = f.regiao;
  if (/^[A-Z]{2}$/.test(f.uf || '')) out.uf = f.uf;
  if (t(f.cidade)) out.cidade = t(f.cidade);
  if (PERFIS[f.perfil]) out.perfil = f.perfil;
  if (t(f.bloco, 80)) out.bloco = t(f.bloco, 80);
  if (C.ENGAJAMENTO[f.eng] !== undefined && f.eng) out.eng = f.eng;
  return out;
}

// ---------- processamento da fila ----------
// Turma em foco: a da semana atual até sexta 20h; depois disso, a da próxima segunda
function turmaAlvo() {
  const t = agora(), atual = segundaDa(t);
  return t < em(atual, 4, '20:00') ? atual : segundaDa(t + 4 * DIA);
}
function turmasRecentes() {
  const atual = segundaDa(agora());
  return [-21, -14, -7, 0, 7].map(d => ymd(Date.parse(`${atual}T12:00:00-03:00`) + d * DIA));
}

// Cria (uma vez só) os disparos da biblioteca para uma turma. Ignora horários que já passaram.
async function garantirCalendario(turma, cfg, folgaMs = 10 * 60e3) {
  const ja = new Set((await db.select('sdb_disparos', `select=copy_id,agendar_em&status=neq.cancelado&agendar_em=gte.${encodeURIComponent(new Date(em(turma, -2)).toISOString())}&limit=1000`))
    .map(d => `${d.copy_id}|${new Date(d.agendar_em).toISOString()}`));
  const criados = [], pulados = [];
  for (const c of ajustar(COPIES, cfg).filter(c => c.quando)) {
    const quando = dataDe(turma, c.quando);
    if (ja.has(`${c.id}|${quando}`)) { pulados.push({ titulo: c.titulo, motivo: 'já programado' }); continue; }
    if (Date.parse(quando) < agora() - folgaMs) { pulados.push({ titulo: c.titulo, motivo: 'horário já passou' }); continue; }
    const flow_ns = c.flow_cfg ? cfg[c.flow_cfg] : null;
    if (c.canal === 'whatsapp' && !flow_ns) { pulados.push({ titulo: c.titulo, motivo: `preencha ${c.flow_cfg} em sdb_config` }); continue; }
    await db.insert('sdb_disparos', {
      canal: c.canal, titulo: `${c.titulo} · turma ${rotulo(turma)}`, copy_id: c.id, filtro: { ...(c.filtro || {}), turma },
      assunto: c.assunto || null, texto: c.texto || null, flow_ns,
      agendar_em: quando, status: 'agendado', total: 0, enviados: 0, falhas: 0,
    });
    criados.push(c.titulo);
  }
  return { criados, pulados };
}

// WhatsApp para listas importadas (ManyChat): teto por dia para não queimar o número
async function cotaWaContatos(cfg) {
  const teto = Math.max(0, Number(cfg.conv_auto_wa_dia ?? 30));
  const hoje = new Date(Date.parse(`${ymd(agora())}T00:00:00-03:00`)).toISOString();
  const ds = (await db.select('sdb_disparos', `select=id&publico=eq.contatos&canal=eq.whatsapp&atualizado_em=gte.${encodeURIComponent(hoje)}&limit=200`)).map(d => d.id);
  if (!ds.length) return teto;
  const feitos = (await db.select('sdb_contato_envios', `select=contato_id&status=eq.enviado&disparo_id=in.(${ds.join(',')})&enviado_em=gte.${encodeURIComponent(hoje)}&limit=${teto + 1}`)).length;
  return Math.max(0, teto - feitos);
}

// Quantos convites frios ainda podem sair hoje (horário de Brasília)
async function cotaConvites(cfg) {
  const via = rota('convites'), cd = String(cfg.email_cota_dia || '');
  if ((cd === ymd(agora()) && via !== 'gmail') || cd === `${ymd(agora())}:${via}`) return 0; // o provedor dos convites já avisou que a cota do dia acabou
  let teto = Math.max(10, Number(cfg.email_convite_dia || 500));
  // limite diário do plano do Resend (grátis: 100/dia), guardando uma parte para os e-mails das aulas de quem se cadastrou
  const resendDia = Number(cfg.email_resend_dia ?? 100);
  if (via === 'gmail') teto = Math.min(teto, Math.max(1, Number(cfg.email_gmail_dia || 300))); // conta Gmail: ~500/dia no máximo
  if (resendDia > 0 && rota('convites') === 'resend') {
    // Convites no Resend: se as aulas também saem por ele (sem SES), guarda 2 e-mails por aluno da turma atual
    const turmaAtual = segundaDa(agora());
    const alunos = (await db.select('sdb_leads', `select=id&turma_inicio=eq.${turmaAtual}&email_optout=is.false&limit=3000`).catch(() => [])).length;
    const reserva = Math.max(Number(cfg.email_reserva_aulas ?? 30), rota('aulas') === 'resend' ? alunos * 2 : 0);
    teto = Math.min(teto, Math.max(0, resendDia - reserva));
  }
  let limite = teto;
  if (!teto) return 0;
  if (cfg.email_aquecimento !== '0' && via === 'gmail') {
    // Gmail novo nos convites: aquece a conta do zero (50, 100, 200, 300...), contando do primeiro dia em que ele entrou
    let desde = cfg.email_gmail_desde;
    if (!desde) { desde = ymd(agora()); await db.upsert('sdb_config', { chave: 'email_gmail_desde', valor: desde }, 'chave').catch(() => {}); config.limpar?.(); }
    const dias = Math.max(0, Math.floor((Date.parse(`${ymd(agora())}T12:00:00-03:00`) - Date.parse(`${desde}T12:00:00-03:00`)) / DIA));
    limite = Math.min(teto, Math.round(Number(cfg.email_aquecimento_inicio || 50) * Math.pow(2, dias)));
  } else if (cfg.email_aquecimento !== '0') {
    const primeiro = (await db.select('sdb_contato_envios', 'select=enviado_em&status=eq.enviado&order=enviado_em.asc&limit=1'))[0];
    const dias = primeiro ? Math.floor((agora() - Date.parse(primeiro.enviado_em)) / DIA) : 0;
    limite = Math.min(teto, Math.round(Number(cfg.email_aquecimento_inicio || 50) * Math.pow(2, dias)));
  }
  const hoje = new Date(Date.parse(`${ymd(agora())}T00:00:00-03:00`)).toISOString();
  const feitos = (await db.select('sdb_contato_envios', `select=contato_id&status=eq.enviado&enviado_em=gte.${encodeURIComponent(hoje)}&limit=${limite + 1}`)).length;
  return Math.max(0, limite - feitos);
}

async function processar(limiteMs = 40000) {
  // Automático: garante o calendário da turma atual e da próxima (véspera de domingo)
  const cfg0 = await config();
  if (cfg0.disparos_auto !== '0') {
    const atual = segundaDa(agora());
    for (const t of [atual, ymd(Date.parse(`${atual}T12:00:00-03:00`) + 7 * DIA)]) await garantirCalendario(t, cfg0).catch(e => console.error('calendario', e.message));
  }
  if (cfg0.grupos_auto !== '0') await G.garantirCalendario(segundaDa(agora())).catch(e => console.error('grupos', e.message));
  await require('./_lib/boasvindas').pendentes().catch(e => console.error('boas-vindas', e.message));
  await require('./_lib/prospeccao').passo().catch(e => console.error('prospeccao', e.message));
  if (cfg0.conv_auto_ativo === '1') await require('./_lib/convites-auto').rodar(cfg0, await cotaConvites(cfg0)).catch(e => console.error('convites auto', e.message));
  // Uma vez: desliga as notificações pagas do Asaas nos clientes que já existiam (continua de onde parou a cada 5 min)
  if (cfg0.asaas_silenciado !== '1' && process.env.ASAAS_API_KEY) {
    const r = await require('./_lib/asaas').silenciarTodos({ offset: Number(cfg0.asaas_silenciado_offset || 0), limiteMs: 15000 })
      .catch(e => { console.error('asaas silenciar', e.message); return null; });
    if (r) await G.cfgSet(r.fim ? 'asaas_silenciado' : 'asaas_silenciado_offset', r.fim ? '1' : String(r.offset));
  }
  await require('./_lib/cert-conferir').expirarVencidos().catch(e => console.error('cert expirar', e.message));
  await require('./_lib/cert-conferir').conferirPendentes().catch(e => console.error('cert', e.message));
  const saudeUlt = (() => { try { return JSON.parse(cfg0.saude_ultimo || '{}'); } catch { return {}; } })();
  if (agora() - (Date.parse(saudeUlt.em || '') || 0) >= 3 * DIA) {
    await require('./_lib/saude').rodarSaude({ modo: 'essencial', salvar: true, origem: 'auto_3d' }).catch(e => console.error('saude', e.message));
  }
  const t0 = Date.now();
  const resumo = [];
  const agoraIso = new Date(agora()).toISOString();
  await G.cfgSet('disparos_ultimo', agoraIso); // o painel mostra quando a fila rodou pela última vez
  const fila = (await db.select('sdb_disparos', `select=*&status=in.(agendado,enviando)&agendar_em=lte.${encodeURIComponent(agoraIso)}&order=agendar_em.asc&limit=20`))
    .sort((a, b) => (a.publico === 'contatos') - (b.publico === 'contatos')); // alunos antes dos convites para listas
  if (!fila.length) return resumo;
  let base = null, baseC = null;

  for (const d of fila) {
    if (Date.now() - t0 > limiteMs) break;
    const ehC = d.publico === 'contatos';
    const T_ENV = ehC ? 'sdb_contato_envios' : 'sdb_disparo_envios', COL = ehC ? 'contato_id' : 'lead_id';
    // PostgREST devolve no máximo 1000 linhas por chamada: pagina para não reenviar a ninguém
    const feitos = new Set();
    for (let off = 0; ; off += 1000) {
      const rows = await db.select(T_ENV, `select=${COL}&disparo_id=eq.${d.id}&order=${COL}.asc&limit=1000&offset=${off}`);
      rows.forEach(e => feitos.add(e[COL]));
      if (rows.length < 1000) break;
    }
    let publico;
    if (ehC) { baseC = baseC || await C.carregar(db); publico = C.aptos(C.filtrar(baseC, d.filtro || {}), d.canal); }
    else { base = base || await carregar(db, cfg0); publico = aptos(filtrar(base, d.filtro || {}), d.canal); }
    const pendentes = publico.filter(l => !feitos.has(l.id));
    let enviados = d.enviados || 0, falhas = d.falhas || 0, erro = null, cotaCheia = false;
    const patch0 = { status: 'enviando', atualizado_em: new Date().toISOString() };
    if (d.status === 'agendado') patch0.total = publico.length;
    await db.update('sdb_disparos', `id=eq.${d.id}`, patch0);
    const vars = (x, ch) => ehC ? varsContato(x, d, ch) : varsDe(x, cfg0);
    const linha = (id, ok, er, rid) => ({ disparo_id: d.id, [COL]: id, status: ok ? 'enviado' : 'falha', erro: ok ? null : String(er).slice(0, 200), ...(rid ? { resend_id: rid } : {}) });

    // Convites para listas frias: aquecimento do domínio (começa pequeno e dobra a cada dia, até o teto diário)
    // (espalha ao longo do dia: no máximo 30 convites a cada 5 minutos)
    const limEmail = d.canal === 'email' && ehC ? Math.min(30, await cotaConvites(cfg0)) : pendentes.length;
    if (d.canal === 'email') {
      const filaE = pendentes.slice(0, limEmail);
      for (let i = 0; i < filaE.length && Date.now() - t0 < limiteMs; i += 100) {
        const lote = filaE.slice(i, i + 100);
        const r = await enviarLote(lote.map(l => ({
          ref: l.id, para: l.email, assunto: preencher(d.assunto, vars(l, 'e')), texto: preencher(d.texto, vars(l, 'e')),
          descadastro: ehC ? `${SITE_URL()}/api/disparos?acao=descadastro&c=${l.token}` : linkSair(l),
          pixel: ehC ? `${SITE_URL()}/api/t?o=${l.token}&s=${Math.floor(Date.now() / 1000)}` : null, // s = hora do envio (filtra a abertura automática do Gmail)
          from: ehC && process.env.EMAIL_FROM_CONVITE ? process.env.EMAIL_FROM_CONVITE : undefined, // convites de lista saem pelo domínio próprio (protege o semanadobarbeiro.com.br)
        })), ehC ? 'convites' : 'aulas');
        // cota do dia do Resend acabou: ninguém é marcado como falha e o disparo continua amanhã sozinho
        if (r.parar && (r.cota || /quota|daily|limit/i.test(r.falhas[0]?.erro || ''))) {
          // o que já saiu antes da cota acabar fica registrado (não repete amanhã)
          if (r.ok.length) { await db.insert(T_ENV, r.ok.map(id => linha(id, true, null, r.ids?.[id]))); enviados += r.ok.length; await db.update('sdb_disparos', `id=eq.${d.id}`, { enviados, atualizado_em: new Date().toISOString() }); }
          await db.upsert('sdb_config', { chave: 'email_cota_dia', valor: r.via === 'gmail' ? `${ymd(agora())}:gmail` : ymd(agora()) }, 'chave'); config.limpar?.();
          cotaCheia = true; break;
        }
        const linhas = [...r.ok.map(id => linha(id, true, null, r.ids?.[id])), ...r.falhas.map(f => linha(f.ref, false, f.erro))];
        if (linhas.length) await db.insert(T_ENV, linhas);
        enviados += r.ok.length; falhas += r.falhas.length;
        if (r.parar) { if (r.tentarDepois) break; erro = r.falhas[0]?.erro || 'Resend recusou'; break; }
        await db.update('sdb_disparos', `id=eq.${d.id}`, { enviados, falhas, atualizado_em: new Date().toISOString() });
        if (!r.simulado && r.via !== 'gmail') await espera(600); // limite padrão do Resend: 2 chamadas por segundo
      }
    } else {
      if (!d.flow_ns) erro = 'Falta o ID do fluxo do ManyChat (flow_ns)';
      const filaW = ehC ? pendentes.slice(0, await cotaWaContatos(cfg0)) : pendentes; // listas importadas: teto diário
      for (let i = 0; !erro && i < filaW.length && Date.now() - t0 < limiteMs; i += 5) {
        const lote = filaW.slice(i, i + 5);
        const res = await Promise.all(lote.map(async (l) => {
          try {
            let mcId = l.manychat_id;
            if (ehC) {
              // contato da lista: cria no ManyChat e grava o link do convite no campo convite_link (usado no botão do template)
              mcId = await garantirContato(l, { convite_link: vars(l, 'w').link });
              if (mcId !== l.manychat_id) { l.manychat_id = mcId; await db.update('sdb_contatos', `id=eq.${l.id}`, { manychat_id: mcId }); }
            }
            await enviarFluxo(mcId, d.flow_ns); return null;
          } catch (e) { return e.message || 'erro'; }
        }));
        await db.insert(T_ENV, lote.map((l, k) => linha(l.id, !res[k], res[k])));
        enviados += res.filter(x => !x).length; falhas += res.filter(Boolean).length;
        if (res.every(x => x && /MANYCHAT_API_KEY|token|unauthor/i.test(x))) { erro = res[0]; break; }
        if (i % 50 === 0) await db.update('sdb_disparos', `id=eq.${d.id}`, { enviados, falhas, atualizado_em: new Date().toISOString() });
      }
    }
    const restam = pendentes.length - (enviados - (d.enviados || 0)) - (falhas - (d.falhas || 0));
    const status = erro ? 'erro' : restam <= 0 ? 'concluido' : 'enviando';
    await db.update('sdb_disparos', `id=eq.${d.id}`, { enviados, falhas, status, erro, atualizado_em: new Date().toISOString() });
    resumo.push({ id: d.id, status, enviados, falhas, restam: Math.max(restam, 0) });
  }
  return resumo;
}

function paginaSaida(ok, confirmar) {
  const titulo = confirmar ? 'Sair da lista?' : ok ? 'Pronto' : 'Link inválido';
  const texto = confirmar ? 'Confirme abaixo para não receber mais e-mails da Semana do Barbeiro. Suas aulas continuam liberadas no app.'
    : ok ? 'Você não vai mais receber e-mails da Semana do Barbeiro. Suas aulas continuam liberadas no app.' : 'Não encontramos este cadastro.';
  // O botão faz POST no mesmo endereço: robôs de antivírus que abrem links do e-mail (GET) não descadastram ninguém
  const botao = confirmar ? '<form method="post" style="margin:18px 0 0"><button type="submit" style="font:700 16px Arial,sans-serif;background:#15120e;color:#fffdf8;border:0;border-radius:10px;padding:14px 22px;cursor:pointer">Não quero mais receber e-mails</button></form>' : '';
  return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Semana do Barbeiro</title>
<body style="margin:0;background:#ede7dc;font:16px/1.6 Arial,sans-serif;color:#15120e;display:grid;place-items:center;min-height:100vh;padding:24px;box-sizing:border-box">
<div style="max-width:420px;background:#fffdf8;border:1px solid #d9cfbe;border-radius:12px;padding:28px;text-align:center">
<h1 style="font:400 28px Impact,'Arial Narrow',sans-serif;text-transform:uppercase;margin:0 0 8px">${titulo}</h1>
<p style="margin:0">${texto}</p>${botao}</div></body></html>`;
}

module.exports = handler(['GET', 'POST'], async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const acao = u.searchParams.get('acao') || 'lista';

  // Descadastro de e-mail (público, pelo token do aluno)
  if (acao === 'descadastro') {
    const t = u.searchParams.get('t') || '', ct = u.searchParams.get('c') || '';
    let ok = false;
    if (req.method === 'GET') {
      // Só mostra a confirmação (POST de um clique do Gmail/Outlook e o botão da página é que descadastram)
      const valido = /^[a-f0-9]{16,40}$/.test(ct) || TOKEN.test(t);
      res.statusCode = valido ? 200 : 404; res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
      return res.end(paginaSaida(false, valido));
    }
    if (/^[a-f0-9]{16,40}$/.test(ct)) {
      const c = await db.one('sdb_contatos', `select=id&token=eq.${ct}`);
      if (c) { await db.update('sdb_contatos', `id=eq.${c.id}`, { email_optout: true }); ok = true; }
    } else if (TOKEN.test(t)) {
      const lead = await db.one('sdb_leads', `select=id&token=eq.${t}`);
      if (lead) { await db.update('sdb_leads', `id=eq.${lead.id}`, { email_optout: true }); await logEvento('email_descadastro', { lead_id: lead.id }); ok = true; }
    }
    res.statusCode = ok ? 200 : 404;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.end(paginaSaida(ok));
  }

  // Batida do agendador (pg_cron do Supabase), sem senha: só processa o que já está programado e vencido,
  // e no máximo uma vez a cada 4 minutos, então chamar de fora não adianta nem envia nada antes da hora.
  if (acao === 'tick') {
    const c0 = await config();
    if (agora() - (Date.parse(c0.disparos_ultimo || '') || 0) < 4 * 60e3) return send(res, 200, { ok: true, pulado: true });
    return send(res, 200, { ok: true, processados: (await processar()).length });
  }

  if (acao === 'processar') {
    if (!cronOk(req)) return send(res, 401, { erro: 'Não autorizado' });
    return send(res, 200, { ok: true, processados: await processar() });
  }

  // Teste automático (a cada 3 dias via Vercel Cron) de Supabase e Asaas — retorna 500 se algum falhar para gerar alerta na Vercel
  if (acao === 'saude') {
    if (!cronOk(req)) return send(res, 401, { erro: 'Não autorizado' });
    const modo = u.searchParams.get('modo') === 'completo' ? 'completo' : 'essencial';
    const r = await require('./_lib/saude').rodarSaude({ modo, salvar: true, origem: 'cron_3d' });
    return send(res, r.supabase_ok && r.asaas_ok ? 200 : 500, r);
  }

  // Extensão do WhatsApp Web (grupos, comunidades e canal): chave própria, não usa a senha do painel
  if (G.EXT.has(acao)) {
    // Reserva: se o agendador (pg_cron) falhar, a extensão, que consulta a fila a cada minuto, processa os disparos atrasados
    if (acao === 'wa_fila' && G.extOk(req)) {
      const c0 = await config();
      if (agora() - (Date.parse(c0.disparos_ultimo || '') || 0) > 6 * 60e3) await processar(20000).catch(e => console.error('processar reserva', e.message));
    }
    return G.extensao(acao, req, res, req.method === 'POST' ? await readJson(req) : {});
  }

  if (!adminOk(req)) return send(res, 401, { erro: 'Senha inválida' });
  const b = req.method === 'POST' ? await readJson(req) : {};
  if (G.PAINEL.has(acao)) return G.painel(acao, req, res, b);
  const cfg = await config();

  if (acao === 'lista') {
    const disparos = await db.select('sdb_disparos', 'select=*&order=agendar_em.desc&limit=200');
    return send(res, 200, {
      disparos: disparos.map(d => ({ ...d, publico: descrever(d.filtro || {}) })),
      copies: ajustar(COPIES, cfg).map(c => ({ ...c, flow_ns: c.flow_cfg ? cfg[c.flow_cfg] || '' : undefined, sugerido_em: c.quando ? dataDe(turmaAlvo(), c.quando) : null })),
      situacoes: SITUACOES, perfis: PERFIS, perguntas: PERGUNTAS.map(q => ({ k: q.k, p: q.p, o: q.o })),
      custo_wa: Number(cfg.whatsapp_custo_usd || 0.0718),
      email_ok: !!process.env.RESEND_API_KEY, whatsapp_ok: !!process.env.MANYCHAT_API_KEY, simulado: process.env.SDB_LOCAL === '1',
      agora: new Date(agora()).toISOString(), ultimo_processamento: cfg.disparos_ultimo || null, turma_alvo: turmaAlvo(), turmas: turmasRecentes(), auto: cfg.disparos_auto !== '0',
    });
  }

  // ---------- Configurações (sdb_config editável pelo painel; chaves de API ficam na Vercel) ----------
  if (acao === 'config') {
    // Situação das chaves de API (só "tem / não tem": o valor nunca sai do servidor)
    const E = process.env, tem = (k) => !!(E[k] && String(E[k]).trim());
    const chaves = [
      { nome: 'ASAAS_API_KEY', rotulo: 'Asaas (certificado e Barbeearia)', ok: tem('ASAAS_API_KEY'), obs: tem('ASAAS_API_KEY') ? (E.ASAAS_ENV === 'producao' ? 'produção' : 'modo teste (sandbox): falta ASAAS_ENV=producao') : 'sem ela o certificado não gera cobrança' },
      { nome: 'ASAAS_WEBHOOK_TOKEN', rotulo: 'Asaas: token do webhook', ok: tem('ASAAS_WEBHOOK_TOKEN'), obs: 'confirma o pagamento sozinho' },
      { nome: 'HOTMART_HOTTOK', rotulo: 'Hotmart (venda do curso)', ok: tem('HOTMART_HOTTOK'), obs: 'libera o aluno quando a Hotmart avisa a compra' },
      { nome: 'RESEND_API_KEY', rotulo: 'Resend (e-mails)', ok: tem('RESEND_API_KEY'), obs: 'envio dos e-mails das aulas' },
      { nome: 'MANYCHAT_API_KEY', rotulo: 'ManyChat (WhatsApp 1 a 1)', ok: tem('MANYCHAT_API_KEY'), obs: 'opcional enquanto não houver canal de WhatsApp no ManyChat' },
      { nome: 'APIFY_TOKEN', rotulo: 'Apify (busca de barbearias)', ok: tem('APIFY_TOKEN'), obs: 'Apify → Settings → API & Integrations → Personal API token' },
      { nome: 'GMAIL_USER', rotulo: 'Gmail dos convites (endereço)', ok: tem('GMAIL_USER'), obs: 'com a senha de app abaixo, os convites de captação saem por este Gmail' },
      { nome: 'GMAIL_APP_PASSWORD', rotulo: 'Gmail: senha de app', ok: tem('GMAIL_APP_PASSWORD'), obs: 'Conta Google → Segurança → Verificação em 2 etapas → Senhas de app' },
      { nome: 'EMAIL_FROM_CONVITE', rotulo: 'Remetente dos convites frios', ok: tem('EMAIL_FROM_CONVITE'), obs: 'opcional: um domínio só de convites protege o domínio das aulas' },
      { nome: 'SUPABASE_SERVICE_ROLE_KEY', rotulo: 'Supabase (banco)', ok: tem('SUPABASE_SERVICE_ROLE_KEY'), obs: 'banco de dados' },
    ];
    const webhooks = { resend: require('./_lib/wh-resend').url(SITE_URL()) }; // só quem passou pela senha do painel vê
    const saude_ultimo = (() => { try { return cfg.saude_ultimo ? JSON.parse(cfg.saude_ultimo) : null; } catch { return null; } })();
    return send(res, 200, { chaves, webhooks, saude_ultimo, grupos: CAMPOS_CFG.map(g => ({ titulo: g.titulo, campos: g.campos.map(c => ({ ...c, valor: cfg[c.chave] ?? '' })) })) });
  }
  if (acao === 'testar_chaves') {
    return send(res, 200, await require('./_lib/saude').rodarSaude({ modo: 'completo', salvar: true, origem: 'painel' }));
  }
  if (acao === 'prosp_status') return send(res, 200, await require('./_lib/prospeccao').resumo());
  if (acao === 'prosp_rodar') {
    const P = require('./_lib/prospeccao');
    const r = await P.passo({ forcar: true });
    return send(res, 200, { ok: true, r, ...(await P.resumo()) });
  }
  if (acao === 'config_salvar') {
    const campo = CAMPOS_CFG.flatMap(g => g.campos).find(c => c.chave === b.chave);
    if (!campo) throw fail(400, 'Configuração desconhecida');
    let v = String(b.valor ?? '').trim().slice(0, 500);
    const erro = (m) => { throw fail(400, `${campo.rotulo}: ${m}`); };
    if (campo.tipo === 'fone') { v = normalizaWhats(v) || erro('use DDD + número, ex.: (47) 99999-9999'); }
    else if (campo.tipo === 'url') {
      if (v && !/^https:\/\/[^\s]+$/i.test(v)) erro('o link precisa começar com https://');
      if (v && (campo.chave === 'vsl_obrigado_url' || campo.chave === 'video_boas_vindas_url' || campo.chave === 'aula_video_url') && !youtubeId(v)) erro('cole um link válido do YouTube (ex.: https://youtu.be/...)');
      if (!v && !campo.opcional) erro('não pode ficar vazio');
    }
    else if ((campo.tipo === 'num' || campo.tipo === 'int') && !v && campo.opcional) { /* opcional vazio: desliga */ }
    else if (campo.tipo === 'num') { v = v.replace(',', '.'); if (!/^\d+(\.\d{1,2})?$/.test(v)) erro('use só número, ex.: 147 ou 19.70'); }
    else if (campo.tipo === 'int') { if (!/^\d{1,4}$/.test(v)) erro('use um número inteiro'); }
    else if (campo.tipo === 'hora') { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) erro('use HH:MM, ex.: 08:00'); }
    else if (campo.tipo === 'dias') { if (!/^[1-7](,[1-7])*$/.test(v)) erro('use os dias separados por vírgula, ex.: 1,5 (1 = segunda)'); }
    else if (campo.tipo === 'bool') { v = v === '1' || v === 'true' ? '1' : '0'; }
    else if (campo.tipo === 'sel') { if (!campo.opcoes.some(o => o[0] === v)) erro('opção inválida'); }
    else if (!v && !campo.opcional) erro('não pode ficar vazio');
    await G.cfgSet(campo.chave, v);
    if (campo.chave === 'whatsapp_suporte' && v) {
      const roletaWa = require('./_lib/roleta-wa');
      const pool = roletaWa.normalizarPool(cfg);
      const dig = roletaWa.digitos(v);
      if (dig) {
        const idx = pool.findIndex(x => x.numero && roletaWa.variantes(x.numero).some(vn => roletaWa.variantes(dig).includes(vn)));
        pool.forEach(x => { x.principal = false; });
        if (idx >= 0) { pool[idx].ativo = true; pool[idx].bloqueado = false; pool[idx].principal = true; }
        else { pool[0].numero = dig; pool[0].ativo = true; pool[0].bloqueado = false; pool[0].principal = true; }
        await G.cfgSet('wa_numeros_roleta', JSON.stringify(pool));
      }
    }
    await logEvento('config_alterada', { payload: { chave: campo.chave } });
    return send(res, 200, { ok: true, valor: v });
  }

  // ---------- Mensagens (biblioteca editável) ----------
  if (acao === 'copies') {
    const quandoTxt = (q) => q ? `${['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'][q.dia + 1] || `dia ${q.dia}`} ${q.hora.replace(':00', 'h').replace(':', 'h')}` : null;
    const orig = Object.fromEntries([...COPIES, ...COPIES_GRUPO].map(c => [c.id, c]));
    const email = ajustar(COPIES, cfg).filter(c => c.canal === 'email').map(c => ({ id: c.id, titulo: c.titulo, assunto: c.assunto, texto: c.texto, dica: c.dica || null, quando: quandoTxt(c.quando), automatico: !!(c.quando || c.automatico), publico: c.publico || 'leads', filtro: descrever(c.filtro || {}), ajustada: !!c.ajustada, original: { assunto: orig[c.id].assunto, texto: orig[c.id].texto } }));
    const wa = ajustar(COPIES, cfg).filter(c => c.canal === 'whatsapp').map(c => ({ id: c.id, titulo: c.titulo, resumo: c.resumo, quando: quandoTxt(c.quando), flow_cfg: c.flow_cfg, flow_ns: c.flow_cfg ? cfg[c.flow_cfg] || '' : '', publico: c.publico || 'leads', filtro: descrever(c.filtro || {}) }));
    const grupos = ajustar(COPIES_GRUPO, cfg).map(c => ({ id: c.id, titulo: c.titulo, texto: c.texto, dica: c.dica || null, quando: c.auto ? c.auto.map(quandoTxt).join(', ') : c.dm ? 'no privado, quando alguém entra num grupo da Semana' : null, automatico: !!c.auto || !!c.dm, ajustada: !!c.ajustada, original: { texto: orig[c.id].texto } }));
    return send(res, 200, { email, whatsapp: wa, grupos });
  }
  if (acao === 'copy_salvar') {
    const id = String(b.id || '');
    const c = [...COPIES, ...COPIES_GRUPO].find(x => x.id === id);
    if (!c) throw fail(400, 'Mensagem não encontrada');
    if (c.canal === 'whatsapp') {
      const flow = String(b.flow_ns || '').trim().slice(0, 120);
      if (flow && !/^[\w:.-]+$/.test(flow)) throw fail(400, 'ID do fluxo inválido');
      await G.cfgSet(c.flow_cfg, flow);
      return send(res, 200, { ok: true });
    }
    const texto = String(b.texto || '').trim().slice(0, 20000), assunto = String(b.assunto || '').trim().slice(0, 200);
    if (texto.length < 2 && !(c.dm && texto === '-')) throw fail(400, 'O texto não pode ficar vazio');
    if (c.assunto != null && !assunto) throw fail(400, 'O assunto não pode ficar vazio');
    await G.cfgSet(`copy_${id}`, JSON.stringify(c.assunto != null ? { assunto, texto } : { texto }));
    return send(res, 200, { ok: true });
  }
  if (acao === 'copy_restaurar') {
    const id = String(b.id || '');
    if (![...COPIES, ...COPIES_GRUPO].some(x => x.id === id)) throw fail(400, 'Mensagem não encontrada');
    await G.cfgSet(`copy_${id}`, '');
    return send(res, 200, { ok: true });
  }

  if (acao === 'contar') {
    const canal = b.canal === 'whatsapp' ? 'whatsapp' : 'email';
    if (b.publico === 'contatos') {
      const f = limpaFiltroC(b.filtro);
      // Régua do bloco: uma consulta só no banco (antes carregava os 33 mil contatos a cada contagem)
      if (db.rpc) {
        const r = await db.rpc('sdb_regua_contatos', { p_lista: f.lista || '', p_bloco: f.bloco || '', p_regiao: f.regiao || '', p_eng: f.eng || '', p_canal: canal }).catch(e => { console.error('regua', e.message); return null; });
        if (r) return send(res, 200, { ...r, regua: true, em: new Date(agora()).toISOString() });
      }
      const base = await C.carregar(db), todosC = C.filtrar(base, { ...f, eng: '' }), cs = C.filtrar(base, f);
      const conta = (fn) => todosC.filter(fn).length;
      return send(res, 200, { publico: cs.length, aptos: C.aptos(cs, canal).length, total: todosC.length, enviados: conta(c => c.convites > 0), entregues: null, devolvidos: 0,
        abertos: conta(c => c.aberto_em || c.clicado_em), clicaram: conta(c => c.clicado_em), cadastraram: conta(c => c.lead_id), sairam: conta(c => c.email_optout), regua: true, em: new Date(agora()).toISOString() });
    }
    const lista = filtrar(await carregar(db, cfg), limpaFiltro(b.filtro));
    return send(res, 200, { publico: lista.length, aptos: aptos(lista, canal).length });
  }

  if (acao === 'criar') {
    const canal = b.canal === 'whatsapp' ? 'whatsapp' : b.canal === 'email' ? 'email' : null;
    if (!canal) throw fail(400, 'Escolha o canal');
    const assunto = String(b.assunto || '').trim().slice(0, 200), texto = String(b.texto || '').trim().slice(0, 20000), flow_ns = String(b.flow_ns || '').trim().slice(0, 120);
    if (canal === 'email' && (!assunto || !texto)) throw fail(400, 'Preencha o assunto e o texto do e-mail');
    if (canal === 'whatsapp' && !/^[\w:.-]+$/.test(flow_ns)) throw fail(400, 'Informe o ID do fluxo do ManyChat (flow_ns)');
    const quando = b.agendar_em ? new Date(b.agendar_em) : new Date(agora());
    if (isNaN(quando)) throw fail(400, 'Data inválida');
    const ehC = b.publico === 'contatos';
    const d = await db.insert('sdb_disparos', {
      canal, titulo: String(b.titulo || (canal === 'email' ? assunto : 'WhatsApp')).slice(0, 120), copy_id: b.copy_id || null,
      publico: ehC ? 'contatos' : 'leads', link_tipo: ehC ? (b.link_tipo === 'barbeearia' ? 'barbeearia' : 'semana') : null,
      filtro: ehC ? limpaFiltroC(b.filtro) : limpaFiltro(b.filtro), assunto: canal === 'email' ? assunto : null, texto: canal === 'email' ? texto : null, flow_ns: canal === 'whatsapp' ? flow_ns : null,
      agendar_em: quando.toISOString(), status: 'agendado', total: 0, enviados: 0, falhas: 0,
    });
    return send(res, 200, { ok: true, disparo: d });
  }

  // ---------- Gestão de leads (listas importadas) ----------
  if (acao === 'contatos_resumo') {
    const cs = await C.carregar(db);
    const listas = {}, blocos = {};
    cs.forEach(c => {
      const l = listas[c.lista] = listas[c.lista] || { lista: c.lista, total: 0, email: 0, whatsapp: 0, regioes: {} };
      l.total++; if (c.email && !c.email_optout) l.email++; if (c.whatsapp && !c.wa_optout) l.whatsapp++;
      l.regioes[c.regiao || 'Sem região'] = (l.regioes[c.regiao || 'Sem região'] || 0) + 1;
      if (c.bloco) {
        const k = `${c.lista}|${c.bloco}`;
        const bl = blocos[k] = blocos[k] || { lista: c.lista, bloco: c.bloco, total: 0, convidados: 0, abriram: 0, clicaram: 0, cadastraram: 0, sairam: 0 };
        bl.total++; if (c.convites) bl.convidados++; if (c.aberto_em || c.clicado_em) bl.abriram++; if (c.clicado_em) bl.clicaram++; if (c.lead_id) bl.cadastraram++; if (c.email_optout) bl.sairam++;
      }
    });
    const ufs = [...new Set(cs.map(c => c.uf).filter(Boolean))].sort();
    return send(res, 200, { listas: Object.values(listas), blocos: Object.values(blocos).sort((a, b) => a.bloco.localeCompare(b.bloco)), ufs, engajamento: C.ENGAJAMENTO, regioes: REGIOES_OK });
  }

  if (acao === 'contatos_contar') {
    const cs = C.filtrar(await C.carregar(db), limpaFiltroC(b.filtro));
    const porRegiao = cs.reduce((m, c) => { m[c.regiao || 'Sem região'] = (m[c.regiao || 'Sem região'] || 0) + 1; return m; }, {});
    return send(res, 200, { total: cs.length, email: C.aptos(cs, 'email').length, whatsapp: C.aptos(cs, 'whatsapp').length, por_regiao: porRegiao, amostra: cs.slice(0, 8).map(c => ({ nome: c.nome, cidade: c.cidade, uf: c.uf, bloco: c.bloco })) });
  }

  if (acao === 'contatos_bloco') {
    const f = limpaFiltroC({ ...b.filtro, bloco: '-' });
    if (!f.lista) throw fail(400, 'Escolha a lista');
    const tamanho = Math.min(Math.max(Number(b.tamanho) || 3000, 1), 20000);
    const nome = String(b.nome || '').trim().slice(0, 80);
    if (!nome) throw fail(400, 'Dê um nome ao bloco');
    const cs = C.filtrar(await C.carregar(db, f.lista), f).slice(0, tamanho);
    for (let i = 0; i < cs.length; i += 200) {
      const ids = cs.slice(i, i + 200).map(c => c.id);
      await db.update('sdb_contatos', `id=in.(${ids.join(',')})`, { bloco: nome });
    }
    return send(res, 200, { ok: true, bloco: nome, total: cs.length });
  }

  if (acao === 'contatos_soltar_bloco') {
    const lista = String(b.lista || '').slice(0, 60), bloco = String(b.bloco || '').slice(0, 80);
    if (!lista || !bloco) throw fail(400, 'Bloco inválido');
    await db.update('sdb_contatos', `lista=eq.${encodeURIComponent(lista)}&bloco=eq.${encodeURIComponent(bloco)}`, { bloco: null });
    return send(res, 200, { ok: true });
  }

  if (acao === 'contatos_importar') {
    const lista = String(b.lista || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 60);
    if (!lista) throw fail(400, 'Dê um nome à lista (ex.: semana_2020, alunos_barberschool)');
    const linhas = Array.isArray(b.linhas) ? b.linhas.slice(0, 1000) : [];
    const novos = [], vistos = new Set();
    let invalidos = 0, repetidos = 0;
    for (const x of linhas) {
      const c = C.normalizar(x || {}, lista);
      if (!c) { invalidos++; continue; }
      const k1 = c.whatsapp && `w${c.whatsapp}`, k2 = c.email && `e${c.email}`;
      if ((k1 && vistos.has(k1)) || (k2 && vistos.has(k2))) { repetidos++; continue; }
      if (k1) vistos.add(k1); if (k2) vistos.add(k2);
      novos.push(c);
    }
    // já existe nesta lista (mesmo WhatsApp ou e-mail)?
    const q = (vals) => `in.(${vals.map(v => `"${v}"`).join(',')})`;
    const ja = new Set();
    for (let i = 0; i < novos.length; i += 150) {
      const p = novos.slice(i, i + 150);
      const ws = p.map(c => c.whatsapp).filter(Boolean), es = p.map(c => c.email).filter(Boolean);
      if (ws.length) (await db.select('sdb_contatos', `select=whatsapp&lista=eq.${encodeURIComponent(lista)}&whatsapp=${encodeURIComponent(q(ws))}`)).forEach(r => ja.add(`w${r.whatsapp}`));
      if (es.length) (await db.select('sdb_contatos', `select=email&lista=eq.${encodeURIComponent(lista)}&email=${encodeURIComponent(q(es))}`)).forEach(r => ja.add(`e${r.email}`));
    }
    const inserir = novos.filter(c => !(c.whatsapp && ja.has(`w${c.whatsapp}`)) && !(c.email && ja.has(`e${c.email}`)));
    repetidos += novos.length - inserir.length;
    for (let i = 0; i < inserir.length; i += 500) await db.insert('sdb_contatos', inserir.slice(i, i + 500));
    return send(res, 200, { ok: true, lista, importados: inserir.length, repetidos, invalidos });
  }

  if (acao === 'semana') {
    const turma = /^\d{4}-\d{2}-\d{2}$/.test(b.turma || '') ? b.turma : turmaAlvo();
    return send(res, 200, { ok: true, turma, ...(await garantirCalendario(turma, cfg, 0)) });
  }

  if (acao === 'cancelar') {
    const id = Number(b.id);
    if (!Number.isInteger(id)) throw fail(400, 'Disparo inválido');
    await db.update('sdb_disparos', `id=eq.${id}&status=in.(agendado,enviando,erro)`, { status: 'cancelado', atualizado_em: new Date().toISOString() });
    return send(res, 200, { ok: true });
  }

  if (acao === 'previa') {
    const v = exemploVars(b, cfg);
    return send(res, 200, { assunto: preencher(b.assunto, v), html: layout({ corpo: corpoHtml(preencher(b.texto, v)), descadastro: '#' }) });
  }

  if (acao === 'teste') {
    const para = String(b.para || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(para)) throw fail(400, 'E-mail de teste inválido');
    const v = exemploVars(b, cfg);
    const r = await enviarLote([{ ref: 'teste', para, assunto: '[TESTE] ' + preencher(b.assunto, v), texto: preencher(b.texto, v), descadastro: `${SITE_URL()}/api/disparos?acao=descadastro&t=exemplo` }], 'teste');
    if (r.falhas.length) throw fail(502, r.falhas[0].erro);
    return send(res, 200, { ok: true, simulado: !!r.simulado });
  }

  throw fail(400, 'Ação inválida');
});

module.exports.processar = processar;
