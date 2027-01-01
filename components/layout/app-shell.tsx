"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  Activity,
  BookOpenText,
  DatabaseBackup,
  Download,
  FileText,
  FolderClosed,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  Lock,
  LogOut,
  Menu,
  MonitorSmartphone,
  NotebookTabs,
  Search,
  Settings2,
  ShieldCheck,
  Star,
  Trash2,
  Users,
  Wand2,
  X,
} from "lucide-react";
import { apiFetch } from "@/lib/client-api";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Logo, LogoMark } from "@/components/layout/logo";
import { ThemeToggle } from "@/components/layout/theme-toggle";
import { LockIndicator } from "@/components/vault/lock-indicator";
import { SearchDialog } from "@/components/vault/search-dialog";
import { ItemDialog } from "@/components/vault/item-dialog";
import { VaultGate } from "@/components/vault/vault-gate";
import { RecoveryRequestBanner } from "@/components/vault/recovery-flow";
import { useVault } from "@/components/vault/vault-provider";
import type { SessionUser } from "@/lib/types";

type NavItem = {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  dot?: boolean;
  exact?: boolean;
};

type NavGroups = {
  main: NavItem[];
  account: NavItem[];
  admin: NavItem[];
};

function buildNav(user: SessionUser, trashCount: number, updateAvailable = false): NavGroups {
  const main: NavItem[] = [
    { href: "/dashboard", label: "Обзор", icon: LayoutDashboard },
    { href: "/vault", label: "Хранилище", icon: KeyRound },
    { href: "/categories", label: "Категории", icon: FolderClosed },
    { href: "/notes", label: "Заметки", icon: FileText },
    { href: "/notebooks", label: "Блокноты", icon: NotebookTabs },
    { href: "/generator", label: "Генератор паролей", icon: Wand2 },
    { href: "/favorites", label: "Избранное", icon: Star },
    { href: "/trash", label: "Корзина", icon: Trash2, badge: trashCount },
  ];
  const account: NavItem[] = [
    { href: "/security", label: "Безопасность", icon: ShieldCheck },
    { href: "/sessions", label: "Сеансы", icon: MonitorSmartphone },
    { href: "/backup", label: "Резервные копии", icon: DatabaseBackup },
  ];
  const admin: NavItem[] = [
    { href: "/admin", label: "Обзор системы", icon: Activity, exact: true },
    { href: "/admin/users", label: "Пользователи", icon: Users },
    { href: "/admin/sessions", label: "Активные сеансы", icon: MonitorSmartphone },
    { href: "/admin/audit", label: "Журнал событий", icon: ListChecks },
    { href: "/admin/settings", label: "Политики", icon: Settings2 },
    { href: "/admin/backup", label: "Резервные копии", icon: DatabaseBackup },
    { href: "/admin/updates", label: "Обновления", icon: Download, dot: updateAvailable },
    { href: "/admin/system", label: "Состояние системы", icon: BookOpenText },
  ];
  return { main, account, admin: user.role === "admin" ? admin : [] };
}

function isActivePath(item: NavItem, pathname: string): boolean {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

function NavLink({ item, onNavigate }: { item: NavItem; onNavigate: () => void }) {
  const pathname = usePathname();
  const active = isActivePath(item, pathname);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      className={cn(
        "group relative flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold transition-colors sm:py-2.5",
        active
          ? "bg-sidebar-accent text-sidebar-foreground"
          : "text-sidebar-foreground/65 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
      )}
    >
      {active ? <span className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-sidebar-primary" /> : null}
      <Icon className={cn("size-[18px] shrink-0", active ? "text-sidebar-primary" : "opacity-80")} />
      <span className="flex-1 truncate">{item.label}</span>
      {typeof item.badge === "number" && item.badge > 0 ? (
        <span className="rounded-full bg-sidebar-primary/15 px-2 py-0.5 text-[10px] font-bold text-sidebar-primary">{item.badge}</span>
      ) : item.dot ? (
        <span className="size-2 rounded-full bg-sidebar-primary" aria-label="Доступно обновление" />
      ) : null}
    </Link>
  );
}

function RailLink({ item }: { item: NavItem }) {
  const pathname = usePathname();
  const active = isActivePath(item, pathname);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      title={item.label}
      aria-label={item.label}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex size-11 shrink-0 items-center justify-center rounded-xl transition-colors",
        active
          ? "bg-sidebar-accent text-sidebar-primary"
          : "text-sidebar-foreground/60 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
      )}
    >
      {active ? <span className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-sidebar-primary" /> : null}
      <Icon className="size-5 shrink-0" />
      {typeof item.badge === "number" && item.badge > 0 ? (
        <span className="absolute right-2 top-2 size-1.5 rounded-full bg-sidebar-primary" />
      ) : item.dot ? (
        <span className="absolute right-2 top-2 size-1.5 rounded-full bg-sidebar-primary" />
      ) : null}
    </Link>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <div className="px-3 pb-1.5 pt-5 text-[10px] font-bold uppercase tracking-[0.18em] text-sidebar-muted/80 first:pt-0">{children}</div>;
}

