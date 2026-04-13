"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertCircle, Download, Play, Square, SquareChevronRight } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { WorkspaceNav } from "@/components/workspace-nav";
import { Button } from "@/components/ui/button";
import { extractError } from "@/lib/api";
import { API_BASE_URL, authHeaders } from "@/lib/auth";
import { loadSettings, toResearchPayload } from "@/lib/research-settings";
import { useRequireAuth } from "@/lib/use-auth";

type EventPayload = { type: string; [key: string]: unknown };
type SourceItem = { title: string; url: string; snippet: string; raw: string };
type Task = {
  id: number;
  title: string;
  intent: string;
  query: string;
  status: string;
  summary: string;
  sourcesSummary: string;
  sourceItems: SourceItem[];
};

const TASK_STATUS_LABEL: Record<string, string> = {
  pending: "Pending",
  in_progress: "In Progress",
  completed: "Completed",
  skipped: "Skipped",
  failed: "Failed",
};

const MARKDOWN_FALLBACK = "No content available yet.";

const asText = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

function parseSseData(rawEvent: string): string | null {
  const lines = rawEvent.split("\n");
  const data = lines
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n")
    .trim();
  return data || null;
}

async function runResearchStream(
  payload: Record<string, unknown>,
  onEvent: (event: EventPayload) => void,
  signal?: AbortSignal
) {
  const runtimeKey =
    (typeof payload.api_key === "string" && payload.api_key) ||
    (typeof payload.apiKey === "string" && payload.apiKey) ||
    "";

  const res = await fetch(`${API_BASE_URL}/research/stream`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...authHeaders(),
      ...(runtimeKey ? { "x-api-key": runtimeKey } : {}),
    },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) throw new Error(await extractError(res));
  if (!res.body) throw new Error("Streaming response is not supported in this browser.");

  const reader = res.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value ?? new Uint8Array(), { stream: !done });
    buffer = buffer.replace(/\r\n/g, "\n");
    let split = buffer.indexOf("\n\n");
    while (split !== -1) {
      const raw = buffer.slice(0, split).trim();
      buffer = buffer.slice(split + 2);
      const data = parseSseData(raw);
      if (data) {
        try {
          const event = JSON.parse(data) as EventPayload;
          onEvent(event);
          if (event.type === "done" || event.type === "error") return;
        } catch {
          // ignore malformed chunks
        }
      }
      split = buffer.indexOf("\n\n");
    }
    if (done) return;
  }
}

function parseSources(raw: string): SourceItem[] {
  if (!raw) return [];
  const items: SourceItem[] = [];
  const lines = raw.split("\n");
  let cur: SourceItem | null = null;

  const ensure = () => {
    if (!cur) cur = { title: "", url: "", snippet: "", raw: "" };
    return cur;
  };
  const flush = () => {
    if (!cur) return;
    if (!cur.title && cur.url) cur.title = cur.url;
    if (cur.title || cur.url || cur.snippet || cur.raw) items.push(cur);
    cur = null;
  };

  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    if (/^\*/.test(t) && t.includes(" : ")) {
      flush();
      const [title, url] = t.replace(/^\*\s*/, "").split(" : ");
      cur = { title: title?.trim() || "", url: url?.trim() || "", snippet: "", raw: "" };
      continue;
    }
    if (/^Most relevant content from source\s*:/.test(t)) {
      const source = ensure();
      const [, s = ""] = t.split(/:\s*(.+)/);
      source.snippet = s.trim();
      continue;
    }
    const source = ensure();
    source.raw = source.raw ? `${source.raw}\n${t}` : t;
  }
  flush();
  return items;
}

function slugifyFileName(value: string): string {
  const cleaned = value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || "research-report";
}

