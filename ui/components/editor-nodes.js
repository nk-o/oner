import { Extension, Mark, Node, textblockTypeInputRule, wrappingInputRule } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { Dropcursor, Gapcursor, UndoRedo } from '@tiptap/extensions';
import { tableEditing, tableNodes, goToNextCell } from '@tiptap/pm/tables';

const hidden = value => ({ default: value, rendered: false, parseHTML: () => value });
const attrs = values => () => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, hidden(value)]));
const tags = names => () => names.split(' ').map(tag => ({ tag }));
const tables = tableNodes({ tableGroup: 'block', cellContent: 'paragraph',
  cellAttributes: { align: { default: null, setDOMAttr(value, attrs) { if (value) attrs.style = 'text-align:' + value; } } },
});
const tableExtensions = Object.entries(tables).map(([name, spec]) => Node.create({
  name, content: spec.content, group: spec.group, isolating: spec.isolating,
  addAttributes: () => spec.attrs || {},
  parseHTML: () => spec.parseDOM,
  renderHTML: ({ node }) => name === 'table' ? ['div', { class: 'table-scroll' }, spec.toDOM(node)] : spec.toDOM(node),
}));
const blocks = ['paragraph','heading','quote','codeBlock','rule','embed','orderedList','bulletList','taskList','table'];

const Structure = Extension.create({
  name: 'structure',
  extendNodeSchema: extension => ({ tableRole: tables[extension.name]?.tableRole }),
  addGlobalAttributes: () => [{ types: blocks, attributes: { original: { ...hidden(null), keepOnSplit: false } } }],
  addProseMirrorPlugins: () => [tableEditing()],
  addKeyboardShortcuts() {
    const editor = this.editor;
    const item = () => editor.isActive('taskItem') ? 'taskItem' : 'listItem';
    const cell = direction => goToNextCell(direction)(editor.state, editor.view.dispatch);
    return {
      'Mod-b': () => editor.commands.toggleMark('bold'),
      'Mod-i': () => editor.commands.toggleMark('italic'),
      'Mod-u': () => editor.commands.toggleMark('underline'),
      'Mod-e': () => editor.commands.toggleMark('code'),
      'Mod-Shift-s': () => editor.commands.toggleMark('strike'),
      'Mod-Shift-7': () => editor.commands.toggleList('orderedList','listItem'),
      'Mod-Shift-8': () => editor.commands.toggleList('bulletList','listItem'),
      'Mod-Shift-9': () => editor.commands.toggleList('taskList','taskItem'),
      Enter: () => editor.isActive('table') ? editor.commands.insertContent({ type:'hardBreak' }) :
        editor.commands.splitListItem(item()),
      'Shift-Enter': () => !editor.isActive('codeBlock') && editor.commands.insertContent({ type:'hardBreak' }),
      Tab: () => editor.isActive('table') ? cell(1) : editor.commands.sinkListItem(item()),
      'Shift-Tab': () => editor.isActive('table') ? cell(-1) : editor.commands.liftListItem(item()),
    };
  },
});

const Task = Node.create({
  name: 'taskItem', content: 'paragraph block*', defining: true,
  addAttributes: () => ({ checked: { ...hidden(false), keepOnSplit: false } }),
  renderHTML: ({ node }) => ['li', { 'data-checked': node.attrs.checked }, 0],
  addNodeView() {
    return ({ editor, node, getPos }) => {
      const dom = document.createElement('li');
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.contentEditable = 'false';
      const contentDOM = document.createElement('div');
      dom.append(box, contentDOM);
      function update(next) {
        if (next.type !== node.type) return false;
        box.disabled = !editor.isEditable;
        box.checked = next.attrs.checked;
        box.setAttribute('aria-label', next.firstChild.textContent || 'Task');
        return true;
      }
      update(node);
      box.onmousedown = e => e.preventDefault();
      box.onchange = () => {
        const pos = getPos();
        if (editor.isEditable && pos !== undefined) {
          editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'checked', box.checked));
          editor.view.focus();
        }
      };
      return { dom, contentDOM, update, stopEvent: e => e.target === box };
    };
  },
});

