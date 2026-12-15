#!/usr/bin/env node
// Off-ramp no SANDBOX: catálogo → prévia → ordem → aceite → depósito simulado → Pix pago com E2E. Dinheiro fictício.
// Uso: LUNIUM_API_KEY=lun_test_... node smoke-cashout.mjs [asset=USDT] [network=polygon] [centavos=.00]
//      O par precisa estar no catálogo de venda (GET /catalog: fast ou convert). O cenário sai dos centavos do
//      valor em reais (a ordem usa brl_amount 100.XX): .00 sucesso · .01 demora (MANUAL_REVIEW ~40 s, depois conclui)
//      · .02 falha · .03 cotação vence antes do aceite · .04 recusa por limite · .05 lento (~2 min)
//      · .06 recusa na liquidação do Pix · .07 primeiro aceite 503 (repetir a MESMA chamada) · .08 limite do pagador.
//      Ex.: node smoke-cashout.mjs USDT polygon .02   (prova o caminho de falha)
// Sem LUNIUM_API_KEY no ambiente, lê lun_test_ de .env.local/.env. Recusa chaves de produção.
import { readFileSync } from 'node:fs';
// Chave de TESTE: do ambiente ou do .env.local/.env da pasta atual (só lun_test_). A API não cria chave:
// gere no painel (https://parceiros.luniumpay.com → "Conta real e testes" → "Acessar testes" → "Chaves de API")
// e guarde com `node luniumpay/scripts/chave.mjs`.
function chaveDeTeste() {
  if (process.env.LUNIUM_API_KEY) return process.env.LUNIUM_API_KEY.trim();
  for (const f of ['.env.local', '.env']) {
    try { const m = readFileSync(f, 'utf8').match(/^[ \t]*(?:export[ \t]+)?LUNIUM_API_KEY[ \t]*=[ \t]*["']?(lun_test_[0-9a-f]{48})/m); if (m) return m[1]; } catch {}
  }
  return null;
}
const SEM_CHAVE = 'Sem chave de teste. Gere no painel (https://parceiros.luniumpay.com, entre com Google → "Conta real e testes" → '
  + '"Acessar testes" → "Integração por API" › "Chaves de API") e guarde com node luniumpay/scripts/chave.mjs, '
  + 'ou exporte LUNIUM_API_KEY=lun_test_… . A API não cria chave (403 sandbox_somente_no_painel).';
let key = chaveDeTeste();
if (!key) { console.error(SEM_CHAVE); process.exit(2); }
const BASE = 'https://api.luniumpay.com';
const asset = (process.argv[2] || 'USDT').toUpperCase();
const network = (process.argv[3] || 'polygon').toLowerCase();
const centavos = String(process.argv[4] || '.00').replace(/^\./, '').padStart(2, '0');
if (!/^0[0-8]$/.test(centavos)) { console.error('Cenário: use os centavos .00 a .08 (ex.: .02). Veja https://docs.luniumpay.com/sandbox (Cenários de cripto → PIX).'); process.exit(2); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const MAX_TENTATIVAS = 4;
// Erro da API: decide por `retryable`. true → espera `retry_after_s` (ou Retry-After; sem prazo, espera crescente
// limitada) e repete a MESMA chamada, com teto de tentativas; numa criação, `recuperar` consulta antes pelo
// external_id e, se a ordem já nasceu, segue com ela sem repetir. false ou ausente → não repete aqui (segue `acao`).
async function call(path, init = {}, recuperar) {
  for (let i = 1; ; i++) {
    const r = await fetch(BASE + path, { ...init, headers: { 'Content-Type': 'application/json', ...(key ? { 'X-API-Key': key } : {}) } });
    const b = await r.json().catch(() => ({}));
    if (r.ok) return b;
    if (b.retryable === true && i < MAX_TENTATIVAS) {
      const prazo = Number(b.retry_after_s) || Number(r.headers.get('retry-after')) || 2 ** i;
      const espera = Math.min(prazo, 60);
      console.log(`  ${r.status} ${b.erro || ''} (acao=${b.acao || '-'}, retryable): espera ${espera} s e ${recuperar ? 'consulta pelo external_id antes de repetir' : 'repete a MESMA chamada'}`);
      await sleep(espera * 1000);
      const achou = recuperar ? await recuperar().catch(() => null) : null;
      if (achou) return achou;
      continue;
    }
    const e = new Error(`${init.method || 'GET'} ${path} → ${r.status} ${b.erro || ''} (acao=${b.acao || '-'}, retryable=${b.retryable ?? '-'}): ${b.detail || ''}${b.request_id ? ' | request_id ' + b.request_id : ''}`);
    e.body = b; throw e;
  }
}
if (key && !key.startsWith('lun_test_')) { console.error('Recusado: só chave de sandbox (lun_test_).'); process.exit(2); }

const cat = await call('/catalog');
const emFast = (cat.fast || []).some(r => r.asset?.toUpperCase() === asset && r.network?.toLowerCase() === network);
const emConvert = (cat.convert || []).some(r => r.asset?.toUpperCase() === asset && (r.networks || []).map(n => n.toLowerCase()).includes(network));
if (!emFast && !emConvert) {
  console.error(`${asset}/${network} não está no catálogo de venda (GET /catalog). Use um par de fast[] ou convert[] (ex.: USDT polygon).`);
  process.exit(2);
}
console.log(`catálogo: ${asset}/${network} ${emFast ? 'em fast' : 'em convert'} (sandbox)`);

// A prévia usa um valor neutro (.00): os centavos de cenário também valem na prévia.
const prev = await call('/cash-outs/preview', { method: 'POST', body: JSON.stringify({ asset, network, brl_amount: '100.00' }) });
console.log(`prévia: R$ ${prev.brl_amount} ≈ ${prev.amount} ${asset} (sem ordem${prev.expires_at ? ', válida até ' + prev.expires_at : ''})`);

const brl = `100.${centavos}`;
const body = { asset, network, brl_amount: brl, pix_key: '12345678909', pix_key_type: 'cpf', external_id: `smoke-co-${Date.now()}` };
const fim = (ok, txt) => { console.log(txt); process.exit(ok ? 0 : 1); };
// Criação: em erro com retryable, consulta pelo external_id antes de cada repetição e depois da última tentativa
// (a ordem pode ter nascido).
const ordemPorExternalId = async () => (await call(`/cash-outs?external_id=${encodeURIComponent(body.external_id)}`)).cash_outs?.[0];
async function criar() {
  try { return await call('/cash-outs', { method: 'POST', body: JSON.stringify(body) }, ordemPorExternalId); }
  catch (e) {
    if (e.body?.retryable !== true) throw e;
    const achou = await ordemPorExternalId();
    if (achou) return achou;
    throw e;
  }
}
let co;
try { co = await criar(); }
catch (e) {
  const esperada = { '04': 'valor_abaixo_do_minimo', '08': 'limite_do_pagador' }[centavos];
  if (esperada && e.body?.erro === esperada) fim(true, `RECUSA ESPERADA na criação: ${e.body.erro} (acao=${e.body.acao}). Nada foi criado; leia limits/agent_guidance e não repita em laço.`);
  throw e;
}
console.log(`ordem: ${co.cashout_id} ${co.state} · envia ${co.amount} ${asset} · recebedor ganha R$ ${co.brl_amount} · expira ${co.expires_at}`);
const again = await call('/cash-outs', { method: 'POST', body: JSON.stringify(body) });
console.log('idempotência:', again.cashout_id === co.cashout_id ? 'OK (mesma ordem)' : 'FALHOU (ordem nova)');

if (centavos === '03') {   // a cotação vence antes do aceite: espera o prazo para provar que o app cota de novo
  const ms = Math.min(Math.max(new Date(co.expires_at).getTime() - Date.now() + 1500, 0), 20000);
  console.log(`cenário .03: esperando ${Math.round(ms / 1000)} s a cotação vencer antes do aceite`);
  await sleep(ms);
}
let acc;
try { acc = await call(`/cash-outs/${co.cashout_id}/accept`, { method: 'POST', body: '{}' }); }
catch (e) {
  if (centavos === '03' && ['cotacao_expirada', 'cotacao_vencida'].includes(e.body?.erro))
    fim(true, `FALHA ESPERADA no aceite: ${e.body.erro} (acao=${e.body.acao}). Crie nova cotação; não repita o aceite antigo.`);
  throw e;
}
console.log(`aceite: ${acc.state} · depósito em ${acc.network}: ${acc.deposit_address}${acc.deposit_tag ? ' · tag ' + acc.deposit_tag : ''}  ← SANDBOX, NÃO ENVIE FUNDOS`);

const terminal = ['COMPLETED', 'FAILED', 'REFUNDED', 'EXPIRED'];
const limite = Date.now() + (centavos === '05' ? 170000 : 90000);
let s = acc;
for (let i = 0; Date.now() < limite; i++) {
  await sleep(3000);
  s = await call(`/cash-outs/${co.cashout_id}`);
  console.log(`estado #${i + 1}: ${s.state}`);
  if (terminal.includes(s.state)) break;
  if (s.state === 'AWAITING_REFUND_ADDRESS') {
    fim(false, 'A ordem pede carteira de devolução: peça ao SEU cliente uma carteira Polygon dele e envie '
      + 'POST /cash-outs/{id}/refund-address. Este smoke não informa carteira por você.');
  }
}
const esperaFalha = ['02', '06'].includes(centavos);
if (s.state === 'COMPLETED') fim(!esperaFalha, `PIX PAGO | e2e: ${s.pix_e2e} | verificar: ${s.verify_url || '-'} | comprovante: ${s.receipt_url || 'ainda não (cashout.receipt_ready)'}`);
fim(esperaFalha && s.state === 'FAILED', `${esperaFalha ? 'FALHA ESPERADA' : 'NÃO CONCLUIU'} | estado final: ${s.state} | motivo: ${s.failure_reason || '-'}`);
