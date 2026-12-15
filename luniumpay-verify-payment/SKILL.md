---
name: luniumpay-verify-payment
description: "Provar que um pagamento Pix brasileiro liquidou de verdade, sem chave e sem conta, a partir do identificador E2E do Banco Central. Use quando alguém alegar \"já paguei\", antes de liberar produto/acesso/crédito, ou para conciliar um comprovante da LuniumPay. EN: Prove that a Brazilian Pix payment settled, with no key and no account, from the Central Bank E2E identifier. Use before releasing goods/access when someone says \"I already paid\"."
license: MIT
metadata:
  version: "3.1.0"
  api: "1.59.0"
---

# Verificar um Pix (aberto, sem credencial)

```bash
E2E=E00000000202612151200a1b2c3d4e5f   # troque pelo E2E do comprovante (este é só o formato, de teste)
curl "https://api.luniumpay.com/v1/verificar/$E2E"
```

Resposta 200: `verificado`, `pago`, `e2e`, `valor_brl`, `pago_em`,
`recebedor_iniciais`, `instituicao`, `liquidado_por`, `comprovante_url`.

- `verificado: true` → a LuniumPay atesta a liquidação. Confira `valor_brl` e
  `pago_em` contra o esperado; `recebedor_iniciais` confirma o destinatário sem
  expor dados pessoais. `comprovante_url` é o comprovante público.
- HTTP 404 com `verificado: false` / `erro: nao_encontrado` → a LuniumPay não liquidou esse
  E2E. É resposta válida, não falha: o Pix pode existir em outro lugar.
- HTTP 400 → formato inválido: corrija o E2E antes de consultar de novo.
- Não consulte em laço. Se alguma resposta trouxer `Retry-After`, espere esse prazo antes da próxima consulta.

O E2E começa com `E` e tem 32 caracteres; está em todo comprovante Pix, no
campo `e2e` do status das cobranças (`GET /cashin/{id}/status`) e em `pix_e2e`/`verify_url` da venda
de cripto. Valide o formato (`/^E[0-9]{20}[A-Za-z0-9]{11}$/`) antes de chamar: nunca monte a URL com texto livre
(segmentos `.`/`..` são recusados com 400 `caminho_invalido`). E2E de teste (sandbox) começa com `E00000000` e
volta marcado com `sandbox: true`.

Não exige chave, conta nem upgrade de conta: funciona igual para qualquer pessoa.

Também disponível como tool MCP `lunium_verify_pix_payment` em
https://api.luniumpay.com/mcp (mesmo contrato).
