"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Play, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { toast } from "react-toastify";

import { WorkspaceNav } from "@/components/workspace-nav";
import { Button } from "@/components/ui/button";
import { fetchJson } from "@/lib/api";
import {
  applyServerSettings,
  ResearchSettings,
  loadSettings,
  saveSettings,
  toServerSettings,
} from "@/lib/research-settings";
import { useRequireAuth } from "@/lib/use-auth";

type SelectOption = { value: string; label: string };

const PROVIDER_OPTIONS: SelectOption[] = [
  { value: "openai", label: "openai" },
  { value: "deepseek", label: "deepseek" },
];
const SEARCH_OPTIONS = [
//   { value: "advanced", label: "Advanced (balanced mode)" },
  { value: "duckduckgo", label: "DuckDuckGo (basic mode)" },
];

function StyledSelect({
  value,
  onChange,
  options,
  placeholder,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  placeholder: string;
  ariaLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const selected = useMemo(
    () => options.find((option) => option.value === value) ?? null,
    [options, value],
  );

  useEffect(() => {
    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current) return;
      if (!rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  return (
    <div className={`rm-dropdown ${open ? "open" : ""}`} ref={rootRef}>
      <button
        type="button"
        className="rm-dropdown-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span>{selected?.label ?? placeholder}</span>
        <ChevronDown className="size-4 rm-dropdown-icon" />
      </button>
      {open ? (
        <div className="rm-dropdown-menu" role="listbox" aria-label={ariaLabel}>
          <button
            type="button"
            className={`rm-dropdown-option ${value === "" ? "selected" : ""}`}
            onClick={() => {
              onChange("");
              setOpen(false);
            }}
          >
            <span>{placeholder}</span>
            {value === "" ? <Check className="size-4" /> : null}
          </button>
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`rm-dropdown-option ${
                value === option.value ? "selected" : ""
              }`}
              role="option"
              aria-selected={value === option.value}
              onClick={() => {
                onChange(option.value);
                setOpen(false);
              }}
            >
              <span>{option.label}</span>
              {value === option.value ? <Check className="size-4" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function SettingsPage() {
  const router = useRouter();
  const { session, ready } = useRequireAuth();
  const [settings, setSettings] = useState<ResearchSettings>(() =>
    loadSettings(),
  );
  const [hasServerApiKey, setHasServerApiKey] = useState(false);
  const [savingServer, setSavingServer] = useState(false);
  const [savingApiKeyCopy, setSavingApiKeyCopy] = useState(false);
  const [removingApiKeyCopy, setRemovingApiKeyCopy] = useState(false);

  useEffect(() => {
    if (!ready || !session) return;
    let active = true;
    (async () => {
      try {
        const result = await fetchJson<{
          settings: Partial<Omit<ResearchSettings, "apiKey">>;
          has_server_api_key: boolean;
        }>("/auth/settings");
        if (!active) return;
        setHasServerApiKey(Boolean(result.has_server_api_key));
        setSettings((prev) => {
          const merged = applyServerSettings(prev, result.settings);
          saveSettings(merged);
          return merged;
        });
      } catch {
        // keep local-only behavior on transient errors
      }
    })();
    return () => {
      active = false;
    };
  }, [ready, session]);

  if (!ready || !session) return null;

  const update = (key: keyof ResearchSettings, value: string) => {
    setSettings((prev) => {
      const next = { ...prev, [key]: value };
      saveSettings(next);
      return next;
    });
  };
  const updateBool = (key: keyof ResearchSettings, value: boolean) => {
    setSettings((prev) => {
      const next = { ...prev, [key]: value };
      saveSettings(next);
      return next;
    });
  };

  const onSave = (e: FormEvent) => {
    e.preventDefault();
    (async () => {
      setSavingServer(true);
      try {
        saveSettings(settings);
        await fetchJson<{
          settings: Partial<Omit<ResearchSettings, "apiKey">>;
          has_server_api_key: boolean;
        }>("/auth/settings", {
          method: "PUT",
          body: JSON.stringify({ settings: toServerSettings(settings) }),
        });
        toast.success("Settings saved locally and synced to server.");
      } catch (err: unknown) {
        toast.error(
          err instanceof Error
            ? err.message
            : "Failed to sync settings to server.",
        );
      } finally {
        setSavingServer(false);
      }
    })();
  };

  const saveEncryptedServerCopy = async () => {
    const apiKey = settings.apiKey.trim();
    if (!apiKey) {
      toast.error("Enter API key first, then save encrypted server copy.");
      return;
    }
    setSavingApiKeyCopy(true);
    try {
      const result = await fetchJson<{ has_server_api_key: boolean }>(
        "/auth/settings/api-key",
        {
          method: "PUT",
          body: JSON.stringify({ api_key: apiKey }),
        },
      );
      setHasServerApiKey(Boolean(result.has_server_api_key));
      toast.success("Encrypted server copy saved.");
    } catch (err: unknown) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to save encrypted server copy.",
      );
    } finally {
      setSavingApiKeyCopy(false);
    }
  };

  const removeServerCopy = async () => {
    setRemovingApiKeyCopy(true);
    try {
      const result = await fetchJson<{ has_server_api_key: boolean }>(
        "/auth/settings/api-key",
        {
          method: "DELETE",
        },
      );
      setHasServerApiKey(Boolean(result.has_server_api_key));
      toast.success("Server API key copy removed.");
    } catch (err: unknown) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Failed to remove server copy.",
      );
    } finally {
      setRemovingApiKeyCopy(false);
    }
  };

  return (
    <main className="rm-page">
      <div className="rm-hero-gradient" aria-hidden="true" />
      <section className="rm-intro">
        <WorkspaceNav userEmail={session.user.email} />

        <div className="rm-hero">
          <p className="rm-mono-label">RUNTIME SETTINGS</p>
          <h1>Settings</h1>
          <p className="rm-subtitle">
            These values are stored in your browser and applied to each run.
          </p>
        </div>

        <form className="rm-panel rm-form" onSubmit={onSave}>
          <label className="rm-field">
            <span>API Key</span>
            <input
              type="password"
              value={settings.apiKey}
              onChange={(e) => update("apiKey", e.target.value)}
              placeholder="Enter your provider API key"
            />
          </label>

          <div className="rm-panel-lite flex flex-col gap-1">
            <div className="flex flex-col">
              <p className="rm-meta-label">Storage Mode</p>
              <p className="rm-muted">
                API key stays local by default. You can optionally save an encrypted
                server copy for cross-device convenience.
              </p>
            </div>
            <div className="rm-actions">
              <Button
                className="rm-btn rm-btn-dark"
                type="button"
                onClick={() => void saveEncryptedServerCopy()}
                disabled={savingApiKeyCopy || removingApiKeyCopy}
              >
                {savingApiKeyCopy ? "Saving..." : "Save encrypted server copy"}
              </Button>
              <Button
                className="rm-btn rm-btn-ghost"
                variant="ghost"
                type="button"
                onClick={() => void removeServerCopy()}
                disabled={!hasServerApiKey || savingApiKeyCopy || removingApiKeyCopy}
              >
                {removingApiKeyCopy ? "Removing..." : "Remove server copy"}
              </Button>
            </div>
            <p className="rm-muted">
              Server copy status: {hasServerApiKey ? "Saved" : "Not saved"}
            </p>
          </div>

          <label className="rm-field">
            <span>LLM Provider</span>
            <StyledSelect
              value={settings.llmProvider}
              onChange={(next) => update("llmProvider", next)}
              options={PROVIDER_OPTIONS}
              placeholder="Use backend default"
              ariaLabel="LLM Provider"
            />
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
            <StyledSelect
              value={settings.searchApi}
              onChange={(next) => update("searchApi", next)}
              options={SEARCH_OPTIONS}
              placeholder="Use backend default"
              ariaLabel="Search Engine"
            />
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
              <label className="rm-advanced-item">
                <span>Source credibility</span>
                <small>
                  How reliable the source is. Keep sources that pass this
                  threshold (0.0-1.0) and citation validation when source
                  filtering is enabled.
                </small>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={settings.sourceCredibilityThreshold}
                  onChange={(e) =>
                    update("sourceCredibilityThreshold", e.target.value)
                  }
                  placeholder="0.55"
                  disabled={!settings.filterBySourceCredibility}
                  title={
                    settings.filterBySourceCredibility
                      ? "Source credibility filter is active."
                      : "Enable source credibility filter to activate this threshold."
                  }
                  className={!settings.filterBySourceCredibility ? "opacity-60 cursor-not-allowed" : ""}
                />
              </label>
              <div className="rm-advanced-item">
                <span>Filter by source credibility</span>
                <small>
                  Keep only sources that pass source credibility threshold and
                  citation validation.
                </small>
                <label className="rm-switch-control">
                  <input
                    className="rm-switch-input"
                    type="checkbox"
                    checked={settings.filterBySourceCredibility}
                    onChange={(e) =>
                      updateBool("filterBySourceCredibility", e.target.checked)
                    }
                  />
                  <span className="rm-switch-track">
                    <span className="rm-switch-thumb" />
                  </span>
                  <span className="rm-switch-label">
                    {settings.filterBySourceCredibility ? "Enabled" : "Disabled"}
                  </span>
                </label>
              </div>
              <label className="rm-advanced-item">
                <span>Claim confidence</span>
                <small>
                  How strongly the claim is supported. Keep claims with
                  confidence greater than or equal to this value (0.0-1.0) when
                  claim filtering is enabled.
                </small>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={settings.claimConfidenceThreshold}
                  onChange={(e) =>
                    update("claimConfidenceThreshold", e.target.value)
                  }
                  placeholder="0.55"
                  disabled={!settings.filterByClaimConfidence}
                  title={
                    settings.filterByClaimConfidence
                      ? "Claim confidence filter is active."
                      : "Enable claim confidence filter to activate this threshold."
                  }
                  className={!settings.filterByClaimConfidence ? "opacity-60 cursor-not-allowed" : ""}
                />
              </label>
              <div className="rm-advanced-item">
                <span>Filter by claim confidence</span>
                <small>
                  Keep only claim evidence with confidence at or above the
                  configured threshold.
                </small>
                <label className="rm-switch-control">
                  <input
                    className="rm-switch-input"
                    type="checkbox"
                    checked={settings.filterByClaimConfidence}
                    onChange={(e) =>
                      updateBool("filterByClaimConfidence", e.target.checked)
                    }
                  />
                  <span className="rm-switch-track">
                    <span className="rm-switch-thumb" />
                  </span>
                  <span className="rm-switch-label">
                    {settings.filterByClaimConfidence ? "Enabled" : "Disabled"}
                  </span>
                </label>
              </div>
            </div>
          </div>

          <div className="rm-actions">
            <Button className="rm-btn rm-btn-dark" type="submit">
              <Save className="size-4" />
              {savingServer ? "Saving..." : "Save Settings"}
            </Button>
            <Button
              className="rm-btn rm-btn-ghost"
              variant="ghost"
              type="button"
              onClick={() => router.push("/research")}
            >
              <Play className="size-4" />
              Go to Research
            </Button>
          </div>
        </form>
      </section>
    </main>
  );
}
