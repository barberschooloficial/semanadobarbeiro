// Garante que integrações externas não travem a resposta ao lead
function comTimeout(promise, ms) {
  return Promise.race([promise.catch(() => null), new Promise(r => setTimeout(() => r(null), ms))]);
}

// Horário de Brasília em texto (ex.: "seg, 02/11 às 08h")
function quando(iso) {
  const d = new Date(iso);
  const f = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return f.format(d);
}

// Relógio do sistema. Em produção é o horário real; no modo local o painel de testes pode simular outro momento.
function agora() {
  return Date.now() + (process.env.SDB_LOCAL === '1' ? Number(process.env.SDB_OFFSET_MS || 0) : 0);
}

// Decodifica UTMs duplamente codificadas (ex.: Meta Ads %5BCP%5D+... ou [CP]+[SB-07])
function decUtm(v) {
  if (v == null) return null;
  let s = String(v).trim();
  if (!s) return null;
  if (/%[0-9a-f]{2}|\+\[|\]\+/i.test(s)) {
    s = s.replace(/\+/g, ' ');
    for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(s); i++) {
      let limpo = s;
      for (let k = 0; k < 4; k++) {
        try { limpo = decodeURIComponent(limpo); break; }
        catch { limpo = limpo.replace(/%[0-9a-f]{0,2}$/i, ''); }
      }
      if (limpo === s) break;
      s = limpo;
    }
  }
  return s.replace(/\s+/g, ' ').trim() || null;
}

// Extrai o ID de 11 caracteres de links do YouTube (watch, youtu.be, shorts, embed, live) ou ID direto
function youtubeId(url) {
  const s = String(url || '').trim();
  if (!s) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    const host = u.hostname.replace(/^www\./, '').toLowerCase();
    let id = null;
    if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (/(^|\.)youtube\.com$|youtube-nocookie\.com$/.test(host)) {
      id = u.searchParams.get('v') || u.pathname.match(/^\/(?:embed|shorts|live|v)\/([A-Za-z0-9_-]{11})/)?.[1] || null;
    }
    return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  } catch { return null; }
}

// Busca a duração real de um vídeo no YouTube (em minutos inteiros)
async function youtubeDuracaoMin(id) {
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(String(id))) return null;
  try {
    const r = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(3500),
      headers: { 'Accept-Language': 'pt-BR,pt;q=0.9' },
    });
    if (!r.ok) return null;
    const html = await r.text();
    const m = html.match(/"lengthSeconds":"(\d+)"/);
    if (!m) return null;
    const sec = Number(m[1]);
    return sec > 0 ? Math.max(1, Math.round(sec / 60)) : null;
  } catch { return null; }
}

// Sincroniza duracao_min das aulas em sdb_aulas com a duração real no YouTube (cache de 24h)
let aulasSyncMemAt = 0;
async function sincronizarDuracoesAulas(db, cfg, aulas, forcar = false) {
  if (!Array.isArray(aulas) || !aulas.length) return aulas;
  const ult = Math.max(aulasSyncMemAt, Date.parse(cfg?.aulas_duracao_sync_em || '') || 0);
  if (!forcar && ult && Date.now() - ult < 86400e3) return aulas;
  if (!forcar && process.env.SDB_LOCAL === '1') return aulas;
  aulasSyncMemAt = Date.now();
  const atualizadas = await Promise.all(aulas.map(async (a) => {
    if (!a.youtube_id) return a;
    const realMin = await youtubeDuracaoMin(a.youtube_id);
    if (realMin && realMin !== Number(a.duracao_min || 0)) {
      await db.update('sdb_aulas', `id=eq.${a.id}`, { duracao_min: realMin }).catch(() => {});
      return { ...a, duracao_min: realMin };
    }
    return a;
  }));
  await db.upsert('sdb_config', { chave: 'aulas_duracao_sync_em', valor: new Date().toISOString() }, 'chave').catch(() => {});
  return atualizadas;
}

module.exports = { comTimeout, quando, agora, decUtm, youtubeId, youtubeDuracaoMin, sincronizarDuracoesAulas };
