"use client";

import * as React from "react";
import { useVault } from "@/components/vault/vault-provider";
import { LockScreen } from "@/components/vault/lock-screen";

export function VaultGate({ children }: { children: React.ReactNode }) {
  const vault = useVault();
  if (vault.status === "unlocked") return <>{children}</>;
  return <LockScreen />;
}
