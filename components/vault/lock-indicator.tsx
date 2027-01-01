"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { Lock, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useVault } from "@/components/vault/vault-provider";
import { formatDuration } from "@/lib/utils";

export function LockIndicator() {
  const vault = useVault();
  const pathname = usePathname();
  const router = useRouter();
  const [remaining, setRemaining] = React.useState<number | null>(null);
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  React.useEffect(() => {
    if (vault.status !== "unlocked") {
      setRemaining(null);
      return;
    }
    const update = () => {
      const elapsed = (Date.now() - vault.activityRef.current) / 1000;
      const total = vault.autoLockMinutes * 60;
      setRemaining(Math.max(0, Math.round(total - elapsed)));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [vault.status, vault.autoLockMinutes, vault.activityRef]);

  if (!mounted) {
    return <div className="h-8 w-24 rounded-full bg-secondary/60" aria-hidden="true" />;
  }

  if (vault.status === "unlocked") {
    return (
      <div className="flex h-10 items-center gap-1 rounded-full border border-border/80 bg-card/70 py-1 pl-2 pr-0.5 shadow-sm sm:h-auto sm:gap-1.5 sm:pl-3 sm:pr-1">
        <span className="relative flex size-2">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-[var(--success)] opacity-40" />
          <span className="relative inline-flex size-2 rounded-full bg-[var(--success)]" />
        </span>
        <span className="hidden text-xs font-semibold text-foreground sm:inline">Открыто</span>
        {remaining !== null ? (
          <span className="hidden font-mono text-[11px] tabular-nums text-muted-foreground md:inline" title="До автоблокировки">
            {formatDuration(remaining)}
          </span>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          className="ml-0.5 size-8 rounded-full px-0 text-[11px] sm:ml-1 sm:h-6 sm:w-auto sm:px-2"
          onClick={() => void vault.lock("manual")}
          aria-label="Заблокировать хранилище"
        >
          <Lock className="!size-3.5" /> <span className="hidden sm:inline">Закрыть</span>
        </Button>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        if (pathname.startsWith("/admin")) router.push("/dashboard");
      }}
      className="flex size-10 items-center justify-center gap-2 rounded-full border border-warning/30 bg-[color-mix(in_srgb,var(--warning)_10%,transparent)] text-xs font-semibold text-[color-mix(in_srgb,var(--warning)_80%,var(--foreground))] sm:h-auto sm:w-auto sm:justify-start sm:px-3 sm:py-1.5"
      title={pathname.startsWith("/admin") ? "Перейдите в хранилище, чтобы разблокировать" : "Хранилище заблокировано"}
    >
      {vault.status === "loading" ? <ShieldCheck className="size-3.5" /> : <Lock className="size-3.5" />}
      <span className="hidden sm:inline">{vault.status === "loading" || vault.status === "unlocking" ? "Загрузка…" : "Заблокировано"}</span>
    </button>
  );
}
