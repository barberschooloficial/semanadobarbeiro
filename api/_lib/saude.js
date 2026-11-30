// Teste de conectividade das chaves de API e verificação automática (a cada 3 dias) de Supabase + Asaas.
// Nenhum valor secreto sai do servidor: apenas status, ambiente, latência e diagnóstico.
const { db, config, logEvento, CHAVE_ERRADA } = require('./db');

const TIMEOUT_MS = 6000;

async function medir(fn) {
  const t0 = Date.now();
  try {
    const r = await fn();
    return { ...r, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, status: 'erro', detalhe: e.message || 'Erro desconhecido', ms: Date.now() - t0 };
  }
}

async function fetchJson(url, opts = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(url, { ...opts, signal: ctrl.signal });
    const data = await r.json().catch(() => ({}));
    return { r, data };
  } finally {
    clearTimeout(timer);
  }
}

async function testarSupabase() {
  return medir(async () => {
    if (!process.env.SUPABASE_URL) return { ok: false, status: 'falta', detalhe: 'SUPABASE_URL não configurada na Vercel' };
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return { ok: false, status: 'falta', detalhe: 'SUPABASE_SERVICE_ROLE_KEY não configurada na Vercel' };
    if (CHAVE_ERRADA) return { ok: false, status: 'erro', detalhe: CHAVE_ERRADA };
    const [cfgRows, aulasRows] = await Promise.all([
      db.select('sdb_config', 'select=chave&limit=1'),
      db.select('sdb_aulas', 'select=id&limit=1'),
    ]);
    return {
      ok: true,
      status: 'ok',
      detalhe: `Conectado (${Array.isArray(cfgRows) ? 'sdb_config OK' : 'ok'}, ${Array.isArray(aulasRows) ? 'sdb_aulas OK' : 'ok'})`,
    };
  });
}

async function testarAsaas() {
  return medir(async () => {
    const rawKey = process.env.ASAAS_API_KEY;
    const key = rawKey ? String(rawKey).trim() : '';
    const env = process.env.ASAAS_ENV || '(não definido: usando sandbox)';
    const base = process.env.ASAAS_BASE_URL || (process.env.ASAAS_ENV === 'producao' ? 'https://api.asaas.com/v3' : 'https://api-sandbox.asaas.com/v3');
    if (!key) return { ok: false, status: 'falta', detalhe: 'ASAAS_API_KEY não configurada na Vercel' };

    const ehProd = process.env.ASAAS_ENV === 'producao';
    const keyProd = key.startsWith('$aact_prod_');
    const keyHmlg = key.startsWith('$aact_hmlg_');
    const temEspaco = rawKey !== key || /\s/.test(key);
    let dica = '';
    if (temEspaco) dica = ' A chave contém espaços ou quebras de linha.';
    else if (ehProd && keyHmlg) dica = ' A chave é de sandbox ($aact_hmlg_), mas ASAAS_ENV=producao.';
    else if (!ehProd && keyProd) dica = ' A chave é de produção ($aact_prod_), mas falta ASAAS_ENV=producao.';
    else if (!key.startsWith('$aact_')) dica = ' Formato incomum (chaves Asaas v3 começam com "$aact_"; na Vercel ou shell, "$" sem aspas pode ser cortado).';

    const { r, data } = await fetchJson(`${base}/customers?limit=1`, {
      headers: { access_token: key, 'Content-Type': 'application/json', 'User-Agent': 'semanadobarbeiro' },
    });
    if (!r.ok) {
      const msg = data?.errors?.[0]?.description || `HTTP ${r.status}`;
      return { ok: false, status: 'erro', detalhe: `${msg} (ASAAS_ENV=${env}).${dica}`.trim() };
    }
    return {
      ok: true,
      status: 'ok',
      detalhe: `Conectado em ${ehProd ? 'produção' : 'sandbox'} (${keyProd ? 'chave prod' : keyHmlg ? 'chave sandbox' : 'chave aceita'})`,
    };
  });
}

async function testarResend() {
  return medir(async () => {
    const key = String(process.env.RESEND_API_KEY || '').trim();
    if (!key) return { ok: false, status: 'falta', detalhe: 'RESEND_API_KEY não configurada na Vercel' };
    const base = process.env.RESEND_BASE_URL || 'https://api.resend.com';
    const { r, data } = await fetchJson(`${base}/domains`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!r.ok) {
      const msg = String(data?.message || '');
      if (r.status === 401 && /restricted to only send emails/i.test(msg)) {
        return { ok: true, status: 'ok', detalhe: 'Chave válida (permissão somente envio)' };
      }
      return { ok: false, status: 'erro', detalhe: msg || `Resend HTTP ${r.status}` };
    }
    const doms = Array.isArray(data?.data) ? data.data : [];
    const remetente = (process.env.EMAIL_FROM || 'aulas@semanadobarbeiro.com.br').match(/@([^\s>]+)/)?.[1]?.toLowerCase();
    const domOk = remetente && doms.find(d => String(d.name || '').toLowerCase() === remetente);
    const infoDom = domOk ? `domínio ${remetente}: ${domOk.status}` : `${doms.length} domínio(s) na conta`;
    return { ok: true, status: 'ok', detalhe: `Chave válida (${infoDom})` };
  });
}

