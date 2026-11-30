// Copies dos grupos de WhatsApp (base: COPIES.md, seção 1) e calendário automático dos grupos da Semana.
// dia = dias depois da segunda-feira da turma (-2 = sábado antes). Só entram no automático os itens com "auto".
// No máximo 3 avisos por dia em cada grupo, para não parecer spam nem cansar a turma.

const APP = 'app.semanadobarbeiro.com.br';
const IG = 'instagram.com/barberschooloficial';

const MODULO = [
  `☀️ *Bom dia, barbeiros!* São 8h e o *Módulo 1* está liberado: *Corte Mid Fade com Pompadour* e *Dicas sobre tesouras*. Assista às 2 aulas e gire a roleta 👉 ${APP}`,
  `☀️ *Bom dia, barbeiros!* *Módulo 2* liberado: *Equipamentos básicos do barbeiro* e *Tudo sobre pentes*. Ao concluir as 2 aulas, a roleta de hoje libera 👉 ${APP}`,
  `☀️ *Bom dia!* *Módulo 3* no ar: a dica para *cortar cabelo com muito redemoinho* e o *Corte Razor Part*. 🎡 Conclua as 2 aulas e gire a roleta 👉 ${APP}`,
  `☀️ *Bom dia!* *Módulo 4*: *Barba passo a passo* e *Flat Top com High Fade*. Assista às aulas e gire a roleta de hoje 😉 👉 ${APP}`,
  `☀️ *Último módulo!* *Módulo 5*: *High Fade em "V" atrás* e *Progressiva masculina na barbearia*, o serviço que aumenta o ticket da cadeira. Conclua as aulas para girar a última roleta da semana 👉 ${APP}`,
];

const LIVE = `🔴 *Estamos ao vivo no Instagram!*
Entra agora e tira suas dúvidas direto com o professor Cris Aita 👉 ${IG}`;

const ULTIMA = `⏳ *Último dia!*
Hoje às *23h59* o curso volta para R$ 297 e as aulas da Semana saem do ar.

Se você quer ser barbeiro profissional com certificado, a hora é agora 👉 ${APP}`;

