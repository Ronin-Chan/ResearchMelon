"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
    Check,
    Download,
    Play,
    Sparkles,
    Square,
    SquareChevronRight,
} from "lucide-react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "react-toastify";

import { WorkspaceNav } from "@/components/workspace-nav";
import { Button } from "@/components/ui/button";
import { extractError, fetchJson } from "@/lib/api";
import { API_BASE_URL, authHeaders } from "@/lib/auth";
import { createPdfBlobFromMarkdown } from "@/lib/pdf";
import {
    createTimestampedExportBaseName,
    downloadMarkdownReport,
    downloadWordReport,
} from "@/lib/report-export";
import { loadSettings, toResearchPayload } from "@/lib/research-settings";
import { useRequireAuth } from "@/lib/use-auth";

type EventPayload = { type: string;[key: string]: unknown };
type TopicAssistResponse = { topic: string };
type PlanResponse = { tasks: Record<string, unknown>[] };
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
type SourceItem = {
    title: string;
    url: string;
    snippet: string;
    raw: string;
    domain?: string;
    pageExcerpt?: string;
    credibilityScore?: number;
    citationValidated?: boolean;
};
type Task = {
    id: number;
    title: string;
    intent: string;
    query: string;
    status: string;
    summary: string;
    sourcesSummary: string;
    sourceItems: SourceItem[];
    evidence: EvidenceItem[];
};
type ConnectionState = "connected" | "reconnecting" | "recovered" | null;

const TASK_STATUS_LABEL: Record<string, string> = {
    pending: "Pending",
    in_progress: "In Progress",
    completed: "Completed",
    skipped: "Skipped",
    failed: "Failed",
};

const MARKDOWN_FALLBACK = "No content available yet.";

const asText = (v: unknown) =>
    typeof v === "string" && v.trim() ? v.trim() : null;
