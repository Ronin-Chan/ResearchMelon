import { API_BASE_URL, authHeaders } from "@/lib/auth";

export async function extractError(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  if (!text) return `Request failed: ${res.status}`;
  try {
    const parsed = JSON.parse(text) as { detail?: string };
    if (parsed.detail) return parsed.detail;
  } catch {
    // ignore
  }
  return text;
}

export async function fetchJson<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...authHeaders(),
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(await extractError(res));
  return (await res.json()) as T;
}
