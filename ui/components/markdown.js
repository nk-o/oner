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

function closesFence(text, marker) {
  const end = text.trim();
  return end.startsWith(marker) && !end.replaceAll(marker[0], '');
}

function lines(source) {
  const parts = source.split(/(\r\n?|\n)/);
  const content = [];
  let fence;
  for (let i = 0; i < parts.length; i += 2) {
    const newline = parts[i - 1] || '\n';
    const text = parts[i];
    const start = !fence && /^\s*(`{3,}|~{3,})linear-(?:image|embed)\s*$/i.exec(text);
    let value = !fence && /^\s*\{.*"linear-(image|embed)".*\}\s*$/.test(text) ? text : null;
    if (start) {
      for (let j = i + 2; j < parts.length; j += 2) {
        if (!closesFence(parts[j], start[1])) continue;
        value = parts.slice(i, j + 1).join('');
        i = j;
        break;
      }
    }
    if (!value) {
      if (!fence) fence = /^\s*(`{3,}|~{3,})/.exec(text)?.[1];
      else if (closesFence(text, fence)) fence = null;
    }
    const nodes = value ? [{ type: 'media', attrs: { source: value } }] : text ? [{ type: 'text', text }] : [];
    content.push({ type: 'paragraph', attrs: { newline }, content: nodes });
  }
  return content;
}

function sourceOf(doc) {
  let text = '';
  doc.forEach((node, pos) => {
    if (node.isInline) {
      text += node.isText ? node.text : node.attrs.source;
      return;
    }
    if (pos) text += node.attrs.newline;
    node.forEach((child, index) => {
      if (child.isText) text += child.text;
      else {
        if (index) text += node.attrs.newline;
        text += child.attrs.source;
        if (index + child.nodeSize < node.content.size) text += node.attrs.newline;
      }
    });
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
function decorations(doc, resolveLink) {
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
      if (closesFence(text, fence)) fence = null;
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
    for (const match of text.matchAll(/`([^`]+)`|!?\[([^\]]*)\]\(((?:https?:\/\/|\/project-media\/)(?:[^\s()]|\([^)]*\))+|\/projects(?:[?#](?:[^\s()]|\([^)]*\))+)?)\)|https?:\/\/[^\s<>]+|(?<![\w~/-])(?:\/project-media\/[^\s<>]+|\/projects(?:[?#][^\s<>]+)?(?![\w/-]|\.[\w/-]))|(?<![*/])(\*{1,3})(?!\s)([^*]+)(?<!\s)\4(?![*/])/gi)) {
      const [raw, code, label, href, emphasis] = match;
      const at = match.index;
      const end = at + raw.length;
      if (code || emphasis) {
        const size = emphasis?.length || 1;
        syntax(at, at + size);
        inline(at + size, end - size, { nodeName: code ? 'code' : size >= 2 ? 'strong' : 'em', ...(size === 3 && { class: 'italic' }) });
        syntax(end - size, end);
      } else {
        const url = href || bareLink(raw);
        const destination = resolveLink(url);
        if (!destination) continue;
        if (raw.startsWith('!') && destination.startsWith('/project-media/') && /\.(png|jpg|webp|gif)(?:[?#]|$)/.test(destination)) {
          syntax(at, end);
          spans.push(Decoration.widget(pos + end + 1, () => {
            const image = document.createElement('img');
            image.className = 'inline-media';
            image.src = destination;
            image.alt = label;
            image.loading = 'lazy';
            return image;
          }, { key: JSON.stringify([destination, label]) }));
          continue;
        }
        const link = { nodeName: 'a', target: '_blank', rel: 'noreferrer', title: 'Open link', href: destination };
        if (href && label) {
          const left = at + raw.indexOf('[') + 1;
          syntax(at, left);
          inline(left, left + label.length, link);
          syntax(left + label.length, end);
        } else {
          inline(at, href ? end : at + url.length, link);
        }
      }
    }
  });
  return DecorationSet.create(doc, spans);
}

export function markdown(host, source, onChange, resolveLink) {
  let cache, last;
  const editor = new Editor({
    element: host, injectCSS: false,
    extensions: [Document, Line, Text, Media, UndoRedo],
    content: { type: 'doc', content: lines(source) },
    editorProps: {
      attributes: { role: 'textbox', 'aria-label': 'Description', 'aria-multiline': 'true', class: 'prose' },
      decorations({ doc }) {
        if (last !== doc) { last = doc; cache = decorations(doc, resolveLink); }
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
  editor.setSource = value => editor.commands.setContent({ type: 'doc', content: lines(value) }, { emitUpdate: false });
  const toolbar = document.createElement('div');
  const lifecycle = new AbortController();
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
      if (editor.view.nodeDOM(pos)?.parentElement?.closest('.code-line')) return;
      const prefix = doc.resolve(pos).parentOffset ? '' : /^(?:#{1,6}|[-+*>]|\d+\.)\s+/.exec(node.text)?.[0] || '';
      const left = Math.max(from, pos + prefix.length);
      const right = Math.min(to, pos + node.nodeSize);
      if (left >= right) return;
      const text = node.text.slice(left - pos, right - pos);
      const before = node.text.slice(0, left - pos);
      const after = node.text.slice(right - pos);
      const stars = Math.min(before.match(/\**$/)[0].length, after.match(/^\**/)[0].length);
      const wrapped = marker === '`' ? before.endsWith(marker) && after.startsWith(marker) : (stars & marker.length) !== 0;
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
    if (editor.isDestroyed) return;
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
  document.addEventListener('scroll', position, { capture: true, signal: lifecycle.signal });
  window.addEventListener('resize', position, { signal: lifecycle.signal });
  editor.on('destroy', () => {
    lifecycle.abort();
    toolbar.remove();
  });
  host.addEventListener('keydown', e => {
    if (e.key === 'Escape') toolbar.hidden = true;
    if ((e.ctrlKey || e.metaKey) && !e.isComposing && ['b', 'i'].includes(e.key)) {
      e.preventDefault();
      format(e.key === 'b' ? '**' : '*');
    }
  });
  return editor;
}
