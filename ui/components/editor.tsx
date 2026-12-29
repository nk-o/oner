import { Fragment, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Code, Columns2, Heading1, Heading2, Heading3, Image, List, ListChecks, ListOrdered, Pilcrow, Plus, Quote, Redo2, Rows2, SquareCode, Table, Trash2, Undo2, type LucideIcon } from 'lucide-react';
import { Act, Line, Options } from './choose';
import { Icon } from './icons';
import { contentLink, sharedDestination } from '../project-model.mjs';
import { proven } from './server';
import { loadMarkdown, markdownModule, renewToken } from './store';
import { Modal, overlaid, Tip } from './controls';
import { Phone } from './sheet';
import { useProjects, type RecordItem } from './model';

type Editor = ReturnType<typeof import('./markdown.js').markdown>;
type Action = { label: string; run: () => void; disabled?: boolean; active?: boolean };
type Upload = { file: File; pos: number; request?: XMLHttpRequest; progress: number; error?: string };

const signs: Record<string, LucideIcon> = {
  Paragraph: Pilcrow, 'Heading 1': Heading1, 'Heading 2': Heading2, 'Heading 3': Heading3,
  'Bulleted list': List, 'Numbered list': ListOrdered, 'Task list': ListChecks, Quote, 'Code block': SquareCode,
  'Insert table': Table, 'Image or video': Image, Undo: Undo2, Redo: Redo2,
  'Paragraph after table': Pilcrow, 'Add row above': Rows2, 'Add row below': Rows2,
  'Add column left': Columns2, 'Add column right': Columns2, 'Delete row': Rows2, 'Delete column': Columns2, 'Delete table': Trash2,
};

function Actions({label, children, actions, editor}: {
  label: string; children: ReactNode; actions: Action[]; editor: Editor;
}) {
  return <Options label={label} className="editor-menu" position={{collisionPadding: 10}} trigger={<button type="button" aria-label={label}>{children}</button>}
    finalFocus={() => editor.isDestroyed || overlaid('[role=dialog]:not(:has(> .editor-menu))') ? false : editor.view.dom}>
        {actions.map(action => {
          const Sign = signs[action.label];
          return <Fragment key={action.label}>
            {['Bulleted list', 'Insert table', 'Delete row', 'Undo'].includes(action.label) && <Line/>}
            <Act {...action} icon={<Sign size={17}/>} danger={action.label.startsWith('Delete ')} run={() => { action.run(); editor.view.focus(); }}/>
          </Fragment>;
        })}
  </Options>;
}

const marks = [
  ['bold','Bold'], ['italic','Italic'], ['underline','Underline'], ['strike','Strikethrough'], ['code','Code'],
] as const;

