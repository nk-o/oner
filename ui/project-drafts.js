export async function projectDrafts(profile) {
  const prefix = 'oner:projects:' + profile + ':';
  const sessionKey = prefix + 'tab';
  let tab = sessionStorage.getItem(sessionKey) ?? crypto.randomUUID();
  const recent = new Map();
  // Told apart from the tab, which keeps its name over a reload.
  const page = crypto.randomUUID();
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
  const list = start => Object.keys(localStorage).filter(key => key.startsWith(start)).map(key => {
    try { return { key, value: JSON.parse(localStorage.getItem(key)) }; } catch { return {}; }
  }).filter(entry => entry.value);
  return {
    read: address => list(keyFor(address))[0]?.value,
    recover(address, { includeOwn = false, unavailable = false } = {}) {
      const base = prefix + 'draft:';
      return list(base).flatMap(({ key, value }) => {
        if (!includeOwn && key === keyFor(address) || value.sending === page) return [];
        try {
          const owner = JSON.parse(key.slice(base.length, key.lastIndexOf(':')));
          if (owner.length !== address.length || owner[0] !== address[0] || owner[4] !== address[4]) return [];
          // What one member wrote to their own agent is not for the next one to read.
          if (address[4] === 'agent' && owner[1] !== address[1]) return [];
          if (owner[2] !== address[2] && !(unavailable && value.values.bookmark === address[2])) return [];
          if (owner[3] !== address[3] && !unavailable && !value.privateCopy) return [];
          const own = includeOwn && key === keyFor(owner);
          return [{ ...value, slot: key, previousConnection: owner[1] !== address[1], ...(own && { ownedAddress: owner }) }];
        } catch { return []; }
      }).sort((a, b) => b.time - a.time);
    },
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
    // A recovered draft leaves its old place, unless the tab that wrote it is still open.
    take(slot) {
      void navigator.locks?.request(prefix + slot.slice(slot.lastIndexOf(':') + 1), { ifAvailable: true }, lock => {
        if (lock) localStorage.removeItem(slot);
      });
    },
    saveCopy(address, id, value) {
      localStorage.setItem(keyFor(address, 'copy-' + id), JSON.stringify({ ...value, privateCopy: true, time: Date.now() }));
    },
    // Words on their way to be saved. They are offered only once this page is gone without letting them go.
    hold(address, id, value) { this.saveCopy(address, id, { ...value, sending: page }); },
    release(address, id) { localStorage.removeItem(keyFor(address, 'copy-' + id)); }
  };
}
