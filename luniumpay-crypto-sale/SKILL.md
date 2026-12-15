---
name: luniumpay-crypto-sale
description: "Pagar uma chave Pix ou um Pix copia e cola usando cripto (cash-out da LuniumPay) — cotação, aceite, depósito on-chain e Pix com comprovante E2E. Use quando o usuário quiser transformar USDT/USDC (ou outro ativo do catálogo) em reais numa conta Pix, ou pagar um boleto Pix com cripto. EN: Pay a Pix key or Pix copy-and-paste code with crypto (LuniumPay cash-out): quote, accept, on-chain deposit, Pix paid with a Central Bank receipt. Use to turn USDT/USDC into BRL on a Pix account."
license: MIT
metadata:
  version: "3.1.0"
  api: "1.59.0"
---

# Cash-out: cripto entra, Pix sai

Base `https://api.luniumpay.com`, header `X-API-Key` (chave gerada no painel, guardada com
`node luniumpay/scripts/chave.mjs`). Valores em **string decimal** (`"amount": "25.5"`,
`"brl_amount": "100.00"`); rede no campo **`network`**. Em produção, `key.cashout_enabled` precisa estar
`true` e, em conta nova, a chave `lun_live_` só cria ordem depois do upgrade de conta (senão 403
`verificacao_titular_pendente`, `acao: parar`). A venda não depende da liberação de cobranças Pix.
**Nunca peça CPF/CNPJ de quem recebe** além da própria chave Pix: a venda não exige documento.

## 0. Catálogo (`GET /catalog`, diferente de `/cashin/catalog`)
- `fast[]` → `{asset, network}` com rota direta (ex.: USDT/polygon).
- `convert[]` → `{asset, networks[], min, max, precision, deposit_eta[]}`: o par vale se
  `network` estiver em `networks`. `deposit_eta` dá confirmações e prazo por rede.
- `dex.chains[]` → tokens long-tail por contrato: `GET /catalog/dex?chain=<chain>` devolve
  `tokens[].address`; envie como `token_address` em `POST /cash-outs` (símbolos repetem, o endereço não).
Par fora do catálogo → `asset_invalido` ou `rede_indisponivel` (ativo retirado do catálogo: `ativo_indisponivel`;
todos com `acao: corrigir`): ofereça outro par, não insista.

## 1. Prévia sem compromisso: `POST /cash-outs/preview`
`{"asset": "USDT", "network": "polygon", "brl_amount": "100.00"}` (ou `amount`, ou `br_code`;
exatamente um dos três; sem `pix_key`). Devolve `amount`, `brl_amount`, `expires_at`. Não cria
ordem, não reserva nada. Use para mostrar o preço antes de pedir a chave Pix.

## 2. Cotar e criar a ordem: `POST /cash-outs`
`asset`, `network`, `external_id` (persistido ANTES; idempotente: mesmo id = mesma ordem) e:
- `brl_amount` (o recebedor recebe exato) **ou** `amount` (quanto cripto o cliente envia), mais
  `pix_key` + `pix_key_type` (`cpf`, `cnpj`, `email`, `phone`, `random`); **ou**
- `br_code` completo para pagar uma cobrança Pix existente ou um boleto (valor e recebedor vêm do código;
  `merchant_name` na resposta). Boleto que já tem ordem nesta conta → 409 `boleto_ja_pago` ou
  `boleto_em_pagamento` com `acao: conferir`: não crie outra ordem; acompanhe o `cashout_id` da resposta.
Resposta: `cashout_id`, `state: "QUOTE_CREATED"`, `amount`, `brl_amount`, `expires_at`,
`reserve_brl`. Ainda sem endereço.

## 3. Aceitar: `POST /cash-outs/{id}/accept`
Trava a cotação e devolve `deposit_address`, `network`, `deposit_tag` (quando houver),
`state: "AWAITING_DEPOSIT"`. Mostre exatamente como veio; nunca invente, complete ou reutilize
endereço de outra ordem. `cotacao_expirada`, ou 409 `cotacao_vencida` (`acao: cotar_de_novo`,
`retryable: false`) → crie nova cotação (novo `POST /cash-outs`) e aceite dentro do prazo; nunca repita o aceite
antigo.

## 4. Cliente deposita, você acompanha: `GET /cash-outs/{id}`
Valor EXATO cotado, rede exata, memo/tag se exigido. Acompanhe `state` até `COMPLETED`:
`pix_e2e`, `verify_url`, `receipt_url`, `receipt_pdf_url` (o comprovante pode chegar depois:
webhook `cashout.receipt_ready`). Histórico: `GET /cash-outs` → `cash_outs[]`.

