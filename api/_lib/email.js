// E-mail pelo Resend (API de lote, até 100 por chamada) com o visual da Barber School.
// Sem RESEND_API_KEY no modo local/demonstração o envio é simulado.
const BASE = process.env.RESEND_BASE_URL || 'https://api.resend.com';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Troca {{nome}}, {{app_link}} etc. pelos dados do aluno
function preencher(txt, vars) {
  return String(txt || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (m, k) => (vars[k] != null ? String(vars[k]) : m));
}

// Corpo simples → HTML: parágrafos por linha em branco, **negrito**, links, e
// uma linha só com [Texto](url) vira botão.
function corpoHtml(texto) {
  const inline = (t) => esc(t)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" style="color:#8a6730">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<]+)/g, '$1<a href="$2" style="color:#8a6730">$2</a>');
  return String(texto || '').trim().split(/\n\s*\n/).map(bloco => {
    const b = bloco.trim();
    const botao = b.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (botao) {
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0"><tr><td align="center" style="border-radius:999px;background:#15120e;border:2px solid #e8d9b8">
        <a href="${esc(botao[2])}" style="display:block;padding:17px 20px;font:800 15px Arial,sans-serif;letter-spacing:1.5px;text-align:center;text-transform:uppercase;color:#f6f2ea;text-decoration:none">${esc(botao[1])}</a></td></tr></table>`;
    }
    return `<p style="margin:0 0 16px">${b.split('\n').map(inline).join('<br>')}</p>`;
  }).join('\n');
}

function layout({ corpo, descadastro, preheader, pixel }) {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Semana do Barbeiro</title></head>
<body style="margin:0;background:#ede7dc">
<span style="display:none;max-height:0;overflow:hidden">${esc(preheader || '')}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ede7dc"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fffdf8;border:1px solid #d9cfbe;border-radius:12px;overflow:hidden">
<tr><td style="height:6px;background:repeating-linear-gradient(-45deg,#b3261e 0 12px,#f6f2ea 12px 24px,#1f4e8c 24px 36px,#f6f2ea 36px 48px);background-color:#b3261e"></td></tr>
<tr><td style="background:#15120e;padding:18px 26px;font:400 22px Impact,'Arial Narrow',sans-serif;letter-spacing:1px;text-transform:uppercase;color:#fff">Semana do Barbeiro <span style="font:700 11px Arial,sans-serif;letter-spacing:3px;color:#e8d9b8">· BARBER SCHOOL</span></td></tr>
<tr><td style="padding:28px 26px 10px;font:16px/1.6 Arial,Helvetica,sans-serif;color:#2a241d">${corpo}</td></tr>
<tr><td style="padding:0 26px 26px;font:15px/1.5 Arial,sans-serif;color:#3b342b;border-top:0">
<p style="margin:8px 0 0"><b>Cris Aita e Luciano Leal</b><br><span style="color:#6f6556">Barber School</span><br><a href="https://www.barberschool.com.br" style="color:#8a6730">www.barberschool.com.br</a></p></td></tr>
<tr><td style="background:#f6f2ea;padding:16px 26px;font:12px/1.5 Arial,sans-serif;color:#6f6556;border-top:1px solid #d9cfbe">
Você recebe este e-mail porque se cadastrou na Semana do Barbeiro. <a href="${esc(descadastro)}" style="color:#6f6556">Não quero mais receber e-mails</a>.<br>Barber School · Hubimobi Soluções — Marketing Digital · CNPJ 2.386.609/0001-44</td></tr>
</table></td></tr></table>${pixel ? `<img src="${esc(pixel)}" width="1" height="1" alt="" style="display:block;border:0">` : ''}</body></html>`;
}

// Prévia que aparece ao lado do assunto na caixa de entrada: a primeira frase do e-mail
function previa(texto) {
  const t = String(texto || '').split(/\n\s*\n/).map(b => b.trim()).find(b => b && !/^\[[^\]]+\]\(/.test(b)) || '';
  return t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').slice(0, 120);
}

function textoPuro(texto, descadastro) {
  return String(texto || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, '$1: $2')
    + `\n\nCris Aita e Luciano Leal\nBarber School\nwww.barberschool.com.br\n\nPara não receber mais e-mails: ${descadastro}`;
}

const simulado = () => !process.env.RESEND_API_KEY && process.env.SDB_LOCAL === '1';

const ses = require('./ses');
const gmail = require('./gmail');

// Monta o e-mail final (HTML, texto, cabeçalhos de descadastro) igual para os dois provedores
function montar(m) {
  return {
    ref: m.ref, para: m.para, assunto: m.assunto,
    from: m.from || process.env.EMAIL_FROM || 'Cris Aita | Barber School <aulas@semanadobarbeiro.com.br>',
    html: layout({ corpo: corpoHtml(m.texto), descadastro: m.descadastro, preheader: m.preheader || previa(m.texto), pixel: m.pixel }),
    text: textoPuro(m.texto, m.descadastro),
    reply_to: process.env.EMAIL_REPLY_TO || undefined,
    headers: { 'List-Unsubscribe': `<${m.descadastro}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    ...(m.attachments?.length ? { attachments: m.attachments } : {}),
  };
}

const ehCota = (erro) => /quota|daily|limit|too many/i.test(String(erro || ''));

async function enviarResend(prontos) {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: [], falhas: prontos.map(m => ({ ref: m.ref, erro: 'RESEND_API_KEY não configurada' })), parar: true };
  const payloadDe = (m) => ({ from: m.from, to: [m.para], subject: m.assunto, html: m.html, text: m.text, reply_to: m.reply_to, headers: m.headers, ...(m.attachments ? { attachments: m.attachments } : {}) });
  // Resend /emails/batch não aceita anexos: quando houver anexo, envia unitário via /emails
  if (prontos.some(m => m.attachments?.length)) {
    const ok = [], falhas = [], ids = {};
    let parar = false, cota = false;
    for (const m of prontos) {
      const r = await fetch(`${BASE}/emails`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payloadDe(m)) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        falhas.push({ ref: m.ref, erro: d.message || `Resend ${r.status}` });
        if (r.status === 429 || r.status === 401 || r.status === 403) { parar = true; cota = r.status === 429 || ehCota(d.message); break; }
      } else { ok.push(m.ref); if (d?.id) ids[m.ref] = d.id; }
    }
    return { ok, falhas, ids, parar, cota, via: 'resend' };
  }
  const body = prontos.map(payloadDe);
  const r = await fetch(`${BASE}/emails/batch`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: [], falhas: prontos.map(m => ({ ref: m.ref, erro: d.message || `Resend ${r.status}` })), parar: r.status === 429 || r.status === 401 || r.status === 403, cota: r.status === 429 || ehCota(d.message), via: 'resend' };
  // o Resend devolve os ids na mesma ordem: usados para saber depois se o e-mail foi entregue (webhook)
  const ids = {}; (d.data || []).forEach((x, i) => { if (x?.id && prontos[i]) ids[prontos[i].ref] = x.id; });
  return { ok: prontos.map(m => m.ref), falhas: [], ids, via: 'resend' };
}

// Qual provedor usa cada tipo de e-mail.
//   'boasvindas' e 'teste': Resend (pouco volume, chega na hora); se a cota do Resend acabar, vai pelo SES.
//   'aulas' (disparos para quem se cadastrou na Semana): SES quando estiver configurado; senão, Resend.
//   'convites' (listas antigas/frias): ficam no Resend por padrão. A política do SES exige que o destinatário tenha
//   pedido o e-mail; reclamação e devolução altas em lista fria podem suspender a conta e parar as aulas junto.
// EMAIL_SES_PARA na Vercel muda isso (ex.: "aulas,convites"); "nenhum" desliga o SES.
// Gmail (GMAIL_USER + GMAIL_APP_PASSWORD) leva os convites de captação; EMAIL_GMAIL_PARA muda quais tipos ("nenhum" desliga).
function rota(tipo) {
  if (gmail.ativo()) {
    const g = String(process.env.EMAIL_GMAIL_PARA || 'convites').toLowerCase();
    if (g !== 'nenhum' && g.split(',').map(s => s.trim()).includes(tipo)) return 'gmail';
  }
  if (!ses.ativo()) return 'resend';
  const lista = String(process.env.EMAIL_SES_PARA || 'aulas').toLowerCase();
  if (lista === 'nenhum') return 'resend';
  return lista.split(',').map(s => s.trim()).includes(tipo) ? 'ses' : 'resend';
}

// msgs: [{ para, assunto, texto, descadastro, ref, from?, pixel? }], tipo: 'boasvindas' | 'aulas' | 'convites' | 'teste'
// → { ok: [ref], falhas: [{ref, erro}], ids: {ref: id}, parar, cota, via, simulado }
async function enviarLote(msgs, tipo = 'aulas') {
  if (!msgs.length) return { ok: [], falhas: [] };
  if (simulado()) return { ok: msgs.map(m => m.ref), falhas: [], simulado: true };
  const prontos = msgs.map(montar);
  const anexo = prontos.some(m => m.attachments?.length); // certificado em PDF: sempre pelo Resend
  const via = anexo ? 'resend' : rota(tipo);
  if (via === 'ses') return ses.enviarLote(prontos);
  if (via === 'gmail') return gmail.enviarLote(prontos); // cota do Gmail acabou: para no dia, nunca cai para o Resend
  const r = await enviarResend(prontos);
  // Cota do Resend acabou: o mesmo lote sai pelo SES (nunca convite para lista fria, pela política do SES)
  if (r.cota && !anexo && tipo !== 'convites' && ses.ativo() && String(process.env.EMAIL_SES_PARA || '').toLowerCase() !== 'nenhum') {
    const s = await ses.enviarLote(prontos);
    return { ...s, via: 'ses', resend_cota: true };
  }
  return r;
}

module.exports = { enviarLote, preencher, corpoHtml, layout, textoPuro, rota, ehCota };
