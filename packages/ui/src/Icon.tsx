import type { LucideIcon } from 'lucide-react';
import {
  ArrowDown, ArrowUp, Bell, Building2, Calendar, Check, ChevronDown, CircleCheck,
  CircleDot, ClipboardList, Clock, Code, Download, Filter, Flag, Folder, Forward,
  Grid2x2, GripVertical, History, IdCard, LayoutDashboard, LayoutGrid, Link2, List,
  ListChecks, Lock, LockOpen, LogOut, Mail, MapPin, Megaphone, Menu,
  MessageSquare, MessagesSquare, Network, Pencil, Phone, Play, Plus, Receipt,
  RefreshCw, Search, Settings, ShieldCheck, Smartphone, Sparkles, Star, Sun, Tag,
  Trash2, TrendingUp, Upload, Users, Wallet, X, Zap,
} from 'lucide-react';

/**
 * App icons by name, drawn with lucide-react. Pages keep using <Icon name="plus" />; to add one, map a name to a
 * lucide icon here (https://lucide.dev/icons). Size comes from CSS / className, colour from `currentColor`.
 */
const ICONS = {
  up: ArrowUp,
  down: ArrowDown,
  trash: Trash2,
  grip: GripVertical,
  phone: Smartphone,
  megaphone: Megaphone,
  refresh: RefreshCw,
  sun: Sun,
  edit: Pencil,
  clock: Clock,
  download: Download,
  upload: Upload,
  star: Star,
  list: List,
  board: LayoutGrid,
  close: X,
  play: Play,
  unlock: LockOpen,
  pin: MapPin,
  share: Forward,
  plus: Plus,
  tick: Check,
  trend: TrendingUp,
  radio: CircleDot,
  dashboard: LayoutDashboard,
  leads: Users,
  workspaces: Grid2x2,
  integrations: Link2,
  audit: ShieldCheck,
  calls: Phone,
  chat: MessageSquare,
  hr: IdCard,
  finance: Wallet,
  ai: Sparkles,
  menu: Menu,
  logout: LogOut,
  tenants: Building2,
  lock: Lock,
  search: Search,
  chevron: ChevronDown,
  bell: Bell,
  funnel: Filter,
  calendar: Calendar,
  flag: Flag,
  tree: Network,
  check: CircleCheck,
  tag: Tag,
  forum: MessagesSquare,
  mail: Mail,
  bolt: Zap,
  checklist: ListChecks,
  form: ClipboardList,
  code: Code,
  history: History,
  receipt: Receipt,
  settings: Settings,
  folder: Folder,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, className }: { name: IconName | string; className?: string }) {
  const Svg = ICONS[name as IconName];
  if (!Svg) return <svg className={className} aria-hidden="true" />;
  return <Svg className={className} aria-hidden="true" focusable="false" strokeWidth={2} />;
}
