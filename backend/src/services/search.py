"""Web search adapters used by the researcher node."""

from __future__ import annotations

import html
import re
from concurrent.futures import ThreadPoolExecutor, TimeoutError, wait
from dataclasses import dataclass
from typing import Any, Iterable
from urllib.parse import urlparse, urlunparse
from urllib.request import Request, urlopen

from ddgs import DDGS

from core.config import SearchAPI

SUPPORTED_SEARCH_BACKENDS = {SearchAPI.DUCKDUCKGO.value, SearchAPI.ADVANCED.value}


@dataclass
class SearchSource:
    title: str
    url: str
    snippet: str
    domain: str
    page_excerpt: str
    credibility_score: float
    citation_validated: bool


class WebSearchService:
    def __init__(self, max_results: int = 5, query_timeout_seconds: int = 20) -> None:
        self.max_results = max_results
        self.query_timeout_seconds = max(5, int(query_timeout_seconds))

    def search(self, query: str, requested_backend: str | None) -> tuple[list[SearchSource], str, list[str]]:
        backend = (requested_backend or SearchAPI.DUCKDUCKGO.value).strip().lower()
        notices: list[str] = []

        if backend not in SUPPORTED_SEARCH_BACKENDS:
            notices.append(
                f"Search backend '{backend}' is not available in the LangGraph backend. Falling back to duckduckgo."
            )
            backend = SearchAPI.DUCKDUCKGO.value

        executor = ThreadPoolExecutor(max_workers=1)
        future = executor.submit(self._query_ddgs, query)
        try:
            results = future.result(timeout=self.query_timeout_seconds)
        except TimeoutError:
            future.cancel()
            executor.shutdown(wait=False, cancel_futures=True)
            notices.append(
                f"Web search timed out after {self.query_timeout_seconds}s."
            )
            return [], backend, notices
        except Exception as exc:
            executor.shutdown(wait=False, cancel_futures=True)
            notices.append(f"Web search failed: {exc}")
            return [], backend, notices
        else:
            executor.shutdown(wait=True, cancel_futures=False)

        raw_sources: list[dict[str, str]] = []
        for item in results:
            title = str(item.get("title") or "Untitled source").strip()
            url = str(item.get("href") or "").strip()
            snippet = str(item.get("body") or "").strip()
            if not url:
                continue
            raw_sources.append({"title": title, "url": url, "snippet": snippet})

        deduped = self._deduplicate_sources(raw_sources)
        sources = self._enrich_sources(deduped)

        return sources, backend, notices

    def _query_ddgs(self, query: str) -> list[dict[str, Any]]:
        with DDGS() as ddgs:
            return list(ddgs.text(query, max_results=self.max_results))

    def _deduplicate_sources(self, sources: list[dict[str, str]]) -> list[dict[str, str]]:
        seen: set[str] = set()
        deduped: list[dict[str, str]] = []
        for source in sources:
            normalized_url = self._normalize_url(source["url"])
            title_key = self._normalize_text(source["title"])
            key = f"{normalized_url}|{title_key[:80]}"
            if key in seen:
                continue
            seen.add(key)
            deduped.append(source)
        return deduped

    def _enrich_sources(self, sources: list[dict[str, str]]) -> list[SearchSource]:
        if not sources:
            return []

        enriched: list[SearchSource] = []
        with ThreadPoolExecutor(max_workers=min(6, max(2, len(sources)))) as executor:
            future_map = {
                executor.submit(self._enrich_single_source, source): source
                for source in sources
            }
            done, not_done = wait(
                set(future_map.keys()),
                timeout=15,
            )

            for future in done:
                source = future_map[future]
                try:
                    enriched.append(future.result())
                except Exception:
                    domain = self._extract_domain(source["url"])
                    enriched.append(
                        SearchSource(
                            title=source["title"],
                            url=source["url"],
                            snippet=source["snippet"],
                            domain=domain,
                            page_excerpt="",
                            credibility_score=self._score_source(
                                domain, source["snippet"], False
                            ),
                            citation_validated=False,
                        )
                    )

            for future in not_done:
                source = future_map[future]
                future.cancel()
                domain = self._extract_domain(source["url"])
                enriched.append(
                    SearchSource(
                        title=source["title"],
                        url=source["url"],
                        snippet=source["snippet"],
                        domain=domain,
                        page_excerpt="",
                        credibility_score=self._score_source(
                            domain, source["snippet"], False
                        ),
                        citation_validated=False,
                    )
                )

        enriched.sort(key=lambda item: item.credibility_score, reverse=True)
        return enriched[: self.max_results]

    def _enrich_single_source(self, source: dict[str, str]) -> SearchSource:
        domain = self._extract_domain(source["url"])
        page_excerpt = self._fetch_page_excerpt(source["url"])
        citation_validated = self._validate_citation(source["snippet"], page_excerpt)
        score = self._score_source(domain, source["snippet"], citation_validated)
        return SearchSource(
            title=source["title"],
            url=source["url"],
            snippet=source["snippet"],
            domain=domain,
            page_excerpt=page_excerpt,
            credibility_score=score,
            citation_validated=citation_validated,
        )

    @staticmethod
    def _normalize_url(url: str) -> str:
        try:
            parsed = urlparse(url.strip())
            netloc = parsed.netloc.lower().replace("www.", "")
            return urlunparse((parsed.scheme.lower(), netloc, parsed.path.rstrip("/"), "", "", ""))
        except Exception:
            return url.strip().lower()

    @staticmethod
    def _normalize_text(text: str) -> str:
        return re.sub(r"\s+", " ", text.strip().lower())

    @staticmethod
    def _extract_domain(url: str) -> str:
        try:
            return urlparse(url).netloc.lower().replace("www.", "")
        except Exception:
            return ""

    def _fetch_page_excerpt(self, url: str) -> str:
        try:
            request = Request(
                url,
                headers={
                    "User-Agent": (
                        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
                    )
                },
            )
            with urlopen(request, timeout=8) as response:
                raw = response.read(200_000)
            text = raw.decode("utf-8", errors="ignore")
        except Exception:
            return ""

        text = re.sub(r"(?is)<script.*?>.*?</script>", " ", text)
        text = re.sub(r"(?is)<style.*?>.*?</style>", " ", text)
        text = re.sub(r"(?is)<[^>]+>", " ", text)
        text = html.unescape(text)
        text = re.sub(r"\s+", " ", text).strip()
        if len(text) > 1800:
            text = text[:1800].rsplit(" ", 1)[0]
        return text

    @staticmethod
    def _tokenize(text: str) -> set[str]:
        return {
            token
            for token in re.findall(r"[a-zA-Z][a-zA-Z0-9_-]{2,}", text.lower())
            if token not in {"the", "and", "for", "with", "from", "that", "this"}
        }

    def _validate_citation(self, snippet: str, page_excerpt: str) -> bool:
        if not snippet or not page_excerpt:
            return False
        snippet_tokens = self._tokenize(snippet)
        if not snippet_tokens:
            return False
        excerpt_tokens = self._tokenize(page_excerpt)
        overlap = snippet_tokens.intersection(excerpt_tokens)
        return (len(overlap) / max(len(snippet_tokens), 1)) >= 0.25

    def _score_source(self, domain: str, snippet: str, citation_validated: bool) -> float:
        score = 0.35
        if domain.endswith(".gov") or domain.endswith(".edu"):
            score += 0.35
        elif any(domain.endswith(suffix) for suffix in (".org", ".int")):
            score += 0.2
        elif any(
            marker in domain
            for marker in ("reuters", "apnews", "nature", "science", "who.int", "oecd")
        ):
            score += 0.25

        if len(snippet.strip()) >= 90:
            score += 0.1
        if citation_validated:
            score += 0.2
        return round(min(score, 1.0), 3)


def source_to_dict(source: SearchSource) -> dict[str, Any]:
    return {
        "title": source.title,
        "url": source.url,
        "snippet": source.snippet,
        "domain": source.domain,
        "page_excerpt": source.page_excerpt,
        "credibility_score": source.credibility_score,
        "citation_validated": source.citation_validated,
    }


def format_sources_for_event(sources: Iterable[SearchSource]) -> str:
    lines: list[str] = []
    for source in sources:
        lines.append(f"* {source.title} : {source.url}")
        lines.append(f"Most relevant content from source: {source.snippet}")
        lines.append(
            "Credibility: "
            f"{source.credibility_score:.2f} | Citation validated: "
            f"{'yes' if source.citation_validated else 'no'} | Domain: {source.domain or 'unknown'}"
        )
        if source.page_excerpt:
            lines.append(f"Page excerpt: {source.page_excerpt}")
        lines.append("")
    return "\n".join(lines).strip()
