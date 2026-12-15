# Erros — formato, novas tentativas e catálogo prático

Toda resposta de erro traz `erro` e `acao`; quando presentes, também `detail`, `request_id`, `agent_guidance`,
`retryable` e `retry_after_s` (alguns caminhos devolvem só parte deles):
```json
{"erro": "limite_do_pagador", "acao": "corrigir", "retryable": false, "detail": "…", "agent_guidance": "…", "request_id": "req_…", "docs": "https://docs.luniumpay.com/…", "limits": {"stage": "…", "max_amount_cents": 300000}}
```
Ramifique por `erro` (estável) e `acao`, nunca por `detail` (texto para humano). O alias legado `code` foi
desligado em 09/11/2026. Recusas de conta trazem campos extras: `liberacao` (recebimento), `painel` e
`upgrade` (chave e verificação), `situacao_kyc`. `request_id` também vem no header `X-Request-ID` e é o que
se cita ao suporte (nunca a chave).

## Repetir ou não: decida nesta ordem

1. **`retryable: true`** → condição passageira: espere `retry_after_s` segundos (ou o header `Retry-After`, que
   vem no 429 e nos 5xx repetíveis) e repita a MESMA chamada.
2. **`retryable: false`** → repetir a mesma chamada não resolve: não repita; siga a `acao`.
3. **Sem `retryable`** → siga a `acao` (tabela abaixo).
4. **`acao` que a sua integração não conhece** → siga `retryable`; sem ele, não repita: mostre `detail` e pare.

**Criação (cobrança, venda, payout, saque) com `retryable: true`:** isso não prova que nada foi criado.
Consulte antes pelo `external_id` (`GET /cashin/charges?external_id=`, `GET /cash-outs?external_id=`,
`GET /payouts?external_id=`) e só repita com o mesmo corpo e o mesmo `external_id`.

**Quanto esperar:** use o prazo da resposta (`retry_after_s` ou `Retry-After`). Sem prazo, espera crescente e
limitada (ex.: 2 s, 4 s, 8 s, 16 s, até 60 s) com número máximo de tentativas (ex.: 5); depois disso, pare,
mostre o estado e consulte pelo `external_id`. Nunca laço infinito, nunca laço apertado.

| `acao` | Faça |
|---|---|
| `corrigir` | ajuste o campo indicado em `detail` (ou `limits`, `min_brl_cents`); repetir idêntico nunca funciona. Corpo mudou = nova intenção, `external_id` NOVO |
| `repetir` | falha passageira: repita a MESMA chamada, mesmo corpo e mesmo `external_id`, no prazo da resposta ou com espera crescente e limitada |
| `esperar` | não repita agora: respeite `retry_after_s`/`Retry-After`, o prazo de liberação ou o status do serviço |
| `aguardar` | algo em andamento ou cota curta: espere o prazo da resposta e repita a mesma chamada, sem laço |
| `parar` | não repita; mostre `detail` e o caminho (painel, suporte) |
| `conferir` | não crie outra operação: acompanhe a indicada na resposta (ex.: 409 `boleto_ja_pago` / `boleto_em_pagamento` trazem o `cashout_id` original → `GET /cash-outs/{cashout_id}`) |
| `atualizar` | o estado mudou: leia a operação de novo antes de decidir |
| `falar_com_suporte` | não repita em laço; guarde `request_id` e `external_id` e encaminhe à LuniumPay (contato@luniumpay.com) |
| `cotar_de_novo` | a cotação venceu (409 `cotacao_vencida` no aceite): crie nova cotação e aceite dentro do prazo; nunca repita o aceite antigo |
| `criar_conta_no_painel` | a chave de teste nasce no painel (campo `painel`); não repita a chamada |
| `usar_sandbox_ou_painel` | a chave de produção nasce no painel: gere a de teste (campo `sandbox`) e faça o upgrade de conta (campo `upgrade`); não repita |

A lista de `acao` pode crescer. `cotar_de_novo`, `criar_conta_no_painel` e `usar_sandbox_ou_painel` vêm com
`retryable: false`.

## Acesso, chave e conta

