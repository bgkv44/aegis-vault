"use client";

import * as React from "react";
import { Copy, KeyRound, ShieldAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { copySecret } from "@/lib/clipboard";

export function RecoveryKeyDialog({
  open,
  recoveryKey,
  onClose,
  title = "Ключ восстановления",
  description = "Сохраните ключ в надёжном месте. Он показывается только один раз.",
}: {
  open: boolean;
  recoveryKey: string;
  onClose: () => void;
  title?: string;
  description?: string;
}) {
  const [confirmed, setConfirmed] = React.useState(false);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setConfirmed(false);
      setCopied(false);
    }
  }, [open, recoveryKey]);

  const handleCopy = async () => {
    const ok = await copySecret(recoveryKey, { clearAfterMs: 120_000 });
    if (ok) {
      setCopied(true);
      toast.success("Ключ скопирован", { description: "Буфер обмена очистится через 2 минуты, если вы не скопируете другое." });
    } else {
      toast.error("Не удалось скопировать ключ");
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : confirmed && onClose())}>
      <DialogContent showClose={false} className="max-w-xl">
        <DialogHeader>
          <div className="mb-2 flex size-11 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
            <KeyRound className="size-5" />
          </div>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
          <div className="rounded-xl border border-border bg-muted/60 p-4">
            <p className="break-all font-mono text-[13px] leading-relaxed tracking-wide text-foreground sm:text-sm">{recoveryKey}</p>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={handleCopy}>
              <Copy className="size-4" /> {copied ? "Скопировано" : "Скопировать ключ"}
            </Button>
          </div>
          <div className="flex items-start gap-3 rounded-xl border border-warning/30 bg-[color-mix(in_srgb,var(--warning)_10%,transparent)] p-3.5 text-sm">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
            <div className="space-y-1 leading-relaxed text-foreground/90">
              <p>Без мастер-пароля и этого ключа восстановить данные невозможно.</p>
              <p className="text-muted-foreground">Администратор не может сбросить мастер-пароль или восстановить хранилище.</p>
            </div>
          </div>
          <label className="flex cursor-pointer items-start gap-3 text-sm font-medium">
            <Checkbox checked={confirmed} onCheckedChange={(value) => setConfirmed(value === true)} className="mt-0.5" />
            <span>Я сохранил(а) ключ восстановления в надёжном месте</span>
          </label>
        </div>
        <DialogFooter>
          <Button type="button" onClick={onClose} disabled={!confirmed}>
            Продолжить
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
