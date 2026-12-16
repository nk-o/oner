export async function projectDrafts(profile) {
  const prefix = 'oner:projects:' + profile + ':';
  const sessionKey = prefix + 'tab';
  let tab = sessionStorage.getItem(sessionKey) ?? crypto.randomUUID();
  // Duplicating a tab copies its session storage. Only one live page can own that draft slot.
  const claim = id => !navigator.locks ? Promise.resolve(true) : new Promise(resolve => {
    navigator.locks.request(prefix + id, { ifAvailable: true }, lock => {
      resolve(Boolean(lock));
      if (lock) return new Promise(release => addEventListener('pagehide', release, { once: true }));
    }).catch(() => resolve(false));
  });
  if (!await claim(tab)) {
    tab = crypto.randomUUID();
    await claim(tab);
  }
  sessionStorage.setItem(sessionKey, tab);
  const keyFor = (address, id = tab) => prefix + 'draft:' + JSON.stringify(address) + ':' + id;
  const outgoing = prefix + 'submit:';
  const list = start => Object.keys(localStorage).filter(key => key.startsWith(start)).map(key => {
    try { return { key, value: JSON.parse(localStorage.getItem(key)) }; } catch { return {}; }
  }).filter(entry => entry.value);
  return {
    read: address => list(keyFor(address))[0]?.value,
    others: address => list(keyFor(address, '')).filter(({ key }) => key !== keyFor(address))
      .sort((a, b) => b.value.time - a.value.time).map(({ value }) => value),
    save(address, value) {
      const key = keyFor(address);
      if (value) localStorage.setItem(key, JSON.stringify({ ...value, time: Date.now() }));
      else localStorage.removeItem(key);
    },
    enqueue: change => localStorage.setItem(outgoing + change.operation, JSON.stringify(change)),
    acknowledged: operation => localStorage.removeItem(outgoing + operation),
    submissions: () => list(outgoing).map(({ value }) => value),
  };
}
