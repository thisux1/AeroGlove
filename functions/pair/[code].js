// The door to the pairing rooms of pair/worker.js.
const CODE = /^[a-z2-7]{16}$/
// Besides the site itself, copies of it that run on somebody's own computer.
const LOCAL = /^(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|10(\.\d+){3})$/

function allowed(origin, host) {
  try {
    const from = new URL(origin)
    return from.host === host || LOCAL.test(from.hostname)
  } catch {
    return false
  }
}

export function onRequestGet({ request, env, params }) {
  const url = new URL(request.url)
  if (!CODE.test(params.code) || !['screen', 'phone'].includes(url.searchParams.get('as'))) {
    return new Response(null, { status: 404 })
  }
  if (!allowed(request.headers.get('Origin'), url.host)) return new Response(null, { status: 403 })
  if (request.headers.get('Upgrade') !== 'websocket') return new Response(null, { status: 426 })
  return env.ROOMS.getByName(params.code).fetch(request)
}
