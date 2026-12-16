import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import * as Popover from '@radix-ui/react-popover';
import * as Select from '@radix-ui/react-select';

const chevron = <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
  <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round"/>
</svg>;

function SelectContent({ children }) {
  return <Select.Portal>
    <Select.Content data-slot="select-content" className="menu" position="popper" sideOffset={5} collisionPadding={12}>
      <Select.Viewport>{children}</Select.Viewport>
    </Select.Content>
  </Select.Portal>;
}

function PopoverContent({ children }) {
  return <Popover.Portal>
    <Popover.Content data-slot="popover-content" className="menu" align="start" sideOffset={5} collisionPadding={12}>
      {children}
    </Popover.Content>
  </Popover.Portal>;
}

function Picker({ label, options, value, searchable, custom, change, icon, pilotProject }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const choose = next => {
    setOpen(false);
    change(next);
  };
  const display = key => icon === 'person' && !Object.hasOwn(options, key) ? <span>Outside team</span> : <>
    {icon === 'person' && key && <span className="initial" aria-hidden="true">{key[0].toUpperCase()}</span>}
    {icon === 'project' && (key === pilotProject ? <img className="logo" src="/portfolio.webp" alt=""/> :
      <span className="initial" aria-hidden="true">{options[key][0].toUpperCase()}</span>)}
    <span>{Object.hasOwn(options, key) ? options[key] : key}</span>
  </>;
  const entries = Object.entries(options);
  if (!searchable) {
    return <Select.Root value={value} onValueChange={choose}>
      <Select.Trigger data-slot="select-trigger" aria-label={label} className="trigger">
        <Select.Value>{display(value)}</Select.Value><Select.Icon asChild>{chevron}</Select.Icon>
      </Select.Trigger>
      <SelectContent>
        {entries.map(([key, text]) => <Select.Item key={key} value={key} data-slot="select-item" className="option">
          <Select.ItemText>{text}</Select.ItemText><Select.ItemIndicator>✓</Select.ItemIndicator>
        </Select.Item>)}
      </SelectContent>
    </Select.Root>;
  }
  const term = query.trim();
  const matches = entries.filter(([, text]) => text.toLowerCase().includes(term.toLowerCase()));
  if (custom && term && !Object.hasOwn(options, term)) matches.push([term, term]);
  function navigate(e) {
    if (e.nativeEvent.isComposing) return;
    const buttons = [...e.currentTarget.querySelectorAll('button')];
    const index = buttons.indexOf(e.target);
    if (e.key === 'Enter' && index < 0) {
      e.preventDefault();
      buttons[0]?.click();
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    if (e.key === 'ArrowUp' && index === 0) e.currentTarget.querySelector('input').focus();
    else buttons[e.key === 'ArrowDown' ? index + 1 : index < 0 ? buttons.length - 1 : index - 1]?.focus();
  }
  return <Popover.Root open={open} onOpenChange={next => { setOpen(next); setQuery(''); }}>
    <Popover.Trigger data-slot="popover-trigger" type="button" className="trigger" aria-label={label}>
      {display(value)}{chevron}
    </Popover.Trigger>
    <PopoverContent>
      <div onKeyDown={navigate}>
        <input aria-label={'Search ' + label} placeholder={custom ? 'Find or add…' : 'Search…'}
          value={query} onChange={event => setQuery(event.target.value)} />
        <div className="options">
          {matches.map(([key]) => <button key={key} type="button" className="option" aria-pressed={key === value}
            onClick={() => choose(key)}>{display(key)}{key === value && <span aria-hidden="true">✓</span>}</button>)}
          {!matches.length && <small>No matches</small>}
        </div>
      </div>
    </PopoverContent>
  </Popover.Root>;
}

export function picker(name, label, options, initial, config = {}) {
  const host = document.createElement('span');
  host.className = 'picker ' + name;
  const input = document.createElement('input');
  input.type = 'hidden';
  input.name = name;
  input.value = initial;
  const mount = document.createElement('span');
  host.append(input, mount);
  const root = createRoot(mount);
  const render = () => root.render(<Picker {...config} label={label} options={options} value={input.value} change={host.choose} />);
  host.choose = value => {
    if (config.custom && value && !Object.hasOwn(options, value)) options[value] = value;
    input.value = value;
    render();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    config.onChange?.(value);
  };
  host.dispose = () => root.unmount();
  render();
  return host;
}
