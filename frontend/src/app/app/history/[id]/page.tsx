"use client";

import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

import { WorkspaceNav } from "@/components/workspace-nav";
import { Button } from "@/components/ui/button";
import { fetchJson } from "@/lib/api";
import { useRequireAuth } from "@/lib/use-auth";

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
  }>;
  created_at: string;
};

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

export default function HistoryDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const { session, ready } = useRequireAuth();
  const [run, setRun] = useState<RunDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!ready || !session || !params?.id) return;
    let mounted = true;
    (async () => {
      setLoading(true);
      setError("");
      try {
        const result = await fetchJson<RunDetail>(`/research/history/${params.id}`, { method: "GET" });
        if (mounted) setRun(result);
      } catch (err: unknown) {
        if (mounted) setError(err instanceof Error ? err.message : "Failed to load research run.");
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, [params?.id, ready, session]);

  const fileBase = useMemo(() => slugifyFileName(run?.topic ?? "research-report"), [run?.topic]);

  if (!ready || !session) return null;

  const downloadReportAsWord = () => {
    const markdown = run?.report_markdown || "No report available.";
    const html = `<!doctype html><html><head><meta charset="utf-8" /><title>Research Report</title></head><body><pre style="white-space:pre-wrap;font-family:Calibri,Arial,sans-serif;font-size:11pt;">${markdown
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")}</pre></body></html>`;
    downloadBlob(`${fileBase}.doc`, new Blob([html], { type: "application/msword" }));
  };

  return (
    <main className="rm-page">
      <div className="rm-hero-gradient" aria-hidden="true" />
      <section className="rm-intro">
        <WorkspaceNav userEmail={session.user.email} />
        <div className="rm-actions" style={{ marginBottom: 14 }}>
          <Button className="rm-btn rm-btn-ghost" variant="ghost" onClick={() => router.push("/app/history")}>
            <ArrowLeft className="size-4" />
            Back to History
          </Button>
        </div>

        {loading ? <p className="rm-muted">Loading run...</p> : null}
        {error ? <p className="rm-error">{error}</p> : null}

        {run ? (
          <>
            <section className="rm-panel rm-form">
              <h3>{run.topic}</h3>
              <p className="rm-muted">
                Status: {run.status} | Created: {new Date(run.created_at).toLocaleString()}
              </p>
              <div className="rm-actions">
                <Button className="rm-btn rm-btn-dark" onClick={downloadReportAsWord}>
                  <Download className="size-4" />
                  Download Word
                </Button>
              </div>
              <div className="rm-markdown-shell" style={{ marginTop: 10 }}>
                <ReactMarkdown remarkPlugins={[remarkGfm]} className="rm-markdown">
                  {run.report_markdown || "No report available."}
                </ReactMarkdown>
              </div>
            </section>

            <section className="rm-panel rm-form">
              <h3>Task Outcomes</h3>
              <ul className="rm-history-list">
                {run.todo_items.map((task) => (
                  <li key={`${task.id}-${task.title}`} className="rm-history-item">
                    <div>
                      <div className="rm-task-item-head">
                        <span>{task.title}</span>
                        <small>{task.status}</small>
                      </div>
                      <p>{task.summary || "No summary."}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          </>
        ) : null}
      </section>
    </main>
  );
}
