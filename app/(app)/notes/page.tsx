import { Suspense } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { NotesClient } from "./notes-client";

export const metadata = { title: "Заметки" };

export default function NotesPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <Skeleton className="h-9 w-48" />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[320px_1fr]">
            <Skeleton className="h-96 w-full" />
            <Skeleton className="h-96 w-full" />
          </div>
        </div>
      }
    >
      <NotesClient />
    </Suspense>
  );
}
