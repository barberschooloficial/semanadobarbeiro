// Roleta e failover de números de WhatsApp (mínimo 3 slots configuráveis)
// Controla qual número fica como principal para recebimento (links do site/app/suporte)
// e envio de mensagens (pela extensão do WhatsApp Web ou pelo navegador via wa.me).
const MIN_NUMEROS = 3;

const digitos = (v) => {
  let d = String(v || '').replace(/\D/g, '');
  if (/^\d{10,11}$/.test(d)) d = '55' + d;
  return d;
};

function variantes(pn) {
  const d = digitos(pn);
  if (!/^55\d{10,11}$/.test(d)) return d ? [d] : [];
  const ddd = d.slice(2, 4), num = d.slice(4);
  return [...new Set([d, num.length === 8 ? `55${ddd}9${num}` : null, num.length === 9 && num[0] === '9' ? `55${ddd}${num.slice(1)}` : null].filter(Boolean))];
}

function normalizarPool(cfg = {}) {
  let lista = [];
  try {
    const raw = cfg.wa_numeros_roleta ? JSON.parse(cfg.wa_numeros_roleta) : null;
    if (Array.isArray(raw)) lista = raw;
  } catch {}

  const sup = digitos(cfg.whatsapp_suporte);
  const ext = digitos(cfg.wa_ext_numero);
  const norm = lista.map((x, idx) => ({
    id: String(x?.id || `num_${idx + 1}`).slice(0, 30),
    nome: String(x?.nome || `Número ${idx + 1}`).trim().slice(0, 50),
    numero: digitos(x?.numero),
    ativo: x?.ativo !== false,
    principal: !!x?.principal,
    bloqueado: !!x?.bloqueado,
    obs: String(x?.obs || '').trim().slice(0, 120),
  }));

  // Primeiro uso: importa o whatsapp_suporte / wa_ext_numero existentes para os 3 primeiros slots
  if (!norm.length) {
    if (sup) norm.push({ id: 'num_1', nome: 'Principal (Atendimento / Bia)', numero: sup, ativo: true, principal: true, bloqueado: false, obs: '' });
    if (ext && !variantes(ext).some(v => variantes(sup).includes(v))) {
      norm.push({ id: 'num_2', nome: 'Número 2 (Extensão)', numero: ext, ativo: true, principal: !sup, bloqueado: false, obs: '' });
    }
  }

  while (norm.length < MIN_NUMEROS) {
    const idx = norm.length + 1;
    norm.push({ id: `num_${idx}`, nome: idx === 1 ? 'Número Principal' : `Reserva ${idx - 1}`, numero: '', ativo: false, principal: false, bloqueado: false, obs: '' });
  }

  // Garante que número vazio ou bloqueado não fique ativo/principal
  norm.forEach(x => {
    if (!x.numero || x.bloqueado) { x.ativo = false; x.principal = false; }
  });
  const ativos = norm.filter(x => x.ativo && x.numero);
  let pri = ativos.find(x => x.principal);
  if (!pri && ativos.length) {
    ativos[0].principal = true;
    pri = ativos[0];
  }
  norm.forEach(x => { x.principal = !!(pri && x.id === pri.id); });
  return norm;
}

function configRoleta(cfg = {}) {
  const numeros = normalizarPool(cfg);
  const modo = cfg.wa_roleta_modo === 'roleta' ? 'roleta' : 'principal';
  const canal = ['extensao', 'navegador', 'ambos'].includes(cfg.wa_roleta_canal) ? cfg.wa_roleta_canal : 'ambos';
  const apenasPrincipalExt = cfg.wa_ext_apenas_principal === '1';
  const ativos = numeros.filter(x => x.ativo && x.numero);
  const principal = ativos.find(x => x.principal) || ativos[0] || null;
  return { numeros, ativos, principal, modo, canal, apenasPrincipalExt, minimo: MIN_NUMEROS };
}

let cursor = 0;
function escolherNumero(cfg = {}, { rotacionar = true } = {}) {
  const st = configRoleta(cfg);
  if (!st.ativos.length) {
    const fb = digitos(cfg.whatsapp_suporte);
    return fb || null;
  }
  if (st.modo === 'roleta' && st.ativos.length > 1) {
    const idx = cursor % st.ativos.length;
    if (rotacionar) cursor = (cursor + 1) % 1000000;
    return st.ativos[idx].numero;
  }
  return st.principal?.numero || st.ativos[0].numero;
}

function numeroPrincipal(cfg = {}) {
  const st = configRoleta(cfg);
  return st.principal?.numero || digitos(cfg.whatsapp_suporte) || null;
}

function todosMeusNumeros(cfg = {}) {
  const st = configRoleta(cfg);
  const out = new Set();
  [cfg.whatsapp_suporte, cfg.wa_ext_numero, ...st.numeros.map(x => x.numero)].forEach(n => {
    variantes(n).forEach(v => out.add(v));
  });
  return out;
}

function numeroPodeEnviarExtensao(numeroConectado, cfg = {}) {
  const st = configRoleta(cfg);
  const n = digitos(numeroConectado);
  if (!n || !st.ativos.length) return { ok: true };
  if (st.canal === 'navegador') return { ok: false, motivo: 'Envio configurado somente pelo navegador' };
  const varsN = new Set(variantes(n));
  const match = st.numeros.find(x => x.numero && variantes(x.numero).some(v => varsN.has(v)));
  if (match && (!match.ativo || match.bloqueado)) {
    return { ok: false, motivo: `Número ${match.nome} está ${match.bloqueado ? 'bloqueado' : 'desativado'} na roleta` };
  }
  if (st.apenasPrincipalExt && st.principal) {
    const ehPri = variantes(st.principal.numero).some(v => varsN.has(v));
    if (!ehPri) return { ok: false, motivo: `Apenas o principal (${st.principal.nome}) está liberado para envio` };
  }
  return { ok: true, slot: match || null };
}

module.exports = {
  MIN_NUMEROS, digitos, variantes, normalizarPool, configRoleta,
  escolherNumero, numeroPrincipal, todosMeusNumeros, numeroPodeEnviarExtensao,
};
