"use client";

import { useRouter } from "next/navigation";
import { History, Microscope, Settings2 } from "lucide-react";

import { WorkspaceNav } from "@/components/workspace-nav";
import { Button } from "@/components/ui/button";
import { useRequireAuth } from "@/lib/use-auth";

export default function WorkspaceHomePage() {
  const router = useRouter();
  const { session, ready } = useRequireAuth();

  if (!ready || !session) return null;

  return (
    <main className="rm-page">
      <div className="rm-hero-gradient" aria-hidden="true" />
      <section className="rm-intro">
        <WorkspaceNav userEmail={session.user.email} />
        <div className="rm-hero">
          <p className="rm-mono-label">WORKSPACE</p>
          <h1>Welcome back</h1>
          <p className="rm-subtitle">
            Launch a new run, open past reports, or adjust research runtime
            settings.
          </p>
        </div>
        <div className="rm-workflow-strip">
          <span className="rm-workflow develop">PLAN TASKS</span>
          <span className="rm-workflow preview">COLLECT SOURCES</span>
          <span className="rm-workflow ship">SYNTHESIZE REPORT</span>
        </div>
        <div className="rm-landing-grid">
          <article className="rm-panel rm-landing-card">
            <Microscope className="size-5" />
            <h3>New Research Run</h3>
            <p>
              Start streaming planner/researcher/synthesizer execution on any
              topic.
            </p>
            <Button
              className="rm-btn rm-btn-dark"
              onClick={() => router.push("/research")}
            >
              Open Research
            </Button>
          </article>
          <article className="rm-panel rm-landing-card">
            <History className="size-5" />
            <h3>Research History</h3>
            <p>
              Review previous runs, reports, and task outcomes stored in
              PostgreSQL.
            </p>
            <Button
              className="rm-btn rm-btn-ghost"
              variant="ghost"
              onClick={() => router.push("/history")}
            >
              Open History
            </Button>
          </article>
          <article className="rm-panel rm-landing-card">
            <Settings2 className="size-5" />
            <h3>Runtime Settings</h3>
            <p>
              Manage provider key, model override, and planner/search/retry
              limits per run.
            </p>
            <Button
              className="rm-btn rm-btn-ghost"
              variant="ghost"
              onClick={() => router.push("/settings")}
            >
              Open Settings
            </Button>
          </article>
        </div>
      </section>
    </main>
  );
}
