---
name: luniumpay-custody
description: "Receber Pix em saldo em reais na LuniumPay (sem carteira fixa), separar por cliente com subcontas, sacar em cripto para uma rota do catálogo, transferir entre subcontas e pagar Pix com o saldo (POST /payouts, liberado por conta: saque_pix_disponivel). Use quando o dono do app não tem carteira, quer acumular e sacar depois, opera marketplace/plataforma com vários clientes finais, ou precisa entender retenção, carência, a taxa do Pix com saldo e em_manutencao/saque_indisponivel. EN: Receive Pix into a BRL custody balance (no fixed wallet), per-customer sub-accounts, withdraw as crypto to a catalog route, internal transfers, pay Pix from the balance (enabled per account). Use for marketplaces/platforms or owners without a wallet."
license: MIT
metadata:
  version: "3.1.0"
  api: "1.59.0"
---

# Custódia: Pix entra em reais, sai como você quiser

Base `https://api.luniumpay.com`, header `X-API-Key` (chave gerada no painel, guardada com
`node luniumpay/scripts/chave.mjs`). Valores em centavos inteiros. Em produção, a cobrança exige a conta
liberada (`key.cashin_enabled`; senão 403 `recebimento_sem_autorizacao`) e, em conta nova, o upgrade de
conta (`verificacao_titular`; senão 403 `verificacao_titular_pendente`).

## Receber em saldo
`POST /cashin/charge` com `"destino": "saldo"`, `amount_cents`, `payer_tax_number`
(do pagador, dígito verificador validado no seu app), `external_id` e opcional `customer_ref`
(subconta = seu cliente final). Sem `asset`/`chain`/`payout_address`. QR e acompanhamento
iguais a `luniumpay-pix-charge`. Crédito líquido em `net_cents`; aparece em
`GET /saldo?customer_ref=…` quando `status=paid` e `settlement_status=sent`.

## Ler saldo
- `GET /saldo` (casa) ou `GET /saldo?customer_ref=cliente-42` → `disponivel_cents` (paga o saque em cripto
  e a transferência), `disponivel_pix_cents` (paga o Pix com saldo), `bloqueado_cents`,
  `proximas_liberacoes[]` (`valor_cents`, `disponivel_em`), `carencia_ate` (fim da carência, ou `null`),
  `carencia_horas`; Pix com saldo: `saque_pix_disponivel`, `saque_pix_situacao`, `pix_rules`
  (`min_amount_cents`, `max_amount_cents`), `saque_fee_total_bps` (a taxa total, já com a comissão do
  parceiro; `saque_fee_bps` é só a parte da Lunium; `saque_taxa_estimada_cents` é legado e vem 0); saque em
  cripto: `saque_cripto_conversao_fee_bps` (taxa da conversão).
- `GET /saldo/clientes` (subcontas paginadas), `GET /saldo/consolidado` (casa + clientes),
  `GET /saldo/extrato` (ledger ou operações agrupadas).

## Retenção: duas camadas, nenhuma é falha
1. **Faixa do pagador** (decidida na criação do QR): `hold_hours` no `POST /cashin/charge` (`held_hours`/`held`
   no status e nos webhooks), `liberar_em` e, quando gravado, `hold_reason` (`new_payer` = CPF/CNPJ novo ·
   `new_account` = conta nova) na criação, no status e nos webhooks (`cashin.held`). Pagador estreante acima
   da faixa instantânea espera; o teto e a faixa sobem com o histórico (`GET /cashin/limits?payer_tax=`).
   Conta nova (`conta_nova` em `GET /keys/me`): nos primeiros 30 dias da conta, todo Pix acima de R$ 100,00
   (`conta_nova.acima_cents`) fica retido pelo menos 24 h, de qualquer pagador, mesmo CPF/CNPJ já aprovado;
   mostre `conta_nova.aviso`.
   Retenção na confirmação do Pix aparece em `delay_until` (status `delayed`).
2. **Carência do saldo** (decidida no crédito): o valor entra em `bloqueado_cents` com data em
   `proximas_liberacoes[].disponivel_em` e `carencia_ate`; webhooks `saldo.congelado` →
   `saldo.liberado`. O saque em cripto usa só `disponivel_cents`; o Pix com saldo, só `disponivel_pix_cents`.