function Tools({editor, pick, openLink}: {editor: Editor; pick: () => void; openLink: () => void}) {
  const toolbar = useRef<HTMLDivElement>(null);
  const [,refresh] = useState(0);
  const [dismissed,setDismissed] = useState(!editor.isFocused);
  const { selection } = editor.state;
  const media = 'node' in editor.state.selection && editor.isActive('media');
  const table = editor.isActive('table');
  const show = !dismissed && (table || media || !selection.empty && !('node' in selection) && !editor.isEmpty);
  useLayoutEffect(() => {
    const update = () => refresh(i => i + 1);
    const reveal = () => { setDismissed(false); update(); };
    const close = (e: KeyboardEvent) => {
      editor.view.dom.classList.toggle('keyboard-entry',e.key === 'Tab');
      // An open menu takes Escape even before focus has moved into it.
      if (e.isComposing || (e.target as Element).closest('.menu,.dialog') || overlaid('.menu')) return;
      if (e.key === 'Escape' && toolbar.current) {
        editor.view.focus();
        setDismissed(true);
      } else if (e.key === 'F10' && e.altKey && toolbar.current && editor.isFocused) {
        e.preventDefault();
        toolbar.current.querySelector('button')?.focus();
      }
    };
    const outside = (e: Event) => {
      if (e.type === 'pointerdown') editor.view.dom.classList.remove('keyboard-entry');
      const target = e.target as Element;
      if (!target.closest('.body,.toolbar,.editor-menu,.dialog,.overlay,.o-sheet')) setDismissed(true);
    };
    editor.on('transaction', update).on('selectionUpdate', reveal).on('focus', reveal);
    document.addEventListener('keydown',close,true);
    document.addEventListener('focusin',outside);
    document.addEventListener('pointerdown',outside);
    return () => {
      editor.off('transaction', update).off('selectionUpdate', reveal).off('focus', reveal);
      document.removeEventListener('keydown',close,true);
      document.removeEventListener('focusin',outside);
      document.removeEventListener('pointerdown',outside);
    };
  },[editor]);
  useLayoutEffect(() => {
    const bar = toolbar.current;
    if (!bar) return;
    const host = editor.view.dom;
    const article = host.closest('article')!;
    const page = article.closest('.o-record')!;
    const lead = page.querySelector('.o-lead')!, input = document.querySelector('.o-dock')!;
    function position() {
      if (!bar || editor.isDestroyed) return;
      const bounds = host.getBoundingClientRect();
      const viewport = window.visualViewport;
      const top = Math.max(bounds.top, lead.getBoundingClientRect().bottom, viewport?.offsetTop ?? 0);
      const bottom = Math.min(...[...page.querySelectorAll('.o-under'), input].map(node => node.getBoundingClientRect().top), viewport ? viewport.offsetTop + viewport.height : innerHeight);
      bar.hidden = false;
      if (editor.state.selection !== selection) return;
      const start = editor.view.coordsAtPos(selection.from);
      const end = editor.view.coordsAtPos(selection.to);
      const grid = table ? (editor.view.domAtPos(selection.from).node.parentElement?.closest('table'))?.getBoundingClientRect() : null;
      const above = (grid && grid.top - bar.offsetHeight - 7 >= top ? grid.top : start.top) - bar.offsetHeight - 7;
      const below = (grid && grid.bottom + bar.offsetHeight + 7 <= bottom ? grid.bottom : end.bottom) + 7;
      const dock = !table && !media && above < top && start.top < bottom - 2 * bar.offsetHeight;
      bar.toggleAttribute('data-dock', dock);
      const y = dock ? bottom - bar.offsetHeight - 6 :
        above >= top ? above : below + bar.offsetHeight <= bottom ? below : top;
      bar.hidden = end.bottom < top || start.top > bottom || bottom - top < bar.offsetHeight;
      if (bar.hidden) return;
      bar.style.top = y + 'px';
      const center = dock ? (bounds.left + bounds.right - bar.offsetWidth) / 2 : (start.left + end.right - bar.offsetWidth) / 2;
      const right = bounds.right - bar.offsetWidth;
      const left = Math.min(bounds.left, page.getBoundingClientRect().right - bar.offsetWidth - 8);
      bar.style.left = (table && selection.empty ? right : Math.max(left, Math.min(right, center))) + 'px';
    }
    const controller = new AbortController();
    const options = {signal:controller.signal, capture:true};
    const observer = new ResizeObserver(position);
    observer.observe(article);
    observer.observe(host);
    observer.observe(input);
    document.addEventListener('scroll', position, options);
    window.visualViewport?.addEventListener('resize', position, options);
    position();
    return () => { observer.disconnect(); controller.abort(); };
  });

  const list = (label:string, name:string):Action => ({
    label, active:editor.isActive(name), run:() => editor.commands.toggleList(name, name === 'taskList' ? 'taskItem' : 'listItem'),
  });
  const blocks: Action[] = [
    {label:'Paragraph',run:() => editor.commands.clearNodes()},
    ...[1,2,3].map(level => ({ label:'Heading ' + level, active:editor.isActive('heading',{level}),
      run:() => editor.commands.toggleNode('heading','paragraph',{level}) })),
    list('Bulleted list','bulletList'),list('Numbered list','orderedList'),list('Task list','taskList'),
    {label:'Quote',active:editor.isActive('quote'),run:() => editor.commands.toggleNode('quote','paragraph')},
    {label:'Code block',active:editor.isActive('codeBlock'),run:() => editor.commands.toggleNode('codeBlock','paragraph')},
    {label:'Insert table',run:editor.insertTable},
    {label:'Image or video',run:pick},
  ];
  const history = [
    {label:'Undo',disabled:!editor.can().undo(),run:()=>editor.commands.undo()},
    {label:'Redo',disabled:!editor.can().redo(),run:()=>editor.commands.redo()},
  ];
  const buttons = table ? editor.tableTools() : blocks;
  const anchor = editor.view.dom.closest('article')!.querySelector('.editor-actions')!;
  return <>
    {createPortal(<Actions label="Edit description" editor={editor} actions={[...buttons,...history]}>
      <Plus size={18}/>Insert
    </Actions>,anchor)}
    {show && createPortal(<div ref={toolbar} className="toolbar" role="toolbar" aria-label="Format selection"
      onMouseDown={event => event.preventDefault()}>
      {media ? <>
        <button type="button" onClick={openLink}>Edit media description</button>
        <button type="button" onClick={() => editor.chain().focus().deleteSelection().run()}>Remove</button>
      </> : <>
        <Actions label={table ? 'Table actions' : 'Block type'} editor={editor} actions={buttons}>
          {table ? 'Table' : 'Aa'}<ChevronDown size={14}/>
        </Actions>
        {!selection.empty && <>{marks.map(([name,label]) => <Tip key={name} label={label}>
          <button type="button" aria-label={label} disabled={!editor.can().toggleMark(name)}
            aria-pressed={editor.isActive(name)} onClick={() => editor.chain().focus().toggleMark(name).run()}>
            {name === 'code' ? <Code size={18}/> : <Icon name={name}/>}
          </button>
        </Tip>)}
        <Tip label="Link"><button type="button" aria-label="Link" aria-pressed={editor.isActive('link')} onClick={openLink}>
          <Icon name="link"/>
        </button></Tip></>}
      </>}
    </div>,document.body)}
  </>;
}

