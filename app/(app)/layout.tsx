import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { AppShell } from "@/components/layout/app-shell";
import { VaultProvider } from "@/components/vault/vault-provider";
import type { SessionUser } from "@/lib/types";

export const dynamic = "force-dynamic";

type SessionUserShape = {
  id: string;
  name?: string | null;
  username?: string | null;
  role?: string | null;
  banned?: boolean | null;
  status?: string | null;
  twoFactorEnabled?: boolean | null;
  lastLoginAt?: Date | string | null;
};

export default async function ProtectedLayout({ children }: { children: React.ReactNode }) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) redirect("/login");
  const raw = session.user as unknown as SessionUserShape;
  if (raw.banned) redirect("/login?blocked=1");
  if (raw.status && raw.status !== "active") redirect("/login?pending=1");

  const user: SessionUser = {
    id: raw.id,
    username: raw.username ?? raw.name ?? "user",
    name: raw.name ?? raw.username ?? "user",
    role: raw.role === "admin" ? "admin" : "user",
    status: "active",
    twoFactorEnabled: Boolean(raw.twoFactorEnabled),
    lastLoginAt: raw.lastLoginAt ? new Date(raw.lastLoginAt).toISOString() : null,
  };

  return (
    <VaultProvider user={user}>
      <AppShell user={user}>{children}</AppShell>
    </VaultProvider>
  );
}