Mostre "EM RETENÇÃO" com a data de liberação no horário de Brasília (motivo só com `hold_reason`), não
peça outro Pix, não recrie a cobrança. Só a camada 2 aparece no sandbox (cenário `held`); a camada 1 só em
produção.

## Sacar em cripto (sem teto comercial por valor)
`POST /saldo/sacar-cripto`:
```json
{"amount_cents": 50000, "asset": "usdt", "chain": "polygon",
 "payout_address": "<carteira do dono>", "tax_number": "<CPF/CNPJ do dono do saldo>",
 "customer_ref": "cliente-42", "external_id": "saque-2026-10-24-01",
 "max_debited_cents": 51500}
```
- `asset` minúsculo e `chain` de uma rota `entregavel: true` de `GET /cashin/catalog` (aliases aceitos:
  `trc20`, `erc20`, `bep20`, `sol`, `base`…). A criação revalida a rota: `rede_indisponivel`/`asset_invalido`
  → ofereça outra rota do catálogo. `payout_tag` obrigatório em
  redes com memo (XRP, XLM, TON…), senão 400 `memo_obrigatorio`. Não há prévia pública de saque.
- `max_debited_cents` protege contra débito maior que o esperado (409 `taxa_alterada`, nada é debitado); não
  fixa cotação nem quantidade mínima de cripto.
- Resposta: `debited_cents` (valor + comissão de saque do parceiro, `partner_saque_fee_bps`, quando houver),
  `fee_cents` (hoje 0: a taxa da Lunium está na conversão, `saque_cripto_conversao_fee_bps`),
  `settlement_status` (`sending` → `sent`; `incerto` = conciliar, não repetir).
- Respeita saldo livre, mínimos da rota (`withdrawMin`) e carência; não herda o teto do Pix.

## Pagar Pix com o saldo (payout) — liberado por conta
Antes de oferecer, leia `GET /saldo`: só `saque_pix_disponivel: true` libera o `POST /payouts` (produção
`padrao_producao`, ou `sandbox`). Senão, `saque_pix_situacao` diz o motivo, que é situação da conta, não do
serviço: `manutencao` (ainda não liberado para a conta → 503 `em_manutencao`), `indisponivel` (indisponível no
momento → 503 `saque_indisponivel`; tente em minutos) ou `desligado` (produto não habilitado). Os dois 503 vêm
com `acao: esperar` e não criam nem debitam nada: não repita em laço. Enquanto isso: sacar em cripto (acima) e
pagar o Pix pela carteira USDT (`luniumpay-usdt-wallet`) ou pela venda de cripto (`luniumpay-crypto-sale`).

`POST /payouts` `{"amount_cents": 5000, "pix_key": "<chave>", "pix_key_type": "cpf",
"tax_number": "<CPF/CNPJ do recebedor>", "customer_ref": "cliente-42",
"external_id": "pg-fornecedor-77", "max_debited_cents": 5350}`
- Valor de `pix_rules.min_amount_cents` (hoje R$ 6,00) a `pix_rules.max_amount_cents` (hoje R$ 6.000,00) por
  Pix, sujeito a limites menores da conta; sai do `disponivel_pix_cents` da casa ou da subconta.
- Taxa: `fee_cents = ceil(amount_cents × saque_fee_total_bps / 10000)`, sem tarifa fixa por Pix
  (`saque_tarifa_pix_inclusa: true`). Hoje 5% com tudo incluído até 1% de comissão do parceiro; acima, 4% mais a
  comissão: leia `saque_fee_total_bps` da API e mostre ao cliente só a taxa total. Débito ANTES do envio:
  `amount_cents + fee_cents` (ex.: Pix de R$ 100,00 a 5% = R$ 105,00). `max_debited_cents` (opcional) limita o
  débito: passou → 409 `taxa_alterada` e nada é criado; confirme a nova taxa com o usuário.
