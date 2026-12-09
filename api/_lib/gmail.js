// Gmail (SMTP com senha de app) para os convites de captação: tira esse volume da cota do Resend.
// Variáveis na Vercel: GMAIL_USER (endereço completo) e GMAIL_APP_PASSWORD (senha de app de 16 letras;
// exige verificação em 2 etapas na conta Google). GMAIL_FROM_NOME troca o nome que aparece (padrão: o do remetente).
// Limite do Google: ~500 por dia numa conta @gmail.com (2.000 no Workspace). O teto diário fica no painel (email_gmail_dia).
const nodemailer = require('nodemailer');

const user = () => String(process.env.GMAIL_USER || '').trim();
const senha = () => String(process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
const ativo = () => !!(user() && senha());

let transp = null;
function transporte() {
  if (!transp) {
    transp = nodemailer.createTransport({
      host: 'smtp.gmail.com', port: 465, secure: true,
      auth: { user: user(), pass: senha() },
      pool: true, maxConnections: 1, maxMessages: 100,
    });
  }
  return transp;
}

// Usa o nome do remetente original, mas sempre com o endereço do Gmail (o Google troca qualquer outro endereço)
function remetente(from) {
  const nome = String(process.env.GMAIL_FROM_NOME || '').trim() || (String(from || '').match(/^\s*"?([^"<]+?)"?\s*</) || [])[1] || 'Barber School';
  return { name: nome, address: user() };
}

const esperar = (ms) => new Promise(r => setTimeout(r, ms));
// 550 5.4.5 = cota diária do Gmail acabou (para até amanhã); 421/454 ou queda de conexão = tenta na próxima rodada;
// 534/535 = senha de app errada ou revogada (o disparo fica com erro até corrigir na Vercel)
const txt = (e) => `${e?.responseCode || ''} ${e?.code || ''} ${e?.message || ''}`;
const ehCotaG = (e) => /5\.4\.5|daily user sending|sending quota|quota exceeded/i.test(txt(e));
const ehAuth = (e) => /\b53[45]\b|EAUTH|Invalid login|Username and Password/i.test(txt(e));
const ehTemp = (e) => /\b(421|450|451|452|454)\b|ECONNECTION|ETIMEDOUT|ESOCKET|ECONNRESET|try again later/i.test(txt(e));

// prontos: saída de montar() em email.js → { ok, falhas, ids, parar, cota, tentarDepois, via }
async function enviarLote(prontos) {
  if (!ativo()) return { ok: [], falhas: prontos.map(m => ({ ref: m.ref, erro: 'GMAIL_USER / GMAIL_APP_PASSWORD não configurados' })), parar: true, via: 'gmail' };
  const t = transporte();
  const ok = [], falhas = [];
  let parar = false, cota = false, tentarDepois = false;
  for (const m of prontos) {
    try {
      const info = await t.sendMail({
        from: remetente(m.from), to: m.para, subject: m.assunto, html: m.html, text: m.text,
        replyTo: m.reply_to || undefined, headers: m.headers,
      });
      if (info) ok.push(m.ref);
    } catch (e) {
      if (ehCotaG(e)) { falhas.push({ ref: m.ref, erro: 'Gmail: daily quota exceeded (5.4.5)' }); parar = true; cota = true; break; }
      if (ehAuth(e)) { falhas.push({ ref: m.ref, erro: 'Gmail: senha de app recusada (confira GMAIL_USER e GMAIL_APP_PASSWORD)' }); parar = true; break; }
      if (ehTemp(e)) { parar = true; tentarDepois = true; transp?.close(); transp = null; break; } // não marca falha: vai na próxima rodada
      falhas.push({ ref: m.ref, erro: `Gmail: ${String(e.message || e).slice(0, 160)}` }); // endereço recusado etc.: só este falha
    }
    await esperar(700); // ritmo de pessoa, não de robô: ~30 convites em ~25 s a cada rodada de 5 min
  }
  return { ok, falhas, ids: {}, parar, cota, tentarDepois, via: 'gmail' }; // sem id: o webhook do Resend não se confunde
}

module.exports = { ativo, enviarLote };
