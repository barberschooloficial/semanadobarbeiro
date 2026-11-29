// Puxa métricas e campanhas de 1 ou mais contas da Meta Marketing API (Ads Insights).
// Suporta na Vercel:
//   - META_AD_ACCOUNT_ID="1346373089227782,193266191318899,808224020114627" + META_ADS_TOKEN (mesmo token para todas)
//   - ou tokens extras por conta: META_ADS_TOKENS="tok1,tok2,tok3" (ou META_AD_ACCOUNT_ID_2 + META_ADS_TOKEN_2, _3...)
const TIMEOUT_MS = 8000;

const normAct = (raw) => {
  const d = String(raw || '').trim().replace(/^act_/i, '').replace(/\D/g, '');
  return d ? `act_${d}` : '';
};

function listarContas() {
  const tokenPadrao = String(process.env.META_ADS_TOKEN || '').trim();
  const ids = String(process.env.META_AD_ACCOUNT_ID || '').split(/[\s,;]+/).map(normAct).filter(Boolean);
  const tokens = String(process.env.META_ADS_TOKENS || '').split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
  const contas = [];
  const vistos = new Set();

  ids.forEach((accountId, i) => {
    if (vistos.has(accountId)) return;
    vistos.add(accountId);
    const tok = tokens[i] || tokenPadrao;
    contas.push({ accountId, token: tok, idx: i + 1 });
  });

  // Contas extras numeradas: META_AD_ACCOUNT_ID_2 / META_ADS_TOKEN_2, ... até _10
  for (let n = 2; n <= 10; n++) {
    const accountId = normAct(process.env[`META_AD_ACCOUNT_ID_${n}`]);
    const tok = String(process.env[`META_ADS_TOKEN_${n}`] || '').trim() || tokenPadrao;
    if (accountId && !vistos.has(accountId)) {
      vistos.add(accountId);
      contas.push({ accountId, token: tok, idx: n });
    }
  }
  return contas;
}

function configMetaAds() {
  const contas = listarContas();
  const tokenPadrao = String(process.env.META_ADS_TOKEN || '').trim();
  const validas = contas.filter(c => c.accountId && c.token);
  return {
    contas,
    token: tokenPadrao,
    accountId: contas[0]?.accountId || '',
    ok: contas.length > 0 && validas.length === contas.length,
  };
}

async function graphGet(path, params, token) {
  const ver = process.env.META_API_VERSION || 'v26.0';
  const qs = new URLSearchParams({ ...params, access_token: token });
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(`https://graph.facebook.com/${ver}/${path}?${qs}`, { signal: ctrl.signal });
    const data = await r.json().catch(() => ({}));
    if (!r.ok || data?.error) throw new Error(data?.error?.message || `Meta Ads HTTP ${r.status}`);
    return data;
  } finally {
    clearTimeout(t);
  }
}

function somaAction(actions, tipos) {
  if (!Array.isArray(actions)) return 0;
  for (const tipo of tipos) {
    const hit = actions.find(a => a.action_type === tipo);
    if (hit && Number(hit.value) > 0) return Number(hit.value);
  }
  return 0;
}

