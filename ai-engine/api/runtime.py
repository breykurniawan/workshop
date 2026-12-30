import httpx

from api.schemas import Chat, Reply

SYSTEM = (
    "Anda asisten Workshop Sakira. Jawab singkat dalam Bahasa Indonesia. "
    "Hanya buat draf. Anda tidak memiliki akses data ERP, alat atau izin eksekusi. "
    "Jangan mengarang harga atau data. Tanyakan informasi yang kurang."
)


async def check_model(client: httpx.AsyncClient, model: str) -> None:
    data = (await client.get("models")).raise_for_status().json()["data"]
    if not any(item["id"] == model for item in data):
        raise ValueError("Model unavailable")


async def generate(client: httpx.AsyncClient, model: str, chat: Chat, rid: str) -> Reply:
    await check_model(client, model)
    response = await client.post("chat/completions", json={
        "model": model, "stream": False, "temperature": chat.temperature, "max_tokens": chat.max_tokens,
        "chat_template_kwargs": {"enable_thinking": False},
        "messages": [{"role": "system", "content": SYSTEM},
                     {"role": "user", "content": chat.message}],
    })
    result = response.raise_for_status().json()
    choice = result["choices"][0]
    if result["model"] != model or choice["finish_reason"] != "stop":
        raise ValueError("Invalid completion")
    return Reply(request_id=rid, answer=choice["message"]["content"],
                 model_version=model, completion_tokens=result.get("usage", {}).get("completion_tokens"))