const confidenceTone = (value: number) => {
    if (value >= 0.8) return "high";
    if (value >= 0.6) return "medium";
    return "low";
};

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
    signal?: AbortSignal,
) {
    const runtimeKey =
        (typeof payload.api_key === "string" && payload.api_key) ||
        (typeof payload.apiKey === "string" && payload.apiKey) ||
        "";

    const maxReconnectAttempts = 6;
    let reconnectAttempts = 0;
    let runId: string | null = null;

    const readSse = async (res: Response): Promise<"done" | "error" | "closed"> => {
        if (!res.body)
            throw new Error("Streaming response is not supported in this browser.");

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
                        if (event.type === "run_started" && typeof event.run_id === "string") {
                            runId = event.run_id;
                        }
                        onEvent(event);
                        if (event.type === "done") return "done";
                        if (event.type === "error") return "error";
                    } catch {
                        // ignore malformed chunks
                    }
                }
                split = buffer.indexOf("\n\n");
            }
            if (done) return "closed";
        }
    };

    while (true) {
        if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

        const isResume = runId !== null;
        const url = isResume
            ? `${API_BASE_URL}/research/stream/resume/${runId}`
            : `${API_BASE_URL}/research/stream`;

        const res = await fetch(url, {
            method: isResume ? "GET" : "POST",
            headers: {
                "Content-Type": "application/json",
                Accept: "text/event-stream",
                ...authHeaders(),
                ...(runtimeKey ? { "x-api-key": runtimeKey } : {}),
            },
            ...(isResume ? {} : { body: JSON.stringify(payload) }),
            signal,
        });
        if (!res.ok) throw new Error(await extractError(res));
        onEvent({
            type: "connection_state",
            state: isResume ? "recovered" : "connected",
        });

        const result = await readSse(res);
        if (result === "done" || result === "error") return;

        if (!runId) {
            throw new Error("Stream closed before run_id was received.");
        }
        reconnectAttempts += 1;
        if (reconnectAttempts > maxReconnectAttempts) {
            throw new Error("Stream disconnected repeatedly. Please retry the run.");
        }
        onEvent({ type: "connection_state", state: "reconnecting" });
        onEvent({
            type: "status",
            message: `Connection lost. Reconnecting (${reconnectAttempts}/${maxReconnectAttempts})...`,
        });
        await new Promise((resolve) =>
            setTimeout(resolve, Math.min(1000 * reconnectAttempts, 5000)),
        );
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

function ResearchPageClient() {
    const searchParams = useSearchParams();
    const { session, ready } = useRequireAuth();
    const [topic, setTopic] = useState("");
    const [loading, setLoading] = useState(false);
    const [logs, setLogs] = useState<string[]>([]);
    const [logsCollapsed, setLogsCollapsed] = useState(false);
    const [topicAssistLoading, setTopicAssistLoading] = useState(false);
    const [taskListCollapsed, setTaskListCollapsed] = useState(false);
    const [tasks, setTasks] = useState<Task[]>([]);
    const [activeTaskId, setActiveTaskId] = useState<number | null>(null);
    const [report, setReport] = useState("");
    const [awaitingApproval, setAwaitingApproval] = useState(false);
    const [connectionState, setConnectionState] = useState<ConnectionState>(null);
    const controllerRef = useRef<AbortController | null>(null);
    const reconnectRecoveredTimerRef = useRef<number | null>(null);

    useEffect(() => {
        const qTopic = (searchParams.get("topic") || "").trim();
        setTopic(qTopic);
    }, [searchParams]);

    useEffect(() => {
        return () => {
            if (reconnectRecoveredTimerRef.current !== null) {
                window.clearTimeout(reconnectRecoveredTimerRef.current);
                reconnectRecoveredTimerRef.current = null;
            }
            controllerRef.current?.abort();
            controllerRef.current = null;
        };
    }, []);

    const total = tasks.length;
    const completed = useMemo(
        () => tasks.filter((t) => t.status === "completed").length,
        [tasks],
    );
    const currentTask = useMemo(
        () =>
            activeTaskId === null
                ? (tasks[0] ?? null)
                : (tasks.find((t) => t.id === activeTaskId) ?? null),
        [activeTaskId, tasks],
    );
    if (!ready || !session) return null;

    const pushLog = (m: string) => setLogs((p) => [...p, m]);
    const findTaskIndex = (arr: Task[], taskId: unknown) => {
        const id =
            typeof taskId === "number"
                ? taskId
                : typeof taskId === "string"
                    ? Number(taskId)
                    : NaN;
        return Number.isNaN(id) ? -1 : arr.findIndex((t) => t.id === id);
    };
    const updateTaskField = (
        taskId: number,
        key: "title" | "intent" | "query",
        value: string,
    ) => {
        setTasks((prev) =>
            prev.map((task) => (task.id === taskId ? { ...task, [key]: value } : task)),
        );
    };
    const handleTaskTextareaChange = (
        taskId: number,
        key: "title" | "intent" | "query",
        value: string,
        element: HTMLTextAreaElement,
    ) => {
        updateTaskField(taskId, key, value);
        element.style.height = "auto";
        element.style.height = `${Math.max(element.scrollHeight, 56)}px`;
    };

    const mapTask = (
        item: Record<string, unknown>,
        idx: number,
        topicTrimmed: string,
    ): Task => {
        const rawId =
            typeof item.id === "number"
                ? item.id
                : typeof item.id === "string"
                    ? Number(item.id)
                    : idx + 1;
        const id = Number.isFinite(rawId) ? Number(rawId) : idx + 1;
        return {
            id,
            title: asText(item.title) ?? `Task ${id}`,
            intent:
                asText(item.intent) ??
                "Explore key information related to the topic.",
            query: asText(item.query) ?? topicTrimmed,
            status: asText(item.status) ?? "pending",
            summary: "",
            sourcesSummary: "",
            sourceItems: [],
            evidence: [],
        };
    };

    const planResearch = async () => {
        const topicTrimmed = topic.trim();
        if (!topicTrimmed) {
            toast.error("Please enter a research topic.");
            return;
        }
        const settings = loadSettings();

        setLoading(true);
        setConnectionState(null);
        try {
            const result = await fetchJson<PlanResponse>("/research/plan", {
                method: "POST",
                body: JSON.stringify(toResearchPayload(topicTrimmed, settings)),
            });
            const list = Array.isArray(result.tasks) ? result.tasks : [];
            const mapped: Task[] = list.map((item, idx) => mapTask(item, idx, topicTrimmed));
            setTasks(mapped);
            setActiveTaskId(mapped[0]?.id ?? null);
            setReport("");
            setLogs(["Planner generated tasks. Review/edit, then click Approve & Run."]);
            setAwaitingApproval(true);
            toast.success("Tasks planned. Please approve before execution.");
        } catch (err: unknown) {
            toast.error(err instanceof Error ? err.message : "Planning failed.");
        } finally {
            setLoading(false);
        }
    };

    const approveAndRun = async () => {
        const topicTrimmed = topic.trim();
        if (!topicTrimmed) {
            toast.error("Please enter a research topic.");
            return;
        }
        if (!tasks.length) {
            toast.error("Please plan tasks first.");
            return;
        }
        const settings = loadSettings();

        controllerRef.current?.abort();
        const controller = new AbortController();
        controllerRef.current = controller;
        setLoading(true);
        setReport("");
        setLogs([]);
        setAwaitingApproval(false);
        setConnectionState("connected");
        setTasks((prev) =>
            prev.map((task) => ({
                ...task,
                status: "pending",
                summary: "",
                sourcesSummary: "",
                sourceItems: [],
                evidence: [],
            })),
        );

        try {
            await runResearchStream(
                {
                    ...toResearchPayload(topicTrimmed, settings),
                    approved_tasks: tasks.map((task, index) => ({
                        id: task.id || index + 1,
                        title: task.title,
                        intent: task.intent,
                        query: task.query,
                    })),
                },
                (event) => {
                    if (event.type === "run_started") {
                        pushLog(`Run started: ${asText(event.run_id) ?? "unknown id"}`);
                        return;
                    }
                    if (event.type === "status") {
                        pushLog(asText(event.message) ?? "Workflow status updated.");
                        return;
                    }
                    if (event.type === "connection_state") {
                        const state = asText(event.state) as ConnectionState;
                        if (
                            state === "connected" ||
                            state === "reconnecting" ||
                            state === "recovered"
                        ) {
                            if (reconnectRecoveredTimerRef.current !== null) {
                                window.clearTimeout(reconnectRecoveredTimerRef.current);
                                reconnectRecoveredTimerRef.current = null;
                            }
                            setConnectionState(state);
                            if (state === "recovered") {
                                reconnectRecoveredTimerRef.current = window.setTimeout(() => {
                                    setConnectionState("connected");
                                    reconnectRecoveredTimerRef.current = null;
                                }, 1800);
                            }
                        }
                        return;
                    }
                    if (event.type === "resume_started") {
                        pushLog(`Reconnected to run: ${asText(event.run_id) ?? "unknown id"}`);
                        return;
                    }
                    if (event.type === "run_snapshot") {
                        const snapshotTasks = Array.isArray(event.todo_items)
                            ? (event.todo_items as Record<string, unknown>[])
                            : [];
                        const mapped: Task[] = snapshotTasks.map((item, idx) => {
                            const base = mapTask(item, idx, topicTrimmed);
                            base.summary = asText(item.summary) ?? "";
                            base.sourcesSummary = asText(item.sources_summary) ?? "";
                            base.status = asText(item.status) ?? "pending";
                            if (Array.isArray(item.evidence)) {
                                base.evidence = item.evidence as EvidenceItem[];
                            }
                            if (Array.isArray(item.source_items)) {
                                base.sourceItems = (item.source_items as Record<string, unknown>[])
                                    .map((raw) => ({
                                        title: asText(raw.title) ?? "Source",
                                        url: asText(raw.url) ?? "",
                                        snippet: asText(raw.snippet) ?? "",
                                        raw: "",
                                        domain: asText(raw.domain) ?? undefined,
                                        pageExcerpt: asText(raw.page_excerpt) ?? undefined,
                                        credibilityScore:
                                            typeof raw.credibility_score === "number"
                                                ? raw.credibility_score
                                                : undefined,
                                        citationValidated:
                                            typeof raw.citation_validated === "boolean"
                                                ? raw.citation_validated
                                                : undefined,
                                    }))
                                    .filter((source) => source.url);
                            } else if (base.sourcesSummary) {
                                base.sourceItems = parseSources(base.sourcesSummary);
                            }
                            return base;
                        });
                        if (mapped.length) {
                            setTasks(mapped);
                            if (activeTaskId === null) setActiveTaskId(mapped[0].id);
                        }
                        const snapshotReport = asText(event.report_markdown);
                        if (snapshotReport) setReport(snapshotReport);
                        return;
                    }
                    if (event.type === "todo_list") {
                        const list = Array.isArray(event.tasks)
                            ? (event.tasks as Record<string, unknown>[])
                            : [];
                        const mapped: Task[] = list.map((item, idx) => mapTask(item, idx, topicTrimmed));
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
                                if (Array.isArray(event.evidence))
                                    t.evidence = event.evidence as EvidenceItem[];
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
                            const s =
                                asText(event.latest_sources) ??
                                asText(event.sources_summary) ??
                                "";
                            if (s) {
                                t.sourcesSummary = s;
                                t.sourceItems = parseSources(s);
                            }
                            if (Array.isArray(event.source_items)) {
                                t.sourceItems = (event.source_items as Record<string, unknown>[])
                                    .map((raw) => ({
                                        title: asText(raw.title) ?? "Source",
                                        url: asText(raw.url) ?? "",
                                        snippet: asText(raw.snippet) ?? "",
                                        raw: "",
                                        domain: asText(raw.domain) ?? undefined,
                                        pageExcerpt: asText(raw.page_excerpt) ?? undefined,
                                        credibilityScore:
                                            typeof raw.credibility_score === "number"
                                                ? raw.credibility_score
                                                : undefined,
                                        citationValidated:
                                            typeof raw.citation_validated === "boolean"
                                                ? raw.citation_validated
                                                : undefined,
                                    }))
                                    .filter((source) => source.url);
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
                            t.summary +=
                                typeof event.content === "string" ? event.content : "";
                            next[i] = t;
                            return next;
                        });
                        return;
                    }
                    if (event.type === "task_evidence") {
                        setTasks((prev) => {
                            const i = findTaskIndex(prev, event.task_id);
                            if (i < 0) return prev;
                            const next = [...prev];
                            const t = { ...next[i] };
                            if (Array.isArray(event.evidence))
                                t.evidence = event.evidence as EvidenceItem[];
                            next[i] = t;
                            return next;
                        });
                        return;
                    }
                    if (event.type === "final_report") {
                        setReport(
                            asText(event.report) ?? "Final report generation failed.",
                        );
                        return;
                    }
                    if (event.type === "error")
                        toast.error(
                            asText(event.detail) ?? "An error occurred during research.",
                        );
                },
                controller.signal,
            );
        } catch (err: unknown) {
            if (err instanceof DOMException && err.name === "AbortError")
                pushLog("The current research run was cancelled.");
            else toast.error(err instanceof Error ? err.message : "Request failed.");
        } finally {
            setLoading(false);
            if (reconnectRecoveredTimerRef.current !== null) {
                window.clearTimeout(reconnectRecoveredTimerRef.current);
                reconnectRecoveredTimerRef.current = null;
            }
            setConnectionState(null);
            if (controllerRef.current === controller) controllerRef.current = null;
        }
    };

    const cancelResearch = () => {
        if (!loading || !controllerRef.current) return;
        controllerRef.current.abort();
    };

    const assistTopic = async () => {
        const hint = topic.trim();
        if (!hint) {
            toast.error("Enter a rough topic hint first, then click AI Polish.");
            return;
        }
        const settings = loadSettings();

        setTopicAssistLoading(true);
        try {
            const result = await fetchJson<TopicAssistResponse>(
                "/research/topic-assist",
                {
                    method: "POST",
                    body: JSON.stringify(toResearchPayload(hint, settings)),
                },
            );
            const suggested = (result.topic || "").trim();
            if (suggested) {
                setTopic(suggested);
                toast.success("Topic suggestion generated. You can still edit it.");
            } else
                toast.error(
                    "AI did not return a suggested topic. Try adding more detail.",
                );
        } catch (err: unknown) {
            toast.error(
                err instanceof Error ? err.message : "Failed to assist topic.",
            );
        } finally {
            setTopicAssistLoading(false);
        }
    };

    const downloadReportAsWord = async () => {
        await downloadWordReport(
            createTimestampedExportBaseName(),
            report || MARKDOWN_FALLBACK,
            MARKDOWN_FALLBACK,
        );
    };

    const downloadReportAsMarkdown = () =>
        downloadMarkdownReport(
            createTimestampedExportBaseName(),
            report || MARKDOWN_FALLBACK,
            MARKDOWN_FALLBACK,
        );

    const downloadReportAsPdf = () =>
        downloadBlob(
            `${createTimestampedExportBaseName()}.pdf`,
            createPdfBlobFromMarkdown(report || MARKDOWN_FALLBACK, MARKDOWN_FALLBACK),
        );

    return (
        <main className="rm-page">
            <div className="rm-hero-gradient" aria-hidden="true" />
            <section className="rm-intro">
                <WorkspaceNav userEmail={session.user.email} />
                <div className="rm-hero">
                    <p className="rm-mono-label">RESEARCH</p>
                    <h1>New research</h1>
                    <p className="rm-subtitle">
                        Start a new research run to gather insights.
                    </p>
                </div>

                <section className="rm-research-layout">
                    <section className="rm-research-top-row">
                        <aside className="rm-panel rm-research-control">
                            <h2>Research Run</h2>
                            <label className="rm-field">
                                <div className="rm-field-head">
                                    <span>Topic</span>
                                </div>
                                <textarea
                                    value={topic}
                                    onChange={(e) => setTopic(e.target.value)}
                                    placeholder="Enter your research topic"
                                    disabled={loading}
                                />
                            </label>
                            <div className="rm-actions">
                                <Button
                                    className="rm-btn rm-btn-dark"
                                    onClick={planResearch}
                                    disabled={loading}
                                >
                                    <Play className="size-4" />
                                    {loading ? "Working..." : "Plan Tasks"}
                                </Button>
                                <Button
                                    className="rm-btn rm-btn-dark"
                                    onClick={approveAndRun}
                                    disabled={loading || !tasks.length || !awaitingApproval}
                                >
                                    <Check className="size-4" />
                                    {loading ? "Running..." : "Approve & Run"}
                                </Button>
                                <Button
                                    className="rm-btn rm-btn-ghost"
                                    variant="ghost"
                                    onClick={() => void assistTopic()}
                                    disabled={loading || topicAssistLoading}
                                >
                                    <Sparkles className="size-4" />
                                    {topicAssistLoading ? "Polishing..." : "AI Polish"}
                                </Button>
                                <Button
                                    className="rm-btn rm-btn-ghost"
                                    variant="ghost"
                                    onClick={cancelResearch}
                                    disabled={!loading}
                                >
                                    <Square className="size-4" />
                                    Cancel
                                </Button>
                            </div>
                            <div className="rm-meta-group">
                                <p className="rm-meta-label">Task Progress</p>
                                <div className="rm-progress-track">
                                    <div
                                        className="rm-progress-fill"
                                        style={{
                                            width: `${(completed / Math.max(total, 1)) * 100}%`,
                                        }}
                                    />
                                </div>
                                <p className="rm-progress-text">
                                    {completed} / {total || 1}
                                </p>
                            </div>
                        </aside>

                        <section className="rm-panel rm-status rm-research-logs">
                            <div className="rm-status-head">
                                <div className="rm-chip-row">
                                    <span className="rm-pill">
                                        {loading ? "Research in progress" : "Idle / Complete"}
                                    </span>
                                    {loading && connectionState ? (
                                        <span className={`rm-pill rm-conn-badge ${connectionState}`}>
                                            {connectionState === "connected"
                                                ? "Connected"
                                                : connectionState === "reconnecting"
                                                    ? "Reconnecting"
                                                    : "Recovered"}
                                        </span>
                                    ) : null}
                                </div>
                                <Button
                                    className="rm-btn rm-btn-ghost"
                                    variant="ghost"
                                    onClick={() => setLogsCollapsed((v) => !v)}
                                >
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

                        <aside className="rm-panel rm-research-tasks">
                            <div className="rm-status-head">
                                <h3>Task List</h3>
                                <Button
                                    className="rm-btn rm-btn-ghost"
                                    variant="ghost"
                                    onClick={() => setTaskListCollapsed((v) => !v)}
                                >
                                    <SquareChevronRight className="size-4" />
                                    {taskListCollapsed
                                        ? "Expand task list"
                                        : "Collapse task list"}
                                </Button>
                            </div>
                            {!taskListCollapsed ? (
                                tasks.length ? (
                                    <ul
                                        className={`rm-task-list ${awaitingApproval ? "rm-task-list-editing" : ""
                                            }`}
                                    >
                                        {tasks.map((t) => (
                                            <li
                                                key={t.id}
                                                className={`rm-task-item ${t.id === activeTaskId ? "active" : ""}`}
                                            >
                                                {awaitingApproval ? (
                                                    <div className="rm-task-item-button">
                                                        <div className="rm-task-item-head">
                                                            <span>Task {t.id}</span>
                                                            <small>
                                                                {TASK_STATUS_LABEL[t.status] ?? t.status}
                                                            </small>
                                                        </div>
                                                        <small className="rm-muted">
                                                            Title: short task name shown in task list.
                                                        </small>
                                                        <textarea
                                                            value={t.title}
                                                            onChange={(e) =>
                                                                handleTaskTextareaChange(
                                                                    t.id,
                                                                    "title",
                                                                    e.target.value,
                                                                    e.currentTarget,
                                                                )
                                                            }
                                                            placeholder="Task title"
                                                            rows={2}
                                                        />
                                                        <small className="rm-muted">
                                                            Intent: what this task is trying to find or prove.
                                                        </small>
                                                        <textarea
                                                            value={t.intent}
                                                            onChange={(e) =>
                                                                handleTaskTextareaChange(
                                                                    t.id,
                                                                    "intent",
                                                                    e.target.value,
                                                                    e.currentTarget,
                                                                )
                                                            }
                                                            placeholder="Task intent"
                                                            rows={3}
                                                        />
                                                        <small className="rm-muted">
                                                            Query: exact keywords sent to web search.
                                                        </small>
                                                        <textarea
                                                            value={t.query}
                                                            onChange={(e) =>
                                                                handleTaskTextareaChange(
                                                                    t.id,
                                                                    "query",
                                                                    e.target.value,
                                                                    e.currentTarget,
                                                                )
                                                            }
                                                            placeholder="Search query used for web search"
                                                            rows={3}
                                                        />
                                                    </div>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        className="rm-task-item-button"
                                                        onClick={() => setActiveTaskId(t.id)}
                                                    >
                                                        <div className="rm-task-item-head">
                                                            <span>{t.title}</span>
                                                            <small>
                                                                {TASK_STATUS_LABEL[t.status] ?? t.status}
                                                            </small>
                                                        </div>
                                                        <p>{t.intent}</p>
                                                    </button>
                                                )}
                                            </li>
                                        ))}
                                    </ul>
                                ) : (
                                    <p className="rm-muted">
                                        Run research to populate task list.
                                    </p>
                                )
                            ) : null}
                        </aside>
                    </section>

                    {!taskListCollapsed ? (
                        <>
                            <section className="rm-panel rm-research-row">
                                <header className="rm-detail-header">
                                    <h3 className="mb-2">Task Summary</h3>
                                    {currentTask ? (
                                        <div className="rm-chip-row mb-2">
                                            <span className="rm-chip">{currentTask.title}</span>
                                            <span className="rm-chip">
                                                Query: {currentTask.query}
                                            </span>
                                        </div>
                                    ) : null}
                                </header>
                                <div className="rm-markdown-shell rm-markdown">
                                    <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                        {currentTask?.summary ||
                                            "Select a task from Task List to view summary."}
                                    </ReactMarkdown>
                                </div>
                                {currentTask?.evidence?.length ? (
                                    <details className="rm-panel-lite rm-evidence-panel mt-3" open>
                                        <summary>
                                            Evidence Mapping ({currentTask.evidence.length} claims)
                                        </summary>
                                        <p className="rm-muted">
                                            <code>Source credibility:</code> how reliable the source is.&nbsp;&nbsp;
                                            <code>Claim confidence:</code> how strongly the claim is supported.&nbsp;&nbsp;
                                            <code>Citation validated:</code> snippet-to-page overlap.
                                        </p>
                                        <ul className="rm-evidence-list">
                                            {currentTask.evidence.map((item, idx) => {
                                                const confidence = Number(item.confidence || 0);
                                                return (
                                                    <li key={`${item.claim}-${idx}`} className="rm-evidence-item">
                                                        <div className="rm-evidence-head">
                                                            <span className="rm-evidence-index">Claim {idx + 1}</span>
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
                                {currentTask ? (
                                    <details className="rm-panel-lite rm-evidence-panel mt-3">
                                        <summary>
                                            Latest Sources ({currentTask.sourceItems.length})
                                        </summary>
                                        {currentTask.sourceItems.length ? (
                                            <ul className="rm-source-list mt-2">
                                                {currentTask.sourceItems.map((s, i) => (
                                                    <li key={`${s.title}-${i}`}>
                                                        <a
                                                            href={s.url || "#"}
                                                            target="_blank"
                                                            rel="noreferrer"
                                                        >
                                                            {s.title || s.url || `Source ${i + 1}`}
                                                        </a>
                                                        {s.snippet ? <p>{s.snippet}</p> : null}
                                                        {(typeof s.credibilityScore === "number" ||
                                                            typeof s.citationValidated === "boolean") ? (
                                                            <p>
                                                                Source credibility:{" "}
                                                                {typeof s.credibilityScore === "number"
                                                                    ? s.credibilityScore.toFixed(2)
                                                                    : "n/a"}{" "}
                                                                | Citation validated:{" "}
                                                                {typeof s.citationValidated === "boolean"
                                                                    ? s.citationValidated
                                                                        ? "yes"
                                                                        : "no"
                                                                    : "n/a"}
                                                                {s.domain ? ` | Domain: ${s.domain}` : ""}
                                                            </p>
                                                        ) : null}
                                                    </li>
                                                ))}
                                            </ul>
                                        ) : (
                                            <p className="rm-muted mt-2">
                                                No sources available for this task yet.
                                            </p>
                                        )}
                                    </details>
                                ) : null}
                            </section>
                        </>
                    ) : null}

                    {report ? (
                        <section className="rm-panel rm-report rm-research-report rm-research-row">
                            <div className="rm-status-head mb-1">
                                <h3>Final Report</h3>
                                <div className="rm-chip-row">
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
                            </div>
                            <div className="rm-markdown-shell rm-markdown">
                                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                    {report}
                                </ReactMarkdown>
                            </div>
                        </section>
                    ) : null}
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