async function buscarUmaConta({ accountId, token }, ini, fim) {
  if (!token) return { accountId, erro: 'Falta token (META_ADS_TOKEN)', campanhas: [] };
  const timeRange = JSON.stringify({ since: ini, until: fim });
  try {
    const [conta, ins, camps] = await Promise.all([
      graphGet(accountId, { fields: 'id,name,currency,account_status' }, token),
      graphGet(`${accountId}/insights`, {
        level: 'campaign',
        fields: 'campaign_id,campaign_name,spend,impressions,reach,clicks,inline_link_clicks,cpc,cpm,ctr,actions',
        time_range: timeRange,
        limit: '200',
      }, token),
      graphGet(`${accountId}/campaigns`, {
        fields: 'id,name,effective_status,objective',
        limit: '200',
      }, token).catch(() => ({ data: [] })),
    ]);

    const contaNome = conta.name || conta.id || accountId;
    const statusPorId = Object.fromEntries((camps.data || []).map(c => [c.id, c.effective_status]));
    const rows = (ins.data || []).map(r => {
      const spend = Number(r.spend || 0);
      const impressions = Number(r.impressions || 0);
      const reach = Number(r.reach || 0);
      const clicks = Number(r.inline_link_clicks || r.clicks || 0);
      const leadsMeta = somaAction(r.actions, ['offsite_conversion.fb_pixel_lead', 'lead', 'onsite_conversion.lead_grouped']);
      const comprasMeta = somaAction(r.actions, ['offsite_conversion.fb_pixel_purchase', 'purchase']);
      return {
        id: r.campaign_id,
        conta_id: accountId,
        conta_nome: contaNome,
        nome: r.campaign_name,
        status: statusPorId[r.campaign_id] || 'UNKNOWN',
        spend,
        impressions,
        reach,
        clicks,
        ctr: impressions ? (clicks / impressions) * 100 : Number(r.ctr || 0),
        cpc: clicks ? spend / clicks : Number(r.cpc || 0),
        cpm: impressions ? (spend / impressions) * 1000 : Number(r.cpm || 0),
        leads_meta: leadsMeta,
        cpl_meta: leadsMeta ? spend / leadsMeta : null,
        compras_meta: comprasMeta,
      };
    });
    return { accountId, conta: { id: conta.id, nome: contaNome, moeda: conta.currency || 'BRL' }, campanhas: rows };
  } catch (e) {
    return { accountId, erro: e.message, campanhas: [] };
  }
}

async function buscarCampanhas({ since, until } = {}) {
  const { contas } = configMetaAds();
  const hasAnyToken = !!String(process.env.META_ADS_TOKEN || process.env.META_ADS_TOKENS || process.env.META_ADS_TOKEN_2 || '').trim();
  if (!contas.length && !hasAnyToken) return { configurado: false, motivo: 'Adicione META_ADS_TOKEN e META_AD_ACCOUNT_ID na Vercel.' };
  if (!contas.length) return { configurado: false, motivo: 'Falta META_AD_ACCOUNT_ID na Vercel (pode separar várias contas por vírgula).' };
  if (!hasAnyToken) return { configurado: false, motivo: 'Falta META_ADS_TOKEN na Vercel (permissão ads_read).' };

  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  const ini = since || new Date(Date.now() - 30 * 86400e3 - 3 * 3600e3).toISOString().slice(0, 10);
  const fim = until && until <= hoje ? until : hoje;

  const resContas = await Promise.all(contas.map(c => buscarUmaConta(c, ini, fim)));
  const rows = resContas.flatMap(r => r.campanhas || []).sort((a, b) => b.spend - a.spend);
  const contasOk = resContas.filter(r => r.conta).map(r => r.conta);
  const erros = resContas.filter(r => r.erro).map(r => ({ conta: r.accountId, erro: r.erro }));

  if (!contasOk.length && erros.length) {
    return { configurado: true, erro: erros.map(e => `${e.conta}: ${e.erro}`).join(' | '), periodo: { since: ini, until: fim }, campanhas: [], erros };
  }

  const tot = rows.reduce((s, r) => ({
    spend: s.spend + r.spend,
    impressions: s.impressions + r.impressions,
    reach: s.reach + r.reach,
    clicks: s.clicks + r.clicks,
    leads_meta: s.leads_meta + r.leads_meta,
  }), { spend: 0, impressions: 0, reach: 0, clicks: 0, leads_meta: 0 });

  return {
    configurado: true,
    conta: contasOk.length === 1 ? contasOk[0] : { id: contasOk.map(c => c.id).join(','), nome: `${contasOk.length} contas (${contasOk.map(c => c.nome).join(' · ')})`, moeda: contasOk[0]?.moeda || 'BRL' },
    contas: contasOk,
    erros,
    periodo: { since: ini, until: fim },
    totais: {
      ...tot,
      ctr: tot.impressions ? (tot.clicks / tot.impressions) * 100 : 0,
      cpc: tot.clicks ? tot.spend / tot.clicks : 0,
      cpm: tot.impressions ? (tot.spend / tot.impressions) * 1000 : 0,
      cpl_meta: tot.leads_meta ? tot.spend / tot.leads_meta : null,
    },
    campanhas: rows,
  };
}

module.exports = { configMetaAds, buscarCampanhas, graphGet };
