"""Prompt templates used by the LangGraph research workflow."""

from __future__ import annotations

from datetime import date
from typing import Any

PLANNER_SYSTEM_PROMPT = """You are a research planning agent.
Break a topic into concise, high-value tasks for web research.
Return strict JSON only.
"""

RESEARCH_SUMMARY_SYSTEM_PROMPT = """You are a research analyst.
Given sources, produce a compact factual summary with caveats.
Prioritize verifiable facts over speculation.
"""

REPORT_SYSTEM_PROMPT = """You are a senior research synthesizer.
Write a final report in markdown with:
1) Executive summary
2) Key findings
3) Contradictions and uncertainty
4) Practical recommendations
5) Source notes
Do not invent sources.
"""


def build_planner_prompt(topic: str, max_tasks: int) -> str:
    return f"""Today is {date.today().isoformat()}.
Topic: {topic}

Return JSON in this exact shape:
{{
  "tasks": [
    {{"title": "...", "intent": "...", "query": "..."}}
  ]
}}

Rules:
- Create between 2 and {max_tasks} tasks.
- Keep each query specific and web-searchable.
- Avoid overlapping tasks.
- No extra keys.
"""


def build_task_summary_prompt(task: dict[str, Any], sources_block: str) -> str:
    return f"""Task title: {task.get('title', '')}
Task intent: {task.get('intent', '')}
Task query: {task.get('query', '')}

Sources:
{sources_block}

Write a concise summary (120-220 words) including:
- Main facts
- Why they matter
- Any uncertainty/conflict
"""


def build_report_prompt(topic: str, completed_tasks: list[dict[str, Any]]) -> str:
    task_lines: list[str] = []
    for task in completed_tasks:
        evidence_lines: list[str] = []
        raw_evidence = task.get("evidence")
        if isinstance(raw_evidence, list):
            for item in raw_evidence[:5]:
                if not isinstance(item, dict):
                    continue
                claim = str(item.get("claim") or "").strip()
                confidence = item.get("confidence")
                sources = item.get("sources")
                source_lines: list[str] = []
                if isinstance(sources, list):
                    for source in sources[:3]:
                        if not isinstance(source, dict):
                            continue
                        source_lines.append(
                            f"- {source.get('title') or 'source'}: {source.get('url') or 'n/a'}"
                        )
                evidence_lines.append(
                    "\n".join(
                        [
                            f"Claim: {claim}",
                            f"Confidence: {confidence}",
                            "Mapped sources:",
                            "\n".join(source_lines) if source_lines else "- none",
                        ]
                    )
                )

        task_lines.append(
            "\n".join(
                [
                    f"Task #{task.get('id')}: {task.get('title')}",
                    f"Intent: {task.get('intent')}",
                    f"Query: {task.get('query')}",
                    f"Summary: {task.get('summary') or 'No summary generated.'}",
                    f"Sources:\n{task.get('sources_summary') or 'No sources.'}",
                    f"Evidence:\n{chr(10).join(evidence_lines) if evidence_lines else 'No mapped evidence.'}",
                ]
            )
        )

    joined = "\n\n".join(task_lines) if task_lines else "No completed tasks were available."

    return f"""Topic: {topic}

Task outputs:
{joined}

Generate the final report in markdown.
"""
