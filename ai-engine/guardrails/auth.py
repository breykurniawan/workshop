import re
from secrets import compare_digest

from fastapi import Request


def authorized(request: Request, token: str) -> bool:
    values = request.headers.getlist("authorization")
    return bool(
        re.fullmatch(r"[A-Za-z0-9_-]{32,128}", token)
        and len(values) == 1
        and compare_digest(values[0].encode(), f"Bearer {token}".encode())
    )
