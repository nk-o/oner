import { HugeiconsIcon } from '@hugeicons/react';
import {
  FilterHorizontalIcon, HelpCircleIcon, Link01Icon, MoreHorizontalIcon, RefreshCwIcon, Search01Icon,
  TextBoldIcon, TextItalicIcon, TextStrikethroughIcon, TextUnderlineIcon,
} from '@hugeicons/core-free-icons';

const icons = {
  bold: TextBoldIcon, italic: TextItalicIcon, strike: TextStrikethroughIcon, underline: TextUnderlineIcon,
  link: Link01Icon, refresh: RefreshCwIcon, settings: FilterHorizontalIcon, search: Search01Icon,
  unknown: HelpCircleIcon, busy: MoreHorizontalIcon,
};

export function Icon({name, size = 18}: {name: keyof typeof icons; size?: number}) {
  return <HugeiconsIcon icon={icons[name]} size={size} strokeWidth={name === 'bold' ? 2.5 : 1.8} aria-hidden="true"/>;
}
