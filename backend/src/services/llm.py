"""LLM provider abstraction for OpenAI and DeepSeek."""

from __future__ import annotations

import json
import time
from collections.abc import Iterator
from typing import Any

from openai import OpenAI

from core.config import Configuration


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
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
            }
            if self._supports_custom_temperature(model) and temperature != 1:
                request_base["temperature"] = temperature

            try:
                response = self._create_completion(request_base, max_tokens)
                content = response.choices[0].message.content or ""
                return content.strip()
            except Exception as exc:  # pragma: no cover
                if self._is_authorization_error(exc):
                    raise LLMAuthorizationError(self._build_authorization_error_message(exc, model)) from exc

                if "temperature" in request_base and self._rejects_temperature(exc):
                    try:
                        request_without_temperature = dict(request_base)
                        request_without_temperature.pop("temperature", None)
                        response = self._create_completion(request_without_temperature, max_tokens)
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

    def complete_stream(
        self,
        *,
        system_prompt: str,
        user_prompt: str,
        model: str,
        temperature: float = 0.1,
        max_tokens: int = 1200,
    ) -> Iterator[str]:
        request_base = {
            "model": model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "stream": True,
        }
        if self._supports_custom_temperature(model) and temperature != 1:
            request_base["temperature"] = temperature

        try:
            stream = self._create_completion_stream(request_base, max_tokens)
        except Exception as exc:
            if self._is_authorization_error(exc):
                raise LLMAuthorizationError(self._build_authorization_error_message(exc, model)) from exc
            if "temperature" in request_base and self._rejects_temperature(exc):
                request_base.pop("temperature", None)
                stream = self._create_completion_stream(request_base, max_tokens)
            else:
                raise

        for chunk in stream:
            piece = self._extract_delta_content(chunk)
            if piece:
                yield piece

    def _create_completion(self, request_base: dict[str, Any], max_tokens: int):
        try:
            return self.client.chat.completions.create(
                **request_base,
                max_tokens=max_tokens,
            )
        except Exception as exc:
            if not self._requires_max_completion_tokens(exc):
                raise
            return self.client.chat.completions.create(
                **request_base,
                max_completion_tokens=max_tokens,
            )

    def _create_completion_stream(self, request_base: dict[str, Any], max_tokens: int):
        try:
            return self.client.chat.completions.create(
                **request_base,
                max_tokens=max_tokens,
            )
        except Exception as exc:
            if not self._requires_max_completion_tokens(exc):
                raise
            return self.client.chat.completions.create(
                **request_base,
                max_completion_tokens=max_tokens,
            )

    @staticmethod
    def _extract_delta_content(chunk: Any) -> str:
        choices = getattr(chunk, "choices", None) or []
        if not choices:
            return ""
        delta = getattr(choices[0], "delta", None)
        if delta is None:
            return ""
        content = getattr(delta, "content", None)

        if isinstance(content, str):
            return content
        if isinstance(content, list):
            parts: list[str] = []
            for item in content:
                if isinstance(item, str):
                    parts.append(item)
                    continue
                text_value = getattr(item, "text", None)
                if isinstance(text_value, str):
                    parts.append(text_value)
                    continue
                if isinstance(item, dict):
                    value = item.get("text") or item.get("content")
                    if isinstance(value, str):
                        parts.append(value)
            return "".join(parts)
        return ""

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

    @staticmethod
    def _rejects_temperature(exc: Exception) -> bool:
        text = str(exc).lower()
        return "temperature" in text and (
            "unsupported value" in text
            or "does not support" in text
            or "only the default" in text
            or "unsupported parameter" in text
        )

    def _supports_custom_temperature(self, model: str) -> bool:
        model_name = model.strip().lower()
        provider = (self.config.llm_provider or "openai").strip().lower()
        if provider != "openai":
            return True
        return not (
            model_name.startswith("gpt-5")
            or model_name.startswith("o1")
            or model_name.startswith("o3")
            or model_name.startswith("o4")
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
