import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import { AdminUsersClient } from "./admin-users-client";

export const metadata = { title: "Пользователи" };

export default async function AdminUsersPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  return <AdminUsersClient currentUserId={session?.user.id ?? ""} />;
}
