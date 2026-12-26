// A session on this computer is a cookie and a key: the browser keeps the cookie, the page sends the key with every request.
const keys = new Map();
export const withKey = (Cookie) => ({ Cookie, ...(keys.has(Cookie) ? { 'X-Studio-Session-Key': keys.get(Cookie) } : {}) });
// The headers of the session a response of fetch() has started.
export async function sessionOf(response) {
  const [Cookie] = response.headers.get('set-cookie').split(';'), { key } = await response.clone().json();
  if (key) keys.set(Cookie, key);
  return withKey(Cookie);
}