async function testarManyChat() {
  return medir(async () => {
    const key = String(process.env.MANYCHAT_API_KEY || '').trim();
    if (!key) return { ok: null, status: 'opcional', detalhe: 'Não configurada (opcional enquanto sem canal WhatsApp no ManyChat)' };
    const base = process.env.MANYCHAT_BASE_URL || 'https://api.manychat.com';
    const { r, data } = await fetchJson(`${base}/fb/page/getInfo`, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
    });
    if (!r.ok || data?.status === 'error') return { ok: false, status: 'erro', detalhe: data?.message || `ManyChat HTTP ${r.status}` };
    const nome = data?.data?.name ? ` (${data.data.name})` : '';
    return { ok: true, status: 'ok', detalhe: `Conectado${nome}` };
  });
}

async function testarApify() {
  return medir(async () => {
    const key = String(process.env.APIFY_TOKEN || '').trim();
    if (!key) return { ok: null, status: 'opcional', detalhe: 'Não configurada (usada apenas na prospecção do Google Maps)' };
    const { r, data } = await fetchJson(`https://api.apify.com/v2/users/me?token=${encodeURIComponent(key)}`);
    if (!r.ok) return { ok: false, status: 'erro', detalhe: data?.error?.message || `Apify HTTP ${r.status}` };
    const user = data?.data?.username ? ` (${data.data.username})` : '';
    return { ok: true, status: 'ok', detalhe: `Token válido${user}` };
  });
}