function downloadBlob(fileName: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

function markdownToText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, (match) => match.replace(/```/g, ""))
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
    .replace(/^>\s?/gm, "")
    .replace(/^[-*+]\s+/gm, "- ")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/_{1,2}([^_]+)_{1,2}/g, "$1")
    .trim();
}

function wrapTextForPdf(text: string, charsPerLine = 92): string[] {
  const output: string[] = [];
  for (const line of text.split("\n")) {
    const words = line.split(/\s+/).filter(Boolean);
    if (!words.length) {
      output.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length <= charsPerLine) current = candidate;
      else {
        if (current) output.push(current);
        current = word;
      }
    }
    if (current) output.push(current);
  }
  return output;
}

function escapePdfText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)").replace(/[^\x20-\x7E]/g, "?");
}

function createPdfBlob(markdown: string): Blob {
  const pageWidth = 612;
  const pageHeight = 792;
  const margin = 54;
  const fontSize = 11;
  const lineHeight = 14;
  const maxLines = Math.max(1, Math.floor((pageHeight - margin * 2) / lineHeight));
  const lines = wrapTextForPdf(markdownToText(markdown) || MARKDOWN_FALLBACK);
  const pages = [];
  for (let i = 0; i < lines.length; i += maxLines) {
    const chunk = lines.slice(i, i + maxLines);
    const streamLines = chunk.map((line) => `(${escapePdfText(line)}) Tj`).join("\nT*\n");
    pages.push(`BT\n/F1 ${fontSize} Tf\n${margin} ${pageHeight - margin} Td\n${lineHeight} TL\n${streamLines}\nET`);
  }

  const objects: string[] = ["<< /Type /Catalog /Pages 2 0 R >>", ""];
  const pageRefs: string[] = [];
  const pageCount = pages.length || 1;
  const fontObjectId = 3 + pageCount * 2;
  let objectId = 3;
  for (const content of pages.length ? pages : ["BT /F1 11 Tf 54 738 Td (No content available.) Tj ET"]) {
    const pageId = objectId++;
    const contentId = objectId++;
    pageRefs.push(`${pageId} 0 R`);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontObjectId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }
  objects[1] = `<< /Type /Pages /Count ${pageRefs.length} /Kids [${pageRefs.join(" ")}] >>`;
  objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");

  const parts: string[] = ["%PDF-1.4\n"];
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(parts.join("").length);
    parts.push(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`);
  }
  const xrefOffset = parts.join("").length;
  parts.push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= objects.length; i++) parts.push(`${offsets[i].toString().padStart(10, "0")} 00000 n \n`);
  parts.push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);
  return new Blob([parts.join("")], { type: "application/pdf" });
}

