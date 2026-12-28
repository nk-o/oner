import { useEffect, useRef, useState } from 'react';
import { Modal, Tip, useSend } from './controls';
import { useDesk, type Replay } from './desk';
import { Icon } from './icons';
import { useProjects, type Group, type ImageRef, type Project } from './model';
import { Portrait } from './rows';
import { useSheetButton } from './sheet';
import { organize, saveProfile, usePanel } from './store';

async function preview(file: Blob, canvas: HTMLCanvasElement) {
  if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
    throw new Error('Choose a PNG, JPEG or WebP up to 10 MiB.');
  }
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('Could not read this image. Choose another file.'); });
  try {
    const scale = Math.min(1, 384 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').split(',')[1];
  } finally { bitmap.close(); }
}

type Target = { project?: Project; group?: Group; name: string; current?: ImageRef };

// A revision URL stops serving the previous file when the logo changes. Keep the original PNG,
// without resizing it or re-encoding it through the preview canvas.
async function logoBytes(logo?: ImageRef) {
  if (!logo?.src) return null;
  const response = await fetch(logo.src).catch(() => null);
  if (!response?.ok) throw new Error('Could not read the logo. Try again.');
  const blob = await response.blob();
  if (blob.type !== 'image/png' || blob.size > 1024 * 1024) return;
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function LogoButton({project, group, name, current}: Target) {
  const target = (project ?? group)!;
  const {workspace, workspaceLabel, save} = useProjects();
  const {track, show} = useDesk();
  const team = workspace(target.scope);
  const [dialog, setDialog] = useState<{previous:string|null; version?:string; writer?:string}>();
  const [image, setImage] = useState<string|null>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const button = useSheetButton();
  const destination = workspaceLabel(target.scope) ?? team?.name;
  const label = current?.src ? 'Change logo' : 'Add logo';
  const stale = dialog && (dialog.version !== team?.version || dialog.writer !== team?.writer ||
    dialog.previous !== (current?.revision ?? null));
  if (target.scope && (!target.shared || !team || team.readOnly)) return null;

  function close() {
    setDialog(undefined);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  async function choose(selection: Blob | string) {
    setImage(undefined);
    setBusy('Reading…');
    setError('');
    try {
      const blob = typeof selection === 'string' ? await fetch(selection).then(response => response.blob()) : selection;
      setImage(await preview(blob, canvas.current!));
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(''); }
  }
  async function submit() {
    if (!dialog || stale || busy || image === undefined) return;
    setBusy('Saving…');
    setError('');
    try {
      const write = (image: string | null, previous: string | null) => save({action: 'logo', project: project?.id, group: group?.id, uuid: crypto.randomUUID(), image, previous}, target);
      const replay = (from: string | null, to: string | null): Replay => ({send: async data => {
        const found = (group ? data.groups : data.projects)?.find(p => p.id === target.id);
        if (!found || await logoBytes(found.logo) !== from) throw Object.assign(new Error('The logo changed elsewhere. The newer logo was kept.'), {status: 409});
        await write(to, found.logo?.revision ?? null);
      }});
      const old = await logoBytes(current);
      const saving = write(image, dialog.previous);
      // Cloud can replace a logo but cannot remove the first one.
      if (old !== undefined && old !== image && (!team || old)) track('Logo changed · ' + name, saving, replay(image, old), replay(old, image), {wait: true});
      else show(null);
      await saving;
      close();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(''); }
  }
  return <>
    <button className="image-action" type="button" ref={trigger} {...button} data-popup-open={!!dialog || undefined} onClick={() => {
      setImage(undefined);
      setError('');
      setDialog({previous:current?.revision ?? null,version:team?.version,writer:team?.writer});
    }}>{label}</button>
    <Modal title={label} open={!!dialog} onClose={() => { if (!busy) close(); }}>
      <div className="image-editor" data-dirty={image !== undefined || undefined}>
        <h2>{label}</h2>
        <small>{team ? 'Shared with ' + destination : 'Only on this device'}</small>
        <div className="image-choice">
          <canvas ref={canvas} hidden={!image} className="logo" aria-label="Image preview"/>
          {!image && <Portrait name={name} logo src={image === null ? undefined : current?.src}/>}
          <div>
            <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={event => {
              const selected = event.target.files?.[0];
              event.target.value = '';
              if (selected) void choose(selected);
            }}/>
            <button disabled={!!busy} onClick={() => file.current?.click()}>Choose image</button>
            {current?.src && image !== null && !team && <button className="remove-image" disabled={!!busy}
              onClick={() => { setImage(null); setError(''); }}>Remove logo</button>}
          </div>
        </div>
        <p role="alert">{stale ? 'This image or workspace changed. Close and reopen to review it.' : error}</p>
        <div className="actions justify-end">
          <button disabled={!!busy} onClick={close}>Cancel</button>
          <button className="primary" disabled={!!busy || stale || image === undefined} onClick={submit}>
            {busy || (image === null ? 'Confirm removal' : 'Save image')}
          </button>
        </div>
      </div>
    </Modal>
  </>;
}

function NameForm({label, initial, submit, clear = false, taken}: {label: string; initial: string; submit: (name: string) => Promise<unknown>; clear?: boolean; taken?: string[]}) {
  const [name,setName] = useState(initial);
  const {busy, error, send} = useSend();
  useEffect(() => setName(initial),[initial]);
  const joins = taken?.includes(name.trim());
  const dirty = name.trim() !== initial || undefined;
  return <form className="name-form" data-dirty={dirty} data-typed={dirty} onReset={() => setName(initial)} onSubmit={event => {
    event.preventDefault();
    void send(async () => { await submit(name.trim()); if (clear) setName(''); });
  }}>
    <input aria-label={label} placeholder={label} value={name} maxLength={200} autoComplete="off" readOnly={busy} onChange={event => setName(event.target.value)}/>
    <button type="submit" disabled={busy || !name.trim() || name.trim() === initial && !joins}>{clear ? busy ? 'Adding…' : 'Add' : busy ? 'Saving…' : 'Save'}</button>
    {joins && <p>{name.trim()} is already in People. Saving makes their tasks and comments yours.</p>}
    {error && <p role="alert">{error}</p>}
  </form>;
}

function Person({name}: {name: string}) {
  const {busy, error, send} = useSend();
  return <div className="setting-row"><div className="line"><Portrait name={name}/>{name}</div>{error && <p role="alert">{error}</p>}
    <button disabled={busy} aria-label={'Remove ' + name} onClick={() => void send(() => organize({action:'person', name, remove:true}))}>{busy ? 'Removing…' : 'Remove'}</button></div>;
}

/** The person's own picture: a click picks another one. What they did shows at once, before it is saved. */
function Avatar({name, current}: {name: string; current?: ImageRef | null}) {
  const {busy, error, send} = useSend();
  const [done, setDone] = useState<'picked' | 'removed'>();
  const file = useRef<HTMLInputElement>(null), canvas = useRef<HTMLCanvasElement>(null), button = useRef<HTMLButtonElement>(null);
  const label = current?.src ? 'Change avatar' : 'Add avatar';
  // The picked picture stays while the saved one loads, and gives way to one changed elsewhere later.
  useEffect(() => { if (!busy) setDone(undefined); }, [current?.revision]);
  const save = (image: () => Promise<string> | null) => send(async () => {
    try { await saveProfile({action: 'avatar', image: await image()}); } catch (problem) { setDone(undefined); throw problem; }
  });
  return <>
    <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={event => {
      const selected = event.target.files?.[0];
      event.target.value = '';
      if (selected) void save(async () => { const image = await preview(selected, canvas.current!); setDone('picked'); return image; });
    }}/>
    <Tip label={label}><button ref={button} type="button" className="own-avatar" aria-label={label} aria-busy={busy} onClick={() => { if (!busy) file.current!.click(); }}>
      <canvas ref={canvas} hidden={done !== 'picked'} className="initial"/>
      {done !== 'picked' && <Portrait name={name} src={done ? undefined : current?.src}/>}
      <span className="camera"><Icon name="camera" size={13}/></span>
    </button></Tip>
    {current?.src && <button type="button" className="remove-avatar" disabled={busy} onClick={() => { button.current!.focus(); setDone('removed'); void save(() => null); }}>Remove avatar</button>}
    {error && <p role="alert">{error}</p>}
  </>;
}

export function Profile() {
  const data = usePanel(state => state.data);
  if (!data) return null;
  const {projectFor, me, avatar, people, account, cloud} = data;
  const others = people.filter(name => name !== me);
  // Oner Cloud's web app has no Personal project, and no people of its own.
  const personal = projectFor('personal');
  const name = account?.name ?? me;
  return <>
    <h2>Profile</h2>
    {/* Signed in without an answer from Oner Cloud, a change would reach only this computer. */}
    {cloud === 'signed_in' && !account ? <p>Connect to Oner Cloud to change your name or avatar.</p> : <div className="profile">
      <Avatar key={account?.version} name={name} current={account ? account.avatar : avatar}/>
      <NameForm label="Your name" initial={name} taken={personal && others} submit={name => saveProfile({action:'me', name})}/>
    </div>}
    {personal && <><h2>People</h2>
    <p>People you assign local work to. They stay on this computer.</p>
    {others.map(name => <Person key={name} name={name}/>)}
    <NameForm label="Add a person" initial="" clear submit={name => organize({action:'person', name})}/>
    </>}
  </>;
}
