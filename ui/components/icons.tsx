import { HugeiconsIcon } from '@hugeicons/react';
import {
  AlertCircleIcon, Camera01Icon, ChatBotIcon, ChatGptIcon, ClaudeIcon, CloudOffIcon, GoogleGeminiIcon, GrokIcon,
  HelpCircleIcon, Link01Icon,
  PlugSocketIcon, Search01Icon, TextBoldIcon, TextItalicIcon, TextStrikethroughIcon, TextUnderlineIcon,
} from '@hugeicons/core-free-icons';

const icons = {
  bold: TextBoldIcon, italic: TextItalicIcon, strike: TextStrikethroughIcon, underline: TextUnderlineIcon,
  link: Link01Icon, search: Search01Icon,
  unknown: HelpCircleIcon, camera: Camera01Icon,
  alert: AlertCircleIcon, blocked: CloudOffIcon, stopped: PlugSocketIcon,
  claude: ClaudeIcon, openai: ChatGptIcon, gemini: GoogleGeminiIcon, grok: GrokIcon, agent: ChatBotIcon,
};

export type IconName = keyof typeof icons;

export function Icon({name, size = 18}: {name: IconName; size?: number}) {
  return <HugeiconsIcon icon={icons[name]} size={size} strokeWidth={name === 'bold' ? 2.5 : 1.8} aria-hidden="true"/>;
}
