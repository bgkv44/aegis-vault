"use client";

import { copyText } from "@/lib/utils";

type Timer = ReturnType<typeof setTimeout>;
const timers = new Map<string, Timer>();

/**
 * Copies a secret and tries to clear the clipboard later. Browsers may deny
 * reading the clipboard; in that case we do NOT blindly overwrite it, because
 * the user may have copied something else in the meantime.
 */
export async function copySecret(
  value: string,
  options?: { clearAfterMs?: number; onCleared?: (cleared: boolean) => void },
): Promise<boolean> {
  const ok = await copyText(value);
  if (!ok) return false;
  const clearAfterMs = options?.clearAfterMs ?? 30_000;
  const existing = timers.get("clipboard");
  if (existing) clearTimeout(existing);
  const timer = setTimeout(async () => {
    timers.delete("clipboard");
    try {
      if (!navigator.clipboard?.readText || !document.hasFocus()) {
        options?.onCleared?.(false);
        return;
      }
      const current = await navigator.clipboard.readText();
      if (current === value) {
        await navigator.clipboard.writeText("");
        options?.onCleared?.(true);
      } else {
        options?.onCleared?.(false);
      }
    } catch {
      options?.onCleared?.(false);
    }
  }, clearAfterMs);
  timers.set("clipboard", timer);
  return true;
}

export function cancelClipboardClear(): void {
  const existing = timers.get("clipboard");
  if (existing) {
    clearTimeout(existing);
    timers.delete("clipboard");
  }
}
