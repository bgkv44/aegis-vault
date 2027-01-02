"use client";

import * as React from "react";
import { Terminal } from "lucide-react";

export function UpdateConsole({ logs, pending, target }: { logs: string[]; pending: boolean; target: string }) {
  const scrollRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs.length, pending]);

  return (
    <div className="overflow-hidden rounded-xl border border-white/10 bg-[#0b1220] text-slate-100 shadow-inner">
      <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-white/[0.04] px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2 font-mono text-[11px] text-slate-300">
          <Terminal className="size-3.5 shrink-0" />
          <span className="shrink-0">Журнал обновления</span>
          <span className="truncate text-slate-500">{target}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5" aria-hidden="true">
          <span className="size-2.5 rounded-full bg-[#ff5f57]" />
          <span className="size-2.5 rounded-full bg-[#febc2e]" />
          <span className="size-2.5 rounded-full bg-[#28c840]" />
        </div>
      </div>
      <div
        ref={scrollRef}
        className="max-h-72 space-y-0.5 overflow-y-auto px-3.5 py-3 font-mono text-xs leading-relaxed"
        role="log"
        aria-live="polite"
        aria-label="Журнал обновления"
      >
        {logs.length === 0 ? (
          <p className="text-slate-400">{pending ? "Ожидание первых сообщений от сервера…" : "Журнал пуст."}</p>
        ) : (
          logs.map((line, index) => (
            <p key={`${index}-${line.slice(0, 24)}`} className="whitespace-pre-wrap break-words text-slate-200/90">
              {line}
            </p>
          ))
        )}
        {pending ? <p className="animate-pulse text-emerald-400" aria-hidden="true">▍</p> : null}
      </div>
    </div>
  );
}
