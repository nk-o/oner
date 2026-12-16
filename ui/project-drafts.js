export async function projectDrafts(profile) {
  const prefix = 'oner:projects:' + profile + ':';
  const sessionKey = prefix + 'tab';
  let tab = sessionStorage.getItem(sessionKey) ?? crypto.randomUUID();
  const recent = new Map();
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
  addEventListener('pageshow', event => {
    if (!event.persisted) return;
    const previous = tab;
    tab = crypto.randomUUID();
    void claim(tab);
    sessionStorage.setItem(sessionKey, tab);
    const moved = [...recent];
    for (const [address, value] of moved) {
      localStorage.setItem(keyFor(JSON.parse(address)), value);
    }
    if (navigator.locks) {
      void navigator.locks.request(prefix + previous, { ifAvailable: true }, lock => {
        if (!lock) return;
        for (const [address, value] of moved) {
          const key = keyFor(JSON.parse(address), previous);
          if (localStorage.getItem(key) === value) localStorage.removeItem(key);
        }
      });
    }
  });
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
      if (value) {
        const encoded = JSON.stringify({ ...value, time: Date.now() });
        localStorage.setItem(key, encoded);
        recent.set(JSON.stringify(address), encoded);
      } else {
        localStorage.removeItem(key);
        recent.delete(JSON.stringify(address));
      }
    },
    saveCopy(address, id, value) {
      localStorage.setItem(keyFor(address, 'copy-' + id), JSON.stringify({ ...value, time: Date.now() }));
    },
    enqueue: change => localStorage.setItem(outgoing + change.operation, JSON.stringify(change)),
    reject: (change, error) => localStorage.setItem(outgoing + change.operation, JSON.stringify({ ...change, error })),
    acknowledged: operation => localStorage.removeItem(outgoing + operation),
    submissions: () => list(outgoing).map(({ value }) => value),
  };
}
