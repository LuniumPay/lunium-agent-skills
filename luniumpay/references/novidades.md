# O que mudou (skill 2.2.0 → 3.1.0 · API 1.45.2 → 1.59.0)

## 3.1.0 (15/12/2026) · API 1.59.0 · revisão 2026-12-15.2

O que a API mudou desde a 1.55.0:
- **1.56.0 (06/12/2026) · Pix com saldo em reais liberado por conta.** `POST /payouts` volta a funcionar na conta
  com `saque_pix_disponivel: true` em `GET /saldo`; `saque_pix_situacao` (mesmos valores de `payout.via` em
  `GET /keys/me`) diz o motivo quando não: `manutencao` (ainda não liberado para a conta, 503 `em_manutencao`),
  `indisponivel` (503 `saque_indisponivel`, tentar em minutos) ou `desligado`. De R$ 6,00 a R$ 6.000,00 por Pix
  (`pix_rules`), debitado do `disponivel_pix_cents`; taxa `saque_fee_total_bps` (7% na data, com tudo incluído até 3%
  de comissão do parceiro; desde 15/12/2026, 5% com tudo incluído até 1%; acima, 4% mais a comissão), `fee_cents = ceil(amount_cents × saque_fee_total_bps / 10000)`;
  `max_debited_cents` opcional (409 `taxa_alterada`); estados `processing` → `sent` · `failed` · `refunded`;
  `payout.sent` pode vir sem `e2e`; recusas novas `valor_acima_do_teto`, `tax_number_invalido`, `pix_key_bloqueada`,
  `pix_identico_em_andamento`, `pix_repetido_recente`, `resultado_indeterminado`; o 402 `saldo_insuficiente` traz
  `saldo.disponivel_pix_cents`, `taxa_cents` e `total_cents`.
- **1.57.0 (11/12/2026) · Conta nova.** Nos primeiros 30 dias da conta, só Pix acima de R$ 100,00 fica retido, pelo
  menos 24 h, de qualquer pagador, mesmo CPF/CNPJ já aprovado; campo novo `conta_nova.acima_cents` (sem ele, a
  regra vale para todo Pix); `instant_available_cents` em `GET /cashin/limits` diz quanto ainda entra na hora.
- **1.58.0 (15/12/2026) · Quando tentar de novo.** Erros trazem `retryable` e, quando há prazo, `retry_after_s`;
  o header `Retry-After` vem também nos 5xx repetíveis.
- **1.59.0 (15/12/2026).** `acao` ganha `conferir` (409 `boleto_ja_pago`/`boleto_em_pagamento` em `POST /cash-outs`:
  acompanhe a ordem indicada, não crie outra) e `cotar_de_novo` (409 `cotacao_vencida` no aceite: nova cotação e
  aceite no prazo). `cotar_de_novo`, `criar_conta_no_painel` e `usar_sandbox_ou_painel` vêm com `retryable: false`.
  No sandbox, a venda de cripto não tem cenário incerto (os cenários dela saem dos centavos do valor) e o
  `resolve` vale para cobrança, saque do saldo e payout (ids `<tipo>_sbx_<24 hex>`). O exemplo de
  `refund_address` virou marcador que a API recusa. E2E: "E" + 31 caracteres (32 no total).

O que a skill passou a ensinar:
- Regra de novas tentativas por `retryable`/`retry_after_s`/`Retry-After`, a tabela completa de `acao` e a
  conduta para `acao` desconhecida (`references/erros.md`, regra 5 do `SKILL.md`); sem prazo, espera crescente e
  limitada no lugar do backoff fixo. As receitas leem `retryable` e `retry_after_s` no tipo de erro.
- Pix com saldo em reais por conta (`luniumpay-custody`); `doctor.mjs` e `go-live.mjs` leem `GET /saldo`.
- Conta nova com o limiar de R$ 100,00 e `conta_nova.aviso`.
- `smoke-cashout.mjs` só com ativos e redes de venda de hoje (padrão USDT polygon), cenário pelos centavos.
- Verificação de E2E: formato `^E[0-9]{20}[A-Za-z0-9]{11}$` e 404 para Pix que a LuniumPay não liquidou.
- `references/mcp.md` sem contagem fixa de tools (consulte `tools/list`).

## 3.0.x (27/11 a 30/11/2026) · API 1.55.0

