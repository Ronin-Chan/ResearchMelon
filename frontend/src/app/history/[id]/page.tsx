"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Download, Trash2 } from "lucide-react";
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
type EvidenceItem = {
    claim: string;
    confidence: number;
    sources: Array<{
        title?: string;
        url?: string;
        credibility_score?: number;
        citation_validated?: boolean;
    }>;
};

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
        source_items?: Array<{
            title?: string;
            url?: string;
            snippet?: string;
            credibility_score?: number;
            citation_validated?: boolean;
            domain?: string;
        }>;
        evidence?: EvidenceItem[];
    }>;
    created_at: string;
};

const MARKDOWN_FALLBACK = "No report available.";
const confidenceTone = (value: number) => {
    if (value >= 0.8) return "high";
    if (value >= 0.6) return "medium";
    return "low";
};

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
    const [deleting, setDeleting] = useState(false);
    const [showDeleteDialog, setShowDeleteDialog] = useState(false);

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

    const deleteRun = async () => {
        if (!run) return;

        setDeleting(true);
        try {
            await fetchJson<{ detail: string }>(`/research/history/${run.id}`, {
                method: "DELETE",
            });
            toast.success("Research run deleted.");
            router.push("/history");
        } catch (err: unknown) {
            toast.error(
                err instanceof Error ? err.message : "Failed to delete research run.",
            );
            setDeleting(false);
        }
    };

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
                    <Button
                        className="rm-btn rm-btn-ghost"
                        variant="ghost"
                        disabled={!run || deleting}
                        onClick={() => setShowDeleteDialog(true)}
                        aria-label="Delete run"
                        title="Delete run"
                    >
                        <Trash2 className="size-4" />
                        Delete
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
                                    const sourceItems =
                                        Array.isArray(task.source_items) && task.source_items.length
                                            ? task.source_items.map((source) => ({
                                                title: source.title || "",
                                                url: source.url || "",
                                                snippet: source.snippet || "",
                                                raw: `Source credibility: ${typeof source.credibility_score === "number"
                                                    ? source.credibility_score.toFixed(2)
                                                    : "n/a"
                                                    } | Citation validated: ${typeof source.citation_validated === "boolean"
                                                        ? source.citation_validated
                                                            ? "yes"
                                                            : "no"
                                                        : "n/a"
                                                    }${source.domain ? ` | Domain: ${source.domain}` : ""}`,
                                            }))
                                            : parseSources(task.sources_summary || "");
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
                                                {task.evidence?.length ? (
                                                    <details className="rm-panel-lite rm-evidence-panel mt-2">
                                                        <summary>Evidence Mapping ({task.evidence.length} claims)</summary>
                                                        <p className="rm-muted">
                                                            <code>Source credibility:</code> how reliable the source is.&nbsp;&nbsp;
                                                            <code>Claim confidence:</code> how strongly the claim is supported.&nbsp;&nbsp;
                                                            <code>Citation validated:</code> snippet-to-page overlap.
                                                        </p>
                                                        <ul className="rm-evidence-list">
                                                            {task.evidence.map((item, evidenceIdx) => {
                                                                const confidence = Number(item.confidence || 0);
                                                                return (
                                                                    <li key={`${item.claim}-${evidenceIdx}`} className="rm-evidence-item">
                                                                        <div className="rm-evidence-head">
                                                                            <span className="rm-evidence-index">Claim {evidenceIdx + 1}</span>
                                                                            <span
                                                                                className={`rm-evidence-badge ${confidenceTone(confidence)}`}
                                                                            >
                                                                                Claim confidence {confidence.toFixed(2)}
                                                                            </span>
                                                                        </div>
                                                                        <p className="rm-evidence-claim">{item.claim}</p>
                                                                        {item.sources?.length ? (
                                                                            <ul className="rm-source-list">
                                                                                {item.sources.map((source, sourceIdx) => (
                                                                                    <li key={`${source.url}-${sourceIdx}`}>
                                                                                        <a
                                                                                            href={source.url || "#"}
                                                                                            target="_blank"
                                                                                            rel="noreferrer"
                                                                                        >
                                                                                            {source.title || source.url || "Source"}
                                                                                        </a>
                                                                                        <p>
                                                                                            Source credibility:{" "}
                                                                                            {typeof source.credibility_score === "number"
                                                                                                ? source.credibility_score.toFixed(2)
                                                                                                : "n/a"}{" "}
                                                                                            | Citation validated:{" "}
                                                                                            {typeof source.citation_validated === "boolean"
                                                                                                ? source.citation_validated
                                                                                                    ? "yes"
                                                                                                    : "no"
                                                                                                : "n/a"}
                                                                                        </p>
                                                                                    </li>
                                                                                ))}
                                                                            </ul>
                                                                        ) : (
                                                                            <p className="rm-muted">No mapped sources.</p>
                                                                        )}
                                                                    </li>
                                                                );
                                                            })}
                                                        </ul>
                                                    </details>
                                                ) : null}
                                                <details className="rm-panel-lite rm-evidence-panel mt-2">
                                                    <summary>
                                                        Latest Sources ({sourceItems.length})
                                                    </summary>
                                                    {sourceItems.length ? (
                                                        <ul className="rm-source-list mt-2">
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
                                                        <p className="rm-muted mt-2">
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
                {showDeleteDialog && run ? (
                    <div className="rm-dialog-backdrop" role="dialog" aria-modal="true">
                        <div className="rm-dialog">
                            <h3 className="rm-dialog-title">Delete Research Run</h3>
                            <p className="rm-muted">
                                Delete <strong>{run.topic}</strong> permanently? This action
                                cannot be undone.
                            </p>
                            <div className="rm-dialog-actions">
                                <Button
                                    className="rm-btn rm-btn-ghost"
                                    variant="ghost"
                                    onClick={() => setShowDeleteDialog(false)}
                                    disabled={deleting}
                                >
                                    Cancel
                                </Button>
                                <Button
                                    className="rm-btn rm-btn-dark"
                                    onClick={() => void deleteRun()}
                                    disabled={deleting}
                                >
                                    <Trash2 className="size-4" />
                                    {deleting ? "Deleting..." : "Delete"}
                                </Button>
                            </div>
                        </div>
                    </div>
                ) : null}
            </section>
        </main>
    );
}