- `tax_number` obrigatório com chave de e-mail, telefone ou aleatória; derivável de chave CPF/CNPJ. A chave
  volta no formato canônico (e-mail e aleatória em minúsculas): não compare letra por letra.
- `GET /payouts/{id}` → `status` `processing` → `sent` (envio confirmado) · `failed` (o Pix não saiu; valor e
  taxa voltam ao saldo) · `refunded` (o banco de quem recebeu devolveu; conferida a devolução, valor e taxa
  voltam). `processing` não é pagamento concluído: não repita. `e2e`, `paid_at`, `receiver_name`,
  `receiver_tax_number` e `verify_url` podem vir `null` até a confirmação; o `payout.sent` pode chegar sem
  `e2e` (ele entra depois no `GET`). A criação não gera webhook. Histórico: `GET /payouts` → `payouts[]`;
  recuperação: `GET /payouts?external_id=`.
- Recusas sem débito: 400 `valor_abaixo_do_minimo` (traz `min_brl_cents`) · `valor_acima_do_teto` ·
  `pix_key_invalida` · `tax_number_invalido`; 402 `saldo_insuficiente` (`saldo.disponivel_pix_cents`,
  `taxa_cents`, `total_cents`); 403 `conta_bloqueada` · `payout_nao_liberado` · `pix_key_bloqueada` ·
  `limite_diario_recebedor` · `mandate_*` · `limite_diario` (teto diário da chave ou do mandato: leia `limits`
  e espere a virada do dia, meia-noite de Brasília); 423 `carencia_primeiro_deposito` (primeiro depósito ainda
  em carência: mostre `libera_em`); 409 `pix_identico_em_andamento` (consulte pelo `external_id`
  original) · `pix_repetido_recente` (`acao: parar`; traz `payout_id` e `recovery_endpoint`) · `taxa_alterada`
  · `em_processamento` · `external_id_divergente`; 429 `muitas_tentativas` (espere e repita com o mesmo
  `external_id`). 503 `idempotencia_indisponivel`: consulte o mesmo `external_id`, não crie outro. 500/502
  `resultado_indeterminado` (`acao: parar`): consulte (`payout_id` ou `external_id`) antes de qualquer nova
  tentativa.
- 11 dígitos: envie `pix_key_type` (`cpf` ou `phone`).

## Mover entre subcontas (sem Pix)
`POST /saldo/transferir` `{"from_customer_ref": "casa", "to_customer_ref": "cliente-42",
"amount_cents": 1000, "descricao": "bônus", "external_id": "tr-001"}`.

## Comissão do parceiro (se você revende)
`GET /comissao`, `GET /comissao/extrato`, `POST /comissao/sacar`. Comissão só sobre
operação liquidada; Pix retido, contestado ou devolvido nunca gera comissão.

## Webhooks
`cashin.paid` → `cashin.settled` (crédito), `cashin.held`, `saldo.congelado`, `saldo.liberado`,
`saldo.transferido`, `payout.sent|failed|refunded`.

## Sandbox
Cenários do saldo (`sandbox_scenario`): `success`, `delayed`, `held`, `expired`, `refunded`,
`failed`, `payer_mismatch`, `settlement_failed`, `settlement_uncertain`, `provider_unavailable`.
Payout: `success`, `delayed`, `failed`, `refunded`, `settlement_failed`, `settlement_uncertain`,
`provider_unavailable`. Saque cripto: `success`, `delayed`, `settlement_failed`,
`settlement_uncertain`, `route_unavailable`, `provider_unavailable`. Estado incerto (`settlement_uncertain`)
fecha com `POST /sandbox/operations/{id}/resolve` `{"outcome": "sent"}` (cobrança, saque do saldo ou payout:
ids `<tipo>_sbx_<24 hex>`). O payout de teste segue a regra de produção (taxa `saque_fee_total_bps`, mínimo
R$ 6,00). A escada por pagador fica desligada no sandbox (teto fixo, sem `limite_do_pagador`).
Prova: `node scripts/smoke-custody.mjs` (lê a `lun_test_` do ambiente ou do `.env`) cobra em saldo, simula o Pix, mostra a carência do
cenário `held`, transfere, faz um payout e um saque em cripto, tudo fictício.