function LinkDialog({editor,item,close}: {editor:Editor;item:RecordItem;close:()=>void}) {
  const media = 'node' in editor.state.selection && editor.isActive('media');
  const type = media ? 'media' : 'link', phone = useContext(Phone);
  const initial = editor.getAttributes(type)[media ? 'alt' : 'href'] ?? '';
  const [text,setText] = useState<string>(initial);
  const href = text.trim();
  const valid = media || (!/\s/.test(href) && !!contentLink(href,item));
  function finish() { close(); editor.commands.focus(); }
  function apply() {
    if (!valid) return;
    if (media) editor.commands.updateAttributes(type,{alt:text});
    else if (editor.state.selection.empty && !editor.isActive('link')) {
      editor.commands.insertContent({type:'text',text:href,marks:[{type:'link',attrs:{href}}]});
    } else editor.chain().extendMarkRange('link').setMark('link',{href}).run();
    finish();
  }
  const label = media ? 'Media description' : 'Link address';
  return <Modal title={label} open onClose={finish}>
    <div className="add-file link-editor" data-typed={text !== initial || undefined}>
      <label>{!phone && label}<input autoFocus aria-label={label} value={text} onChange={event=>setText(event.target.value)} onKeyDown={event=>{
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); apply(); }
      }}/></label>
      {!valid && href && <p role="alert">Use an HTTP, HTTPS or Projects link.</p>}
      <div className="actions">
        {!media && editor.isActive('link') && <button type="button" onClick={()=>{
          editor.chain().extendMarkRange('link').unsetMark('link').run(); finish();
        }}>Remove link</button>}
        <button type="button" onClick={finish}>Cancel</button>
        <button type="button" className="primary" disabled={!valid} onClick={apply}>Apply</button>
      </div>
    </div>
  </Modal>;
}