function list(name, tag, find) {
  return Node.create({
    name, group: 'block list', content: name === 'taskList' ? 'taskItem+' : 'listItem+',
    addAttributes: attrs(tag === 'ol' ? { start: 1 } : name === 'taskList' ? { start: null } : {}),
    parseHTML: tags(name === 'taskList' ? 'ul[data-tasks]' : tag),
    renderHTML: ({ node }) => [node.attrs.start != null ? 'ol' : tag, tag === 'ol' ? { start: node.attrs.start } :
      name === 'taskList' ? { 'data-tasks': '', start: node.attrs.start } : {}, 0],
    addInputRules() {
      return [wrappingInputRule({ find, type: this.type, getAttributes: m => tag === 'ol' ? { start: Number(m[1]) } : {} })];
    },
  });
}

function media(resolve) {
  return Node.create({
    name: 'media', inline: true, group: 'inline', atom: true, draggable: true,
    addAttributes: attrs({ href: '', alt: '', title: null }),
    renderHTML({ node }) {
      const { href, alt } = node.attrs;
      const src = resolve(href, true);
      if (!src) return ['span', { class: 'embedded' }, alt || 'Unavailable media'];
      if (!src.startsWith('/project-media/')) return ['a', { href: src, target: '_blank', rel: 'noreferrer' }, alt || src];
      return /\.(mp4|mov|webm)(?:[?#]|$)/.test(src)
        ? ['video', { src, controls: '', 'aria-label': alt || 'Video', preload: 'metadata' }]
        : ['img', { src, alt, loading: 'lazy' }];
    },
  });
}

export function extensions(resolve) {
  return [
    Document, Paragraph, Text, UndoRedo, Dropcursor, Gapcursor, Structure, ...tableExtensions,
    Node.create({
      name: 'heading', group: 'block', content: 'inline*', defining: true,
      addAttributes: attrs({ level: 2 }),
      parseHTML: () => [1,2,3,4,5,6].map(level => ({ tag: 'h' + level, attrs: { level } })),
      renderHTML: ({ node }) => ['h' + node.attrs.level, 0],
      addInputRules() {
        return [textblockTypeInputRule({ find: /^(#{1,6})\s$/, type: this.type, getAttributes: m => ({ level: m[1].length }) })];
      },
    }),
    Node.create({ name: 'quote', group: 'block', content: 'inline*', parseHTML: tags('blockquote'), renderHTML: () => ['blockquote', 0] }),
    Node.create({
      name: 'codeBlock', group: 'block', content: 'text*', marks: '', code: true, defining: true,
      addAttributes: attrs({ info: '', marker: '```', quote: '' }),
      parseHTML: tags('pre'), renderHTML: () => ['pre', ['code', 0]],
    }),
    Node.create({ name: 'rule', group: 'block', parseHTML: tags('hr'), renderHTML: () => ['hr'] }),
    Node.create({ name: 'hardBreak', group: 'inline', inline: true, selectable: false, parseHTML: tags('br'), renderHTML: () => ['br'] }),
    Node.create({ name: 'comment', group: 'inline', inline: true, atom: true, addAttributes: attrs({ source: '' }),
      renderHTML: () => ['span', { class: 'embedded', contenteditable: 'false' }, 'Comment'] }),
    Node.create({ name: 'embed', group: 'block', atom: true, isolating: true,
      renderHTML: () => ['div', { class: 'embedded', contenteditable: 'false' }, 'Embedded media'] }),
    list('bulletList', 'ul', /^[-+*]\s$/), list('orderedList', 'ol', /^(\d+)\.\s$/), list('taskList', 'ul', /^\[ ?\]\s$/),
    Node.create({ name: 'listItem', content: 'paragraph block*', defining: true, parseHTML: tags('li'), renderHTML: () => ['li', 0] }),
    Task, media(resolve),
    Mark.create({
      name: 'link', inclusive: false, addAttributes: attrs({ href: '', title: null }),
      parseHTML: () => [{ tag: 'a[href]', getAttrs: node => {
        const href = node.getAttribute('href');
        return resolve(href) ? { href } : false;
      } }],
      renderHTML: ({ mark }) => ['a', { href: resolve(mark.attrs.href), target: '_blank', rel: 'noreferrer' }, 0],
    }),
    ...Object.entries({ bold: 'strong b', italic: 'em i', strike: 's del', underline: 'u', code: 'code' }).map(([name, names]) =>
      Mark.create({ name, code: name === 'code', excludes: name,
        parseHTML: tags(names), renderHTML: () => [names.split(' ')[0], 0] })),
  ];
}
