import { Suspense } from "react";
import { VaultClient } from "./vault-client";
import { Skeleton } from "@/components/ui/skeleton";

export const metadata = { title: "Хранилище" };

export default function VaultPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <Skeleton className="h-9 w-56" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-80 w-full" />
        </div>
      }
    >
      <VaultClient />
    </Suspense>
  );
}
