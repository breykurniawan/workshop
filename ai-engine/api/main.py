import asyncio
import logging
import os
import time
from collections import deque
from contextlib import asynccontextmanager
from uuid import uuid4

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, ValidationError

from api.runtime import check_model, generate
from api.schemas import Chat
from guardrails.auth import authorized

LOG = logging.getLogger("uvicorn.error")


class Settings(BaseModel):
    enabled: bool = False
    token: str = Field(default="", repr=False)
    model: str = Field(default="qwen3.5-4b", pattern=r"^[a-zA-Z0-9._-]{1,100}$")
    url: str = Field(default="http://127.0.0.1:8081/v1", pattern=r"^http://127\.0\.0\.1:[0-9]{1,5}/v1$")
    timeout: float = Field(default=60, gt=0, le=120)
    limit: int = Field(default=20, gt=0)

    @classmethod
    def env(cls):
        return cls(enabled=os.getenv("AI_ENABLED") == "true",
                   token=os.getenv("AI_INTERNAL_TOKEN", ""),
                   model=os.getenv("AI_LLM_MODEL", "qwen3.5-4b"),
                   url=os.getenv("AI_LLM_BASE_URL", "http://127.0.0.1:8081/v1"),
                   timeout=float(os.getenv("AI_TIMEOUT_SECONDS", "60")))


def create_app(config: Settings, transport=None):
    @asynccontextmanager
    async def lifespan(app):
        async with httpx.AsyncClient(base_url=config.url + "/", transport=transport,
                                     timeout=config.timeout, trust_env=False) as client:
            app.state.client = client
            yield

    app = FastAPI(lifespan=lifespan, openapi_url=None, redirect_slashes=False)
    calls = deque()
    lock = asyncio.Lock()

    @app.middleware("http")
    async def audit(request: Request, call_next):
        start = time.monotonic()
        rid = request.state.rid = uuid4().hex
        path = request.url.path
        route = path if path in ("/health/live", "/health/ready", "/v1/chat") else "unknown"
        if not authorized(request, config.token):
            response = JSONResponse({"status": "unauthorized", "request_id": rid}, 401)
        else:
            response = await call_next(request)
        response.headers["X-Request-ID"] = rid
        response.headers["Cache-Control"] = "no-store"
        LOG.info("id=%s route=%s status=%d ms=%.1f", rid, route, response.status_code,
                 (time.monotonic() - start) * 1000)
        return response

    @app.get("/health/live")
    async def live():
        return {"status": "ok"}

    @app.api_route("/health/ready", methods=["GET"])
    @app.post("/v1/chat")
    async def handle(request: Request):
        rid = request.state.rid

        def error(code=503, status="unavailable"):
            return JSONResponse({"status": status, "request_id": rid}, code)

        if not config.enabled:
            return error()
        try:
            if request.method == "GET":
                async with asyncio.timeout(min(3, config.timeout)):
                    await check_model(app.state.client, config.model)
                return {"status": "ready", "model_version": config.model}

            if request.headers.get("content-type", "").split(";")[0] != "application/json":
                return error(415, "invalid_request")
            raw = bytearray()
            async with asyncio.timeout(5):
                async for chunk in request.stream():
                    if len(raw) + len(chunk) > 8192:
                        return error(413, "invalid_request")
                    raw.extend(chunk)
            try:
                chat = Chat.model_validate_json(raw)
            except ValidationError:
                return error(422, "invalid_request")

            now = time.monotonic()
            while calls and calls[0] <= now - 60:
                calls.popleft()
            if len(calls) >= config.limit or lock.locked():
                return error(429, "rate_limited")
            calls.append(now)
            async with lock, asyncio.timeout(config.timeout):
                return await generate(app.state.client, config.model, chat, rid)
        except (httpx.HTTPError, TimeoutError, ValueError, TypeError, KeyError, IndexError, AttributeError):
            return error()

    return app


app = create_app(Settings.env())
