"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertCircle, Loader2, LogOut, MonitorSmartphone, RefreshCw, ShieldCheck, Smartphone } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/dialog";
import { apiFetch, errorMessage } from "@/lib/client-api";
import { formatDateTime, formatRelative } from "@/lib/utils";

type AccountSession = {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  current: boolean;
};

function describeDevice(userAgent: string | null): { title: string; icon: "desktop" | "mobile" } {
  if (!userAgent) return { title: "Неизвестное устройство", icon: "desktop" };
  const ua = userAgent;
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  let os = "Неизвестная ОС";
  if (/Windows/i.test(ua)) os = "Windows";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";
  let browser = "Браузер";
  if (/Edg\//i.test(ua)) browser = "Microsoft Edge";
  else if (/OPR\//i.test(ua)) browser = "Opera";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Chrome\//i.test(ua)) browser = "Chrome";
  else if (/Safari\//i.test(ua)) browser = "Safari";
  return { title: `${browser} · ${os}`, icon: isMobile ? "mobile" : "desktop" };
}

export default function SessionsPage() {
  const router = useRouter();
  const [sessions, setSessions] = React.useState<AccountSession[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [revokeAllOpen, setRevokeAllOpen] = React.useState(false);
  const [revokeAllBusy, setRevokeAllBusy] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const result = await apiFetch<{ sessions: AccountSession[] }>("/api/account/sessions");
      setSessions(result.sessions);
      setError(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const revokeOne = async (session: AccountSession) => {
    if (busyId) return;
    setBusyId(session.id);
    try {
      await apiFetch(`/api/account/sessions/${encodeURIComponent(session.id)}`, { method: "DELETE" });
      toast.success("Сеанс завершён", { description: "Устройство больше не имеет доступа к аккаунту." });
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const revokeOthers = async () => {
    if (revokeAllBusy) return;
    setRevokeAllBusy(true);
    try {
      const result = await apiFetch<{ ok: true; revoked: number }>("/api/account/sessions", { method: "DELETE" });
      toast.success(`Завершено сеансов: ${result.revoked}`, { description: "Текущий сеанс сохранён." });
      setRevokeAllOpen(false);
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setRevokeAllBusy(false);
    }
  };

  const logoutEverywhere = async () => {
    // Deleting other sessions then signing out ends every session including this one.
    try {
      await apiFetch("/api/account/sessions", { method: "DELETE" });
    } catch {
      // continue with local sign-out
    }
    try {
      const { authClient } = await import("@/lib/auth-client");
      await authClient.signOut();
    } catch {
      // ignore
    }
    router.replace("/login?expired=1");
    router.refresh();
  };

  const otherCount = sessions.filter((session) => !session.current).length;

  return (
    <div className="space-y-6 animate-rise">
      <PageHeader
        eyebrow="Аккаунт"
        title="Активные сеансы"
        description="Сеансы входа в аккаунт. Блокировка хранилища действует отдельно: даже при активном сеансе для доступа к секретам нужен мастер-пароль."
        actions={
          <>
            <Button variant="outline" onClick={() => void load()} disabled={loading}>
              <RefreshCw /> Обновить
            </Button>
            <Button variant="outline" onClick={() => setRevokeAllOpen(true)} disabled={otherCount === 0}>
              <LogOut /> Завершить другие
            </Button>
          </>
        }
      />

      <div className="flex items-start gap-3 rounded-2xl border border-border/80 bg-card p-4 text-sm shadow-[var(--shadow-soft)]">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-primary" />
        <p className="text-xs leading-relaxed text-muted-foreground">
          Сессия хранится в защищённой HttpOnly-cookie и автоматически истекает. Если вы видите незнакомый сеанс, завершите его и смените пароль входа и
          мастер-пароль.
        </p>
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> Загружаем сеансы…
        </div>
      ) : error ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-10 text-center">
            <AlertCircle className="size-6 text-destructive" />
            <p className="text-sm font-semibold">{error}</p>
            <Button variant="outline" size="sm" onClick={() => void load()}>
              Повторить
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <ul className="divide-y divide-border/70">
            {sessions.map((session) => {
              const device = describeDevice(session.userAgent);
              return (
                <li key={session.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                  <div className="flex min-w-0 items-start gap-3">
                    <span
                      className={
                        session.current
                          ? "flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground"
                          : "flex size-10 shrink-0 items-center justify-center rounded-xl bg-secondary text-primary"
                      }
                    >
                      {device.icon === "mobile" ? <Smartphone className="size-5" /> : <MonitorSmartphone className="size-5" />}
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-bold">{device.title}</p>
                        {session.current ? <Badge variant="success">Текущий сеанс</Badge> : null}
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        IP: <span className="font-mono">{session.ipAddress || "не определён"}</span>
                        <span className="mx-1.5 opacity-40">·</span>
                        Вход {formatRelative(session.createdAt)} <span className="hidden md:inline">({formatDateTime(session.createdAt)})</span>
                      </p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Действует до {formatDateTime(session.expiresAt)}
                        {session.userAgent ? <span className="ml-2 hidden truncate opacity-70 xl:inline">· {session.userAgent}</span> : null}
                      </p>
                    </div>
                  </div>
                  <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
                    {session.current ? (
                      <Button variant="outline" size="sm" className="flex-1 sm:flex-none" onClick={() => void logoutEverywhere()}>
                        <LogOut /> Выйти из аккаунта
                      </Button>
                    ) : (
                      <Button variant="outline" size="sm" className="flex-1 sm:flex-none" onClick={() => void revokeOne(session)} disabled={busyId === session.id}>
                        {busyId === session.id ? <Loader2 className="animate-spin" /> : <LogOut />}
                        Завершить сеанс
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <AlertDialog open={revokeAllOpen} onOpenChange={setRevokeAllOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Завершить все другие сеансы?</AlertDialogTitle>
            <AlertDialogDescription>
              Все устройства, кроме текущего, потеряют доступ к аккаунту. Потребуется снова войти с паролем входа. Текущий сеанс и открытое хранилище
              останутся активными.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revokeAllBusy}>Отмена</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                void revokeOthers();
              }}
              disabled={revokeAllBusy}
            >
              {revokeAllBusy ? <Loader2 className="animate-spin" /> : <LogOut />}
              {revokeAllBusy ? "Завершаем…" : "Завершить другие сеансы"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
