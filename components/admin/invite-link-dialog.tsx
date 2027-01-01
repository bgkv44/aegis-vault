"use client";

import * as React from "react";
import { toast } from "sonner";
import { Check, Copy, Link2, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { copySecret } from "@/lib/clipboard";
import { formatDateTime } from "@/lib/utils";

export function InviteLinkDialog({
  open,
  inviteUrl,
  expiresAt,
  purpose,
  onClose,
}: {
  open: boolean;
  inviteUrl: string;
  expiresAt: string;
  purpose: "activate" | "reset" | string;
  onClose: () => void;
}) {
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    if (open) setCopied(false);
  }, [open, inviteUrl]);

  const copyLink = async () => {
    const ok = await copySecret(inviteUrl, {
      clearAfterMs: 180_000,
      onCleared: (cleared) => toast.info(cleared ? "Буфер обмена очищен" : "Не удалось очистить буфер автоматически"),
    });
    if (ok) {
      setCopied(true);
      toast.success("Ссылка скопирована", { description: "Буфер обмена очистится через 3 минуты. Передайте ссылку лично." });
    } else {
      toast.error("Не удалось скопировать ссылку");
    }
  };

  const isReset = purpose === "reset";

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <div className="mb-2 flex size-11 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
            <Link2 className="size-5" />
          </div>
          <DialogTitle>{isReset ? "Ссылка для сброса пароля входа" : "Одноразовая ссылка активации"}</DialogTitle>
          <DialogDescription>
            {isReset
              ? "Пользователь установит новый пароль входа. Мастер-пароль и зашифрованные данные не изменятся."
              : "Пользователь установит пароль входа, мастер-пароль и создаст зашифрованное хранилище."}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          <div className="rounded-xl border border-border bg-muted/50 p-3.5">
            <p data-testid="invite-url" className="break-all font-mono text-xs leading-relaxed text-foreground">{inviteUrl}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" onClick={() => void copyLink()}>
              {copied ? <Check /> : <Copy />} {copied ? "Скопировано" : "Копировать ссылку"}
            </Button>
          </div>
          <div className="flex items-start gap-2.5 rounded-xl border border-warning/30 bg-[color-mix(in_srgb,var(--warning)_9%,transparent)] p-3.5 text-xs leading-relaxed text-foreground/90">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
            <div className="space-y-1">
              <p>Ссылка показывается один раз: сервер хранит только её хеш. Передайте её пользователю по защищённому каналу.</p>
              <p className="text-muted-foreground">
                Действует до {formatDateTime(expiresAt)} и работает один раз. Предыдущие ссылки этого пользователя стали недействительны.
              </p>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Готово
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
