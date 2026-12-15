import { Editor, Node } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { UndoRedo } from '@tiptap/extensions';
import { Slice, Fragment } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

const Line = Paragraph.extend({
  addAttributes: () => ({ newline: { default: '\n', rendered: false } }),
});

const Media = Node.create({
  name: 'media', inline: true, group: 'inline', atom: true,
  addAttributes: () => ({ source: { default: '', rendered: false } }),
  renderHTML: () => ['span', { class: 'embedded', contenteditable: 'false' }, 'Embedded media'],
});

function lines(source) {
  const parts = source.split(/(\r\n?|\n)/);
  const content = [];
  for (let i = 0; i < parts.length; i += 2) {
    const newline = parts[i - 1] || '\n';
    const text = parts[i];
    const start = /^\s*(`{3,}|~{3,})linear-(?:image|embed)\s*$/i.exec(text);
    let value = /^\s*\{.*"linear-(image|embed)".*\}\s*$/.test(text) ? text : null;
    if (start) {
      for (let j = i + 2; j < parts.length; j += 2) {
        if (parts[j].trim() !== start[1]) continue;
        value = parts.slice(i, j + 1).join('');
        i = j;
        break;
      }
    }
    const nodes = value ? [{ type: 'media', attrs: { source: value } }] : text ? [{ type: 'text', text }] : [];
    content.push({ type: 'paragraph', attrs: { newline }, content: nodes });
  }
  return content;
}

function sourceOf(doc) {
  let text = '';
  doc.forEach((node, pos) => {
    if (pos) text += node.attrs.newline;
    text += node.textBetween(0, node.content.size, '', leaf => leaf.attrs.source);
  });
  return text;
}

export function bareLink(raw) {
  let length = raw.length;
  const extra = {
    ')': raw.split(')').length - raw.split('(').length,
    ']': raw.split(']').length - raw.split('[').length,
  };
  while (length) {
    const last = raw[length - 1];
    if (extra[last] > 0) extra[last]--;
    else if (!'.,!?:;'.includes(last)) break;
    length--;
  }
  return raw.slice(0, length);
}

// Keep the original Markdown as the editable document. Decorations never become stored HTML.
function decorations(doc) {
  const spans = [];
  let fence;
  doc.forEach((node, pos) => {
    const text = node.textBetween(0, node.content.size, '', '\uFFFC');
    const block = name => spans.push(Decoration.node(pos, pos + node.nodeSize, { class: name }));
    const inline = (start, end, attrs) => {
      if (start < end) spans.push(Decoration.inline(pos + start + 1, pos + end + 1, attrs));
    };
    const syntax = (start, end) => inline(start, end, { class: 'syntax' });
    if (fence) {
      block('code-line');
      if (text.trim().startsWith(fence)) fence = null;
      return;
    }
    const start = /^\s*(`{3,}|~{3,})(.*)/.exec(text);
    if (start) {
      fence = start[1];
      block('code-line');
      return;
    }
    const heading = /^#{1,6}\s+/.exec(text);
    if (heading) {
      block('heading');
      syntax(0, heading[0].length);
    }
    for (const match of text.matchAll(/`([^`]+)`|!?\[([^\]]*)\]\((https?:\/\/(?:[^\s()]|\([^)]*\))+)\)|https?:\/\/[^\s<>]+|(?<![\w*/])\*\*(?!\s)([^*]+)(?<!\s)\*\*(?![\w*/])|(?<![\w*/])\*(?!\s)([^*]+)(?<!\s)\*(?![\w*/])/gi)) {
      const [raw, code, label, href, bold, italic] = match;
      const at = match.index;
      const end = at + raw.length;
      if (code || bold || italic) {
        const size = bold ? 2 : 1;
        syntax(at, at + size);
        inline(at + size, end - size, { nodeName: code ? 'code' : bold ? 'strong' : 'em' });
        syntax(end - size, end);
      } else {
        const link = { nodeName: 'a', target: '_blank', rel: 'noreferrer', title: 'Open link' };
        if (href && label) {
          const left = at + raw.indexOf('[') + 1;
          syntax(at, left);
          inline(left, left + label.length, { ...link, href });
          syntax(left + label.length, end);
        } else {
          const url = bareLink(raw);
          inline(at, at + url.length, { ...link, href: href || url });
        }
      }
    }
  });
  return DecorationSet.create(doc, spans);
}

export function markdown(host, source, onChange) {
  let cache, last;
  const editor = new Editor({
    element: host, injectCSS: false,
    extensions: [Document, Line, Text, Media, UndoRedo],
    content: { type: 'doc', content: lines(source) },
    editorProps: {
      attributes: { role: 'textbox', 'aria-label': 'Description', 'aria-multiline': 'true', class: 'prose' },
      decorations({ doc }) {
        if (last !== doc) { last = doc; cache = decorations(doc); }
        return cache;
      },
      clipboardTextSerializer: slice => sourceOf(slice.content),
      handleDOMEvents: {
        click(view, event) {
          const link = event.target.closest('a');
          if (!link || !view.state.selection.empty) return false;
          event.preventDefault();
          window.open(link.href, '_blank', 'noopener,noreferrer');
          return true;
        },
      },
      handlePaste(view, event) {
        const text = event.clipboardData.getData('text/plain');
        if (text) {
          const nodes = lines(text).map(line => view.state.schema.nodeFromJSON(line));
          view.dispatch(view.state.tr.replaceSelection(new Slice(Fragment.from(nodes), 1, 1)).scrollIntoView());
        }
        return true;
      },
    },
    onUpdate: ({ editor }) => onChange(sourceOf(editor.state.doc)),
  });
  const toolbar = document.createElement('div');
  toolbar.className = 'toolbar';
  toolbar.hidden = true;
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', 'Format selection');
  document.body.append(toolbar);
  function format(marker) {
    const { doc, selection: { from, to }, tr } = editor.state;
    const ranges = [];
    doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isText) return;
      const left = Math.max(from, pos);
      const right = Math.min(to, pos + node.nodeSize);
      if (left >= right) return;
      const text = node.text.slice(left - pos, right - pos);
      const wrapped = node.text.slice(0, left - pos).endsWith(marker) && node.text.slice(right - pos).startsWith(marker);
      ranges.push({ left, right, text, wrapped });
    });
    if (!ranges.length) return false;
    for (const { left, right, text, wrapped } of ranges.reverse()) {
      if (wrapped) tr.insertText(text, left - marker.length, right + marker.length);
      else tr.insertText(marker + text + marker, left, right);
    }
    editor.view.dispatch(tr);
    editor.view.focus();
    return true;
  }
  for (const [label, glyph, marker] of [['Bold', 'B', '**'], ['Italic', 'I', '*'], ['Code', '</>', '`']]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('aria-label', label);
    button.textContent = glyph;
    button.onmousedown = e => e.preventDefault();
    button.onclick = () => format(marker);
    toolbar.append(button);
  }
  function position() {
    const { empty, from } = editor.state.selection;
    toolbar.hidden = empty || !(editor.isFocused || toolbar.contains(document.activeElement));
    if (toolbar.hidden) return;
    const rect = editor.view.coordsAtPos(from);
    const panel = host.closest('article').getBoundingClientRect();
    toolbar.hidden = rect.bottom < panel.top || rect.top > panel.bottom;
    toolbar.style.top = (rect.top < 56 ? rect.bottom + 5 : rect.top - 47) + 'px';
    toolbar.style.left = Math.max(8, Math.min(innerWidth - toolbar.offsetWidth - 8, rect.left - 20)) + 'px';
  }
  editor.on('selectionUpdate', position);
  editor.on('focus', position);
  editor.on('blur', () => requestAnimationFrame(position));
  document.addEventListener('scroll', position, true);
  window.addEventListener('resize', position);
  host.addEventListener('keydown', e => {
    if (e.key === 'Escape') toolbar.hidden = true;
    if ((e.ctrlKey || e.metaKey) && !e.isComposing && ['b', 'i'].includes(e.key)) {
      e.preventDefault();
      format(e.key === 'b' ? '**' : '*');
    }
  });
  return editor;
}