function ResearchPageClient() {
  const searchParams = useSearchParams();
  const { session, ready } = useRequireAuth();
  const [topic, setTopic] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [logsCollapsed, setLogsCollapsed] = useState(false);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [activeTaskId, setActiveTaskId] = useState<number | null>(null);
  const [report, setReport] = useState("");
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const qTopic = (searchParams.get("topic") || "").trim();
    setTopic(qTopic);
  }, [searchParams]);

  const total = tasks.length;
  const completed = useMemo(() => tasks.filter((t) => t.status === "completed").length, [tasks]);
  const currentTask = useMemo(
    () => (activeTaskId === null ? (tasks[0] ?? null) : tasks.find((t) => t.id === activeTaskId) ?? null),
    [activeTaskId, tasks]
  );
  const reportFileBase = useMemo(() => slugifyFileName(topic), [topic]);

  if (!ready || !session) return null;

  const pushLog = (m: string) => setLogs((p) => [...p, m]);
  const findTaskIndex = (arr: Task[], taskId: unknown) => {
    const id = typeof taskId === "number" ? taskId : typeof taskId === "string" ? Number(taskId) : NaN;
    return Number.isNaN(id) ? -1 : arr.findIndex((t) => t.id === id);
  };

  const startResearch = async () => {
    const topicTrimmed = topic.trim();
    if (!topicTrimmed) return setError("Please enter a research topic.");
    const settings = loadSettings();
    if (!settings.apiKey.trim()) return setError("Missing API key. Open Settings and provide your key.");

    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setLoading(true);
    setError("");
    setTasks([]);
    setActiveTaskId(null);
    setReport("");
    setLogs([]);

    try {
      await runResearchStream(
        toResearchPayload(topicTrimmed, settings),
        (event) => {
          if (event.type === "run_started") {
            pushLog(`Run started: ${asText(event.run_id) ?? "unknown id"}`);
            return;
          }
          if (event.type === "status") {
            pushLog(asText(event.message) ?? "Workflow status updated.");
            return;
          }
          if (event.type === "todo_list") {
            const list = Array.isArray(event.tasks) ? (event.tasks as Record<string, unknown>[]) : [];
            const mapped: Task[] = list.map((item, idx) => {
              const rawId =
                typeof item.id === "number" ? item.id : typeof item.id === "string" ? Number(item.id) : idx + 1;
              const id = Number.isFinite(rawId) ? Number(rawId) : idx + 1;
              return {
                id,
                title: asText(item.title) ?? `Task ${id}`,
                intent: asText(item.intent) ?? "Explore key information related to the topic.",
                query: asText(item.query) ?? topicTrimmed,
                status: asText(item.status) ?? "pending",
                summary: "",
                sourcesSummary: "",
                sourceItems: [],
              };
            });
            setTasks(mapped);
            if (mapped.length) setActiveTaskId(mapped[0].id);
            return;
          }
          if (event.type === "task_status") {
            setTasks((prev) => {
              const i = findTaskIndex(prev, event.task_id);
              if (i < 0) return prev;
              const next = [...prev];
              const t = { ...next[i] };
              t.title = asText(event.title) ?? t.title;
              t.intent = asText(event.intent) ?? t.intent;
              t.query = asText(event.query) ?? t.query;
              t.status = asText(event.status) ?? t.status;
              if (t.status === "in_progress") setActiveTaskId(t.id);
              if (t.status === "completed") {
                t.summary = asText(event.summary) ?? t.summary;
                const s = asText(event.sources_summary);
                if (s) {
                  t.sourcesSummary = s;
                  t.sourceItems = parseSources(s);
                }
              }
              next[i] = t;
              return next;
            });
            return;
          }
          if (event.type === "sources") {
            setTasks((prev) => {
              const i = findTaskIndex(prev, event.task_id);
              if (i < 0) return prev;
              const next = [...prev];
              const t = { ...next[i] };
              const s = asText(event.latest_sources) ?? asText(event.sources_summary) ?? "";
              if (s) {
                t.sourcesSummary = s;
                t.sourceItems = parseSources(s);
              }
              next[i] = t;
              return next;
            });
            return;
          }
          if (event.type === "task_summary_chunk") {
            setTasks((prev) => {
              const i = findTaskIndex(prev, event.task_id);
              if (i < 0) return prev;
              const next = [...prev];
              const t = { ...next[i] };
              t.summary += typeof event.content === "string" ? event.content : "";
              next[i] = t;
              return next;
            });
            return;
          }
          if (event.type === "final_report") {
            setReport(asText(event.report) ?? "Final report generation failed.");
            return;
          }
          if (event.type === "error") setError(asText(event.detail) ?? "An error occurred during research.");
        },
        controller.signal
      );
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") pushLog("The current research run was cancelled.");
      else setError(err instanceof Error ? err.message : "Request failed.");
    } finally {
      setLoading(false);
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  };

  const cancelResearch = () => {
    if (!loading || !controllerRef.current) return;
    controllerRef.current.abort();
  };

  const downloadReportAsWord = () => {
    const safeMarkdown = report || MARKDOWN_FALLBACK;
    const html = `<!doctype html><html><head><meta charset="utf-8" /><title>Research Report</title></head><body><pre style="white-space:pre-wrap;font-family:Calibri,Arial,sans-serif;font-size:11pt;">${safeMarkdown
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")}</pre></body></html>`;
    downloadBlob(`${reportFileBase}.doc`, new Blob([html], { type: "application/msword" }));
  };

  const downloadReportAsPdf = () => downloadBlob(`${reportFileBase}.pdf`, createPdfBlob(report || MARKDOWN_FALLBACK));

  return (
    <main className="rm-page">
      <div className="rm-hero-gradient" aria-hidden="true" />
      <section className="rm-intro">
        <WorkspaceNav userEmail={session.user.email} />
        <section className="rm-research-layout">
          <aside className="rm-panel rm-research-control">
            <h2>Research Run</h2>
            <label className="rm-field">
              <span>Topic</span>
              <textarea
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Enter your research topic"
                disabled={loading}
              />
            </label>
            <div className="rm-actions">
              <Button className="rm-btn rm-btn-dark" onClick={startResearch} disabled={loading}>
                <Play className="size-4" />
                {loading ? "Running..." : "Start"}
              </Button>
              <Button className="rm-btn rm-btn-ghost" variant="ghost" onClick={cancelResearch} disabled={!loading}>
                <Square className="size-4" />
                Cancel
              </Button>
            </div>
            <div className="rm-meta-group">
              <p className="rm-meta-label">Task Progress</p>
              <div className="rm-progress-track">
                <div className="rm-progress-fill" style={{ width: `${(completed / Math.max(total, 1)) * 100}%` }} />
              </div>
              <p className="rm-progress-text">
                {completed} / {total || 1}
              </p>
            </div>
          </aside>

          <div className="rm-research-main">
            {error ? (
              <section className="rm-panel rm-status" role="alert" aria-live="assertive">
                <div className="rm-error rm-error-inline">
                  <AlertCircle className="size-4" />
                  <span>{error}</span>
                </div>
              </section>
            ) : null}

            <section className="rm-panel rm-status">
              <div className="rm-status-head">
                <span className="rm-pill">{loading ? "Research in progress" : "Idle / Complete"}</span>
                <Button className="rm-btn rm-btn-ghost" variant="ghost" onClick={() => setLogsCollapsed((v) => !v)}>
                  <SquareChevronRight className="size-4" />
                  {logsCollapsed ? "Expand logs" : "Collapse logs"}
                </Button>
              </div>
              {!logsCollapsed ? (
                <ul className="rm-logs">
                  {logs.map((log, i) => (
                    <li key={`${log}-${i}`}>{log}</li>
                  ))}
                </ul>
              ) : null}
            </section>

            {tasks.length ? (
              <section className="rm-research-results">
                <aside className="rm-panel rm-research-tasks">
                  <h3>Task List</h3>
                  <ul className="rm-task-list">
                    {tasks.map((t) => (
                      <li key={t.id} className={`rm-task-item ${t.id === activeTaskId ? "active" : ""}`}>
                        <button type="button" className="rm-task-item-button" onClick={() => setActiveTaskId(t.id)}>
                          <div className="rm-task-item-head">
                            <span>{t.title}</span>
                            <small>{TASK_STATUS_LABEL[t.status] ?? t.status}</small>
                          </div>
                          <p>{t.intent}</p>
                        </button>
                      </li>
                    ))}
                  </ul>
                </aside>

                <article className="rm-panel rm-research-detail">
                  {currentTask ? (
                    <>
                      <header className="rm-detail-header">
                        <h3>{currentTask.title}</h3>
                        <div className="rm-chip-row">
                          <span className="rm-chip">Query: {currentTask.query}</span>
                        </div>
                      </header>
                      <section className="rm-panel-lite">
                        <h4>Task Summary</h4>
                        <div className="rm-markdown-shell rm-markdown">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>
                            {currentTask.summary || MARKDOWN_FALLBACK}
                          </ReactMarkdown>
                        </div>
                      </section>
                      <section className="rm-panel-lite">
                        <h4>Latest Sources</h4>
                        {currentTask.sourceItems.length ? (
                          <ul className="rm-source-list">
                            {currentTask.sourceItems.map((s, i) => (
                              <li key={`${s.title}-${i}`}>
                                <a href={s.url || "#"} target="_blank" rel="noreferrer">
                                  {s.title || s.url || `Source ${i + 1}`}
                                </a>
                                {s.snippet ? <p>{s.snippet}</p> : null}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="rm-muted">No sources available yet.</p>
                        )}
                      </section>
                    </>
                  ) : (
                    <p className="rm-muted">Waiting for planning or execution results.</p>
                  )}
                </article>
              </section>
            ) : (
              <section className="rm-panel rm-form">
                <p className="rm-muted">Start a run to generate tasks, source analysis, and the final report.</p>
              </section>
            )}

            {report ? (
              <section className="rm-panel rm-report rm-research-report">
                <div className="rm-status-head">
                  <h3>Final Report</h3>
                  <div className="rm-chip-row">
                    <Button className="rm-btn rm-btn-ghost" variant="ghost" onClick={downloadReportAsWord}>
                      <Download className="size-4" />
                      Download Word
                    </Button>
                    <Button className="rm-btn rm-btn-dark" onClick={downloadReportAsPdf}>
                      <Download className="size-4" />
                      Download PDF
                    </Button>
                  </div>
                </div>
                <div className="rm-markdown-shell rm-markdown">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {report}
                  </ReactMarkdown>
                </div>
              </section>
            ) : null}
          </div>
        </section>
      </section>
    </main>
  );
}

export default function ResearchPage() {
  return (
    <Suspense
      fallback={
        <main className="rm-page">
          <section className="rm-intro">
            <p className="rm-muted">Loading research...</p>
          </section>
        </main>
      }
    >
      <ResearchPageClient />
    </Suspense>
  );
}
