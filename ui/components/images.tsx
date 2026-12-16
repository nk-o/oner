import { useRef, useState } from 'react';
import { Modal } from './controls';
import { useProjects, type ImageRef, type Project } from './model';
import { Portrait } from './rows';
import { usePanel } from './sync';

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

type Target = { project: Project; action: 'logo' | 'avatar'; name: string; current?: ImageRef };

export function ImageButton({project, action, name, current}: Target) {
  const {workspace, workspaceLabel, save, avatar} = useProjects();
  const {sync} = usePanel();
  const team = workspace(project.scope);
  const [dialog, setDialog] = useState<{previous:string|null; version?:string; writer?:string}>();
  const [image, setImage] = useState<string|null>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const logo = action === 'logo';
  const destination = logo ? workspaceLabel(project.scope) ?? 'your team' : team?.name;
  const label = logo ? current?.src ? 'Change logo' : 'Add logo' :
    current?.src ? 'Change avatar' : team ? 'Share avatar' : 'Add avatar';
  const pending = sync.submissions.some(entry => entry.action === action && entry.scope === project.scope &&
    (!logo || entry.body.project === project.id) && entry.state === 'pending');
  const stale = dialog && (dialog.version !== team?.version || dialog.writer !== team?.writer ||
    dialog.previous !== (current?.revision ?? null));
  if (project.scope && (!project.shared || !team || team.readOnly)) return null;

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
      await save({ action, project:project.id, uuid:crypto.randomUUID(), image, previous:dialog.previous }, project);
      close();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(''); }
  }
  return <>
    <button className="image-action" type="button" ref={trigger} disabled={pending} onClick={() => {
      setImage(undefined);
      setError('');
      setDialog({previous:current?.revision ?? null,version:team?.version,writer:team?.writer});
    }}>{pending ? 'Waiting to sync' : label}</button>
    <Modal title={label} open={!!dialog} onClose={() => { if (!busy) close(); }}>
      <div className="image-editor" data-dirty={image !== undefined || undefined}>
        <h2>{label}</h2>
        <small>{team ? 'Shared with ' + destination + ' · Previous images stay in Git history.' : 'Only on this device'}</small>
        <div className="image-choice">
          <canvas ref={canvas} hidden={!image} className={logo ? 'logo' : 'initial'} aria-label="Image preview"/>
          {!image && <Portrait name={name} logo={logo} src={image === null ? undefined : current?.src}/>}
          <div>
            <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={event => {
              const selected = event.target.files?.[0];
              event.target.value = '';
              if (selected) void choose(selected);
            }}/>
            <button disabled={!!busy} onClick={() => file.current?.click()}>Choose image</button>
            {!logo && team && avatar?.src && <button disabled={!!busy} onClick={() => choose(avatar.src!)}>Use personal avatar</button>}
            {current?.src && image !== null && <button className="remove-image" disabled={!!busy}
              onClick={() => { setImage(null); setError(''); }}>{logo ? 'Remove logo' : 'Remove avatar'}</button>}
          </div>
        </div>
        <p role="alert">{stale ? 'This image or workspace changed. Close and reopen to review it.' : error}</p>
        <div className="actions justify-end">
          <button disabled={!!busy} onClick={close}>Cancel</button>
          <button className="primary" disabled={!!busy || stale || image === undefined} onClick={submit}>
            {busy || (image === null ? 'Confirm removal' : team ? 'Share with team' : 'Save image')}
          </button>
        </div>
      </div>
    </Modal>
  </>;
}

export function Profile() {
  const {data} = usePanel();
  if (!data) return null;
  const {projectFor, projects, workspaces, me, avatar} = data;
  function row(project: Project, title: string, name: string, current?: ImageRef) {
    return <div key={project.id} className="setting-row">
      <div className="line"><Portrait name={name} src={current?.src}/><div>{title}
        <small>{project.scope ? name : 'Only on this device'}</small></div></div>
      <ImageButton project={project} action="avatar" current={current} name={name}/>
    </div>;
  }
  return <>
    <h2>Profile</h2>
    {row(projectFor('personal')!, me, me, avatar)}
    {Object.entries(workspaces).map(([scope, team]) => {
      const target = projects.find(p => p.shared && p.scope === scope);
      if (!target || team.readOnly) return null;
      const writer = team.writer;
      return row(target, team.name, writer ?? 'No team name yet', team.ownAvatar);
    })}
  </>;
}
