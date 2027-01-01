import {
  BadgeCheck,
  Box,
  Cloud,
  CreditCard,
  Database,
  FileText,
  Globe,
  IdCard,
  Key,
  KeyRound,
  ListChecks,
  Mail,
  Server,
  Settings,
  ShieldCheck,
  Terminal,
  Wallet,
  Wifi,
  type LucideIcon,
} from "lucide-react";
import type { ItemIconName } from "@/lib/items/registry";

const ICONS: Record<ItemIconName, LucideIcon> = {
  globe: Globe,
  key: Key,
  "key-round": KeyRound,
  server: Server,
  terminal: Terminal,
  database: Database,
  cloud: Cloud,
  mail: Mail,
  wifi: Wifi,
  "file-text": FileText,
  "shield-check": ShieldCheck,
  "list-checks": ListChecks,
  "credit-card": CreditCard,
  "id-card": IdCard,
  "badge-check": BadgeCheck,
  wallet: Wallet,
  settings: Settings,
  box: Box,
};

export function ItemTypeIcon({ icon, className }: { icon: ItemIconName; className?: string }) {
  const Icon = ICONS[icon] ?? Box;
  return <Icon className={className} />;
}
