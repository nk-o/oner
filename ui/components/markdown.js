import { Editor, getSchema } from '@tiptap/core';
import { DOMSerializer, Slice } from '@tiptap/pm/model';
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import { Transform } from '@tiptap/pm/transform';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { addRowAfter, addRowBefore, addColumnBefore, addColumnAfter, deleteRow, deleteColumn, deleteTable, selectedRect } from '@tiptap/pm/tables';
import { bareLink } from './link.js';
import { parse, remember, sourceOf, table } from '../project-markdown.mjs';
import { extensions } from './editor-nodes.js';

function bareLinks(doc, resolve) {
  const links = [];
  doc.descendants((node, pos) => {
    if (node.type.spec.code) return false;
    if (!node.isText || node.marks.some(mark => ['link','code'].includes(mark.type.name))) return;
    for (const match of node.text.matchAll(/https?:\/\/[^\s<>]+|(?<![\w~/-])(?:\/project-media\/[^\s<>]+|\/projects(?:[?#][^\s<>]+)?(?![\w/-]|\.[\w/-]))/gi)) {
      const url = bareLink(match[0]);
      const href = resolve(url);
      const from = pos + match.index;
      if (href) links.push({ from, to: from + url.length, url, href });
    }
  });
  return links;
}

let schema, address;
// The text to read, as plain elements. An editor for each comment would freeze a long discussion, and
// a selection could not leave the one it began in.
export function reading(source, resolve) {
  address = resolve;
  schema ??= getSchema(extensions((...link) => address(...link)));
  const doc = schema.nodeFromJSON(parse(source));
  const linked = new Transform(doc);
  for (const { from, to, url } of bareLinks(doc, resolve)) linked.addMark(from, to, schema.marks.link.create({ href: url }));
  const text = DOMSerializer.fromSchema(schema).serializeFragment(linked.doc.content);
  for (const item of text.querySelectorAll('li[data-checked]')) {
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', disabled: true, checked: item.dataset.checked === 'true' });
    const words = document.createElement('div');
    words.append(...item.childNodes);
    box.setAttribute('aria-label', words.firstChild.textContent || 'Task');
    item.append(box, words);
  }
  return text;
}

const tableActions = {
  'Add row above': addRowBefore, 'Add row below': addRowAfter,
  'Add column left': addColumnBefore, 'Add column right': addColumnAfter,
  'Delete row': deleteRow, 'Delete column': deleteColumn, 'Delete table': deleteTable,
};

export function markdown(host, source, onChange, resolve, editable, onFiles, openLink) {
  let last, cache;
  const editor = new Editor({
    element: host, injectCSS: false, editable,
    extensions: extensions(resolve),
    content: parse(source),
    editorProps: {
      attributes: { role: 'textbox', 'aria-label': 'Description', 'aria-multiline': 'true', class: 'prose' },
      decorations({ doc }) {
        if (last !== doc) {
          last = doc;
          cache = DecorationSet.create(doc, bareLinks(doc, resolve).map(({ from, to, href }) =>
            Decoration.inline(from, to, { nodeName:'a', href, target:'_blank', rel:'noreferrer' })));
        }
        return cache;
      },
      clipboardTextSerializer: slice => sourceOf(slice.content),
      handleDOMEvents: {
        click(view, event) {
          const link = event.target.closest('a[href]');
          if (!link || !view.state.selection.empty) return false;
          event.preventDefault();
          window.open(link.href, '_blank', 'noopener,noreferrer');
          return true;
        },
        paste(view, event) {
          if (!editable || !event.clipboardData?.files.length) return false;
          event.preventDefault();
          onFiles([...event.clipboardData.files], view.state.selection.from);
          return true;
        },
        drop(view, event) {
          if (!editable || !event.dataTransfer?.files.length) return false;
          event.preventDefault();
          const target = view.posAtCoords({ left: event.clientX, top: event.clientY });
          onFiles([...event.dataTransfer.files], target?.pos ?? view.state.selection.from);
          return true;
        },
      },
      handleKeyDown(view, event) {
        const { selection, doc } = view.state;
        if (event.key === 'Backspace' && selection.empty && selection.$from.depth === 1 &&
          !selection.$from.parentOffset && doc.resolve(selection.$from.before()).nodeBefore?.type.name === 'embed') {
          view.dispatch(view.state.tr.setSelection(NodeSelection.create(doc, selection.$from.before() - 1)));
          return true;
        }
        if (!editable || event.isComposing || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return false;
        event.stopPropagation();
        openLink();
        return true;
      },
      handlePaste(view, event) {
        const value = event.clipboardData?.getData('text/plain');
        if (!value || view.state.selection.$from.parent.type.spec.code) return false;
        const { state } = view;
        const doc = remember(state.schema.nodeFromJSON(parse(value)));
        const simple = doc.childCount === 1 && doc.firstChild.type.name === 'paragraph';
        const slice = simple ? new Slice(doc.firstChild.content, 0, 0) : new Slice(doc.content, 0, 0);
        view.dispatch(state.tr.replaceSelection(slice).scrollIntoView());
        return true;
      },
    },
    onUpdate: ({ editor }) => onChange(sourceOf(editor.state.doc.content)),
  });
  remember(editor.state.doc);
  function setSource(value) {
    const { state, view } = editor;
    const doc = remember(state.schema.nodeFromJSON(parse(value)));
    const selection = TextSelection.near(doc.resolve(Math.min(doc.content.size, state.selection.head)));
    view.updateState(EditorState.create({ doc, selection, plugins: state.plugins }));
  }
  function insertMedia(pos, href, alt) {
    const { state, view } = editor;
    const tr = closeHistory(state.tr);
    const media = state.schema.nodes.media.create({ href, alt });
    tr.replaceRangeWith(pos, pos, media);
    if (!tr.docChanged) return false;
    view.dispatch(tr);
    return true;
  }
  function insertTable() {
    const { state, view } = editor;
    const node = state.schema.nodeFromJSON(table(Array.from({ length: 3 }, () => ['', '', ''])));
    const tr = state.tr.insert(state.selection.to, node);
    const start = tr.mapping.map(state.selection.to, -1);
    tr.doc.nodesBetween(start, tr.doc.content.size, (child, pos) => {
      if (child === node) tr.setSelection(TextSelection.create(tr.doc, pos + 4));
      return false;
    });
    view.dispatch(tr.scrollIntoView());
  }
  function tableTools() {
    if (!editor.isActive('table')) return [];
    const { top, left, right, map } = selectedRect(editor.state);
    const actions = Object.entries(tableActions).map(([label, action]) => ({
      label, disabled: (action === addRowBefore || action === deleteRow) && !top ||
        action === deleteColumn && right - left === map.width,
      run: () => action(editor.state, editor.view.dispatch),
    }));
    actions.unshift({ label: 'Paragraph after table', disabled: false, run: () => {
      const { table, tableStart } = selectedRect(editor.state);
      const pos = tableStart - 1 + table.nodeSize;
      return editor.commands.insertContentAt(pos, { type: 'paragraph' });
    } });
    return actions;
  }
  return Object.assign(editor, { setSource, insertMedia, insertTable, tableTools });
}
