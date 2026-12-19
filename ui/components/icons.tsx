import { HugeiconsIcon } from '@hugeicons/react';
import {
  AlertCircleIcon, ChatBotIcon, ChatGptIcon, ClaudeIcon, CloudOffIcon, FileCorruptIcon, FilterHorizontalIcon, GoogleGeminiIcon, GrokIcon,
  HelpCircleIcon, Link01Icon, MoreHorizontalIcon,
  PlugSocketIcon, RefreshCwIcon, Search01Icon, TextBoldIcon, TextItalicIcon, TextStrikethroughIcon, TextUnderlineIcon, WifiOffIcon,
} from '@hugeicons/core-free-icons';

const icons = {
  bold: TextBoldIcon, italic: TextItalicIcon, strike: TextStrikethroughIcon, underline: TextUnderlineIcon,
  link: Link01Icon, refresh: RefreshCwIcon, settings: FilterHorizontalIcon, search: Search01Icon,
  unknown: HelpCircleIcon, busy: MoreHorizontalIcon,
  alert: AlertCircleIcon, offline: WifiOffIcon, blocked: CloudOffIcon, damaged: FileCorruptIcon, stopped: PlugSocketIcon,
  claude: ClaudeIcon, openai: ChatGptIcon, gemini: GoogleGeminiIcon, grok: GrokIcon, agent: ChatBotIcon,
};

export type IconName = keyof typeof icons;

export function Icon({name, size = 18}: {name: IconName; size?: number}) {
  return <HugeiconsIcon icon={icons[name]} size={size} strokeWidth={name === 'bold' ? 2.5 : 1.8} aria-hidden="true"/>;
}
