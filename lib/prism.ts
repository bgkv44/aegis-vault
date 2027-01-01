"use client";

import type PrismType from "prismjs";

export const NOTE_LANGUAGES: Array<{ value: string; label: string }> = [
  { value: "plaintext", label: "Без подсветки" },
  { value: "javascript", label: "JavaScript" },
  { value: "typescript", label: "TypeScript" },
  { value: "json", label: "JSON" },
  { value: "bash", label: "Bash / Shell" },
  { value: "python", label: "Python" },
  { value: "sql", label: "SQL" },
  { value: "yaml", label: "YAML" },
  { value: "nginx", label: "Nginx" },
  { value: "docker", label: "Dockerfile" },
  { value: "go", label: "Go" },
  { value: "rust", label: "Rust" },
  { value: "java", label: "Java" },
  { value: "css", label: "CSS" },
  { value: "markup", label: "HTML / XML" },
  { value: "http", label: "HTTP" },
  { value: "ini", label: "INI / TOML" },
];

const PRISM_GRAMMAR: Record<string, string> = {
  plaintext: "",
  javascript: "javascript",
  typescript: "typescript",
  json: "json",
  bash: "bash",
  python: "python",
  sql: "sql",
  yaml: "yaml",
  nginx: "nginx",
  docker: "dockerfile",
  go: "go",
  rust: "rust",
  java: "java",
  css: "css",
  markup: "markup",
  http: "http",
  ini: "ini",
};

let prismPromise: Promise<typeof PrismType | null> | null = null;

async function loadPrism(): Promise<typeof PrismType | null> {
  if (prismPromise) return prismPromise;
  prismPromise = (async () => {
    try {
      const mod = await import("prismjs");
      const Prism = mod.default;
      const components = [
        "markup",
        "css",
        "clike",
        "javascript",
        "typescript",
        "jsx",
        "tsx",
        "json",
        "bash",
        "python",
        "sql",
        "yaml",
        "nginx",
        "docker",
        "go",
        "rust",
        "java",
        "ini",
        "http",
      ];
      for (const name of components) {
        try {
          await import(/* webpackChunkName: "prism-lang" */ `prismjs/components/prism-${name}.js`);
        } catch {
          // A missing grammar should not break the editor.
        }
      }
      return Prism;
    } catch {
      return null;
    }
  })();
  return prismPromise;
}

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * Highlights a code snippet entirely in the browser. Returns HTML escaped by
 * Prism; on any failure returns escaped plain text so no markup is injected.
 */
export async function highlightCode(code: string, language: string): Promise<string> {
  const grammarName = PRISM_GRAMMAR[language] ?? "";
  if (!grammarName) return escapeHtml(code);
  const Prism = await loadPrism();
  if (!Prism) return escapeHtml(code);
  const grammar = Prism.languages[grammarName];
  if (!grammar) return escapeHtml(code);
  try {
    return Prism.highlight(code, grammar, grammarName);
  } catch {
    return escapeHtml(code);
  }
}
