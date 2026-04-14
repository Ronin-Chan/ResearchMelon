"use client";

import { useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Clock3, ShieldCheck, Sparkles } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ThemeToggle } from "@/components/theme-toggle";
import { loadAuthSession } from "@/lib/auth";

const subscribeNoop = () => () => {};
const getServerAuthSnapshot = () => false;
const getClientAuthSnapshot = () => Boolean(loadAuthSession());

export default function LandingPage() {
  const router = useRouter();
  const authenticated = useSyncExternalStore(
    subscribeNoop,
    getClientAuthSnapshot,
    getServerAuthSnapshot,
  );

  return (
    <main className="rm-page">
      <div className="rm-hero-gradient" aria-hidden="true" />
      <section className="rm-intro">
        <div className="rm-topbar">
          <div className="rm-brand">ResearchMelon</div>
          <div className="rm-chip-row">
            <ThemeToggle />
            <Button
              className="rm-btn rm-btn-dark"
              onClick={() =>
                router.push(authenticated ? "/dashboard" : "/register")
              }
            >
              {authenticated ? "Open Workspace" : "Register"}
            </Button>
          </div>
        </div>

        <div className="rm-hero">
          <p className="rm-mono-label">AI DEEP RESEARCH PLATFORM</p>
          <h1>Turn complex questions into structured reports.</h1>
          <p className="rm-subtitle">
            ResearchMelon orchestrates planner, researcher, and synthesizer
            agents, with account-based access and persistent history in
            PostgreSQL.
          </p>
        </div>

        <div className="rm-workflow-strip">
          <span className="rm-workflow develop">DEVELOP</span>
          <span className="rm-workflow preview">PREVIEW</span>
          <span className="rm-workflow ship">SHIP</span>
        </div>

        <div className="rm-actions">
          <Button
            className="rm-btn rm-btn-dark"
            onClick={() =>
              router.push(authenticated ? "/research" : "/register")
            }
          >
            Start Research
            <ArrowRight className="size-4" />
          </Button>
          <Button
            className="rm-btn rm-btn-ghost"
            variant="ghost"
            onClick={() => router.push(authenticated ? "/history" : "/login")}
          >
            View Research History
          </Button>
        </div>

        <section className="rm-landing-grid">
          <article className="rm-panel rm-landing-card">
            <Sparkles className="size-5" />
            <h3>3-Agent Workflow</h3>
            <p>
              Planner creates tasks, researcher gathers sources, synthesizer
              delivers markdown final reports.
            </p>
          </article>
          <article className="rm-panel rm-landing-card">
            <Clock3 className="size-5" />
            <h3>Saved Timeline</h3>
            <p>
              Every run is stored per user and can be opened again from your
              research history page.
            </p>
          </article>
          <article className="rm-panel rm-landing-card">
            <ShieldCheck className="size-5" />
            <h3>Account Security</h3>
            <p>
              JWT-based login and register flow ensures only the authenticated
              user sees their own runs.
            </p>
          </article>
        </section>

        <section className="rm-landing-metrics">
          <article className="rm-panel rm-metric-card">
            <p className="rm-mono-label">RUN HISTORY</p>
            <h3>Persistent Timeline</h3>
            <p>
              All research runs are stored in PostgreSQL and scoped to the
              authenticated user.
            </p>
          </article>
          <article className="rm-panel rm-metric-card">
            <p className="rm-mono-label">EXPORT READY</p>
            <h3>Markdown + Downloads</h3>
            <p>
              Task summaries and reports render as markdown with clean export
              options for delivery.
            </p>
          </article>
        </section>
      </section>
    </main>
  );
}
