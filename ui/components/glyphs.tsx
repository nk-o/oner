// One sign per action and per property, the same in every menu, on the record and in the bar for picked rows.
import { HugeiconsIcon } from '@hugeicons/react';
import { Archive02Icon, ArchiveRestoreIcon, Book02Icon, Camera01Icon, CancelCircleIcon, ChatBotIcon, CheckListIcon, Comment01Icon, Copy01Icon, DashboardSquare01Icon, Delete02Icon, Folder01Icon, FolderAddIcon, FolderExportIcon, GithubIcon, InformationCircleIcon,
  Link01Icon, PencilEdit02Icon, PinIcon, RefreshIcon, Settings01Icon, SourceCodeSquareIcon, SquareLock02Icon, SquareUnlock02Icon, Undo02Icon, UserCircleIcon, UserGroupIcon, ViewOffSlashIcon } from '@hugeicons/core-free-icons';
import { ArrowDown, ArrowUp, Check, Columns3, CornerDownLeft, Ellipsis, GitPullRequest, ListTree, Minus, Plus, Rows3, Shapes, SquareArrowOutUpRight, Workflow, Wrench } from 'lucide-react';
import { Bell, Blocks, Book, Box, Bot, Calendar, ChartColumn, CircleHelp, Code, CreditCard, Database, File, Folder, Form, Frame, Globe, History, House, Image, Key, LayoutTemplate, Link, List, Lock, Mail, Menu, MessageCircle, Monitor, Music, Palette, Pencil, Plug, Rocket, Search, Settings, Shield, ShoppingCart, Smartphone, Sparkles, Store, Tag, Truck, Type, User, Users, Video } from 'lucide-react';

const signs: Record<string, typeof Box> = {home: House, page: File, canvas: Frame, edit: Pencil, layout: LayoutTemplate, blocks: Blocks, palette: Palette, type: Type, image: Image, video: Video, music: Music, link: Link, database: Database, list: List, book: Book, menu: Menu, members: Users, form: Form, shield: Shield, rocket: Rocket, search: Search, code: Code, folder: Folder, history: History, robot: Bot, store: Store, card: CreditCard, globe: Globe, user: User, mail: Mail, chat: MessageCircle, bell: Bell, chart: ChartColumn, calendar: Calendar, cart: ShoppingCart, box: Box, truck: Truck, tag: Tag, settings: Settings, plug: Plug, phone: Smartphone, desktop: Monitor, key: Key, lock: Lock, help: CircleHelp, sparkle: Sparkles};
export function Sign({part, size = 18}: {part?: {icon: string | null}; size?: number}) {
  const Icon = signs[part?.icon ?? ''] ?? Box;
  return <Icon className="i" aria-hidden="true" size={size} strokeWidth={1.7}/>;
}

const drawn = {archive: Archive02Icon, restore: ArchiveRestoreIcon, rules: Book02Icon, camera: Camera01Icon, groups: DashboardSquare01Icon, github: GithubIcon, code: SourceCodeSquareIcon, drop: CancelCircleIcon, prompt: ChatBotIcon, plan: CheckListIcon, comment: Comment01Icon, copy: Copy01Icon, remove: Delete02Icon, folder: Folder01Icon,
  addFolder: FolderAddIcon, leaveFolder: FolderExportIcon, info: InformationCircleIcon, link: Link01Icon, rename: PencilEdit02Icon, keep: PinIcon, hide: ViewOffSlashIcon, refresh: RefreshIcon, settings: Settings01Icon, lock: SquareLock02Icon,
  unlock: SquareUnlock02Icon, reopen: Undo02Icon, person: UserCircleIcon, team: UserGroupIcon};
const angular = {columns: Columns3, down: ArrowDown, up: ArrowUp, done: Check, back: CornerDownLeft, more: Ellipsis, pull: GitPullRequest, main: ListTree, none: Minus, add: Plus, group: Rows3, kind: Shapes, tab: SquareArrowOutUpRight, linked: Workflow, tools: Wrench};
export type GlyphName = keyof typeof drawn | keyof typeof angular;

export function Glyph({name, size = 18}: {name: GlyphName; size?: number}) {
  if (name in drawn) return <HugeiconsIcon icon={drawn[name as keyof typeof drawn]} size={size} strokeWidth={1.7} aria-hidden="true"/>;
  const Angular = angular[name as keyof typeof angular];
  return <Angular size={size - 1} strokeWidth={1.8} aria-hidden="true"/>;
}

/** How much of a whole is done, in the box of the other signs. The lists draw the same ring beside a main task. */
export function Ring({done, size = 18}: {done: number; size?: number}) {
  const round = 2 * Math.PI * 7;
  return <svg className="o-ring" width={size} height={size} viewBox="0 0 18 18" fill="none" strokeWidth="2.4" aria-hidden="true"><circle cx="9" cy="9" r="7" stroke="#dcdce0"/>
    <circle cx="9" cy="9" r="7" stroke="currentColor" strokeDasharray={round} strokeDashoffset={round * (1 - done)} strokeLinecap={done && done < 1 ? 'round' : 'butt'} transform="rotate(-90 9 9)"/></svg>;
}

/** Bars that fill with the priority; Urgent is the only one with a color. In the box of the status artwork, so the two stand level. */
export function Priority({value, size = 18}: {value: string; size?: number}) {
  const level = ['Low', 'Medium', 'High'].indexOf(value);
  return <svg className="o-level" width={size} height={size} viewBox="0 0 26 26" aria-hidden="true">
    {value === 'Urgent' ? <><rect x="2" y="2" width="22" height="22" rx="7.500" fill="#d9482b"/><path d="M13 7.600v6.200M13 18.200v.01" stroke="#fff" strokeWidth="2.800" strokeLinecap="round"/></> :
      level < 0 ? [4, 11, 18].map(x => <rect key={x} x={x} y="11.600" width="4.400" height="2.800" rx="1.400" fill="currentColor" opacity=".55"/>) :
        [[3.500, 14.500, 7], [10.700, 9.500, 12], [17.900, 4.500, 17]].map(([x, y, height], at) => <rect key={x} x={x} y={y} width="4.800" height={height} rx="1.800" fill="currentColor" opacity={at <= level ? 1 : .2}/>)}
  </svg>;
}
