import { useRef, useState } from 'react';
import { Modal } from './controls';
import { useProjects, type ImageRef, type Project } from './model';
import { Portrait } from './rows';
import { usePanel } from './store';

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
  const {workspace, workspaceLabel, save} = useProjects();
  const team = workspace(project.scope);
  const [dialog, setDialog] = useState<{previous:string|null; version?:string; writer?:string}>();
  const [image, setImage] = useState<string|null>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const logo = action === 'logo';
  const destination = workspaceLabel(project.scope) ?? team?.name;
  const label = logo ? current?.src ? 'Change logo' : 'Add logo' :
    current?.src ? 'Change avatar' : 'Add avatar';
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
    <button className="image-action" type="button" ref={trigger} onClick={() => {
      setImage(undefined);
      setError('');
      setDialog({previous:current?.revision ?? null,version:team?.version,writer:team?.writer});
    }}>{label}</button>
    <Modal title={label} open={!!dialog} onClose={() => { if (!busy) close(); }}>
      <div className="image-editor" data-dirty={image !== undefined || undefined}>
        <h2>{label}</h2>
        <small>{team ? 'Shared with ' + destination : 'Only on this device'}</small>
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
            {current?.src && image !== null && !team && <button className="remove-image" disabled={!!busy}
              onClick={() => { setImage(null); setError(''); }}>{logo ? 'Remove logo' : 'Remove avatar'}</button>}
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

export function Profile() {
  const {data} = usePanel();
  if (!data) return null;
  const {projectFor, me, avatar} = data;
  return <>
    <h2>Profile</h2>
    <div className="setting-row">
      <div className="line"><Portrait name={me} src={avatar?.src}/><div>{me}<small>Only on this device</small></div></div>
      <ImageButton project={projectFor('personal')!} action="avatar" current={avatar} name={me}/>
    </div>
  </>;
}