function SidebarContent({ user, onNavigate, updateAvailable }: { user: SessionUser; onNavigate: () => void; updateAvailable: boolean }) {
  const vault = useVault();
  const trashCount =
    vault.items.filter((item) => item.dto.deletedAt).length + vault.notes.filter((note) => note.dto.deletedAt).length;
  const { main, account, admin } = buildNav(user, trashCount, updateAvailable);

  return (
    <div className="flex h-full flex-col text-sidebar-foreground">
      <div className="flex items-center justify-between px-5 pb-4 pt-6">
        <Link href="/dashboard" onClick={onNavigate} className="text-sidebar-foreground">
          <Logo />
        </Link>
      </div>

      <div className="mx-4 mb-2 flex items-center gap-3 rounded-2xl border border-sidebar-border bg-sidebar-accent/50 p-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-sidebar-primary/15 text-sm font-extrabold text-sidebar-primary">
          {user.username.slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-bold">{user.username}</p>
          <p className="text-[11px] text-sidebar-muted">{user.role === "admin" ? "Администратор" : "Личное хранилище"}</p>
        </div>
        <span
          className={cn(
            "size-2 shrink-0 rounded-full",
            vault.status === "unlocked" ? "bg-sidebar-primary" : "bg-warning",
          )}
          title={vault.status === "unlocked" ? "Хранилище открыто" : "Хранилище заблокировано"}
        />
      </div>

      <nav className="scrollbar-none flex-1 overflow-y-auto px-3 py-2" aria-label="Основная навигация">
        <SectionLabel>Хранилище</SectionLabel>
        <div className="space-y-0.5">
          {main.map((item) => (
            <NavLink key={item.href} item={item} onNavigate={onNavigate} />
          ))}
        </div>
        <SectionLabel>Аккаунт</SectionLabel>
        <div className="space-y-0.5">
          {account.map((item) => (
            <NavLink key={item.href} item={item} onNavigate={onNavigate} />
          ))}
        </div>
        {admin.length > 0 ? (
          <>
            <SectionLabel>Администрирование</SectionLabel>
            <div className="space-y-0.5">
              {admin.map((item) => (
                <NavLink key={item.href} item={item} onNavigate={onNavigate} />
              ))}
            </div>
          </>
        ) : null}
      </nav>

      <div className="border-t border-sidebar-border p-4">
        <div className="rounded-2xl border border-sidebar-border bg-sidebar-accent/40 p-3.5">
          <div className="flex items-center gap-2 text-xs font-bold text-sidebar-primary">
            <ShieldCheck className="size-4" /> Сквозное шифрование
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-sidebar-muted">
            Ключи и открытые данные остаются в этом браузере. Сервер хранит только шифротекст.
          </p>
        </div>
      </div>
    </div>
  );
}

function RailContent({ user, updateAvailable }: { user: SessionUser; updateAvailable: boolean }) {
  const vault = useVault();
  const trashCount =
    vault.items.filter((item) => item.dto.deletedAt).length + vault.notes.filter((note) => note.dto.deletedAt).length;
  const { main, account, admin } = buildNav(user, trashCount, updateAvailable);
  const sections = [
    { key: "main", items: main },
    { key: "account", items: account },
    ...(admin.length > 0 ? [{ key: "admin", items: admin }] : []),
  ];

  return (
    <div className="bg-sidebar-dots flex h-full flex-col items-center py-4">
      <Link href="/dashboard" className="text-sidebar-primary" aria-label="Aegis Vault">
        <LogoMark className="size-9" />
      </Link>
      <nav className="scrollbar-none mt-5 flex w-full flex-1 flex-col items-center gap-0.5 overflow-y-auto px-2" aria-label="Навигация">
        {sections.map((section, index) => (
          <div key={section.key} className="flex w-full flex-col items-center gap-0.5">
            {index > 0 ? <span className="my-2 h-px w-7 bg-sidebar-border" aria-hidden="true" /> : null}
            {section.items.map((item) => (
              <RailLink key={item.href} item={item} />
            ))}
          </div>
        ))}
      </nav>
      <div
        className="mt-2 flex size-9 shrink-0 items-center justify-center rounded-full bg-sidebar-primary/15 text-xs font-extrabold text-sidebar-primary"
        title={user.username}
      >
        {user.username.slice(0, 1).toUpperCase()}
      </div>
    </div>
  );
}

const QUICK_TABS: Array<{ href: string; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { href: "/dashboard", label: "Обзор", icon: LayoutDashboard },
  { href: "/vault", label: "Хранилище", icon: KeyRound },
  { href: "/notes", label: "Заметки", icon: FileText },
  { href: "/favorites", label: "Избранное", icon: Star },
];

export function AppShell({ user, children }: { user: SessionUser; children: React.ReactNode }) {
  const vault = useVault();
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [updateAvailable, setUpdateAvailable] = React.useState(false);
  const isAdminRoute = pathname.startsWith("/admin");
  const skipVaultGate = isAdminRoute || pathname === "/backup" || pathname.startsWith("/backup/");

  React.useEffect(() => {
    setMobileOpen(false);
  }, [pathname]);

  React.useEffect(() => {
    if (user.role !== "admin") return;
    let active = true;
    apiFetch<{ updateAvailable: boolean }>("/api/admin/updates")
      .then((result) => {
        if (active) setUpdateAvailable(result.updateAvailable);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [user.role]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (vault.status === "unlocked") {
          setSearchOpen(true);
        } else {
          toast.info("Сначала разблокируйте хранилище");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [vault.status]);

  React.useEffect(() => {
    if (vault.status !== "unlocked" && searchOpen) setSearchOpen(false);
  }, [vault.status, searchOpen]);

  React.useEffect(() => {
    if (!mobileOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileOpen]);

  const handleLogout = async () => {
    try {
      await vault.lock("logout");
    } catch {
      // Vault may already be locked; continue with sign-out.
    }
    try {
      await authClient.signOut();
    } catch {
      // session may already be gone
    }
    router.replace("/login");
    router.refresh();
  };

  const openSearch = () => {
    if (vault.status !== "unlocked") {
      toast.info("Сначала разблокируйте хранилище");
      return;
    }
    setSearchOpen(true);
  };

  const moreActive = !QUICK_TABS.some((tab) => pathname === tab.href || pathname.startsWith(`${tab.href}/`));

  return (
    <div className="min-h-dvh">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[272px] border-r border-sidebar-border bg-sidebar xl:block">
        <div className="bg-sidebar-dots h-full">
          <SidebarContent user={user} onNavigate={() => setMobileOpen(false)} updateAvailable={updateAvailable} />
        </div>
      </aside>

      {/* Tablet / small laptop icon rail */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[76px] border-r border-sidebar-border bg-sidebar md:block xl:hidden">
        <RailContent user={user} updateAvailable={updateAvailable} />
      </aside>

      {/* Phone drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 md:hidden">
          <div
            className="animate-fade absolute inset-0 bg-[#04110c]/60 backdrop-blur-[2px]"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside
            className="pt-safe pb-safe absolute inset-y-0 left-0 w-[300px] max-w-[86vw] border-r border-sidebar-border bg-sidebar shadow-2xl"
            role="dialog"
            aria-modal="true"
            aria-label="Мобильная навигация"
          >
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="absolute right-3 top-5 z-10 rounded-full bg-sidebar-accent p-2 text-sidebar-foreground"
              aria-label="Закрыть меню"
            >
              <X className="size-4" />
            </button>
            <div className="bg-sidebar-dots h-full">
              <SidebarContent user={user} onNavigate={() => setMobileOpen(false)} updateAvailable={updateAvailable} />
            </div>
          </aside>
        </div>
      ) : null}

      <div className="flex min-h-dvh flex-col md:pl-[76px] xl:pl-[272px]">
        <header className="pt-safe sticky top-0 z-30 border-b border-border/70 bg-background/85 backdrop-blur-xl">
          <div className="px-3 pb-2.5 pt-2 sm:px-6 md:pb-0 md:pt-0 lg:px-8">
            <div className="flex min-h-11 items-center gap-2 sm:min-h-12 sm:gap-3 md:min-h-16">
              <Button
                variant="ghost"
                size="icon"
                className="rounded-xl md:hidden"
                onClick={() => setMobileOpen(true)}
                aria-label="Открыть меню"
              >
                <Menu className="size-5" />
              </Button>

              <Link href="/dashboard" className="text-primary md:hidden" aria-label="Aegis Vault">
                <LogoMark className="size-8" />
              </Link>

              <button
                type="button"
                onClick={openSearch}
                className="group hidden h-10 max-w-xl flex-1 items-center gap-2.5 rounded-xl border border-border/80 bg-card/70 px-3.5 text-left text-sm text-muted-foreground shadow-sm transition-colors hover:border-ring/50 hover:bg-card md:flex"
                aria-label="Открыть глобальный поиск"
              >
                <Search className="size-4 shrink-0" />
                <span className="flex-1 truncate">Поиск по хранилищу…</span>
                <kbd className="hidden shrink-0 items-center gap-0.5 rounded-md border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted-foreground sm:inline-flex">
                  Ctrl K
                </kbd>
              </button>

              <div className="ml-auto flex items-center gap-0.5 sm:gap-1.5">
                <LockIndicator />
                <ThemeToggle />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" className="rounded-full" aria-label="Меню пользователя">
                      <span className="flex size-8 items-center justify-center rounded-full bg-primary text-xs font-extrabold text-primary-foreground">
                        {user.username.slice(0, 1).toUpperCase()}
                      </span>
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    <DropdownMenuLabel>
                      <span className="block truncate text-sm font-bold normal-case tracking-normal text-foreground">{user.username}</span>
                      <span className="mt-0.5 block text-[11px] font-medium normal-case tracking-normal text-muted-foreground">
                        {user.role === "admin" ? "Администратор" : "Пользователь"}
                      </span>
                    </DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem asChild>
                      <Link href="/security">
                        <ShieldCheck /> Безопасность
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/sessions">
                        <MonitorSmartphone /> Сеансы
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <Link href="/backup">
                        <DatabaseBackup /> Резервные копии
                      </Link>
                    </DropdownMenuItem>
                    {user.role === "admin" ? (
                      <DropdownMenuItem asChild>
                        <Link href="/admin">
                          <Activity /> Админ-панель
                        </Link>
                      </DropdownMenuItem>
                    ) : null}
                    {vault.status === "unlocked" ? (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => void vault.lock("manual")}>
                          <Lock /> Заблокировать хранилище
                        </DropdownMenuItem>
                      </>
                    ) : null}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => void handleLogout()} className="text-destructive focus:text-destructive">
                      <LogOut /> Выйти из аккаунта
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>

            <button
              type="button"
              onClick={openSearch}
              className="mt-1.5 flex h-10 w-full items-center gap-2.5 rounded-xl border border-border/80 bg-card/70 px-3.5 text-left text-sm text-muted-foreground shadow-sm transition-colors hover:border-ring/50 hover:bg-card md:hidden"
              aria-label="Открыть глобальный поиск"
            >
              <Search className="size-4 shrink-0" />
              <span className="flex-1 truncate">Поиск по хранилищу…</span>
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-3 pb-24 pt-5 sm:px-6 sm:pt-6 md:pb-8 lg:px-8 lg:py-8">
          {skipVaultGate ? (
            children
          ) : (
            <>
              {vault.status === "unlocked" ? <RecoveryRequestBanner /> : null}
              <VaultGate>{children}</VaultGate>
            </>
          )}
        </main>
      </div>

      {/* Phone bottom navigation */}
      <nav
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border/80 bg-background/90 backdrop-blur-xl md:hidden"
        aria-label="Быстрая навигация"
      >
        <div className="safe-bottom mx-auto grid max-w-lg grid-cols-5 px-1 pt-1.5">
          {QUICK_TABS.map((tab) => {
            const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
            const Icon = tab.icon;
            return (
              <Link
                key={tab.href}
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-semibold transition-colors active:bg-secondary/60",
                  active ? "text-primary" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className={cn("size-5", active && "stroke-[2.4]")} />
                <span>{tab.label}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Открыть все разделы"
            className={cn(
              "flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[10px] font-semibold transition-colors active:bg-secondary/60",
              moreActive || mobileOpen ? "text-primary" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Menu className={cn("size-5", (moreActive || mobileOpen) && "stroke-[2.4]")} />
            <span>Ещё</span>
          </button>
        </div>
      </nav>

      <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />
      {!skipVaultGate ? <ItemDialog /> : null}
    </div>
  );
}
