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