async function testarMetaCapi() {
  return medir(async () => {
    const pixel = String(process.env.META_PIXEL_ID || '').trim();
    const token = String(process.env.META_CAPI_TOKEN || '').trim();
    if (!pixel && !token) return { ok: null, status: 'opcional', detalhe: 'Não configurada (API de Conversões opcional)' };
    if (!pixel || !token) return { ok: false, status: 'erro', detalhe: !pixel ? 'Falta META_PIXEL_ID' : 'Falta META_CAPI_TOKEN' };
    const ver = process.env.META_API_VERSION || 'v26.0';
    const { r, data } = await fetchJson(`https://graph.facebook.com/${ver}/${encodeURIComponent(pixel)}?fields=id,name&access_token=${encodeURIComponent(token)}`);
    if (!r.ok || data?.error) {
      const code = data?.error?.code;
      const msg = String(data?.error?.message || `Meta HTTP ${r.status}`);
      if (code === 100 && /missing permission/i.test(msg)) {
        // Tokens gerados apenas para API de Conversões não têm leitura do Pixel, só POST /events
        const ev = await fetchJson(`https://graph.facebook.com/${ver}/${encodeURIComponent(pixel)}/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data: [], access_token: token }),
        });
        const evCode = ev.data?.error?.code;
        const evMsg = String(ev.data?.error?.message || '');
        if (evCode === 190 || /oauth|expired|invalid.*token/i.test(evMsg)) {
          return { ok: false, status: 'erro', detalhe: evMsg || 'Token Meta inválido ou expirado' };
        }
        if (ev.r.ok || (evCode === 100 && !/missing permission/i.test(evMsg))) {
          return { ok: true, status: 'ok', detalhe: 'Token CAPI válido (permissão de envio de eventos)' };
        }
        return { ok: false, status: 'erro', detalhe: evMsg || msg };
      }
      return { ok: false, status: 'erro', detalhe: msg };
    }
    return { ok: true, status: 'ok', detalhe: `Pixel ${data?.name || pixel} conectado` };
  });
}

async function testarMetaAds() {
  return medir(async () => {
    const { contas, ok } = require('./meta-ads').configMetaAds();
    if (!contas.length && !process.env.META_ADS_TOKEN) return { ok: null, status: 'opcional', detalhe: 'Não configurada (adicione META_ADS_TOKEN e META_AD_ACCOUNT_ID para puxar campanhas)' };
    if (!contas.length) return { ok: false, status: 'erro', detalhe: 'Falta META_AD_ACCOUNT_ID (pode separar várias contas por vírgula)' };
    if (!ok) return { ok: false, status: 'erro', detalhe: 'Falta token para uma ou mais contas (META_ADS_TOKEN / META_ADS_TOKEN_2...)' };
    const checks = await Promise.all(contas.map(async (c) => {
      try {
        const conta = await require('./meta-ads').graphGet(c.accountId, { fields: 'id,name,currency' }, c.token);
        return { ok: true, msg: `${conta.name || c.accountId} (${conta.currency || 'BRL'})` };
      } catch (e) {
        return { ok: false, msg: `${c.accountId}: ${e.message}` };
      }
    }));
    const todasOk = checks.every(x => x.ok);
    return { ok: todasOk, status: todasOk ? 'ok' : 'erro', detalhe: checks.map(x => (x.ok ? '✓ ' : '✗ ') + x.msg).join(' · ') };
  });
}

function checarSegredo(nome, rotulo, { obrigatorio = true, min = 8, obs = '' } = {}) {
  const v = String(process.env[nome] || '').trim();
  if (!v) return { nome, rotulo, ok: obrigatorio ? false : null, status: obrigatorio ? 'falta' : 'opcional', detalhe: obs || 'Não configurada', ms: 0 };
  if (v.length < min) return { nome, rotulo, ok: false, status: 'erro', detalhe: `Muito curta (${v.length} caracteres; recomendado ${min}+)`, ms: 0 };
  return { nome, rotulo, ok: true, status: 'ok', detalhe: obs || `Configurada (${v.length} caracteres)`, ms: 0 };
}

async function rodarSaude({ modo = 'completo', salvar = true, origem = 'manual' } = {}) {
  const essencial = modo === 'essencial';
  const tarefas = [
    testarSupabase().then(r => ({ nome: 'SUPABASE_SERVICE_ROLE_KEY', rotulo: 'Supabase (banco de dados)', critico: true, ...r })),
    testarAsaas().then(r => ({ nome: 'ASAAS_API_KEY', rotulo: 'Asaas (certificado e Barbeearia)', critico: true, ...r })),
  ];
  if (!essencial) {
    tarefas.push(
      testarResend().then(r => ({ nome: 'RESEND_API_KEY', rotulo: 'Resend (e-mails)', critico: false, ...r })),
      testarManyChat().then(r => ({ nome: 'MANYCHAT_API_KEY', rotulo: 'ManyChat (WhatsApp 1 a 1)', critico: false, ...r })),
      testarApify().then(r => ({ nome: 'APIFY_TOKEN', rotulo: 'Apify (prospecção Google Maps)', critico: false, ...r })),
      testarMetaCapi().then(r => ({ nome: 'META_CAPI_TOKEN', rotulo: 'Meta CAPI (conversões)', critico: false, ...r })),
      testarMetaAds().then(r => ({ nome: 'META_ADS_TOKEN', rotulo: 'Meta Ads (campanhas no painel)', critico: false, ...r })),
    );
  }
  const resultados = await Promise.all(tarefas);
  if (!essencial) {
    resultados.push(
      checarSegredo('ASAAS_WEBHOOK_TOKEN', 'Asaas: token do webhook', { obrigatorio: true, obs: 'Confirma pagamento do certificado/Barbeearia' }),
      checarSegredo('HOTMART_HOTTOK', 'Hotmart (hottok)', { obrigatorio: true, obs: 'Confirma compra do curso completo' }),
      checarSegredo('ADMIN_KEY', 'Senha do painel (ADMIN_KEY)', { obrigatorio: true, min: 8 }),
      checarSegredo('CRON_SECRET', 'Agendador / Cron (CRON_SECRET)', { obrigatorio: true, min: 16 }),
      checarSegredo('WA_EXT_KEY', 'Extensão WhatsApp (WA_EXT_KEY)', { obrigatorio: false, min: 16 }),
    );
  }

  const supOk = !!resultados.find(x => x.nome === 'SUPABASE_SERVICE_ROLE_KEY')?.ok;
  const asaasOk = !!resultados.find(x => x.nome === 'ASAAS_API_KEY')?.ok;
  const ok = supOk && asaasOk && (essencial || resultados.every(x => x.ok !== false));

  const resumo = {
    em: new Date().toISOString(),
    origem,
    modo,
    ok,
    supabase_ok: supOk,
    asaas_ok: asaasOk,
    itens: resultados,
  };

  if (salvar && supOk) {
    try {
      await db.upsert('sdb_config', { chave: 'saude_ultimo', valor: JSON.stringify(resumo) }, 'chave');
      config.limpar?.();
      await logEvento(supOk && asaasOk ? 'saude_ok' : 'saude_erro', {
        payload: {
          origem,
          modo,
          supabase_ok: supOk,
          asaas_ok: asaasOk,
          erros: resultados.filter(x => x.ok === false).map(x => `${x.nome}: ${x.detalhe}`),
        },
      });
    } catch (e) {
      console.error('saude salvar', e.message);
    }
  }

  return resumo;
}

module.exports = { rodarSaude };
