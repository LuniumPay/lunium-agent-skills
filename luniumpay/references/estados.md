# Estados — quando liberar o quê

## Cash-in (`GET /cashin/{id}/status`) — três eixos independentes

| Eixo | Valores | Lê-se como |
|---|---|---|
| `status` | `pending` → `paid` · `delayed` · `under_review` · `expired` · `refunded` · `failed` | o Pix |
| `settlement_status` | `pending` → `sending`/`entregando` → `sent` · `incerto` · `failed` | a entrega (cripto) ou o crédito (saldo) |
| `settlement_proof` | `none` · `broadcast` · `confirmed` · `reported` · `simulated` | evidência da entrega |

- **Liberar produto (destino cripto):** `paid` **e** `sent`. Para rastro: `settlement_tx_hash`, `settlement_tx_url`, `proof=confirmed`.
- **Liberar produto (destino saldo):** `paid` e `sent`; o crédito aparece em `GET /saldo` (`disponivel_cents`). Pode haver carência: `bloqueado_cents`, `proximas_liberacoes[]` (`valor_cents`, `disponivel_em`), `carencia_ate`; webhooks `saldo.congelado` → `saldo.liberado`. A cobrança em si pode mostrar `held: false` e mesmo assim o crédito ficar em carência: leia o saldo.
- **Retenção** (não é falha; não peça outro Pix, não recrie a cobrança). Duas origens, campos diferentes:
  - local (decidida na criação do QR): `hold_hours > 0` na criação; no status e nos webhooks, `held_hours > 0` /
    `held: true`; com `liberar_em` e o motivo em `hold_reason` quando
    gravado — `new_payer` (CPF/CNPJ novo: ainda não cumpriu a retenção inicial) ou `new_account` (conta nova:
    nos primeiros 30 dias da conta, todo Pix acima de R$ 100,00 fica retido pelo menos 24 h, de qualquer
    pagador, mesmo CPF/CNPJ já aprovado; números em `conta_nova` de `GET /keys/me`). Quando as duas regras
    seguram, vale a maior. Sem `hold_reason`, mostre só horas e data: **nunca deduza o motivo**.
  - na confirmação do Pix: `delay_until` (ou `status: delayed`).
  - Como dizer ao pagador: "Pix recebido · EM RETENÇÃO · liberação em {liberar_em no horário de Brasília}";
    com `new_payer`, acrescente "CPF/CNPJ novo no sistema: todo CPF/CNPJ novo passa por uma retenção inicial."
    Nunca mostre "liquidando" ou "entregando" para cobrança retida.
- `delayed`: confirmação do Pix demorando. Espere; o estado final chega por webhook/status.
- `under_review`: análise de risco. Espere. Não repita.
- `incerto`: conciliação em curso. Mostre o estado e aguarde; nunca anuncie entrega nem recrie a cobrança.
- `refunded`: Pix devolvido ao pagador (`refund_reason`, `refund_reason_detail`). Comunique; não há entrega.
- `expired`: ninguém pagou até `expires_at`. Nova intenção = novo `external_id`.
- `broadcast` ≠ falha: tx informada sem confirmação registrada. Ausência de confirmação não prova nada.
- `trilho` é informativo, não é promessa de prazo nem campo para decidir.
- `e2e`: identificador do Banco Central. Prova pública em `GET /v1/verificar/{e2e}`.

## Cash-out (`GET /cash-outs/{id}` → `state`)
`QUOTE_CREATED → AWAITING_DEPOSIT → DEPOSIT_DETECTED → DEPOSIT_CONFIRMED → SELLING → SOLD → FORWARDING → PAYING_OUT → COMPLETED`
- Só `COMPLETED` conclui. `pix_e2e`, `receipt_url`, `receipt_pdf_url`, `verify_url` aparecem aí (o comprovante pode vir depois: `cashout.receipt_ready`).
- `DELAYED`, `PROCESSING`, `PAYING_OUT`, `MANUAL_REVIEW`: em andamento. **Nenhum autoriza novo depósito.**
- `AWAITING_REFUND_ADDRESS` (`refund_address_required: true`, `refund_network`, `refund_asset`): peça ao cliente a carteira Polygon dele (do próprio cliente) e envie `POST /cash-outs/{id}/refund-address {"refund_address"}`. A devolução sai em USDT na Polygon, só para carteira autorizada; a carteira da criação só vale para a devolução automática em venda na Polygon e a carteira gravada não troca. `deposit_from` é informativo; nunca "devolver para a origem".
- `REFUNDING_CRYPTO` / `REFUNDING` → `REFUNDED` (`refund_tx_hash`, ativo e valor reais da devolução). `provider_return_txid` não é devolução ao cliente.
- `EXPIRED` (cotação venceu sem depósito) · `FAILED`.

## Payout Pix com saldo (`GET /payouts/{id}` → `status`)
`processing` → `sent` (envio confirmado) · `failed` (o Pix não foi concluído; valor e taxa voltam ao saldo) · `refunded`
(o banco de quem recebeu devolveu depois de pago; conferida a devolução, valor e taxa voltam ao saldo). Débito acontece
ANTES do envio (valor + taxa, do `disponivel_pix_cents`). `processing` não é pagamento concluído: não repita o saque.
Os campos de prova (`e2e`, `paid_at`, `receiver_name`, `receiver_tax_number`, `verify_url`) podem vir `null` até a
confirmação; o `payout.sent` pode chegar sem `e2e` (ele entra depois em `GET /payouts/{id}`). A criação não gera webhook.
O Pix com saldo é liberado por conta: antes de criar, `saque_pix_disponivel: true` em `GET /saldo`; senão
`saque_pix_situacao` diz o motivo (`manutencao` → 503 `em_manutencao`; `indisponivel` → 503 `saque_indisponivel`;
nada criado nem debitado). Consultas e comprovantes de payouts anteriores seguem; o sandbox simula com a regra de produção.

## Saque do saldo em cripto (`POST /saldo/sacar-cripto` → `settlement_status`)
Mesmo eixo do cash-in: `sending` → `sent` · `incerto` · `failed`. `debited_cents` = valor + taxa. Sem teto comercial por valor; respeita saldo livre, mínimos da rota e carência.

## Carteira USDT (`GET /carteira-usdt/payments/{id}`)
`status` + `final: true|false`. Com `final: true` leia `pix_e2e`, `receipt_url` ou `error`. Depósito: `GET /carteira-usdt/deposits` → `waiting` → `confirming` → `available` (creditado) · `expired`.
Saque de volta: `GET /carteira-usdt/withdrawals/{id}` (ou `/withdrawals/external/{external_id}` depois de um timeout) até o estado final.

## Webhooks correspondentes
`cashin.paid` (Pix pago, NÃO entregue) → `cashin.settled` (entregue/creditado). `cashin.held`, `cashin.delayed`, `cashin.expired`, `cashin.failed`, `cashin.refunded`, `cashin.settlement_failed`.
`cashout.*` espelha os estados acima (`cashout.confirming` traz `confirmations`/`confirmations_required` em redes de espera longa). `payout.sent|failed|refunded`. `saldo.congelado|liberado|transferido`.
Carteira: `wallet.deposit_credited`, `wallet.payment_completed`, `wallet.payment_failed`, `wallet.withdrawal.completed`, `wallet.withdrawal.failed`. Teste: `webhook.test`.
Eventos de cash-in levam `hold_reason` quando houver. Evento desconhecido = no-op (a lista cresce sem aviso).
Webhook avisa; status manda: releia antes de liberar.
