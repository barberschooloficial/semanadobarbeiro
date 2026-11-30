// Perguntas do quiz (mesmas da página /quiz). Usado para validar respostas e montar os gráficos do painel.
// `se`: a pergunta só aparece se ALGUMA condição bater ({ k: pergunta anterior, v: [respostas] }).
// `tipo: 'texto'`: resposta escrita (o: [] e sem gráfico no painel).
const PERGUNTAS = [
  { k: 'experiencia', p: 'Você já cortou cabelo?', o: [
    ['nunca_cortei', 'Nunca peguei numa máquina'], ['corto_amigos', 'Já corto amigos e família'],
    ['trabalho_barbearia', 'Já sou barbeiro'], ['tenho_barbearia', 'Tenho minha barbearia']] },
  { k: 'trabalho', p: 'Como você trabalha hoje?', se: [{ k: 'experiencia', v: ['trabalho_barbearia'] }], o: [
    ['autonomo', 'Autônomo (atendo por conta própria)'], ['barbearia', 'Em uma barbearia']] },
  { k: 'barbearia_nome', p: 'Qual o nome da barbearia?', tipo: 'texto', o: [],
    se: [{ k: 'trabalho', v: ['barbearia'] }, { k: 'experiencia', v: ['tenho_barbearia'] }] },
  { k: 'app_agenda', p: 'Você usa algum app para a agenda da barbearia?', se: [{ k: 'experiencia', v: ['tenho_barbearia'] }], o: [
    ['sim', 'Sim, já uso'], ['nao', 'Não uso'], ['quero_usar', 'Não, mas quero usar'], ['quero_trocar', 'Uso, mas quero trocar']] },
  { k: 'objetivo', p: 'O que você quer com a barbearia?', o: [
    ['nova_profissao', 'Uma nova profissão'], ['renda_extra', 'Uma renda extra'],
    ['melhorar_tecnica', 'Melhorar minha técnica'], ['abrir_barbearia', 'Abrir minha barbearia']] },
  { k: 'material', p: 'Você já tem material de corte?', o: [
    ['nao_tenho', 'Ainda não tenho'], ['tenho_basico', 'Tenho o básico'], ['tenho_completo', 'Tenho tudo']] },
  { k: 'horario', p: 'Quando vai assistir às aulas?', o: [
    ['manha', 'De manhã'], ['noite', 'À noite'], ['qualquer', 'Quando der, durante o dia']] },
  { k: 'compromisso', p: 'Compromisso de assistir às 10 aulas', o: [
    ['sim', 'Sim, vou assistir todas'], ['talvez', 'Vou tentar']] },
];

// A pergunta vale para estas respostas?
const aplica = (q, r = {}) => !q.se || q.se.some(c => c.v.includes(r[c.k]));

// Resposta escrita: limpa espaços e corta em 80 caracteres
const limpaTexto = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);

const PERFIS = { iniciante: 'Iniciante', ja_corta: 'Já corta', profissional: 'Profissional' };

module.exports = { PERGUNTAS, PERFIS, aplica, limpaTexto };
