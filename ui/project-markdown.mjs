const text = (value, marks = []) => value ? [{ type: 'text', text: value, marks }] : [];
const mark = type => ({ type });
const symbols = { bold: '**', italic: '*', strike: '~~', underline: '<u>' };
const unescape = value => value.replace(/\\([<\\*_`~[\]()!|#>+.-])/g, '$1');

const tags = { strong: 'bold', em: 'italic', s: 'strike', u: 'underline', code: 'code' };
const html = Object.fromEntries(Object.entries(tags).map(([tag, type]) => [type, tag]));

function inline(value, marks = [], depth = 0) {
  if (depth > 12) return text(value, marks);
  const result = [];
  // A plain address is read whole, so the _ in it marks nothing.
  const tokens = /https?:\/\/[^\s<>*~`[\]()\\]+|<!--[\s\S]*?(?:-->|$)|\\[<\\*_`~[\]()!|#>+.-]|(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)|(!?)\[((?:\\.|[^\[\]\\])*)\]\([ \t]*(<[^<>\n]+>|(?:[^\s()\\]|\\.|\([^()]*\))+)(?:[ \t]+("[^"]*"|'[^']*'|\([^()]*\)))?[ \t]*\)|<(strong|em|s|u|code)>((?:\\.|[^\\])+?)<\/\7>|<br\s*\/?>|(?<![*_/])(\*{1,3}|(?<!\w)_{1,3}|~~)(?!\s)(.+?)(?<!\s)\9(?![*/_])/gi;
  let at = 0;
  for (const match of value.matchAll(tokens)) {
    const [raw, ticks, code, image, label, href, title, tag, body, marker, content] = match;
    if (/^http/i.test(raw)) continue;
    result.push(...text(value.slice(at, match.index), marks));
    if (ticks) {
      const padded = code.startsWith(' ') && code.endsWith(' ') && code.trim();
      result.push(...text(padded ? code.slice(1, -1) : code, [...marks, mark('code')]));
    } else if (href) {
      const target = href.startsWith('<') && href.endsWith('>') ? href.slice(1, -1) : href;
      const attrs = { href: unescape(target), title: title?.slice(1, -1) ?? null };
      if (image) result.push({ type: 'media', attrs: { ...attrs, alt: unescape(label) } });
      else result.push(...inline(label || href, [...marks, { type: 'link', attrs }], depth + 1));
    } else if (tag?.toLowerCase() === 'code') {
      result.push(...text(body.replace(/\\([\\[\]<])/g, '$1').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&#91;', '[').replaceAll('&#93;', ']').replaceAll('&amp;', '&'), [...marks, mark('code')]));
    } else if (marker || tag) {
      const types = tag ? [tags[tag.toLowerCase()]] : marker === '~~' ? ['strike'] :
        marker.length === 3 ? ['bold', 'italic'] : [marker.length === 2 ? 'bold' : 'italic'];
      result.push(...inline(body || content, [...marks, ...types.map(mark)], depth + 1));
    } else if (raw.startsWith('<!--')) {
      if (raw.endsWith('-->')) result.push({ type: 'comment', attrs: { source: raw } });
      else result.push(...text(raw, marks));
    } else if (raw.startsWith('<')) result.push({ type: 'hardBreak' });
    else result.push(...text(raw.slice(1), marks));
    at = match.index + raw.length;
  }
  return result.concat(text(value.slice(at), marks));
}

const fenceLine = /^(\s*(?:>\s*)*)(`{3,}(?!`)(?!.*`)|~{3,})(.*)$/;
const closes = (line, marker) => line.startsWith(marker) && !line.replaceAll(marker[0], '');
const paragraph = value => ({ type: 'paragraph', content: inline(value) });
const listLine = /^(\s*)(?:([-*+])|(\d{1,9})[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const listType = match => match[4] ? 'taskList' : match[3] ? 'orderedList' : 'bulletList';
const cells = line => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|', '|'));

export function table(rows, alignments = []) {
  return { type: 'table', content: rows.map((row, i) => ({
    type: 'table_row', content: row.map((value, j) => ({
      type: i ? 'table_cell' : 'table_header', attrs: { align: alignments[j] ?? null }, content: [paragraph(value)],
    })),
  })) };
}

export function parse(source, depth = 0) {
  const parts = source.split(/(\r\n?|\n)/);
  const lines = parts.filter((_, i) => i % 2 === 0);
  const blocks = [];
  const lastCommentEnd = lines.findLastIndex(line => line.includes('-->'));
  let i = 0;
  function readText(first, indent = 0) {
    let line = first;
    while (i <= lastCommentEnd && line.lastIndexOf('<!--') > line.lastIndexOf('-->')) {
      let close = i;
      while (!lines[close].includes('-->')) close++;
      for (const part of lines.slice(i, close + 1)) {
        line += '\n' + (part.startsWith(' '.repeat(indent)) ? part.slice(indent) : part);
      }
      i = close + 1;
    }
    return line;
  }
  function list(start) {
    const type = listType(start);
    const content = [];
    const indent = start[1].length;
    const numbered = !!start[3];
    while (i < lines.length) {
      const match = listLine.exec(lines[i]);
      if (!match || match[1].length !== indent || listType(match) !== type || !!match[3] !== numbered) break;
      const task = type === 'taskList';
      const fence = fenceLine.test(match[5]);
      i++;
      const markerWidth = indent + (numbered ? match[3].length + 2 : 2);
      const children = [paragraph(fence ? '' : readText(match[5], markerWidth))];
      const continuation = fence ? [match[5]] : [];
      let width;
      while (i < lines.length) {
        let next = i;
        while (next < lines.length && !lines[next].trim()) next++;
        if (next === lines.length || lines[next].search(/\S/) <= indent) break;
        width ??= Math.min(markerWidth, lines[next].search(/\S/));
        while (i < next) { continuation.push(''); i++; }
        const current = lines[i++];
        continuation.push(current.slice(Math.min(width, current.search(/\S/))));
      }
      if (continuation.length) children.push(...parse(continuation.join('\n'), depth + 1).content);
      content.push({ type: task ? 'taskItem' : 'listItem', attrs: task ? { checked: /x/i.test(match[4]) } : {},
        content: children });
    }
    return { type, attrs: numbered ? { start: Number(start[3]) } : {}, content };
  }
  while (i < lines.length) {
    const start = i;
    const line = lines[i];
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const fence = fenceLine.exec(line);
    const item = listLine.exec(line);
    const divider = line.includes('|') && lines[i + 1]?.includes('|') && cells(lines[i + 1]);
    let block;
    if (fence) {
      const [, prefix, marker, info] = fence;
      const quote = prefix.includes('>') ? prefix : '';
      const levels = quote.split('>').length - 1;
      const body = [];
      i++;
      while (i < lines.length) {
        let value = lines[i];
        let level = 0;
        while (level < levels && /^\s*>/.test(value)) {
          value = value.replace(/^\s*> ?/, '');
          level++;
        }
        if (level < levels) break;
        i++;
        if (closes(value.trim(), marker)) break;
        body.push(value);
      }
      block = /^linear-(image|embed)$/i.test(info.trim()) ? { type: 'embed' } :
        { type: 'codeBlock', attrs: { info: info.trim(), marker, quote }, content: text(body.join('\n')) };
    } else if (item && depth < 24) block = list(item);
    else if (divider && divider.every(cell => /^:?-+:?$/.test(cell)) && divider.length === cells(line).length) {
      const rows = [cells(line)];
      i += 2;
      while (i < lines.length && lines[i].includes('|')) {
        const row = cells(lines[i]);
        if (row.length !== divider.length) break;
        rows.push(row);
        i++;
      }
      block = table(rows, divider.map(cell => cell.endsWith(':') ? cell.startsWith(':') ? 'center' : 'right' :
        cell.startsWith(':') ? 'left' : null));
    } else {
      i++;
      if (heading) block = { type: 'heading', attrs: { level: heading[1].length }, content: inline(readText(heading[2])) };
      else if (/^>\s?/.test(line)) block = { type: 'quote', content: inline(readText(line.replace(/^>\s?/, ''))) };
      else if (/^\s*\{.*"linear-(image|embed)".*\}\s*$/i.test(line)) block = { type: 'embed' };
      else if (/^(---+|___+|\*\*\*+)\s*$/.test(line)) block = { type: 'rule' };
      else block = paragraph(readText(line));
    }
    const raw = parts.slice(start * 2, i * 2 - 1).join('');
    const newline = parts[start * 2 - 1] || parts[1] || '\n';
    block.attrs = { ...block.attrs, original: { raw, newline } };
    blocks.push(block);
  }
  return { type: 'doc', content: blocks };
}

function destination({ href, title }) {
  const url = /\s/.test(href) ? '<' + href + '>' : href.replace(/[()\\]/g, '\\$&');
  const delimiter = title?.includes('"') ? "'" : '"';
  return '(' + url + (title ? ' ' + delimiter + title + delimiter : '') + ')';
}

function renderInline(nodes) {
  // Adjacent or overlapping marks and marked spaces have ambiguous Markdown delimiters.
  const explicit = nodes.some(({ text, marks }, i) => marks?.length &&
    (/^\s|\s$/.test(text) || nodes[i - 1]?.marks?.length || /[*/_`]$/.test(nodes[i - 1]?.text) ||
     /^[*/_`]/.test(nodes[i + 1]?.text) || marks.some(m => m.type === 'code') && (marks.length > 1 || text?.includes('`'))));
  let output = '';
  const open = [];
  function close(index) {
    while (open.length > index) {
      const { type, attrs } = open.pop();
      output += type === 'link' ? ']' + destination(attrs) : explicit || type === 'underline' ? '</' + html[type] + '>' : symbols[type];
    }
  }
  for (const node of nodes) {
    const marks = (node.type === 'text' ? node.marks ?? [] : []).filter(m => explicit || m.type !== 'code');
    let same = 0;
    while (same < open.length && same < marks.length && open[same].type === marks[same].type &&
      (marks[same].type !== 'link' || destination(open[same].attrs) === destination(marks[same].attrs))) same++;
    close(same);
    for (const m of marks.slice(same)) {
      output += m.type === 'link' ? '[' : explicit ? '<' + html[m.type] + '>' : symbols[m.type];
      open.push(m);
    }
    if (node.type === 'hardBreak') output += '<br>';
    else if (node.type === 'comment') output += node.attrs.source;
    else if (node.type === 'media') output += '![' + node.attrs.alt.replace(/[\\[\]]/g, '\\$&') + ']' + destination(node.attrs);
    else if (node.marks?.some(m => m.type === 'code')) {
      output += explicit ? node.text.replaceAll('\\', '\\\\').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
        .replaceAll('[', '&#91;').replaceAll(']', '&#93;') : '`' + node.text + '`';
    } else if (!marks.length && !node.text.includes('\\') && inline(node.text).every(part => part.type === 'text' && !part.marks.length)) output += node.text;
    else output += node.text.replace(/[\\*_`~[\]<]/g, '\\$&');
  }
  close(0);
  return output;
}

function serialize({ type, content = [], attrs }) {
  switch (type) {
    case 'embed': return attrs.original?.raw ?? '';
    case 'rule': return '---';
    case 'codeBlock': {
      const code = content[0]?.text ?? '';
      let marker = attrs.marker;
      for (const line of code.split('\n')) {
        const run = line.trim();
        if (run.startsWith(marker) && !run.replaceAll(marker[0], '')) marker = run + marker[0];
      }
      return [marker + attrs.info, ...code.split('\n'), marker].map(line => attrs.quote + line).join('\n');
    }
    case 'table': {
      const rows = content.map(row => row.content.map(cell => cell.content.map(serialize).join('<br>').replaceAll('|', '\\|')));
      const rules = { left: ':---', right: '---:', center: ':---:' };
      rows.splice(1, 0, content[0].content.map(cell => rules[cell.attrs.align] ?? '---'));
      return rows.map(row => '| ' + row.join(' | ') + ' |').join('\n');
    }
    case 'orderedList':
    case 'bulletList':
    case 'taskList':
      return content.map((item, index) => {
        const number = type === 'orderedList' || attrs.start != null;
        const marker = number ? (attrs.start + index) + '. ' : '- ';
        const prefix = marker + (type === 'taskList' ? item.attrs.checked ? '[x] ' : '[ ] ' : '');
        return prefix + item.content.map(serialize).join('\n').replaceAll('\n', '\n' + ' '.repeat(marker.length));
      }).join('\n');
    case 'heading': return '#'.repeat(attrs.level) + ' ' + renderInline(content);
    case 'quote': return '> ' + renderInline(content);
    case 'paragraph': return renderInline(content)
      .replace(/^(\s*)(?=~~~|`{3}|---+\s*$|___+\s*$|\*{3,}\s*$|>|(?:#{1,6}|[-+*])\s)/, '$1\\')
      .replace(/^(\s*\d{1,9})([.)])(?=\s)/, '$1\\$2');
    default: return content.map(serialize).join('\n');
  }
}

// Compare parsed nodes, since ProseMirror may reorder marks or merge adjacent text on import.
const originals = new WeakMap();
export function remember(doc) {
  doc.forEach(block => {
    if (block.attrs.original) originals.set(block.attrs.original, block);
  });
  return doc;
}

export function sourceOf(fragment) {
  if (fragment.firstChild?.isInline) return renderInline(fragment.toJSON());
  let value = '';
  fragment.forEach((block, pos) => {
    const { original } = block.attrs;
    const newline = original?.newline ?? '\n';
    if (pos) value += newline;
    value += originals.get(original)?.eq(block) ? original.raw : serialize(block.toJSON()).replaceAll('\n', newline);
  });
  return value;
}
