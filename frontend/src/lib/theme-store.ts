import { create } from "zustand";

export type Theme = "light" | "dark";
export const THEME_STORAGE_KEY = "rm-theme";

export const isTheme = (value: unknown): value is Theme =>
  value === "light" || value === "dark";

export const getPreferredTheme = (): Theme => {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
};

export const applyTheme = (theme: Theme) => {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = theme;
};

interface ThemeState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  initializeTheme: () => void;
}

export const useThemeStore = create<ThemeState>((set) => ({
  theme: "light",
  setTheme: (theme) => {
    if (typeof window !== "undefined") {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
      applyTheme(theme);
    }
    set({ theme });
  },
  toggleTheme: () =>
    set((state) => {
      const nextTheme = state.theme === "dark" ? "light" : "dark";
      if (typeof window !== "undefined") {
        localStorage.setItem(THEME_STORAGE_KEY, nextTheme);
        applyTheme(nextTheme);
      }
      return { theme: nextTheme };
    }),
  initializeTheme: () => {
    if (typeof window === "undefined") return;
    const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
    const theme = isTheme(savedTheme) ? savedTheme : getPreferredTheme();
    applyTheme(theme);
    set({ theme });
  },
}));
