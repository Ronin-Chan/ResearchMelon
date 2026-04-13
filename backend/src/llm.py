"""LLM provider abstraction for OpenAI and DeepSeek."""

from __future__ import annotations

import json
import time
from typing import Any

from openai import OpenAI

from config import Configuration


class LLMAuthorizationError(RuntimeError):
    """Raised when the upstream LLM provider rejects auth or scopes."""


class LLMClient:
    def __init__(self, config: Configuration) -> None:
        self.config = config
        self.client = OpenAI(
            api_key=config.provider_api_key(),
            base_url=config.provider_base_url(),
            timeout=float(config.llm_timeout_seconds),
        )

    def complete(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: str,
        temperature: float = 0.1,
        max_tokens: int = 1200,
    ) -> str:
        last_error: Exception | None = None
        attempts = self.config.max_task_retries + 1

        for attempt in range(1, attempts + 1):
            request_base = {
                "model": model,
                "temperature": temperature,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
            }

            try:
                response = self.client.chat.completions.create(
                    **request_base,
                    max_tokens=max_tokens,
                )
                content = response.choices[0].message.content or ""
                return content.strip()
            except Exception as exc:  # pragma: no cover
                if self._is_authorization_error(exc):
                    raise LLMAuthorizationError(self._build_authorization_error_message(exc, model)) from exc

                # Some newer models reject max_tokens and require max_completion_tokens.
                if self._requires_max_completion_tokens(exc):
                    try:
                        response = self.client.chat.completions.create(
                            **request_base,
                            max_completion_tokens=max_tokens,
                        )
                        content = response.choices[0].message.content or ""
                        return content.strip()
                    except Exception as retry_exc:  # pragma: no cover
                        if self._is_authorization_error(retry_exc):
                            raise LLMAuthorizationError(
                                self._build_authorization_error_message(retry_exc, model)
                            ) from retry_exc
                        last_error = retry_exc
                else:
                    last_error = exc

                if attempt < attempts:
                    time.sleep(0.5 * attempt)

        raise RuntimeError(f"LLM call failed after {attempts} attempts: {last_error}")

    @staticmethod
    def _is_authorization_error(exc: Exception) -> bool:
        status_code = getattr(exc, "status_code", None)
        text = str(exc).lower()
        if status_code in {401, 403}:
            return True
        return "missing_scope" in text or "model.request" in text or "insufficient permissions" in text

    def _build_authorization_error_message(self, exc: Exception, model: str) -> str:
        provider = (self.config.llm_provider or "openai").strip().lower()
        details = str(exc)
        return (
            f"{provider.upper()} authorization failed for model '{model}'. "
            "Your API key is valid but missing required permissions/scopes (for example 'model.request'). "
            "Use a key with the correct project/organization role and scopes, then try again. "
            f"Provider error: {details}"
        )

    @staticmethod
    def _requires_max_completion_tokens(exc: Exception) -> bool:
        text = str(exc).lower()
        return (
            "unsupported parameter" in text
            and "max_tokens" in text
            and "max_completion_tokens" in text
        )

    def complete_json(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: str,
        required_key: str,
    ) -> dict[str, Any]:
        raw = self.complete(
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            model=model,
            temperature=0.0,
            max_tokens=1600,
        )
        parsed = self._extract_json(raw)
        if isinstance(parsed, dict) and required_key in parsed:
            return parsed

        repair_prompt = (
            "Convert the following text into strict JSON only. "
            f"The JSON must contain key '{required_key}'.\n\nText:\n{raw}"
        )
        repaired = self.complete(
            system_prompt="You are a JSON formatter.",
            user_prompt=repair_prompt,
            model=model,
            temperature=0.0,
            max_tokens=1600,
        )
        parsed = self._extract_json(repaired)
        if isinstance(parsed, dict) and required_key in parsed:
            return parsed

        raise ValueError(f"Could not parse JSON response with required key '{required_key}'.")

    @staticmethod
    def _extract_json(text: str) -> Any:
        candidate = text.strip()
        if not candidate:
            return None

        try:
            return json.loads(candidate)
        except json.JSONDecodeError:
            pass

        object_start = candidate.find("{")
        object_end = candidate.rfind("}")
        if object_start != -1 and object_end > object_start:
            snippet = candidate[object_start : object_end + 1]
            try:
                return json.loads(snippet)
            except json.JSONDecodeError:
                return None

        return None
