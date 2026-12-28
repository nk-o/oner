// A private list: write, tick, or turn a line into a task. Pasting several lines adds several notes.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown, CornerDownRight, X } from 'lucide-react';
import { atEnd, Tip } from './controls';
import { newNote, useDesk } from './desk';
import { useDraft } from './forms';
import { useProjects, type Note } from './model';

const longest = 2000;
// The browser sizes a field by its text; one that cannot is measured.
const sized = CSS.supports('field-sizing', 'content');

function Line({note}: {note: Note}) {
  const {editNote, removeNote, noteProject, noteToTask} = useDesk();
  // Words that are not saved yet stay on this device, so closing the card or the page does not lose them.
  const {address, drafts} = useProjects();
  const target = {uuid: note.id, scope: note.scope};
  const {draft, store, recovery} = useDraft(target, 'note');
  const text = draft?.values.text;
  const setText = (next?: string) => store(next === undefined ? null : {values: {text: next}});
  const field = useRef<HTMLTextAreaElement>(null);
  const value = text ?? note.text;
  useLayoutEffect(() => {
    if (sized) return;
    const el = field.current!, list = el.closest('.o-notes-list')!;
    const fit = () => { const top = list.scrollTop; el.style.height = 'auto'; el.style.height = el.scrollHeight + 'px'; list.scrollTop = top; };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el.parentElement!);
    return () => watch.disconnect();
  }, [value]);
  const unsaved = text !== undefined && !!text.trim() && text !== note.text;
  function save(more: {done?: boolean} = {}) {
    const next = value.trim();
    setText(next);
    // The card may have been closed and opened since, so the device says whether newer words were typed.
    void editNote(note, {text: next, ...more}).then(saved => { if (saved && drafts.read(address(target, 'note'))?.values.text === next) setText(undefined); });
  }
  // Once the record is gone, so is what this device kept of its words.
  const leave = async (gone: Promise<number>) => { if (await gone) setText(undefined); };
  return <li data-done={note.done || undefined} data-unsaved={unsaved || undefined}>
    <button type="button" className="o-tick" role="checkbox" aria-checked={note.done} aria-label={'Done: ' + note.text} onClick={() => unsaved ? save({done: !note.done}) : void editNote(note, {done: !note.done})}><Check size={12} strokeWidth={3}/></button>
    <textarea ref={field} rows={1} aria-label="Note" value={value} maxLength={longest} onFocus={atEnd} onChange={event => setText(event.target.value)}
      onBlur={() => {
        const next = value.trim();
        if (!next || next === note.text) setText(undefined);
        if (!next) void removeNote(note);
        else if (next !== note.text) save();
      }}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing || event.key === 'Backspace' && !value) { event.preventDefault(); event.currentTarget.blur(); }
        if (event.key === 'Escape') { event.stopPropagation(); event.currentTarget.blur(); }
      }}/>
    <span>{!note.done && <Tip label={'Make it a task in ' + (noteProject(note)?.name ?? '…')}><button type="button" className="o-act" aria-label={'Make a task: ' + note.text} onClick={() => void leave(noteToTask({...note, text: value}))}><CornerDownRight size={15}/></button></Tip>}
      <button type="button" className="o-act" aria-label={'Delete: ' + note.text} onClick={() => void leave(removeNote({...note, text: value}))}><X size={15}/></button></span>
    {unsaved && <p className="o-unsaved">Not saved<button type="button" aria-label={'Save: ' + value} onClick={() => save()}>Save</button></p>}
    {recovery}
  </li>;
}

export function Notes({close}: {close: () => void}) {
  const {notes, noteField, offer, addNotes, show} = useDesk();
  // Kept on this device until saved, so closing the card or the page does not lose it.
  const {draft, store, recovery} = useDraft(newNote, 'note');
  const text = draft?.values.text ?? '', typed = useRef(text);
  typed.current = text;
  const setText = (next: string) => { typed.current = next; store(next ? {values: {text: next}} : null); };
  useLayoutEffect(() => {
    noteField.current = words => setText([words, typed.current].filter(Boolean).join('\n'));
    return () => { noteField.current = null; };
  }, []);
  const [old, setOld] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  // Opened by its button the card takes the caret; found open after a reload it does not.
  useEffect(() => { if (document.activeElement?.matches('.o-notes-btn')) input.current?.focus(); }, []);
  const todo = notes.filter(n => !n.done), done = notes.filter(n => n.done);
  return <aside className="o-notes" aria-label="Notes"><header><h2>Notes</h2><button type="button" className="o-act" aria-label="Close notes" onClick={close}><X size={17}/></button></header>
    <form onSubmit={event => {
      event.preventDefault();
      const lines = text.split('\n').map(line => line.trim()).filter(Boolean);
      if (lines.some(line => line.length > longest)) return show({text: 'A note holds up to 2,000 characters', alert: true});
      setText('');
      void addNotes(lines).then(offer);
    }}>
      <textarea ref={input} rows={1} aria-label="New note" placeholder="Write anything down…" value={text} onFocus={atEnd} onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form!.requestSubmit(); }
          if (event.key === 'Escape') { event.stopPropagation(); event.currentTarget.blur(); }
        }}/></form>
    {recovery}
    <div className="o-notes-list"><ul>{todo.map(note => <Line key={note.id} note={note}/>)}</ul>
      {!!done.length && <><button type="button" className="o-more" aria-expanded={old} onClick={() => setOld(!old)}>{done.length} done<ChevronDown size={14}/></button>
        {old && <ul>{done.map(note => <Line key={note.id} note={note}/>)}</ul>}</>}</div>
  </aside>;
}
