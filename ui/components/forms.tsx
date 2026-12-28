import { useRef, useState, type ReactNode } from 'react';
import { Modal, single, Summary, useHeight, useHold } from './controls';
import { useDesk } from './desk';
import type { Refusal } from './store';
import { useProjects, type DraftTarget, type RecordItem, type Values } from './model';

type Fields = Record<string, string>;
type Draft = {values: Fields; before?: Fields; time?: number; previousConnection?: boolean; ownedAddress?: unknown[]; slot?: string};

// `former` is where an older version kept the same text; it is offered here and leaves that place once taken.
export function useDraft(target: DraftTarget | undefined, surface: string, former?: DraftTarget) {
  const {address, drafts} = useProjects();
  const current = address(target, surface);
  const [key,setKey] = useState(current);
  const [draft,setDraft] = useState<Draft | null>(() => drafts.read(key) ?? null);
  const changed = current.some((part,index) => part !== key[index]);
  if (!draft && changed) {
    setKey(current);
    setDraft(drafts.read(current) ?? null);
  }
  const others: Draft[] = draft ? [] : [...drafts.recover(key), ...(former ? drafts.recover(address(former, surface), {includeOwn: true}) : [])];
  const [error,setError] = useState('');
  function store(next: Draft | null) {
    setDraft(next);
    try {
      drafts.save(key, next);
      setError('');
      return true;
    } catch { setError('Could not keep this draft on this device. Copy your text before leaving.'); }
  }
  const recovery = <>
    {error && <p role="alert">{error}</p>}
    {!draft && !!others.length && <details className="recovery"><Summary>Recover a draft</Summary>
      {others.map((saved,index) => {
        const time = new Date(saved.time!).toLocaleString();
        return saved.previousConnection ? <details key={index}><Summary>{time} · Previous connection</Summary>
          <textarea readOnly aria-label="Draft from the previous connection" value={saved.values.text ?? Object.values(saved.values).join('\n\n')}/>
        </details> : <button key={index} type="button" onClick={() => { const {ownedAddress, slot, ...rest} = saved; if (!store(rest)) return; if (ownedAddress) drafts.save(ownedAddress, null); else drafts.take(slot!); }}>{time}</button>;
      })}
    </details>}
  </>;
  return {draft,store,recovery,changed};
}

export function DraftCopy({item, surface, label, unavailable = false}: {
  item: DraftTarget; surface: string; label: string; unavailable?: boolean;
}) {
  const {drafts,address} = useProjects();
  const [confirm,setConfirm] = useState(false);
  const [error,setError] = useState('');
  const key = address(item,surface);
  const matches = drafts.recover(key,{includeOwn:true, unavailable});
  const own = matches.find(entry => entry.ownedAddress);
  const saved: Draft[] = own ? [own] : matches;
  if (!saved.length) return null;
  return <section className="recovery" data-dirty={own ? '' : undefined}>
    <p>Access changed. Copy your unsaved text before leaving.</p>
    {saved.map(({values},i) => <textarea key={i} readOnly aria-label={i ? label + ' ' + (i+1) : label}
      value={values.text ?? Object.values(values).join('\n\n')}/>)}
    {own && <button type="button" onClick={() => setConfirm(true)}>Discard {label.toLowerCase()}</button>}
    {error && <p role="alert">{error}</p>}
    <Modal title="Discard this draft?" open={confirm} onClose={() => setConfirm(false)}>
      <div className="add-file">
        <p>Discard the draft from this tab? Other tabs keep their own text.</p>
        <div className="actions">
          <button type="button" onClick={() => setConfirm(false)}>Cancel</button>
          <button type="button" className="primary" onClick={() => {
            try {
              drafts.save(own.ownedAddress,null);
            } catch { setError('Could not discard the draft on this device.'); }
            setConfirm(false);
          }}>Discard</button>
        </div>
      </div>
    </Modal>
  </section>;
}

