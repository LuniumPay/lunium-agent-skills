---
name: luniumpay-usdt-wallet
description: "Carteira USDT/USDC na LuniumPay — depositar stablecoin em várias redes, manter saldo em cripto e pagar Pix com ele por chave Pix ou Pix Copia e Cola, com cotação, reserva e comprovante. Use quando o dono do app quer pagar contas, fornecedores ou clientes em Pix usando USDT que já possui, sem converter antes. EN: USDT/USDC wallet at LuniumPay: deposit stablecoin on several networks, hold a crypto balance and pay Pix from it by key or copy-and-paste, with quote, reserve and receipt."
license: MIT
metadata:
  version: "3.1.0"
  api: "1.59.0"
---

# Carteira USDT: saldo em stablecoin, Pix pago com ele

Confira `enabled`, `payments_enabled` e `withdrawals_enabled` em `GET /carteira-usdt`: cada parte tem
disponibilidade própria, separada do saldo em reais. É o caminho para pagar Pix (chave ou copia e cola) com o
USDT/USDC que o dono já tem; o Pix com o saldo em reais (`POST /payouts`) é outro produto, liberado por conta
(`saque_pix_disponivel` em `GET /saldo`). Chave do painel, guardada com
`node luniumpay/scripts/chave.mjs`; em conta nova, `lun_live_` só paga depois do upgrade de conta (403
`verificacao_titular_pendente`). Valores em **string decimal** (`"amount": "100"`, `"brl_amount": "250.00"`).

## 1. Ver a carteira
`GET /carteira-usdt` → `enabled`, `payments_enabled`, `withdrawals_enabled`, `balance`
(`available` paga Pix agora, `reserved` preso em cotações, `confirming` em confirmação),
`networks[]` (`network`, `name`, `assets[]`, `eta_minutes`), `min_deposit`, `min_payment_brl`,
`deposit_validity_hours`, `payment_methods`, `pix_rules` (teto por Pix etc.).

## 2. Depositar
`POST /carteira-usdt/deposits` `{"amount": "100", "network": "tron"}` →
`deposit_id`, `address`, `network`, `accepted_assets`, `amount_to_send`,
`expires_at`, `instructions`. Mostre endereço, rede e prazo **exatamente como
vieram**; nunca gere nem reutilize endereço. `GET /carteira-usdt/deposits` →
`items[]` com `status` `waiting` → `confirming` → `available` (creditado) · `expired`.
`confirming` ainda não é saldo livre.

## 3. Cotar um Pix
`POST /carteira-usdt/quote` com **ou** `{"brl_amount": "250.00", "pix_key": "<chave>",
"pix_key_type": "cnpj"}` **ou** `{"br_code": "000201…"}` (copia e cola: valor e
recebedor vêm do código). Resposta: `usdt_order`, `withdrawal_fee`, `usdt_total`,
`usdt_reserved`, `merchant_name`, `expires_at`, `quote_id`. Mostre o total em
USDT como cotação com validade.

## 4. Pagar
`POST /carteira-usdt/payments` com os mesmos campos da cotação + `external_id`
(e `quote_id` se usou `br_code`). Resposta: `payment_id`, `status`, `final`,
`usdt_debited`, `pix_e2e`, `recipient_name`, `receipt_url`, `error`.
`GET /carteira-usdt/payments/{id}` até `final: true`. Histórico:
`GET /carteira-usdt/payments`; extrato: `GET /carteira-usdt/statement`.

## Sacar USDT de volta
`GET /carteira-usdt/withdrawals/networks` (rotas e mínimos) →
`POST /carteira-usdt/withdrawals/quote` (prévia, sem reserva) →
`POST /carteira-usdt/withdrawals` (confirma, com `external_id`) →
`GET /carteira-usdt/withdrawals/{id}` ou `GET /carteira-usdt/withdrawals/external/{external_id}`
(recupera pela sua referência após timeout). Lista: `GET /carteira-usdt/withdrawals`.

## Webhooks
`wallet.deposit_credited` (depósito virou saldo), `wallet.payment_completed` / `wallet.payment_failed`
(Pix pago com a carteira), `wallet.withdrawal.completed` / `wallet.withdrawal.failed`. Mesmo cadastro e
assinatura de `luniumpay-webhooks`; o webhook avisa, o `GET` do pagamento manda.

## Armadilhas
- Rede errada perde fundos: confirme `network` com o dono antes de mostrar o endereço.
- `saldo_insuficiente` (409): `available` precisa cobrir `usdt_reserved` (ordem + taxa + reserva).
  Leia `balance` e oriente a depositar ou reduzir.
- Piso por Pix (`min_payment_brl`) e teto (`pix_rules`) vêm da API.
- Cotação vence (`expires_at`); recote em vez de insistir.
- `final: false` = em andamento; não pague de novo. Com `error`, leia e informe.
- Copia e cola de valor fixo paga EXATAMENTE o valor do código.

## Sandbox (simulador da carteira)
Com a chave de teste (`lun_test_`), as mesmas rotas `/carteira-usdt` respondem pelo simulador, com as mesmas
formas e estados da produção e nada real. O depósito devolve um endereço fictício
(`SANDBOX-NAO-ENVIE-FUNDOS`: nunca envie fundos) e é creditado sozinho em cerca de 15 s; o Pix pago com esse
saldo conclui em cerca de 15 s, com E2E de teste e `receipt_url: null`. Os centavos escolhem o cenário:
depósito `.02` não chega e expira em cerca de 1 min; Pix `.01` passa cerca de 40 s em `revisao`, `.02` falha
antes do envio e devolve a reserva, `.05` demora cerca de 2 min. Os webhooks `wallet.deposit_credited`,
`wallet.payment_completed` e `wallet.payment_failed` chegam com `sandbox: true`. Prove o fluxo inteiro aqui
antes de usar dinheiro real.
