"use client";

import { FormEvent, useState } from "react";
import { Play, Save, Settings2 } from "lucide-react";
import { useRouter } from "next/navigation";

import { WorkspaceNav } from "@/components/workspace-nav";
import { Button } from "@/components/ui/button";
import { ResearchSettings, loadSettings, saveSettings } from "@/lib/research-settings";
import { useRequireAuth } from "@/lib/use-auth";

const PROVIDER_OPTIONS = ["openai", "deepseek"];
const SEARCH_OPTIONS = [
  { value: "advanced", label: "Advanced (balanced mode)" },
  { value: "duckduckgo", label: "DuckDuckGo (basic mode)" },
];

export default function SettingsPage() {
  const router = useRouter();
  const { session, ready } = useRequireAuth();
  const [settings, setSettings] = useState<ResearchSettings>(() => loadSettings());
  const [saved, setSaved] = useState(false);

  if (!ready || !session) return null;

  const update = (key: keyof ResearchSettings, value: string) => {
    setSaved(false);
    setSettings((prev) => {
      const next = { ...prev, [key]: value };
      saveSettings(next);
      return next;
    });
  };

  const onSave = (e: FormEvent) => {
    e.preventDefault();
    saveSettings(settings);
    setSaved(true);
  };

  return (
    <main className="rm-page">
      <div className="rm-hero-gradient" aria-hidden="true" />
      <section className="rm-intro">
        <WorkspaceNav userEmail={session.user.email} />

        <div className="rm-hero">
          <p className="rm-mono-label">RUNTIME SETTINGS</p>
          <h1>
            <Settings2 className="size-8" style={{ marginRight: 8, verticalAlign: "middle" }} />
            Settings
          </h1>
          <p className="rm-subtitle">These values are stored in your browser and applied to each run.</p>
        </div>

        <form className="rm-panel rm-form" onSubmit={onSave}>
          <label className="rm-field">
            <span>API Key</span>
            <input
              type="password"
              value={settings.apiKey}
              onChange={(e) => update("apiKey", e.target.value)}
              placeholder="Enter your provider API key"
              required
            />
          </label>

          <label className="rm-field">
            <span>LLM Provider</span>
            <select value={settings.llmProvider} onChange={(e) => update("llmProvider", e.target.value)}>
              <option value="">Use backend default</option>
              {PROVIDER_OPTIONS.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </label>

          <label className="rm-field">
            <span>Model Override</span>
            <input
              type="text"
              value={settings.model}
              onChange={(e) => update("model", e.target.value)}
              placeholder="Example: gpt-5-mini or deepseek-chat"
            />
          </label>

          <label className="rm-field">
            <span>Base URL Override</span>
            <input
              type="text"
              value={settings.baseUrl}
              onChange={(e) => update("baseUrl", e.target.value)}
              placeholder="Example: https://api.openai.com/v1"
            />
          </label>

          <label className="rm-field">
            <span>Search Engine</span>
            <select value={settings.searchApi} onChange={(e) => update("searchApi", e.target.value)}>
              <option value="">Use backend default</option>
              {SEARCH_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>

          <div className="rm-field">
            <span>Advanced Settings</span>
            <div className="rm-advanced-grid">
              <label className="rm-advanced-item">
                <span>Planning Tasks</span>
                <small>How many tasks planner can create (1-10).</small>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={settings.maxPlanningTasks}
                  onChange={(e) => update("maxPlanningTasks", e.target.value)}
                  placeholder="3"
                />
              </label>
              <label className="rm-advanced-item">
                <span>Search Results</span>
                <small>Max sources fetched per task (1-20).</small>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={settings.maxSearchResults}
                  onChange={(e) => update("maxSearchResults", e.target.value)}
                  placeholder="5"
                />
              </label>
              <label className="rm-advanced-item">
                <span>Retry Attempts</span>
                <small>Retries for failed LLM calls (0-5).</small>
                <input
                  type="number"
                  min={0}
                  max={5}
                  value={settings.maxTaskRetries}
                  onChange={(e) => update("maxTaskRetries", e.target.value)}
                  placeholder="2"
                />
              </label>
              <label className="rm-advanced-item">
                <span>Timeout Seconds</span>
                <small>Per-request LLM timeout (5-300 sec).</small>
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={settings.llmTimeoutSeconds}
                  onChange={(e) => update("llmTimeoutSeconds", e.target.value)}
                  placeholder="60"
                />
              </label>
            </div>
          </div>

          <div className="rm-actions">
            <Button className="rm-btn rm-btn-dark" type="submit">
              <Save className="size-4" />
              Save Settings
            </Button>
            <Button className="rm-btn rm-btn-ghost" variant="ghost" type="button" onClick={() => router.push("/app/research")}>
              <Play className="size-4" />
              Go to Research
            </Button>
          </div>

          {saved ? <p className="rm-muted">Settings saved locally.</p> : null}
        </form>
      </section>
    </main>
  );
}