export function Description({item,value,onChange,ready,busy}: {busy?:boolean; item:RecordItem; value:string; onChange?:(value:string)=>void; ready:()=>void}) {
  const host = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [editor,setEditor] = useState<Editor>();
  const [link,setLink] = useState(false);
  const [failed,setFailed] = useState(false);
  const {workspace} = useProjects();
  const team = sharedDestination(item) ? workspace(item.scope)?.version : undefined;
  const uploads = useRef(new Set<Upload>());
  const [,render] = useState(0);
  const refresh = () => render(value => value + 1);
  function cancel(upload:Upload) {
    uploads.current.delete(upload);
    upload.request?.abort();
    refresh();
  }
  function start(instance: Editor, upload: Upload, renewed = false) {
    const params = new URLSearchParams({uuid:item.uuid,project:item.project});
    if (item.scope) params.set('scope',item.scope);
    if (team) params.set('team',team);
    const request = new XMLHttpRequest();
    Object.assign(upload,{request,progress:0,error:undefined});
    request.open('POST','/api/project-media?' + params);
    for (const [header,name] of [['X-Profile','draft-profile'],['X-Token','token']]) {
      request.setRequestHeader(header,document.querySelector<HTMLMetaElement>('meta[name='+name+']')!.content);
    }
    request.responseType = 'json';
    request.upload.onprogress = e => { upload.progress = Math.round(e.loaded / upload.file.size * 100); refresh(); };
    request.onloadend = async () => {
      if (!uploads.current.has(upload) || instance.isDestroyed || request !== upload.request) return;
      if (request.status === 403 && !renewed) {
        try {
          await renewToken();
          if (uploads.current.has(upload) && !instance.isDestroyed && request === upload.request) start(instance,upload,true);
          return;
        } catch { upload.error = 'Reconnect to Oner and retry.'; refresh(); return; }
      }
      const href = request.response?.href;
      if (request.status >= 200 && request.status < 300 && href && contentLink(href,item)?.startsWith('/project-media/') &&
        instance.insertMedia(upload.pos,href,upload.file.name)) uploads.current.delete(upload);
      else upload.error = request.response?.error || 'Could not add this file.';
      refresh();
    };
    if (!upload.file.size || upload.file.size > 50 * 1024 * 1024) {
      upload.error = upload.file.size ? 'File exceeds 50 MiB.' : 'The file is empty.';
    } else void proven().then(() => { if (uploads.current.has(upload) && request === upload.request) request.send(upload.file); },
      () => { upload.error = 'Reconnect to Oner and retry.'; refresh(); });
    refresh();
  }
  function add(instance: Editor, files: File[], pos:number) {
    for (const file of files) {
      const upload = { file, pos, progress:0 };
      uploads.current.add(upload);
      start(instance,upload);
    }
  }
  const active = useRef({value,onChange});
  useLayoutEffect(() => {
    let disposed = false;
    let instance: Editor | undefined;
    Promise.resolve(markdownModule ?? loadMarkdown()).then(({markdown}) => {
      if (disposed) return;
      instance = markdown(host.current, active.current.value, (text:string) => {
        active.current.value = text;
        active.current.onChange?.(text);
      }, (href:string, embedded:boolean) => {
        const path = contentLink(href,item);
        if (embedded && path?.startsWith('/project-media/')) {
          if (path.startsWith('/project-media/team/') && !path.startsWith('/project-media/team/' + item.scope + '/')) return;
          if (path.startsWith('/project-media/personal/') && sharedDestination(item)) return;
        }
        return path;
      }, !!onChange,
      (files:File[],pos:number) => add(instance!,files,pos), ()=>setLink(true));
      instance.on('transaction',({transaction})=>{
        for (const upload of uploads.current) upload.pos = transaction.mapping.map(upload.pos,1);
      });
      setEditor(instance);
    }).catch(() => { if (!disposed) setFailed(true); }).finally(() => { if (!disposed) ready(); });
    return () => {
      disposed = true;
      instance?.destroy();
      for (const upload of uploads.current) cancel(upload);
      setEditor(undefined);
      setLink(false);
    };
  },[item.readOnly,item.scope,item.uuid,item.project,team]);
  useLayoutEffect(() => {
    if (value !== active.current.value && editor && !editor.isDestroyed) {
      for (const upload of uploads.current) cancel(upload);
      editor.setSource(value);
    }
    active.current = {value,onChange};
  });
  return <>
    <input name="description" type="hidden" value={value}/>
    <div className="body" ref={host}/>
    {failed && <p role="alert">Could not load the editor. <a href={location.href} onClick={event => { event.preventDefault(); location.reload(); }}>Reload</a></p>}
    {editor && onChange && <>
      <input hidden ref={picker} type="file" multiple accept="image/png,image/jpeg,image/gif,image/webp,video/mp4,video/webm,video/quicktime"
        onChange={e => { add(editor,[...e.target.files!],editor.state.selection.from); e.target.value=''; }}/>
      {!busy && <Tools editor={editor} pick={()=>picker.current?.click()} openLink={()=>setLink(true)}/>}
      {!busy && link && <LinkDialog editor={editor} item={item} close={()=>setLink(false)}/>}
      {!!uploads.current.size && <div className="uploads">{[...uploads.current].map((upload,i)=><div className="upload" data-dirty="" key={i}>
        <span>{upload.file.name}</span>
        {upload.error ? <><span role="alert">{upload.error}</span>
          <button type="button" onClick={()=>start(editor,upload)}>Retry upload</button></> :
          <progress aria-label="Uploading" value={upload.progress} max={100}/>}
        <button type="button" onClick={()=>cancel(upload)}>Cancel upload</button>
      </div>)}</div>}
    </>}
  </>;
}
