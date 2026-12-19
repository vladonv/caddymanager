// Summarize the sites of a Caddy JSON config for the "structured" views.
//
// One entry per top-level route of each apps.http server, which is what a
// Caddyfile site block adapts to. Handlers are collected from nested
// subroutes too (`handle`, `route`, `handle_path` blocks), and `root *` is
// taken from the `vars` handler the adapter emits for it.

const MAX_BODY = 50

function truncate(text) {
  const s = String(text)
  return s.length > MAX_BODY ? `${s.slice(0, MAX_BODY)}...` : s
}

function upstreamLabel(upstream) {
  return upstream?.dial || JSON.stringify(upstream)
}

// Walk a handler list, adding to `found` ({kinds: Set, targets: [[kind, target]], others: Set}).
// `ctx.root` carries the site root set by an earlier `vars` handler.
function walkHandlers(handlers, ctx, found) {
  if (!Array.isArray(handlers)) return
  for (const h of handlers) {
    if (!h || typeof h !== 'object') continue
    switch (h.handler) {
      case 'vars':
        if (h.root) ctx.root = h.root
        break
      case 'reverse_proxy': {
        found.kinds.add('Reverse Proxy')
        const ups = Array.isArray(h.upstreams) ? h.upstreams.map(upstreamLabel) : []
        if (!ups.length && h.dynamic_upstreams) ups.push(`dynamic (${h.dynamic_upstreams.source || 'upstreams'})`)
        ups.forEach(u => found.targets.push(['proxy', u]))
        break
      }
      case 'file_server':
        found.kinds.add('File Server')
        found.targets.push(['files', h.root || ctx.root || '(current directory)'])
        break
      case 'static_response': {
        const code = Number(h.status_code)
        const location = h.headers?.Location?.[0]
        if (code >= 300 && code < 400 && location) {
          found.kinds.add('Redirect')
          found.targets.push(['redirect', location])
        } else {
          found.kinds.add('Static Response')
          found.targets.push(['respond', h.body ? truncate(h.body) : `status ${h.status_code || 200}`])
        }
        break
      }
      case 'subroute': {
        // routes of one subroute run in order and share vars set before them
        const sub = { ...ctx }
        for (const r of h.routes || []) walkHandlers(r.handle, sub, found)
        break
      }
      default:
        if (h.handler) found.others.add(h.handler)
    }
  }
}

/**
 * @param {object} config Caddy JSON config
 * @returns {Array<{serverName, hostnames, catchAll, type, upstreamTargets, listen, options, terminal}>}
 *   catchAll: the route has no host matcher; hostnames then holds the listen addresses.
 */
export function extractSites(config) {
  const servers = config?.apps?.http?.servers
  if (!servers || typeof servers !== 'object') return []
  const sites = []
  for (const [serverName, server] of Object.entries(servers)) {
    const listen = Array.isArray(server?.listen) ? server.listen : []
    // Routes without a host matcher belong to the catch-all site (e.g. ":80"):
    // the adapter puts its handle blocks straight at the top level, one route
    // each, so they are merged into one entry, placed where the first one was.
    let catchAll = null
    for (const route of server?.routes || []) {
      const hosts = []
      const options = {}
      for (const matcher of route.match || []) {
        if (Array.isArray(matcher.host)) hosts.push(...matcher.host)
        for (const [key, value] of Object.entries(matcher)) {
          if (key !== 'host') options[key] = JSON.stringify(value)
        }
      }

      if (!hosts.length) {
        if (!catchAll) {
          catchAll = { ctx: {}, found: newFound(), site: { serverName, hostnames: listen.length ? listen : ['(any)'], catchAll: true, listen, options: {} } }
          sites.push(catchAll.site)
        }
        walkHandlers(route.handle, catchAll.ctx, catchAll.found)
        Object.assign(catchAll.site, summarize(catchAll.found))
        continue
      }

      const found = newFound()
      walkHandlers(route.handle, {}, found)
      sites.push({ serverName, hostnames: hosts, catchAll: false, ...summarize(found), listen, options, terminal: route.terminal })
    }
  }
  return sites
}

function newFound() {
  return { kinds: new Set(), targets: [], others: new Set() }
}

function summarize(found) {
  if (!found.kinds.size) {
    return { type: [...found.others][0] || 'Unknown', upstreamTargets: ['No target specified'] }
  }
  const prefixed = found.kinds.size > 1
  return {
    type: [...found.kinds].join(' + '),
    upstreamTargets: [...new Set(found.targets.map(([kind, t]) => (prefixed ? `${kind}: ${t}` : t)))]
  }
}