export function Edit({item, fields, label, children}: {
  item: RecordItem; fields: Fields; label: string;
  children: (values: Fields, edit: (key:string,value:string) => void, busy:boolean) => ReactNode;
}) {
  const {workspaceLabel} = useProjects();
  const {write,setManual} = useDesk();
  const {draft,store,recovery,changed} = useDraft(item,label);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [message,setMessage] = useState('');
  const [submitted,setSubmitted] = useState<{item:RecordItem; fields:Fields}>();
  const [focused,setFocused] = useState<Fields>();
  const initial = submitted?.item === item ? {...fields,...submitted.fields} : fields;
  const values = {...(focused ?? initial), ...draft?.values};
  const form = useRef<HTMLFormElement>(null), foot = useRef<HTMLDivElement>(null), hold = useHold(busy);
  // The line being written stays clear of Save, and of why it was refused.
  useHeight('--saving', foot, !!draft);
  function edit(key:string,value:string) {
    const next = {...draft?.values,[key]:value};
    const before = {...draft?.before,[key]:draft?.before?.[key] ?? (focused ?? initial)[key]};
    if (before[key] === value) { delete next[key]; delete before[key]; }
    store(Object.keys(next).length ? {values:next,before} : null);
    if (!Object.keys(next).length) setError('');
    setMessage('');
  }
  async function send(patch: Draft) {
    if (busy) return;
    if (form.current?.querySelector('.upload')) { setError('Finish or cancel uploads before saving.'); return; }
    hold();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (changed) throw new Error('The destination changed. Reopen this record to review it.');
      const changes: Values = {}, before: Values = {};
      for (const [key,input] of Object.entries(patch.values)) {
        const format = (text:string) => key === 'description' ? text : text.trim() || null;
        const previous = format(patch.before?.[key] ?? initial[key]);
        const value = format(input);
        if (previous !== value) { changes[key] = value; before[key] = previous; }
      }
      if (changes.title === null) throw new Error('Enter a title.');
      const result = Object.keys(changes).length ? await write(item,changes,before) : {};
      setSubmitted({item,fields:patch.values});
      setFocused(undefined);
      store(null);
      setMessage(result.state ? 'Saved in ' + (workspaceLabel(item.scope) ?? 'Oner Cloud') : 'Saved on this device');
    } catch (e) {
      // The team changed these fields meanwhile: the next save starts from their current values.
      const {message, conflicts = {}} = e as Refusal, now = Object.entries(conflicts).map(([key,value]) => [key, String(value ?? '')]);
      if (now.length) store({values:patch.values, before:{...patch.before, ...Object.fromEntries(now)}});
      // The refusal quotes those values, and a whole text would leave no room for what to do about it.
      setError(now.reduce((said,[,value]) => value.length > 100 ? said.replace(value, () => [...value].slice(0,80).join('').replace(/\s+\S{0,20}$/, '') + '…') : said, message));
    }
    finally { setBusy(false); }
  }
  return <form ref={form} inert={busy} data-dirty={draft ? '' : undefined}
    onFocus={() => setFocused(previous => previous ?? initial)}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.querySelector('.upload') &&
        !event.relatedTarget?.closest('.editor-menu,.toolbar,.link-editor')) setFocused(undefined); }}
    onKeyDown={event => {
      if (!event.currentTarget.contains(event.target as Node)) return;
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.nativeEvent.isComposing && draft) {
        event.preventDefault();
        // Held down, it would go on to Retry.
        if (!event.repeat) form.current?.requestSubmit();
      }
    }}
    onSubmit={event => { event.preventDefault(); if (draft) void send(draft); }}>
    {children(values,edit,busy)}
    <div ref={foot} className="actions">
      {error && <><p role="alert">{error}</p><div className="recovery">
        <button type="button" onClick={async () => {
          const text = Object.values(values).join('\n\n');
          try { await navigator.clipboard.writeText(text); setMessage('Copied'); } catch { setManual(text); }
        }}>{message || 'Copy draft'}</button>
        <a href={location.href} target="_blank" rel="noopener">Compare in a new tab</a></div></>}
      {draft && <button className="primary" type="submit" disabled={busy} onClick={single}>{busy ? 'Saving…' : error ? 'Retry' : label}</button>}
      {message && <span role="status" className={error ? 'sr-only' : undefined}>{message}</span>}
    </div>
    {recovery}
  </form>;
}
