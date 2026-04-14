"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Clock3, Trash2 } from "lucide-react";
import { toast } from "react-toastify";

import { WorkspaceNav } from "@/components/workspace-nav";
import { Button } from "@/components/ui/button";
import { fetchJson } from "@/lib/api";
import { useRequireAuth } from "@/lib/use-auth";

type RunSummary = {
    id: string;
    topic: string;
    status: string;
    created_at: string;
    updated_at: string;
    llm_provider?: string | null;
    model?: string | null;
    search_api?: string | null;
    report_preview: string;
};

export default function HistoryPage() {
    const router = useRouter();
    const { session, ready } = useRequireAuth();
    const [runs, setRuns] = useState<RunSummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<RunSummary | null>(null);

    useEffect(() => {
        if (!ready || !session) return;
        let mounted = true;
        (async () => {
            setLoading(true);
            setError("");
            try {
                const result = await fetchJson<RunSummary[]>("/research/history", {
                    method: "GET",
                });
                if (mounted) setRuns(result);
            } catch (err: unknown) {
                if (mounted) {
                    setError(
                        err instanceof Error ? err.message : "Failed to load history.",
                    );
                    toast.error(
                        err instanceof Error ? err.message : "Failed to load history.",
                    );
                }
            } finally {
                if (mounted) setLoading(false);
            }
        })();
        return () => {
            mounted = false;
        };
    }, [ready, session]);

    const deleteRun = async (runId: string) => {
        setDeletingId(runId);
        try {
            await fetchJson<{ detail: string }>(`/research/history/${runId}`, {
                method: "DELETE",
            });
            setRuns((prev) => prev.filter((run) => run.id !== runId));
            toast.success("Research run deleted.");
            setDeleteTarget(null);
        } catch (err: unknown) {
            toast.error(
                err instanceof Error ? err.message : "Failed to delete research run.",
            );
        } finally {
            setDeletingId(null);
        }
    };

    if (!ready || !session) return null;

    return (
        <main className="rm-page">
            <div className="rm-hero-gradient" aria-hidden="true" />
            <section className="rm-intro">
                <WorkspaceNav userEmail={session.user.email} />
                <div className="rm-hero">
                    <p className="rm-mono-label">RESEARCH HISTORY</p>
                    <h1>Previous runs</h1>
                    <p className="rm-subtitle">
                        Open any run to review its report and task outputs.
                    </p>
                </div>

                <section className="rm-panel rm-form">
                    {loading ? <p className="rm-muted">Loading history...</p> : null}
                    {!loading && !error && !runs.length ? (
                        <p className="rm-muted">
                            No runs yet. Start one from the Research page.
                        </p>
                    ) : null}
                    <ul className="rm-history-list">
                        {runs.map((run) => (
                            <li key={run.id} className="rm-history-item">
                                <div className="rm-history-item-row">
                                    <button
                                        type="button"
                                        onClick={() => router.push(`/history/${run.id}`)}
                                    >
                                        <div className="rm-task-item-head">
                                            <span>{run.topic}</span>
                                            <small>{run.status}</small>
                                        </div>
                                        <p>{run.report_preview || "No report preview available."}</p>
                                        <p className="rm-history-meta">
                                            <Clock3 className="size-3" />
                                            {new Date(run.created_at).toLocaleString()}
                                        </p>
                                    </button>
                                    <Button
                                        className="rm-btn rm-btn-ghost inline-flex h-10 w-10 min-w-10 items-center justify-center self-center p-0"
                                        variant="ghost"
                                        disabled={deletingId === run.id}
                                        onClick={() => setDeleteTarget(run)}
                                        aria-label="Delete run"
                                        title="Delete run"
                                    >
                                        <Trash2 className="size-4 block" />
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>

                    <div className="rm-actions">
                        <Button
                            className="rm-btn rm-btn-dark"
                            onClick={() => router.push("/research")}
                        >
                            New Run
                            <ArrowRight className="size-4" />
                        </Button>
                    </div>
                </section>
                {deleteTarget ? (
                    <div className="rm-dialog-backdrop" role="dialog" aria-modal="true">
                        <div className="rm-dialog">
                            <h3 className="rm-dialog-title">Delete Research Run</h3>
                            <p className="rm-muted">
                                Delete <strong>{deleteTarget.topic}</strong> permanently? This
                                action cannot be undone.
                            </p>
                            <div className="rm-dialog-actions">
                                <Button
                                    className="rm-btn rm-btn-ghost"
                                    variant="ghost"
                                    onClick={() => setDeleteTarget(null)}
                                    disabled={deletingId === deleteTarget.id}
                                >
                                    Cancel
                                </Button>
                                <Button
                                    className="rm-btn rm-btn-dark"
                                    onClick={() => void deleteRun(deleteTarget.id)}
                                    disabled={deletingId === deleteTarget.id}
                                    aria-label={
                                        deletingId === deleteTarget.id ? "Deleting" : "Delete"
                                    }
                                    title={
                                        deletingId === deleteTarget.id ? "Deleting" : "Delete"
                                    }
                                >
                                    <Trash2 className="size-4" />
                                    {deletingId === deleteTarget.id ? "Deleting..." : "Delete"}
                                </Button>
                            </div>
                        </div>
                    </div>
                ) : null}
            </section>
        </main>
    );
}
