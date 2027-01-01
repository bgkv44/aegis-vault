import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" className={cn("size-9", className)} aria-hidden="true">
      <rect width="40" height="40" rx="12" fill="currentColor" />
      <path d="M20 8.5 30 12v8.2c0 5.4-3.9 9.5-10 11.3-6.1-1.8-10-5.9-10-11.3V12l10-3.5Z" stroke="var(--sidebar)" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="20" cy="19" r="3" fill="var(--sidebar)" />
      <path d="M20 21.5v5.5" stroke="var(--sidebar)" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ compact = false, className }: { compact?: boolean; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <LogoMark className="size-8 text-sidebar-primary" />
      {!compact ? (
        <div className="leading-none">
          <span className="block text-[15px] font-extrabold tracking-tight">Aegis Vault</span>
          <span className="mt-0.5 block text-[10px] font-semibold uppercase tracking-[0.18em] text-current opacity-55">Private storage</span>
        </div>
      ) : null}
    </div>
  );
}