const COPIES_GRUPO = [
  { id: 'g_antes', titulo: 'Antes de começar (sáb e dom, 19h)', texto: `💈 A *Semana do Barbeiro* começa *segunda-feira às 8h*!

São *10 aulas 100% grátis* com o professor *Cris Aita*, criador da Barber School. Um módulo por dia, de segunda a sexta, direto no celular.

*Fiquem no grupo e aguardem até lá!*

Conhece alguém que quer ser barbeiro? Manda o link para ele se cadastrar 👇🏻
semanadobarbeiro.com.br/zap` },
  { id: 'g_boas_vindas', titulo: 'Boas-vindas + regras (seg, 7h30)', auto: [{ dia: 0, hora: '07:30' }], texto: `💈 Sejam muito bem-vindos à *Semana do Barbeiro*! 💈

Aqui no grupo eu aviso cada módulo assim que for liberado. As aulas ficam no seu app:
👉 ${APP}
(entre com o WhatsApp e o e-mail do cadastro)

🕗 *Todo dia às 8h* sai um módulo novo com *2 aulas completas*.
🎡 Depois de assistir às 2 aulas do dia você gira a *roleta* e pode ganhar prêmios.
📺 *Segunda e sexta, das 19h às 20h*, tem live com o professor Cris Aita no Instagram para tirar dúvidas.

🚨 Este grupo é só para avisos. As dúvidas o professor Cris Aita responde nas lives 👉 ${IG}

As aulas ficam no ar até *domingo às 23h59*. Bora! 🙌🏻` },
  { id: 'g_regras_avisos', titulo: 'Regras: grupo só de avisos', texto: `🚨 *Este grupo é só para avisos das aulas!*

Somos muitos grupos e milhares de inscritos, então não conseguimos responder todo mundo por aqui.

😇 Mas *segunda e sexta, das 19h às 20h*, o professor Cris Aita faz uma *live tira-dúvidas* no Instagram. Já segue para não perder:
👉 ${IG}

As aulas ficam no ar até *domingo às 23h59*.

Bora aproveitar a Semana do Barbeiro! Sucesso para todos! 💈` },
  { id: 'g_regras_aberto', titulo: 'Regras: grupo aberto para conversa', texto: `💬 *Este grupo é para quem está fazendo a Semana do Barbeiro.*

Pode mandar dúvida das aulas, foto do seu corte e trocar ideia com a galera. Só 3 regras:
1️⃣ Respeito sempre.
2️⃣ Nada de propaganda, link de outros cursos ou corrente.
3️⃣ Dúvida de pagamento ou acesso: chama o suporte no privado.

As dúvidas técnicas o professor Cris Aita responde nas *lives de segunda e sexta, às 19h*, no Instagram 👉 ${IG}` },
  ...MODULO.map((texto, i) => ({ id: `g_modulo_${i + 1}`, titulo: `Módulo ${i + 1} liberado (8h)`, auto: [{ dia: i, hora: '08:00' }], texto })),
  { id: 'g_meio_dia', titulo: 'Meio do dia: o professor Cris Aita passando (12h45)', texto: `Opa, galera! *Cris Aita* passando aqui 👋🏻
Já assistiram às aulas de hoje? Me contem qual foi a melhor 👇🏻

Me conta aqui embaixo a sua maior dúvida 👇🏻 Na *sexta às 19h* tem live e eu respondo ao vivo.` },
  { id: 'g_lembrete', titulo: 'Lembrete de quem não assistiu (ter a qui, 18h)', auto: [1, 2, 3].map(dia => ({ dia, hora: '18:00' })), texto: `⏰ Ainda não assistiu ao módulo de hoje?
São 2 aulas curtas, dá para ver agora mesmo pelo celular 👉 ${APP}

Quem chegou agora: todos os módulos anteriores continuam liberados até domingo.` },
  { id: 'g_live', titulo: 'Live no ar (seg e sex, 19h)', auto: [{ dia: 0, hora: '19:00' }, { dia: 4, hora: '19:00' }], texto: LIVE },
  { id: 'g_atrasado', titulo: 'Quem chegou atrasado (14h)', texto: `Chegou agora? Sem problema! 😁
Todos os módulos já liberados estão no seu app. Em menos de 1 hora você assiste tudo 👉 ${APP}` },
  { id: 'g_oferta', titulo: 'Sexta: a oferta abre (12h)', auto: [{ dia: 4, hora: '12:00' }], texto: `🎉 *Acabou a Semana do Barbeiro... e começou a sua chance!*

Quem girou a roleta hoje ganhou o *desconto no curso completo da Barber School*:
de ~R$ 297~ por *R$ 147*, em até 12x no cartão.

✅ Mais de 40h de aulas, do básico ao avançado
✅ Certificado de conclusão
✅ Grupo de alunos com o professor Cris Aita
✅ 7 dias de garantia

O desconto aparece no seu app, logo abaixo da roleta 👉 ${APP}
*Vale só até domingo às 23h59.*` },
  { id: 'g_sabado', titulo: 'Sábado: dúvida mais comum (10h)', auto: [{ dia: 5, hora: '10:00' }], texto: `Bom dia, barbeiros! 💈

Muita gente me perguntou ontem: "Cris Aita, o curso serve para quem nunca pegou numa máquina?"
Serve sim! Foi feito para você aprender do zero. E se você já é barbeiro, vai aprender técnicas novas para cobrar mais pelo seu corte.

O desconto de R$ 147 vai até amanhã às 23h59 👉 ${APP}` },
  { id: 'g_ultima', titulo: 'Domingo: última chamada (18h e 22h)', auto: [{ dia: 6, hora: '18:00' }, { dia: 6, hora: '22:00' }], texto: ULTIMA },
  { id: 'g_encerramento', titulo: 'Encerramento (segunda seguinte)', texto: `Obrigado por fazer parte da *Semana do Barbeiro*! 🙏🏻💈
Para quem entrou na Barber School: bem-vindo à família! O acesso chegou no seu e-mail.
Para todos: continuem acompanhando o professor Cris Aita no Instagram 👉 ${IG}` },

  // ---------- Boas-vindas no privado (Bia do suporte), quando alguém entra num grupo da Semana ----------
  // Montadas na hora do envio: a principal recebe as linhas abaixo conforme o cadastro e o certificado.
  { id: 'g_dm_bv', dm: true, titulo: 'Privado: boas-vindas da Bia (1º contato sem link — anti-bloqueio)',
    dica: 'Variáveis: {{nome}}, {{linha_perfil}}, {{linha_modulo}}. Sem links no 1º contato para evitar bloqueio do WhatsApp; se a pessoa responder pedindo o link (ex.: LINK), a Bia envia o acesso em seguida.',
    texto: `Oi, {{nome}}! Tudo bem? 😊

Aqui é a *Bia, do suporte da Semana do Barbeiro*. Vi que você entrou no grupo e vim te dar as boas-vindas!

{{linha_perfil}}

{{linha_modulo}}

Já conseguiu acessar a área do aluno? Me responde *LINK* por aqui se quiser que eu te envie o acesso direto.

Bons estudos! 💈
_(Se não quiser mensagens no privado, responda SAIR.)_` },
  { id: 'g_dm_saiu', dm: true, titulo: 'Privado: mensagem para quem sai do grupo da Semana',
    dica: 'Sai no privado pela extensão para quem sai de um grupo marcado como "Semana do Barbeiro" (no horário das boas-vindas). Variáveis opcionais: {{nome}}, {{linha_acesso}}, {{linha_suporte}}.',
    texto: `Olá! Conseguiu acessar as aulas?

Vi que você saiu do grupo da *Semana do Barbeiro*!

As aulas estão liberadas apenas até Domingo. Ok?` },
  { id: 'g_dm_palavra', dm: true, titulo: 'Privado: resposta para quem manda "SEMANA - quero receber as aulas"',
    dica: 'Sai logo depois que a pessoa manda a mensagem do botão da página de obrigado (a qualquer hora). Variáveis: {{grupo_link}}, {{linha_video_boas_vindas}} e {{video_boas_vindas}}.',
    texto: `Olá aqui é a BIA da Barber School!

Entre no Grupo do Whatsapp da SEMANA DO BARBEIRO Agora mesmo!

{{grupo_link}}

Para participar basta acessar as aulas que são liberadas diariamente em app.semanadobarbeiro.com.br

{{linha_video_boas_vindas}}

Salve meu contato e qualquer dúvida basta me perguntar!` },
  { id: 'g_dm_palavra_bs', dm: true, titulo: 'Privado: linha do suporte da Barber School na resposta do "SEMANA"', dica: 'Entra em {{linha_barberschool}}. O número fica em Configurações (Suporte da Barber School). Variável: {{bs_link}}. Escreva só "-" para tirar.',
    texto: 'Dúvidas sobre o curso completo da Barber School (matrícula, acesso, pagamento) são com o suporte da Barber School: {{bs_link}}' },
  { id: 'g_dm_palavra_grupo', dm: true, titulo: 'Privado: linha do grupo na resposta do "SEMANA"', dica: 'Entra em {{linha_grupo}} quando o link do grupo está preenchido em Configurações. Variável: {{grupo_link}}.',
    texto: 'Entre no grupo da Semana para receber o aviso de cada módulo e das lives: {{grupo_link}}' },
  { id: 'g_dm_perfil_iniciante', dm: true, titulo: 'Privado: linha para quem nunca cortou', dica: 'Entra em {{linha_perfil}} para quem respondeu "Nunca peguei numa máquina".',
    texto: 'Vi no seu cadastro que você está começando do zero. Fica tranquilo: as aulas foram pensadas para quem nunca pegou numa máquina. Assista na ordem e com calma.' },
  { id: 'g_dm_perfil_ja_corta', dm: true, titulo: 'Privado: linha para quem já corta amigos', dica: 'Entra em {{linha_perfil}} para quem já corta amigos e família.',
    texto: 'Vi no seu cadastro que você já corta amigos e família. Nesta semana você vai ganhar técnica para cortar com mais segurança e começar a cobrar pelo seu trabalho.' },
  { id: 'g_dm_perfil_profissional', dm: true, titulo: 'Privado: linha para quem já é barbeiro', dica: 'Entra em {{linha_perfil}} para quem trabalha em barbearia ou tem a sua.',
    texto: 'Vi no seu cadastro que você já trabalha com barbearia. Repare nos detalhes de acabamento do professor Cris Aita: é o que faz o cliente voltar e pagar mais.' },
  { id: 'g_dm_sem_cadastro', dm: true, titulo: 'Privado: linha para quem não achamos o cadastro', dica: 'Entra em {{linha_acesso}} quando o número do grupo não bate com nenhum cadastro.',
    texto: 'Não encontrei um cadastro com este número. Se ainda não fez, é por aqui que você recebe as 10 aulas grátis: semanadobarbeiro.com.br/zap' },
  { id: 'g_dm_cert_pago', dm: true, titulo: 'Privado: linha para quem já comprou o certificado', dica: 'Entra em {{linha_certificado}}.',
    texto: 'Seu *Certificado de Participação* já está garantido ✅. Ele aparece no app assim que você concluir as 10 aulas.' },
  { id: 'g_dm_cert_pendente', dm: true, titulo: 'Privado: certificado gerado e não pago (nas primeiras 24 h)', dica: 'Entra em {{linha_certificado}}. Variáveis: {{cert_cheio}}, {{cert_preco}}, {{prazo}} (ex.: hoje às 21h40), {{cert_link}}.',
    texto: 'Vi que você gerou o Pix do certificado e ainda não pagou. Ele está de ~R$ {{cert_cheio}}~ por *R$ {{cert_preco}}* só até {{prazo}}. Depois volta para R$ {{cert_cheio}}. Para pagar agora: {{cert_link}}' },
  { id: 'g_dm_cert_nao', dm: true, titulo: 'Privado: certificado não comprado (nas primeiras 24 h)', dica: 'Entra em {{linha_certificado}}. Escreva só "-" para não falar do certificado. Variáveis: {{cert_cheio}}, {{cert_preco}}, {{prazo}}, {{cert_link}}.',
    texto: 'Ah, e se quiser comprovar que fez a Semana, o certificado é opcional e está de ~R$ {{cert_cheio}}~ por *R$ {{cert_preco}}* só até {{prazo}}, no Pix ou no cartão: {{cert_link}}' },
  { id: 'g_dm_cert_ultima', dm: true, titulo: 'Privado: última chance do certificado (depois das 24 h)', dica: 'Entra em {{linha_certificado}} para quem passou das 24 h sem pagar. O link segura o preço por {{minutos}} min depois de aberto e o Pix não pago nesse tempo é cancelado. Escreva só "-" para não oferecer. Variáveis: {{cert_cheio}}, {{cert_preco}}, {{minutos}}, {{oferta_link}}.',
    texto: 'O preço especial do certificado já acabou, mas separei uma *última chance* só para você: de ~R$ {{cert_cheio}}~ por *R$ {{cert_preco}}*. O valor fica reservado por *{{minutos}} minutos* a partir do momento em que você abrir este link, e o Pix precisa ser pago nesse tempo: {{oferta_link}}' },
  { id: 'g_dm_cert_lembrete', dm: true, titulo: 'Privado: lembrete do certificado (5 min sem pagar)', dica: 'Sai pela extensão alguns minutos depois de a pessoa gerar a cobrança, só se ainda não pagou (no horário das boas-vindas). Variáveis: {{nome}}, {{cert_valor}}, {{linha_prazo}}, {{cert_link}}, {{linha_suporte}}.',
    texto: `Oi, {{nome}}! Aqui é a *Bia, do suporte da Semana do Barbeiro* 😊

Vi que você gerou o pagamento do seu *Certificado de Participação* (R$ {{cert_valor}}) e ele ainda não apareceu aqui.

{{linha_prazo}}

Para concluir no Pix ou no cartão, é só abrir: {{cert_link}}

Se travou em alguma parte do pagamento, {{linha_suporte}} que eu te ajudo.` },
];

module.exports = { COPIES_GRUPO };
