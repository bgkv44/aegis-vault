import Link from "next/link";
import { Compass } from "lucide-react";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-background px-6 text-center">
      <div className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-secondary text-primary">
        <Compass className="size-7" />
      </div>
      <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-primary">Ошибка 404</p>
      <h1 className="mt-2 text-2xl font-extrabold tracking-tight sm:text-3xl">Страница не найдена</h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
        Возможно, ссылка устарела или у вас нет доступа к этому разделу.
      </p>
      <Link
        href="/dashboard"
        className="mt-6 inline-flex h-10 items-center justify-center rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-sm transition-colors hover:bg-primary/90"
      >
        Вернуться в хранилище
      </Link>
    </div>
  );
}
