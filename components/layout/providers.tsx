"use client";

import * as React from "react";
import { ThemeProvider as NextThemesProvider } from "next-themes";
import { Toaster as Sonner } from "sonner";

export function AppProviders({ children, nonce }: { children: React.ReactNode; nonce?: string }) {
  return (
    <NextThemesProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange nonce={nonce}>
      {children}
      <Sonner
        position="bottom-right"
        mobileOffset={{ bottom: 84, right: 12, left: 12 }}
        closeButton
        toastOptions={{
          classNames: {
            toast:
              "group rounded-xl border border-border bg-popover text-popover-foreground shadow-[var(--shadow-lift)] font-sans",
            title: "font-semibold text-sm",
            description: "text-muted-foreground text-xs",
            actionButton: "bg-primary text-primary-foreground",
            cancelButton: "bg-secondary text-secondary-foreground",
            closeButton: "bg-card text-muted-foreground border-border",
          },
        }}
      />
    </NextThemesProvider>
  );
}
