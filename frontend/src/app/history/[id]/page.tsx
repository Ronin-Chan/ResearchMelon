"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "react-toastify";

import { WorkspaceNav } from "@/components/workspace-nav";
import { Button } from "@/components/ui/button";
import { fetchJson } from "@/lib/api";
import { createPdfBlobFromMarkdown } from "@/lib/pdf";
import {
  createTimestampedExportBaseName,
  downloadMarkdownReport,
  downloadWordReport,
} from "@/lib/report-export";
import { useRequireAuth } from "@/lib/use-auth";

type SourceItem = { title: string; url: string; snippet: string; raw: string };

type RunDetail = {
  id: string;
  topic: string;
  status: string;
  report_markdown: string;
  todo_items: Array<{
    id: number;
    title: string;
    intent: string;
    query: string;
    status: string;
    summary?: string;
    sources_summary?: string;
  }>;
  created_at: string;
};

const MARKDOWN_FALLBACK = "No report available.";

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
      cur = {
        title: title?.trim() || "",
        url: url?.trim() || "",
        snippet: "",
        raw: "",
      };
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

export default function HistoryDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const { session, ready } = useRequireAuth();
  const [run, setRun] = useState<RunDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!ready || !session || !params?.id) return;
    let mounted = true;
    (async () => {
      setLoading(true);
      try {
        const result = await fetchJson<RunDetail>(
          `/research/history/${params.id}`,
          { method: "GET" },
        );
        if (mounted) setRun(result);
      } catch (err: unknown) {
        if (mounted) {
          toast.error(
            err instanceof Error ? err.message : "Failed to load research run.",
          );
        }
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [params?.id, ready, session]);

  if (!ready || !session) return null;

  const downloadReportAsWord = async () => {
    await downloadWordReport(
      createTimestampedExportBaseName(),
      run?.report_markdown || MARKDOWN_FALLBACK,
      MARKDOWN_FALLBACK,
    );
  };
  const downloadReportAsMarkdown = () =>
    downloadMarkdownReport(
      createTimestampedExportBaseName(),
      run?.report_markdown || MARKDOWN_FALLBACK,
      MARKDOWN_FALLBACK,
    );
  const downloadReportAsPdf = () =>
    downloadBlob(
      `${createTimestampedExportBaseName()}.pdf`,
      createPdfBlobFromMarkdown(
        run?.report_markdown || MARKDOWN_FALLBACK,
        MARKDOWN_FALLBACK,
      ),
    );

  return (
    <main className="rm-page">
      <div className="rm-hero-gradient" aria-hidden="true" />
      <section className="rm-intro">
        <WorkspaceNav userEmail={session.user.email} />
        <div className="rm-actions rm-toolbar">
          <Button
            className="rm-btn rm-btn-ghost"
            variant="ghost"
            onClick={() => router.push("/history")}
          >
            <ArrowLeft className="size-4" />
            Back to History
          </Button>
        </div>

        {loading ? <p className="rm-muted">Loading run...</p> : null}

        {run ? (
          <>
            <section className="rm-panel rm-form">
              <h3>{run.topic}</h3>
              <p className="rm-muted">
                Status: {run.status} | Created:{" "}
                {new Date(run.created_at).toLocaleString()}
              </p>
              <div className="rm-actions">
                <Button
                  className="rm-btn rm-btn-dark"
                  onClick={downloadReportAsMarkdown}
                >
                  <Download className="size-4" />
                  Download Markdown
                </Button>
                <Button
                  className="rm-btn rm-btn-ghost"
                  variant="ghost"
                  onClick={() => void downloadReportAsWord()}
                >
                  <Download className="size-4" />
                  Download Word
                </Button>
                <Button
                  className="rm-btn rm-btn-ghost"
                  variant="ghost"
                  onClick={downloadReportAsPdf}
                >
                  <Download className="size-4" />
                  Download PDF
                </Button>
              </div>
              <div className="rm-markdown-shell rm-markdown">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {run.report_markdown || "No report available."}
                </ReactMarkdown>
              </div>
            </section>

            <section className="rm-panel rm-form mt-4">
              <h3>Task Outcomes</h3>
              <ul className="rm-history-list">
                {run.todo_items.map((task) => {
                  const sourceItems = parseSources(task.sources_summary || "");
                  return (
                    <li
                      key={`${task.id}-${task.title}`}
                      className="rm-history-item"
                    >
                      <div>
                        <div className="rm-task-item-head">
                          <span>{task.title}</span>
                          <small>{task.status}</small>
                        </div>
                        <div className="rm-markdown-shell rm-markdown">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>
                            {task.summary || "No summary."}
                          </ReactMarkdown>
                        </div>
                        <details className="rm-panel-lite">
                          <summary>
                            Latest Sources ({sourceItems.length})
                          </summary>
                          {sourceItems.length ? (
                            <ul className="rm-source-list">
                              {sourceItems.map((source, index) => (
                                <li key={`${source.title}-${index}`}>
                                  <a
                                    href={source.url || "#"}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {source.title ||
                                      source.url ||
                                      `Source ${index + 1}`}
                                  </a>
                                  {source.snippet ? (
                                    <p>{source.snippet}</p>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          ) : (
                            <p className="rm-muted">
                              No sources available for this task.
                            </p>
                          )}
                        </details>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        ) : null}
      </section>
    </main>
  );
}