| `erro` | Causa | Resposta certa |
|---|---|---|
| `chave_ausente` · `nao_autenticado` (401) | sem `X-API-Key` | enviar a chave do `.env`; sem chave → painel (`chave.mjs` guarda) |
| `chave_desconhecida` · `chave_incorreta` (401) | chave revogada, digitada errada ou de outro ambiente | gerar outra no painel ("Chaves de API"); nunca adivinhar |
| `sandbox_somente_no_painel` (403) | `POST /keys/sandbox`, `POST /mesh/agents` ou MCP criando chave | a chave de teste nasce no painel, com login |
| `producao_somente_no_painel` (403) | `POST /keys` | a chave de produção nasce no painel, depois do upgrade de conta |
| `verificacao_titular_pendente` (403, `parar`) | escrita com `lun_live_` de conta nova sem a verificação do titular | upgrade de conta no painel; leituras e `/keys/*` seguem; não repita |
| `recebimento_sem_autorizacao` (403, `parar`) | cobrança Pix sem liberação da conta | ler `liberacao.status`: `nao_solicitado` pedir no painel · `pendente` aguardar · `recusado` suporte |
| `em_manutencao` (503, `esperar`) | `POST /payouts` quando o Pix com saldo em reais não está liberado para a conta (`saque_pix_situacao: "manutencao"` em `GET /saldo`) | nada criado nem debitado; não repita em laço: releia `saque_pix_situacao` antes de tentar de novo; enquanto isso, saque em cripto, carteira USDT ou venda de cripto |
| `saque_indisponivel` (503, `esperar`) | Pix com saldo da conta indisponível no momento (`saque_pix_situacao: "indisponivel"`) | nada criado nem debitado; tente em minutos, no prazo da resposta, sem laço |
| `conta_bloqueada` (403, `parar`) | conta bloqueada ou chave revogada (retiradas, payout, carteira USDT, comissão) | não repita; suporte. Repetir um pedido já aceito devolve o original |
| `caminho_invalido` (400) | URL com segmento `.`/`..` (ou `%2e`) | montar a URL só com IDs devolvidos pela API |
| `email_nao_aceito` (400) | conta/usuário novo com e-mail de privacidade, apelido ou temporário | usar um e-mail comum |

## Cobrança Pix (cash-in) e pagador

| `erro` | Causa | Resposta certa |
|---|---|---|
| `payer_tax_number_invalido` · `payer_tax_number_obrigatorio` · `payer_tax_invalido` · `documento_invalido` | CPF/CNPJ do pagador ausente ou recusado | corrigir o número do pagador; só dígitos; validar o dígito verificador no app antes de chamar |
| `limite_do_pagador` | pagador acima da faixa atual | oferecer valor ≤ `limits.available_cents`; teto sobe com o histórico; nunca fracionar |
| `pagador_bloqueado` (403, `parar`) | CPF/CNPJ bloqueado nesta conta ou na Lunium | informar; desbloqueio só pelo suporte; nunca trocar o documento |
| `pagador_recusado_pelo_provedor` | recusa de compliance na liquidação | **nunca** retentar; informar a pessoa |
| `valor_abaixo_do_minimo` · `valor_acima_do_maximo` · `valor_acima_do_teto` | fora dos limites da rota/conta | reler `/cashin/preview` (`min_brl_cents`), `/keys/me` e `limits` da resposta |
| `payout_address_invalido` · `payout_address_obrigatorio` | carteira ausente ou da rede errada | pedir ao dono o endereço da rede escolhida |
| `memo_obrigatorio` (400) | rede coletiva (XRP, XLM, TON, ATOM, HBAR, ALGO…) sem `payout_tag`/`deposit_tag` | pedir o memo/tag; não criar sem ele |
| `rota_indisponivel` · `rede_indisponivel` · `asset_invalido` | par ativo/rede fora do catálogo agora | reler `/cashin/catalog` ou `/catalog` e oferecer alternativa |
| `cashin_indisponivel` · `criacao_recusada` | a cobrança não pôde nascer agora | não repetir em laço; ler `agent_guidance` e `retryable` |

`rota_indisponivel` existe na API, mas não está em `x-known-values` do OpenAPI.

## Venda de cripto (cash-out) e carteira USDT

| `erro` | Causa | Resposta certa |
|---|---|---|
| `cotacao_expirada` · `cotacao_divergente` | aceite tardio ou preço mudou | recotar (`POST /cash-outs` de novo, novo `external_id`); nunca insistir na velha |
| `cotacao_vencida` (409, `cotar_de_novo`) | a cotação venceu antes do aceite | nova cotação e aceite dentro do prazo; o aceite antigo não se repete |
| `limite_diario_recebedor` (`esperar`) | teto diário por CPF/CNPJ de quem recebe o Pix | esperar a virada (meia-noite de Brasília) ou outro recebedor legítimo |
| `tipo_ambiguo` | 11 dígitos: CPF ou telefone? | enviar `pix_key_type` |
| `pix_key_invalida` · `pix_key_obrigatoria` · `br_code_invalido` · `br_code_sem_valor` | chave Pix ou copia e cola inválidos | pedir de novo à pessoa; nunca completar |
| `boleto_vencido` · `boleto_invalido` | boleto não pagável | informar; não repetir |
| `boleto_ja_pago` · `boleto_em_pagamento` (409, `conferir`) | o boleto já tem ordem nesta conta | não criar outra: acompanhar o `cashout_id` da resposta (`GET /cash-outs/{cashout_id}`) |
| `refund_address_invalida` · `refund_address_imutavel` | carteira de devolução errada ou já gravada | pedir a carteira Polygon do próprio cliente; a gravada não muda |
| `carteira_nao_liberada` · `pagamentos_indisponiveis` | carteira USDT ou pagamento indisponível para a conta | suporte |

## Saldo, payout e comissão