## Estados
`QUOTE_CREATED → AWAITING_DEPOSIT → DEPOSIT_DETECTED → DEPOSIT_CONFIRMED → SELLING/SOLD/FORWARDING → PAYING_OUT → COMPLETED`.
Desvios: `DELAYED`, `PROCESSING`, `MANUAL_REVIEW`, `AWAITING_REFUND_ADDRESS`,
`REFUNDING`/`REFUNDING_CRYPTO` → `REFUNDED`, `EXPIRED`, `FAILED`.

## Devolução (quando a venda não pôde concluir)
`state: "AWAITING_REFUND_ADDRESS"` com `refund_address_required: true` (webhook
`cashout.awaiting_refund_address`): peça ao SEU cliente uma carteira Polygon dele (`refund_network`/
`refund_asset` dizem rede e ativo) e envie `POST /cash-outs/{id}/refund-address`
`{"refund_address": "0xSUA_CARTEIRA_POLYGON"}` (marcador: troque pela carteira do cliente; nunca use um
exemplo). A ordem segue `REFUNDING → REFUNDED` (`refund_tx_hash`). `deposit_from` é informativo: nunca
devolva "para a origem" (pode ser carteira em plataforma de terceiros). O valor e o ativo devolvidos vêm na
ordem (`refund_amount`, `refund_asset`, `refund_network`, `refund_tx_hash`): mostre o que a API diz, não
calcule por conta própria. Em `FAILED`, mostre `failure_reason` quando vier.

Desde 30/11/2026: a devolução sai em USDT na rede Polygon e só para carteira autorizada. A
`refund_address` enviada na criação continua validada no formato da rede da venda, mas só autoriza a
devolução automática quando a venda é na Polygon. Em venda de outra rede (inclusive Ethereum, BSC e
Base, com endereço `0x…`), a ordem para em `AWAITING_REFUND_ADDRESS` e você envia uma carteira
Polygon. A carteira gravada não é trocada (409 `refund_address_imutavel`): confirme com o cliente
antes. Pela API a chave basta; no painel, informar a carteira pede um código enviado por e-mail.

## Limites
Por transação e por dia por CPF/CNPJ de quem RECEBE o Pix (renova à meia-noite de Brasília): leia
`limits.max_brl_cents` e `limits.max_brl_cents_por_transacao` em `GET /keys/me`. Acima do diário:
`limite_diario_recebedor` (`acao: esperar`). Não divida a venda para contornar.

## Armadilhas
- `MANUAL_REVIEW`, `PAYING_OUT`, `DELAYED`, `PROCESSING` e timeouts NÃO autorizam outro
  depósito. Acompanhe a mesma ordem.
- Erro com `retryable: true` (ex.: `provedor_indisponivel`, `acao=repetir`) → espere `retry_after_s` (ou
  `Retry-After`) e repita a MESMA chamada com o MESMO `external_id`; se era a criação, consulte antes
  `GET /cash-outs?external_id=`. `retryable: false` ou recusa de compliance (`acao=parar`) → NUNCA retente;
  informe a pessoa. Sem prazo na resposta: espera crescente e limitada, nunca laço infinito.
- Depósito de valor diferente do cotado não concilia. Cotação vencida (`expires_at`) → recote.
- 11 dígitos crus são ambíguos (CPF ou telefone): envie sempre `pix_key_type`.
- Cripto é estimativa até a conversão; não prometa câmbio travado além de `expires_at`.

## Sandbox (dinheiro fictício, catálogo sintético)
- Os pares do catálogo de teste simulam a ordem inteira: depois do `accept` o depósito "chega"
  sozinho e a ordem vai a `COMPLETED` com `pix_e2e` de teste (cerca de 14 s). Nunca envie fundos ao
  `deposit_address` de sandbox, mesmo que pareça um endereço real.
- O cenário sai dos centavos do valor (`amount`, ou `brl_amount` na cotação reversa): `.00` sucesso,
  `.01` demora (`MANUAL_REVIEW` por cerca de 40 s, depois conclui), `.02` falha, `.03` a cotação expira
  antes do aceite, `.04` recusa por limite (`limits`), `.05` lento (cerca de 2 min), `.06` recusa na
  liquidação do Pix (`FAILED`, `failure_reason: pagador_recusado_pelo_provedor`), `.07` o primeiro aceite
  responde 503 e o segundo funciona (repita a MESMA chamada), `.08` limite do pagador na criação. A
  prévia também lê os centavos. Matriz em https://docs.luniumpay.com/sandbox (seção "Cenários de cripto →
  PIX"). A venda de cripto não usa
  `sandbox_scenario` nem tem cenário incerto (o `resolve` vale para cobrança, saque do saldo e payout).
- Tokens DEX não são simulados (`/catalog/dex` vem vazio). Prévia funciona.
- Prova pronta: `node scripts/smoke-cashout.mjs [asset network] [.00 a .08]` (padrão `USDT polygon .00`;
  o par precisa estar em `GET /catalog`; lê a `lun_test_` do ambiente ou do `.env`).
