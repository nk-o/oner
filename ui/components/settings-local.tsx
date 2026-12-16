import { useEffect, useRef, useState } from 'react';
import { Modal } from './controls';
import { BuildResult, PanelUpdate, request } from './settings-api';

type Files = {
  agents: boolean;
  skills: { name: string; files: { name: string; path: string; editable: boolean }[] }[];
  deleted: { name: string; id: string }[];
};
type Revision = { text: string; hash: string | null };
type FileDraft = Revision & { path: string; saved: string; conflict?: Revision };
type Version = { id: string; at: number };
type Result = { message: string; error?: boolean; lines?: string[] };

const query = (path: string) => '?path=' + encodeURIComponent(path);
const rules = 'AGENTS.md';

export function LocalSkills() {
  const [files, setFiles] = useState<Files>();
  const [file, setFile] = useState<FileDraft>();
  const [versions, setVersions] = useState<Version[]>([]);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [adding, setAdding] = useState('');
  const [filename, setFilename] = useState('');
  const [busy, setBusy] = useState<'loading' | 'saving' | null>('loading');
  const [result, setResult] = useState<Result>();
  const editor = useRef<HTMLTextAreaElement>(null);
  const dirty = file && file.text !== file.saved;
  const [question, setQuestion] = useState<{ text: string; action: string; resolve: (ok: boolean) => void }>();
  const confirm = (text: string, action: string) => new Promise<boolean>(resolve => setQuestion({ text, action, resolve }));
  function answer(ok: boolean) {
    setQuestion(undefined);
    question?.resolve(ok);
  }
  const leave = () => !dirty || confirm(`Discard your changes to ${file.path}?`, 'Discard');
  const refresh = async () => setFiles(await request<Files>('local'));
  const history = async (path: string) => setVersions(await request<Version[]>('local/versions' + query(path)));

  async function act(task: () => Promise<void>) {
    setBusy('loading');
    setResult(undefined);
    try {
      await task();
    } catch (error) {
      setResult({ error: true, message: (error as Error).message });
    } finally {
      setBusy(null);
    }
  }
  useEffect(() => { act(refresh); }, []);

  async function read(path: string, create = false) {
    const revision = create ? { text: '', hash: null } : await request<Revision>('local/file' + query(path));
    setFile({ path, ...revision, saved: revision.text });
    setVersions([]);
    if (!create) await history(path);
    requestAnimationFrame(() => editor.current?.focus());
  }
  async function open(path: string) {
    if (await leave()) act(() => read(path));
  }
  async function save() {
    if (!file || !dirty || busy || file.conflict) return;
    const { path, text, hash } = file;
    setBusy('saving');
    setResult(undefined);
    try {
      const out = await request<{ hash: string; changed: boolean; lines: string[] }>('local/save', { path, text, baseHash: hash });
      // Keep input typed while the build was running.
      setFile(current => current && { ...current, hash: out.hash, saved: text });
      setResult({ message: out.changed ? 'Saved and rebuilt. New sessions pick the change up.' : 'No changes to save.', lines: out.lines });
      try {
        await Promise.all([history(path), refresh()]);
      } catch {
        setResult({ error: true, message: 'Saved and rebuilt. Reload to refresh the file list and history.' });
      }
    } catch (error) {
      const failure = error as Error & { status: number; disk: string; hash: string | null };
      if (failure.status === 409 && typeof failure.disk === 'string') {
        setFile(current => current && { ...current, conflict: { text: failure.disk, hash: failure.hash } });
      } else setResult({ error: true, message: 'Not saved. ' + failure.message });
    } finally {
      setBusy(null);
    }
  }
  function resolve(keep: boolean) {
    if (!file?.conflict) return;
    const { text, hash } = file.conflict;
    setFile({ path: file.path, text: keep ? file.text : text, saved: text, hash });
    editor.current?.focus();
  }
  const confirmation = question && <Modal title={question.action} open onClose={() => answer(false)}>
    <div className="add-file">
      <p>{question.text}</p>
      <div className="actions">
        <button onClick={() => answer(false)}>Cancel</button>
        <button className="primary" onClick={() => answer(true)}>{question.action}</button>
      </div>
    </div>
  </Modal>;
  return <main className="settings-page" id="view-skills">
    <PanelUpdate editing={Boolean(dirty || busy || name || description || adding)}/>
    <div className="settings-scroll"><div className="settings-center" id="local">
      <div className="settings-head"><h1>Local skills</h1><a href="/?view=settings&section=skills">Manage shared skills</a></div>
      {files ? <div className="local-grid">
        <nav className="file-list" aria-label="Local files" inert={!!busy}>
          <button className="file" data-key={rules} aria-current={file?.path === rules} onClick={() => open(rules)}>
            Your rules<small>{files.agents ? 'local/AGENTS.md' : 'Not created yet'}</small>
          </button>
          {files.skills.map(skill => <div key={skill.name} className="skill-block">
            <div className="skill-name"><strong>{skill.name}</strong>
              <button aria-label={'Add a file to ' + skill.name} onClick={() => { setFilename('reference.md'); setAdding(skill.name); }}>Add file</button>
              <button aria-label={'Delete ' + skill.name} onClick={async () => {
                const current = file?.path.startsWith('skills/' + skill.name + '/');
                if (current && !await leave()) return;
                if (!await confirm(`Delete ${skill.name}? Agents will stop receiving it. You can restore it here.`, 'Delete')) return;
                act(async () => {
                  await request('local/delete', { name: skill.name });
                  if (current) setFile(undefined);
                  await refresh();
                });
              }}>Delete</button>
            </div>
            {skill.files.map(f => <button key={f.path} className="file" data-key={f.path} disabled={!f.editable}
              aria-current={file?.path === f.path} onClick={() => open(f.path)}>{f.name}{!f.editable && <small>Not an editable text file</small>}</button>)}
          </div>)}
          <form className="new-skill" onSubmit={async e => {
            e.preventDefault();
            if (!await leave()) return;
            act(async () => {
              const out = await request<{ path: string }>('local/create', { name: name.trim(), description });
              setName('');
              setDescription('');
              await refresh();
              await read(out.path);
            });
          }}>
            <label htmlFor="new-name">New skill</label>
            <input id="new-name" name="name" placeholder="skill-name" required autoComplete="off" spellCheck={false}
              value={name} onChange={e => setName(e.target.value)}/>
            <input name="description" placeholder="What it does and when to use it" aria-label="Description" autoComplete="off"
              value={description} onChange={e => setDescription(e.target.value)}/>
            <button type="submit">Create</button>
          </form>
          {!!files.deleted.length && <div className="deleted"><small>Deleted</small>
            {files.deleted.map(d => <div key={d.id} className="skill-name"><span>{d.name}</span>
              <button aria-label={'Restore ' + d.name} onClick={() => act(async () => {
                await request('local/restore', { id: d.id, name: d.name });
                await refresh();
              })}>Restore</button>
            </div>)}
          </div>}
        </nav>
        <div className="editor-pane">
          {file ? <>
            <div className="settings-head"><code>local/{file.path}</code>
              <button className="primary" id="editor-save" disabled={!!busy || !dirty || !!file.conflict}
                onClick={save}>{busy === 'saving' ? 'Saving…' : 'Save and rebuild'}</button>
            </div>
            {file.conflict && <div className="result error" role="alert">
              This file changed on disk after you opened it.
              <textarea readOnly aria-label="Version on disk" value={file.conflict.text}/>
              <div className="actions">
                <button onClick={() => resolve(false)}>Use the version on disk</button>
                <button onClick={() => resolve(true)}>Keep my text</button>
              </div>
            </div>}
            <textarea id="editor-text" spellCheck={false} aria-label={'Contents of ' + file.path} ref={editor}
              readOnly={busy === 'loading'} value={file.text}
              onChange={e => { setFile({ ...file, text: e.target.value }); setResult(undefined); }}
              onKeyDown={e => {
                if ((e.metaKey || e.ctrlKey) && e.key === 's') {
                  e.preventDefault();
                  save();
                }
              }}/>
            {!!versions.length && <details className="versions"><summary>{versions.length} previous version{versions.length === 1 ? '' : 's'}</summary>
              {versions.map(v => <div key={v.id} className="setting-row">
                <span>{new Date(v.at).toLocaleString()}</span>
                <button disabled={!!busy} onClick={async () => {
                  if (!await leave()) return;
                  act(async () => {
                    const old = await request<{ text: string }>('local/version' + query(file.path) + '&id=' + v.id);
                    setFile({ ...file, text: old.text });
                    setResult({ message: 'Loaded an older version. Save to make it current.' });
                  });
                }}>Load</button>
              </div>)}
            </details>}
          </> : <p>{files.skills.length ? 'Pick a file to edit.' : 'No local skills yet. Create one to start.'}</p>}
          {result && <BuildResult {...result}/>}
        </div>
      </div> : result ? <BuildResult {...result}/> : <p>Reading local skills…</p>}
    </div></div>
    <Modal title={'Add a file to ' + adding} open={!!adding} onClose={() => setAdding('')}>
      <form className="add-file" onSubmit={async e => {
        e.preventDefault();
        if (!await leave()) return;
        setAdding('');
        act(() => read(`skills/${adding}/${filename}`, true));
      }}>
        <label className="setting-field">New file in {adding}
          <input required autoFocus value={filename} onChange={e => setFilename(e.target.value)}/>
        </label>
        <div className="actions"><button type="button" onClick={() => setAdding('')}>Cancel</button><button className="primary">Add file</button></div>
      </form>
      {adding && confirmation}
    </Modal>
    {!adding && confirmation}
  </main>;
}
