from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, strict=True)


class Chat(Strict):
    temperature: float = Field(default=0.0, ge=0, le=1)
    max_tokens: int = Field(default=256, ge=32, le=512)
    message: str = Field(min_length=1, max_length=1500)


class Reply(Strict):
    request_id: str
    status: Literal["needs_review"] = "needs_review"
    answer: str = Field(min_length=1, max_length=4000)
    model_version: str
    needs_review: Literal[True] = True
    sources: list = Field(default_factory=list, max_length=0)
    proposed_actions: list = Field(default_factory=list, max_length=0)
    completion_tokens: int | None = Field(default=None, ge=0)
