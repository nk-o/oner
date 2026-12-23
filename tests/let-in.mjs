// Follows the link in what `oner` printed, as a browser does, and returns the cookie it gets for it.
export async function letIn(output) {
  const answer = await fetch(/http:\/\/127\.0\.0\.1:\d+\/\?key=\S+/.exec(output)[0], { redirect: 'manual' });
  return answer.headers.getSetCookie()[0].split(';')[0];
}

export const fetchWith = cookie => (url, init) => fetch(url, { ...init, headers: { ...init?.headers, Cookie: cookie() } });

// Starts Chromium with the cookies in every page it opens.
export async function launch(chromium, ...cookies) {
  const browser = await chromium.launch();
  const storageState = { origins: [], cookies: cookies.map(cookie => {
    const at = cookie.indexOf('=');
    return { name: cookie.slice(0, at), value: cookie.slice(at + 1), domain: '127.0.0.1', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' };
  }) };
  for (const open of ['newPage', 'newContext']) {
    const original = browser[open].bind(browser);
    browser[open] = options => original({ storageState, ...options });
  }
  return browser;
}
