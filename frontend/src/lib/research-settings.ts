export const SETTINGS_STORAGE_KEY = "researchmelon.settings.v2";

export type ResearchSettings = {
  apiKey: string;
  llmProvider: string;
  model: string;
  baseUrl: string;
  searchApi: string;
  maxPlanningTasks: string;
  maxSearchResults: string;
  maxTaskRetries: string;
  llmTimeoutSeconds: string;
  sourceCredibilityThreshold: string;
  claimConfidenceThreshold: string;
  filterBySourceCredibility: boolean;
  filterByClaimConfidence: boolean;
};

export type ServerStoredSettings = Omit<ResearchSettings, "apiKey">;

export const DEFAULT_SETTINGS: ResearchSettings = {
  apiKey: "",
  llmProvider: "",
  model: "",
  baseUrl: "",
  searchApi: "",
  maxPlanningTasks: "3",
  maxSearchResults: "5",
  maxTaskRetries: "2",
  llmTimeoutSeconds: "60",
  sourceCredibilityThreshold: "0.55",
  claimConfidenceThreshold: "0.55",
  filterBySourceCredibility: false,
  filterByClaimConfidence: false,
};

function normalize(
  raw: Partial<ResearchSettings> | null | undefined,
): ResearchSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...(raw ?? {}),
  };
}

export function loadSettings(): ResearchSettings {
  if (typeof window === "undefined") return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<ResearchSettings>;
    return normalize(parsed);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: ResearchSettings): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(
    SETTINGS_STORAGE_KEY,
    JSON.stringify(normalize(settings)),
  );
}

export function toResearchPayload(topic: string, settings: ResearchSettings) {
  const parseOptionalInt = (value: string): number | undefined => {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : undefined;
  };
  const parseOptionalFloat = (value: string): number | undefined => {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : undefined;
  };

  const apiKey = settings.apiKey.trim();

  return {
    topic: topic.trim(),
    api_key: apiKey,
    apiKey,
    llm_provider: settings.llmProvider.trim() || undefined,
    search_api: settings.searchApi.trim() || undefined,
    model: settings.model.trim() || undefined,
    base_url: settings.baseUrl.trim() || undefined,
    max_planning_tasks: parseOptionalInt(settings.maxPlanningTasks),
    max_search_results: parseOptionalInt(settings.maxSearchResults),
    max_task_retries: parseOptionalInt(settings.maxTaskRetries),
    llm_timeout_seconds: parseOptionalInt(settings.llmTimeoutSeconds),
    source_credibility_threshold: parseOptionalFloat(
      settings.sourceCredibilityThreshold,
    ),
    claim_confidence_threshold: parseOptionalFloat(
      settings.claimConfidenceThreshold,
    ),
    filter_by_source_credibility: settings.filterBySourceCredibility,
    filter_by_claim_confidence: settings.filterByClaimConfidence,
  };
}

export function toServerSettings(
  settings: ResearchSettings,
): ServerStoredSettings {
  return {
    llmProvider: settings.llmProvider,
    model: settings.model,
    baseUrl: settings.baseUrl,
    searchApi: settings.searchApi,
    maxPlanningTasks: settings.maxPlanningTasks,
    maxSearchResults: settings.maxSearchResults,
    maxTaskRetries: settings.maxTaskRetries,
    llmTimeoutSeconds: settings.llmTimeoutSeconds,
    sourceCredibilityThreshold: settings.sourceCredibilityThreshold,
    claimConfidenceThreshold: settings.claimConfidenceThreshold,
    filterBySourceCredibility: settings.filterBySourceCredibility,
    filterByClaimConfidence: settings.filterByClaimConfidence,
  };
}

export function applyServerSettings(
  local: ResearchSettings,
  server: Partial<ServerStoredSettings> | null | undefined,
): ResearchSettings {
  if (!server) return local;
  return normalize({
    ...local,
    ...server,
    apiKey: local.apiKey,
  });
}