**3.0.2:** acompanha a documentação 1.55.0 (revisão 2026-11-30.3). Devolução da venda de cripto: sai em USDT na rede
Polygon, só para carteira autorizada; a `refund_address` da criação só autoriza a devolução automática quando a venda é na
Polygon (em outra rede a ordem para em `AWAITING_REFUND_ADDRESS` e pede carteira Polygon); a carteira gravada não troca.

**3.0.1:** acompanha a documentação 1.55.0 (revisão 2026-11-27.1), que passou a dizer o mesmo que esta skill:
chave só pelo painel, `POST /keys` e `POST /keys/sandbox` documentados como 403, códigos novos no contrato.

Integração feita com a skill 2.x? Confira estes pontos, na ordem.

## Quebra: chave só pelo painel (25/11/2026)
- `POST /keys/sandbox` → 403 `sandbox_somente_no_painel`; `POST /keys` → 403 `producao_somente_no_painel`;
  `POST /mesh/agents` e as tools MCP de criação também. Chaves já emitidas seguem valendo.
- A chave de teste e a de produção nascem em https://parceiros.luniumpay.com (entrar com Google) › "Chaves de API".
- Scripts: `chave.mjs` (novo) guarda a chave sem eco; `init.mjs` e os `smoke*.mjs` não criam mais chave (leem do
  ambiente ou do `.env`); `go-live.mjs` não chama `POST /keys`: recebe a `lun_live_` do painel e confere a
  prontidão antes de cadastrar o webhook.

## Quebra: produção de conta nova exige o upgrade de conta (21/11/2026)
- Chave `lun_live_` de conta criada a partir de 19/11/2026 só opera (qualquer escrita, inclusive venda de
  cripto) com a verificação de identidade do titular aprovada: senão 403 `verificacao_titular_pendente`
  (`acao: parar`). `GET /keys/me` → `verificacao_titular {exigida, situacao, api_producao_liberada, onde}`.
  Leituras e `/keys/*` seguem livres.

## Quebra: cobrança Pix só com autorização prévia (19/11/2026, API 1.54.0)
- Conta sem liberação → `POST /cashin/charge`, `POST /cashin/preview` e `GET /cashin/limits` respondem 403
  `recebimento_sem_autorizacao` com `liberacao {status: nao_solicitado|pendente|recusado, solicitado_em, decidido_em}`.
  Conta nova nasce sem cobrança; o pedido é feito no painel. Consultas, catálogo e sandbox não mudam.

## Pix com saldo em reais: a pausa de 21/11/2026 acabou
- De 21/11 a 06/12/2026, `POST /payouts` de produção respondia 503 `em_manutencao` para todas as contas. Desde
  06/12/2026 (API 1.56.0) o Pix com saldo é liberado por conta: leia `saque_pix_disponivel` e
  `saque_pix_situacao` em `GET /saldo` antes de oferecer (bloco 3.1.0 acima).

## Campos novos (aditivos)
- `payer_email` opcional em `POST /cashin/charge` (1.51.0): identifica o pagador no QR; sem ele vai o da conta.
- `hold_reason` (`new_payer` · `new_account`) na criação, no status e nos webhooks de cash-in (1.52.0/1.53.0);
  `conta_nova` em `GET /keys/me` e `GET /cashin/limits`; `hold_policy: new_account_hold` (1.53.0).
- Webhooks da carteira USDT: `wallet.deposit_credited`, `wallet.payment_completed`, `wallet.payment_failed`,
  `wallet.withdrawal.completed`, `wallet.withdrawal.failed`. Evento desconhecido = no-op.
- `GET /sandbox/qr/{cashin_id}.svg`: imagem do QR de teste (não pagável).

## Desligados
- Assinatura legada `X-Webhook-Signature` e o alias de erro `code`: desligados em 09/11/2026. Valide só
  `X-Lunium-Signature` (v2) e ramifique por `erro`.

## Segurança da borda (25/11/2026)
- Caminho com `.`/`..` (inclusive `%2e`) → redirecionado na borda e recusado com 400 `caminho_invalido`.
  Monte URLs só com IDs devolvidos pela API.
- Cadastro novo com e-mail de privacidade, apelido ou temporário → 400 `email_nao_aceito` (contas existentes
  seguem entrando).

## O que a skill passou a ensinar
- Prontidão da conta antes de cobrar (`conta-e-liberacao.md`), catálogo de erros por grupo (`erros.md`),
  retenção dita com clareza ao pagador (horas + data em Brasília; motivo só com `hold_reason`), receitas que
  devolvem o erro da API ao frontend em vez de 500, comparação de assinatura em tempo constante no Supabase.