| `erro` | Causa | Resposta certa |
|---|---|---|
| `saldo_insuficiente` (402/409) | saldo livre menor que valor + taxa | no payout, o 402 traz `saldo.disponivel_pix_cents`, `taxa_cents` e `total_cents`; ler `GET /saldo` e orientar |
| `taxa_alterada` (409, `corrigir`) | `max_debited_cents` menor que valor + taxa | mostrar a nova taxa; repetir só com consentimento |
| `valor_abaixo_do_minimo` · `valor_acima_do_teto` (400) | payout fora de `pix_rules` (mínimo R$ 6,00 hoje) | ler `pix_rules.min_amount_cents`/`max_amount_cents` em `GET /saldo` |
| `pix_key_invalida` · `tax_number_invalido` (400) | chave Pix ou documento de quem recebe inválidos | `tax_number` é obrigatório para chave e-mail, telefone ou aleatória |
| `pix_key_bloqueada` (403) | chave Pix de destino bloqueada | não repetir; outra chave legítima ou suporte |
| `limite_diario` (403, `esperar`) | o valor estoura o teto diário da chave ou do mandato | ler `limits` (`daily_limit_cents`, `used_today_cents`, `available_today_cents`); esperar a virada do dia (meia-noite de Brasília) |
| `pix_identico_em_andamento` (409) | o mesmo Pix já está em andamento | consultar pelo `external_id` original; não criar outro |
| `pix_repetido_recente` (409, `parar`) | o mesmo Pix acabou de sair | não repetir; acompanhar o `payout_id` e o `recovery_endpoint` da resposta |
| `resultado_indeterminado` (500/502, `parar`) | não se sabe se o Pix saiu | consultar (`GET /payouts?external_id=`) antes de qualquer nova tentativa |
| `idempotencia_indisponivel` (503) | não foi possível conferir o `external_id` | repetir a consulta; não criar outro pagamento |
| `carencia_primeiro_deposito` (423, `esperar`) | crédito ainda em carência | mostrar `proximas_liberacoes[].disponivel_em`/`carencia_ate` |
| `custodia_desligada` (`falar_com_suporte`) | conta sem custódia | suporte |
| `payout_nao_liberado` · `payout_recusado` | payout desligado ou recusado | ler `saque_pix_disponivel`/`saque_pix_situacao` em `GET /saldo`; não repetir |
| `saque_comissao_diario` | um saque de comissão por dia | esperar o próximo dia |

## Idempotência e conciliação

| `erro` | Causa | Resposta certa |
|---|---|---|
| `external_id_divergente` | mesmo `external_id`, corpo diferente | novo id para nova intenção; nunca "consertar" o payload no retry |
| `em_processamento` (`esperar`) | a mesma operação ainda está rodando | consultar o status; não criar outra |
| `em_conciliacao` · `ja_entregue` (`parar`) | resultado incerto em conciliação, ou já entregue | não repetir envio/entrega; mostrar o estado |

## Rede, serviço e cota

| `erro` | Causa | Resposta certa |
|---|---|---|
| `provedor_indisponivel` · `liquidante_indisponivel` · `temporariamente_indisponivel` · `tempo_esgotado` | indisponibilidade momentânea | `retryable: true`: esperar `retry_after_s` e repetir com o mesmo `external_id`; timeout → consultar antes |
| `rate_limit` · `limite_consultas` · `muitas_tentativas` (429) | cota de chamadas | respeitar `retry_after_s`/`Retry-After`; sem laço apertado; mesmo `external_id` |
| `erro_interno` (500) | falha do serviço | consultar o estado antes de repetir; se persistir, suporte com `request_id` |

## Webhook, verificação e sandbox

| `erro` | Causa | Resposta certa |
|---|---|---|
| `webhook_nao_configurado` · `webhook_url_invalida` | `POST /webhooks/test` sem URL, ou URL não https/pública | `PATCH /keys/me {"webhook_url": "https://…"}` |
| `nao_encontrado` (404) em `/v1/verificar` | a LuniumPay não liquidou esse E2E | resposta válida, não falha |
| `cenario_invalido` (400) | `sandbox_scenario` que não existe neste fluxo | ver `GET /sandbox` → `scenarios_by_flow` |
| `outcome_invalido` (400) | resolve sem `outcome` `sent`/`failed` | enviar um dos dois |
| `sandbox_only` (403, `parar`) | `sandbox_scenario` ou rota `/sandbox/*` com chave de produção | remover o campo; receitas só o enviam com `lun_test_` |
| `sandbox_sem_saldo` · `sandbox_sem_cashin` · `sandbox_sem_saque` | operação fictícia sem lastro fictício | criar e pagar uma cobrança de teste antes |

`cenario_invalido` e `sandbox_only` existem na API (só no sandbox ou com `sandbox_scenario`), mas não estão em
`x-known-values` do OpenAPI.

Erros autocorrigíveis trazem também `campo`, `missing[]` e `next_actions[]`. Código que não está aqui:
leia `agent_guidance`, `acao` e `retryable` e faça exatamente aquilo; a lista completa vive em
`components.schemas.Erro.properties.erro.x-known-values` do OpenAPI e cresce sem aviso.
