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
    recover(address, { includeOwn = false, unavailable = false } = {}) {
      const base = prefix + 'draft:';
      return list(base).flatMap(({ key, value }) => {
        if (!includeOwn && key === keyFor(address)) return [];
        try {
          const owner = JSON.parse(key.slice(base.length, key.lastIndexOf(':')));
          if (owner.length !== address.length || owner[0] !== address[0] || owner[4] !== address[4]) return [];
          if (owner[2] !== address[2] && !(unavailable && value.values.bookmark === address[2])) return [];
          if (owner[3] !== address[3] && !unavailable && !value.privateCopy) return [];
          const own = includeOwn && key === keyFor(owner);
          return [{ ...value, previousConnection: owner[1] !== address[1], ...(own && { ownedAddress: owner }) }];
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
    saveCopy(address, id, value) {
      localStorage.setItem(keyFor(address, 'copy-' + id), JSON.stringify({ ...value, privateCopy: true, time: Date.now() }));
    },
    enqueue(change) {
      const order = Math.max(Date.now(), ...list(outgoing).map(({ value }) => value.order + 1));
      localStorage.setItem(outgoing + change.operation, JSON.stringify({ change, order }));
    },
    reject(change, { error, reason }) {
      const key = outgoing + change.operation;
      const raw = localStorage.getItem(key);
      if (raw !== null) localStorage.setItem(key, JSON.stringify({ ...JSON.parse(raw), error, reason }));
    },
    acknowledged: operation => localStorage.removeItem(outgoing + operation),
    submissions: () => list(outgoing).sort((a, b) => a.value.order - b.value.order)
      .map(({ value }) => ({ ...value.change, ...(value.error && { error: value.error, reason: value.reason }) })),
    sequence: (scope, submit) => navigator.locks ? navigator.locks.request(outgoing + scope, submit) : submit(),
  };
}
