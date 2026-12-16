const text = (value, marks = []) => value ? [{ type: 'text', text: value, marks }] : [];
const mark = type => ({ type });
const symbols = { bold: '**', italic: '*', strike: '~~', underline: '<u>' };
const unescape = value => value.replace(/\\([<\\*_`~[\]()!|#>+.-])/g, '$1');

function inline(value, marks = [], depth = 0) {
  if (depth > 12) return text(value, marks);
  const result = [];
  const tokens = /\\[<\\*_`~[\]()!|#>+.-]|(`+)(.+?)\1|(!?)\[((?:\\.|[^\[\]\\])*)\]\(((?:[^\s()\\]|\\.|\([^()]*\))+)(?:\s+"([^"]*)")?\)|<u>(.+?)<\/u>|<br\s*\/?>|(?<![*/_])(\*{1,3}|_{1,3}|~~)(?!\s)(.+?)(?<!\s)\8(?![*/_])/gi;
  let at = 0;
  for (const match of value.matchAll(tokens)) {
    const [raw, ticks, code, image, label, href, title, underlined, marker, content] = match;
    result.push(...text(value.slice(at, match.index), marks));
    if (ticks) result.push(...text(code, [mark('code')]));
    else if (href) {
      const attrs = { href: unescape(href), title: title ?? null };
      if (image) result.push({ type: 'media', attrs: { ...attrs, alt: unescape(label) } });
      else result.push(...inline(label || href, [...marks, { type: 'link', attrs }], depth + 1));
    } else if (marker || underlined) {
      const types = underlined ? ['underline'] : marker === '~~' ? ['strike'] :
        marker.length === 3 ? ['bold', 'italic'] : [marker.length === 2 ? 'bold' : 'italic'];
      result.push(...inline(underlined || content, [...marks, ...types.map(mark)], depth + 1));
    } else if (raw.startsWith('<')) result.push({ type: 'hardBreak' });
    else result.push(...text(raw.slice(1), marks));
    at = match.index + raw.length;
  }
  return result.concat(text(value.slice(at), marks));
}

const paragraph = value => ({ type: 'paragraph', content: inline(value) });
const listLine = /^(\s*)(?:([-*+])|(\d{1,9})[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const listType = match => match[3] ? 'orderedList' : match[4] ? 'taskList' : 'bulletList';
const cells = line => line.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim());

export function table(rows, alignments = []) {
  return { type: 'table', content: rows.map((row, i) => ({
    type: 'table_row', content: row.map((value, j) => ({
      type: i ? 'table_cell' : 'table_header', attrs: { align: alignments[j] ?? null }, content: [paragraph(value)],
    })),
  })) };
}

export function parse(source) {
  const parts = source.split(/(\r\n?|\n)/);
  const lines = parts.filter((_, i) => i % 2 === 0);
  const blocks = [];
  let i = 0;
  function list(start, depth) {
    const type = listType(start);
    const content = [];
    while (i < lines.length) {
      const match = listLine.exec(lines[i]);
      if (!match || match[1].length < start[1].length) break;
      if (match[1].length > start[1].length) {
        if (depth >= 24) break;
        content.at(-1).content.push(list(match, depth + 1));
        continue;
      }
      if (listType(match) !== type) break;
      const task = type === 'taskList';
      content.push({ type: task ? 'taskItem' : 'listItem', attrs: task ? { checked: /x/i.test(match[4]) } : {},
        content: [paragraph(match[5])] });
      i++;
    }
    return { type, attrs: start[3] ? { start: Number(start[3]) } : {}, content };
  }
  while (i < lines.length) {
    const start = i;
    const line = lines[i];
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const fence = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    const item = listLine.exec(line);
    const divider = line.includes('|') && lines[i + 1]?.includes('|') && cells(lines[i + 1]);
    let block;
    if (item) block = list(item, 0);
    else if (fence) {
      const [, marker, info] = fence;
      i++;
      while (i < lines.length && !(lines[i].trim().startsWith(marker) && !lines[i].trim().replaceAll(marker[0], ''))) i++;
      const body = lines.slice(start + 1, i).join('\n');
      if (i < lines.length) i++;
      block = /^linear-(image|embed)$/i.test(info.trim()) ? { type: 'embed' } :
        { type: 'codeBlock', attrs: { info: info.trim(), marker }, content: text(body) };
    } else if (divider && divider.every(cell => /^:?-+:?$/.test(cell)) && divider.length === cells(line).length) {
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
      if (heading) block = { type: 'heading', attrs: { level: heading[1].length }, content: inline(heading[2]) };
      else if (/^>\s?/.test(line)) block = { type: 'quote', content: inline(line.replace(/^>\s?/, '')) };
      else if (/^\s*\{.*"linear-(image|embed)".*\}\s*$/i.test(line)) block = { type: 'embed' };
      else if (/^(---+|___+|\*\*\*+)\s*$/.test(line)) block = { type: 'rule' };
      else block = paragraph(line);
    }
    const raw = parts.slice(start * 2, i * 2 - 1).join('');
    const newline = parts[start * 2 - 1] || parts[1] || '\n';
    block.attrs = { ...block.attrs, original: { raw, newline } };
    blocks.push(block);
  }
  return { type: 'doc', content: blocks };
}

function destination({ href, title }) {
  return '(' + href.replace(/[()\\]/g, '\\$&') + (title ? ' "' + title + '"' : '') + ')';
}

function renderInline(nodes) {
  let output = '';
  const open = [];
  function close(index) {
    while (open.length > index) {
      const { type, attrs } = open.pop();
      output += type === 'link' ? ']' + destination(attrs) : type === 'underline' ? '</u>' : symbols[type];
    }
  }
  for (const node of nodes) {
    const marks = (node.marks ?? []).filter(m => m.type !== 'code');
    let same = 0;
    while (same < open.length && same < marks.length && open[same].type === marks[same].type &&
      (marks[same].type !== 'link' || destination(open[same].attrs) === destination(marks[same].attrs))) same++;
    close(same);
    for (const m of marks.slice(same)) {
      output += m.type === 'link' ? '[' : symbols[m.type];
      open.push(m);
    }
    if (node.type === 'hardBreak') output += '<br>';
    else if (node.type === 'media') output += '![' + node.attrs.alt.replace(/[\\[\]]/g, '\\$&') + ']' + destination(node.attrs);
    else if (node.marks?.some(m => m.type === 'code')) {
      let size = 1;
      for (const [run] of node.text.matchAll(/`+/g)) size = Math.max(size, run.length + 1);
      const ticks = '`'.repeat(size);
      output += ticks + node.text + ticks;
    } else if (!marks.length && !node.text.includes('\\') && inline(node.text).every(part => part.type === 'text' && !part.marks.length)) output += node.text;
    else output += node.text.replace(/[\\*`[\]]|~~|__|<(?=\/?u>|br>)/gi, '\\$&');
  }
  close(0);
  return output;
}

function serialize({ type, content = [], attrs }) {
  switch (type) {
    case 'embed': return '';
    case 'rule': return '---';
    case 'codeBlock': {
      const code = content[0]?.text ?? '';
      let marker = attrs.marker;
      for (const line of code.split('\n')) {
        const run = line.trim();
        if (run.startsWith(marker) && !run.replaceAll(marker[0], '')) marker = run + marker[0];
      }
      return marker + attrs.info + '\n' + code + '\n' + marker;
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
        const prefix = type === 'orderedList' ? (attrs.start + index) + '. ' :
          type === 'taskList' ? item.attrs.checked ? '- [x] ' : '- [ ] ' : '- ';
        return prefix + item.content.map(serialize).join('\n').replaceAll('\n', '\n  ');
      }).join('\n');
    case 'heading': return '#'.repeat(attrs.level) + ' ' + renderInline(content);
    case 'quote': return '> ' + renderInline(content);
    case 'paragraph': return renderInline(content).replace(/^(#{1,6}|>|[-+]|\d+\.) (?=.)/, '\\$&');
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
