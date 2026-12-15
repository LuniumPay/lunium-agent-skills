# FastAPI (Python 3.10+) — receber Pix e cair em USDT

`pip install fastapi uvicorn httpx` · `LUNIUM_API_KEY` vem do painel ("Chaves de API"), gravada no `.env` por
`node luniumpay/scripts/chave.mjs`; carregue o `.env` no processo (ex.: `uvicorn --env-file .env lunium_api:app`).

```python
import hmac, hashlib, math, os, re, time, json
import httpx
from fastapi import FastAPI, Request, HTTPException
from fastapi.exception_handlers import http_exception_handler
from fastapi.responses import JSONResponse

BASE = "https://api.luniumpay.com"
KEY = os.environ["LUNIUM_API_KEY"]
SECRET = os.environ.get("LUNIUM_WEBHOOK_SECRET", "")
IS_SANDBOX = KEY.startswith("lun_test_")
H = {"X-API-Key": KEY, "Content-Type": "application/json"}
DESTINO = os.environ.get("LUNIUM_DESTINO") or ("cripto" if os.environ.get("LUNIUM_PAYOUT_ADDRESS") else "saldo")

def documento_valido(doc: str) -> bool:
    """CPF (11) ou CNPJ (14) com dígito verificador. Valide aqui, sem contar com a API; documento que não é o do pagador vira Pix devolvido."""
    d = re.sub(r"\D", "", str(doc))
    if len(set(d)) < 2:
        return False
    def dv(base: str, pesos) -> int:
        r = sum(int(n) * p for n, p in zip(base, pesos)) % 11
        return 0 if r < 2 else 11 - r
    if len(d) == 11:
        return dv(d[:9], range(10, 1, -1)) == int(d[9]) and dv(d[:10], range(11, 1, -1)) == int(d[10])
    if len(d) == 14:
        p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
        return dv(d[:12], p1) == int(d[12]) and dv(d[:13], [6] + p1) == int(d[13])
    return False

app = FastAPI()

@app.exception_handler(HTTPException)
async def erro_no_topo(req: Request, e: HTTPException):
    # Mesmo corpo das outras receitas (erro, acao, detail, retryable, retry_after_s no topo): o checkout lê b.retryable.
    if isinstance(e.detail, dict):
        return JSONResponse(e.detail, status_code=e.status_code, headers=e.headers)
    return await http_exception_handler(req, e)

# Erros da CONTA (chave, verificação do titular, liberação da cobrança; em_manutencao/saque_indisponivel = Pix com
# saldo não liberado para a conta ou indisponível agora): o pagador não resolve; o dono resolve no painel.
DA_CONTA = {"chave_ausente", "chave_incorreta", "chave_desconhecida", "nao_autenticado", "verificacao_titular_pendente",
            "recebimento_sem_autorizacao", "em_manutencao", "saque_indisponivel", "custodia_desligada", "cashin_indisponivel"}

async def lunium(method: str, path: str, body: dict | None = None) -> dict:
    try:
        async with httpx.AsyncClient(timeout=30) as c:
            r = await c.request(method, BASE + path, headers=H, json=body)
    except httpx.HTTPError:
        raise HTTPException(502, {"erro": "indisponivel", "detail": "Serviço de pagamento fora do ar. Tente de novo em instantes."})
    try:
        data = r.json()
    except ValueError:
        data = {}
    if r.status_code >= 400:
        erro = data.get("erro")
        if erro in DA_CONTA:
            # para o dono (log do servidor); nunca repita em loop
            print("[lunium] conta não pronta:", erro, (data.get("liberacao") or {}).get("status", ""), data.get("detail"), data.get("request_id"))
            raise HTTPException(503, {"erro": "pagamento_indisponivel", "detail": "Pagamento por Pix indisponível no momento. Tente mais tarde."})
        # `erro` e `acao` sempre; os outros quando presentes. retryable: true → o frontend espera retry_after_s
        # (ou Retry-After) e repete a MESMA chamada; false → não repete.
        detalhe = {"erro": erro, "acao": data.get("acao"), "detail": data.get("detail")}
        espera = None
        if data.get("retryable") is not None:
            detalhe["retryable"] = data["retryable"]
        if data.get("retryable") is True:
            try:
                espera = math.ceil(float(data.get("retry_after_s") or r.headers.get("retry-after") or 0)) or None
            except ValueError:
                espera = None
        if espera:
            detalhe["retry_after_s"] = espera
        raise HTTPException(status_code=r.status_code if r.status_code < 500 else 502, detail=detalhe,
                            headers={"Retry-After": str(espera)} if espera else None)
    return data

@app.post("/cobrancas")
async def criar(p: dict):
    if not documento_valido(p["payer_tax_number"]):
        raise HTTPException(400, {"erro": "documento_invalido", "acao": "corrigir", "detail": "CPF/CNPJ do pagador inválido"})
    body = {
        "amount_cents": int(p["amount_cents"]),
        "payer_tax_number": re.sub(r"\D", "", p["payer_tax_number"]),
        "destino": DESTINO,
        "external_id": f"pedido-{p['pedido_id']}",   # grave o pedido ANTES; reutilize no retry
    }
    email = str(p.get("payer_email") or "").strip()
    if re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
        body["payer_email"] = email                  # opcional: e-mail que o pagador informou
    if DESTINO == "cripto":
        body.update({"asset": "USDT", "chain": os.environ.get("LUNIUM_CHAIN", "polygon"),
                     "payout_address": os.environ["LUNIUM_PAYOUT_ADDRESS"]})
    if IS_SANDBOX:
        body["sandbox_scenario"] = "success"
    # retryable: true → o frontend repete a MESMA chamada (mesmo pedido_id = mesmo external_id) e a API devolve a
    # cobrança original, com QR, ou 409 external_id_divergente. A listagem (GET /cashin/charges) traz só o status,
    # sem QR: não serve para montar o checkout.
    c = await lunium("POST", "/cashin/charge", body)
    return {"cashin_id": c["cashin_id"], "qr_image_url": c["qr_image_url"],
            "qr_copypaste": c["qr_copypaste"], "amount_cents": c.get("amount_cents"), "expires_at": c["expires_at"],
            "hold_hours": c.get("hold_hours") or 0, "hold_reason": c.get("hold_reason")}

@app.get("/cobrancas/{cashin_id}")
async def status(cashin_id: str):
    if not re.fullmatch(r"[A-Za-z0-9_-]{4,80}", cashin_id):   # só ids que a API devolveu
        raise HTTPException(400, {"erro": "id_invalido"})
    s = await lunium("GET", f"/cashin/{cashin_id}/status")
    return {"status": s["status"], "settlement": s.get("settlement_status"),
            "proof": s.get("settlement_proof"),
            "liberado": s["status"] == "paid" and s.get("settlement_status") == "sent",
            "tx_url": s.get("settlement_tx_url"), "e2e": s.get("e2e"),
            # retenção local: horas + data; motivo só quando a API gravou (nunca deduza). No status é held_hours.
            "hold_hours": s.get("held_hours") or 0, "liberar_em": s.get("liberar_em"), "hold_reason": s.get("hold_reason")}

@app.post("/webhooks/lunium")
async def webhook(req: Request):
    raw = await req.body()                      # bytes crus, antes de qualquer parse
    sig = req.headers.get("x-lunium-signature", "")
    fields = dict(p.strip().split("=", 1) for p in sig.split(",") if "=" in p)
    t, v1 = fields.get("t", ""), fields.get("v1", "")
    if not t.isdigit() or not re.fullmatch(r"[a-fA-F0-9]{64}", v1):
        raise HTTPException(401)
    if abs(time.time() - int(t)) > 300:
        raise HTTPException(401)
    expected = hmac.new(SECRET.encode(), f"{t}.".encode() + raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, v1.lower()):
        raise HTTPException(401)
    event = json.loads(raw)
    event_id = req.headers.get("x-lunium-event-id") or event.get("event_id")
    # dedupe por event_id (unique), grave, responda 200, processe depois
    return {"ok": True}
```
