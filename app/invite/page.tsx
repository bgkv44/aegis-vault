import Link from "next/link";
import { KeyRound } from "lucide-react";
import { LogoMark } from "@/components/layout/logo";

export const metadata = { title: "Активация аккаунта" };

export default function InviteLandingPage() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-5 py-10">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-7 shadow-[var(--shadow-soft)] sm:p-8">
        <div className="mb-5 flex size-12 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15">
          <KeyRound className="size-6" />
        </div>
        <h1 className="text-2xl font-extrabold tracking-tight">Ссылка-приглашение</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          Активация аккаунта и сброс пароля входа выполняются только по одноразовой ссылке, которую создаёт администратор. Откройте полную ссылку вида{" "}
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">/invite/…</code>.
        </p>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          Публичная регистрация отключена. Если у вас нет ссылки, обратитесь к администратору сервера.
        </p>
        <Link
          href="/login"
          className="mt-6 inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
        >
          <LogoMark className="size-4 text-primary-foreground" /> Перейти ко входу
        </Link>
      </div>
    </div>
  );
}
