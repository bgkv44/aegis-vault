import {
  BookOpen,
  Briefcase,
  Cloud,
  Code,
  CreditCard,
  Database,
  Folder,
  Gamepad2,
  Globe,
  House,
  KeyRound,
  Landmark,
  Lock,
  Mail,
  MessageCircle,
  Music,
  Server,
  Shield,
  ShoppingBag,
  Star,
  Terminal,
  Users,
  Video,
  Wifi,
  type LucideIcon,
} from "lucide-react";

export const CATEGORY_ICON_MAP: Record<string, LucideIcon> = {
  folder: Folder,
  users: Users,
  mail: Mail,
  server: Server,
  globe: Globe,
  landmark: Landmark,
  "shopping-bag": ShoppingBag,
  briefcase: Briefcase,
  code: Code,
  "gamepad-2": Gamepad2,
  key: KeyRound,
  shield: Shield,
  cloud: Cloud,
  terminal: Terminal,
  "credit-card": CreditCard,
  "message-circle": MessageCircle,
  music: Music,
  video: Video,
  "book-open": BookOpen,
  house: House,
  star: Star,
  lock: Lock,
  database: Database,
  wifi: Wifi,
};

export function CategoryIcon({ name, className }: { name: string; className?: string }) {
  const Icon = CATEGORY_ICON_MAP[name] ?? Folder;
  return <Icon className={className} />;
}

export function hexWithAlpha(hex: string, alphaHex = "1a"): string {
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) return `${hex}${alphaHex}`;
  return `color-mix(in srgb, ${hex} 12%, transparent)`;
}
