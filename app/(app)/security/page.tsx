import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { SecurityClient } from "./security-client";

export const metadata = { title: "Безопасность" };

export default async function SecurityPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  const twoFactorEnabled = Boolean((session?.user as { twoFactorEnabled?: boolean | null } | undefined)?.twoFactorEnabled);
  return <SecurityClient initialTwoFactorEnabled={twoFactorEnabled} />;
}
