const crypto = require('crypto');
const siteModel = require('../models/caddySite');
const caddyServersRepository = require('../repositories/caddyServersRepository');
const caddyService = require('./caddyService');
const { splitCaddyfile, CaddyfileSyntaxError } = require('../utils/caddyfileSplitter');

/**
 * Sites: Caddyfile blocks attached to servers. A server in "sites" mode runs
 * the composition of its enabled sites:
 *
 *   global options (at most one) + snippets + sites
 *     -> one Caddyfile -> POST /adapt on that server -> POST /load
 *
 * Caddy itself merges the site blocks (ports, TLS, redirects), which is why
 * sites are kept as Caddyfile text rather than JSON fragments.
 */

class SiteError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.name = 'SiteError';
    this.status = status;
    this.extra = extra;
  }
}

const KIND_ORDER = { global: 0, snippet: 1, site: 2 };
const DEFAULT_ADMIN = 'localhost:2019';

function assertSupported() {
  if (!siteModel.supported) {
    throw new SiteError(501, 'Sites are supported only with DB_ENGINE=sqlite');
  }
}

/** JSON with object keys sorted, so equal configs hash equally. */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort()
      .map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

function configHash(config) {
  return crypto.createHash('sha256').update(canonicalJson(config ?? null)).digest('hex');
}

/** Address the admin API of a JSON config listens on ('off' if disabled). */
function adminListen(config) {
  if (config?.admin?.disabled) return 'off';
  return config?.admin?.listen || DEFAULT_ADMIN;
}

/**
 * Check that text is exactly one top-level block and return its kind/name.
 * @param {string} caddyfile
 * @param {string} [kind] expected kind
 */
function parseSiteText(caddyfile, kind) {
  if (typeof caddyfile !== 'string' || caddyfile.trim() === '') {
    throw new SiteError(400, 'caddyfile is required');
  }
  let blocks;
  try {
    ({ blocks } = splitCaddyfile(caddyfile));
  } catch (err) {
    if (err instanceof CaddyfileSyntaxError) throw new SiteError(400, err.message, { line: err.line });
    throw err;
  }
  if (blocks.length !== 1) {
    throw new SiteError(400, `A site must contain exactly one block, found ${blocks.length}` +
      (blocks.length ? `: ${blocks.map(b => `${b.kind} "${b.name}"`).join(', ')}` : ''));
  }
  const block = blocks[0];
  if (kind && kind !== block.kind) {
    throw new SiteError(400, `Declared kind "${kind}" but the text is a ${block.kind} block`);
  }
  return block;
}

async function getServer(serverId) {
  const server = await caddyServersRepository.findById(serverId);
  if (!server) throw new SiteError(404, 'Server not found');
  return server;
}

function getSiteOr404(siteId) {
  const site = siteModel.findById(siteId);
  if (!site) throw new SiteError(404, 'Site not found');
  return site;
}

/**
 * A server can use at most one enabled global options block.
 * @param {string|number} serverId
 * @param {object} site the site about to be enabled on it
 */
function assertNoSecondGlobal(serverId, site) {
  if (site.kind !== 'global') return;
  const other = siteModel.findByServer(serverId, { enabledOnly: true })
    .find(s => s.kind === 'global' && s.id !== String(site.id));
  if (other) {
    throw new SiteError(409,
      `Server already has an enabled global options block: "${other.name}" (id ${other.id})`);
  }
}

async function normalizeLinks(links) {
  if (links === undefined) return undefined;
  if (!Array.isArray(links)) throw new SiteError(400, 'servers must be an array');
  const out = [];
  const seen = new Set();
  for (const l of links) {
    const serverId = typeof l === 'object' ? l.serverId : l;
    if (serverId === undefined || serverId === null || serverId === '') {
      throw new SiteError(400, 'servers[].serverId is required');
    }
    await getServer(serverId);
    if (seen.has(String(serverId))) continue;
    seen.add(String(serverId));
    out.push({ serverId: Number(serverId), enabled: typeof l === 'object' ? l.enabled !== false : true });
  }
  return out;
}

/**
 * Build the Caddyfile of a server from its enabled sites.
 * @returns {{caddyfile: string, segments: Array<{siteId, name, kind, startLine, endLine}>}}
 *   startLine/endLine: 1-based lines of the site's own text in the result
 */
function compose(sites) {
  const ordered = [...sites].sort((a, b) =>
    (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || a.name.localeCompare(b.name) || (Number(a.id) - Number(b.id)));
  const globals = ordered.filter(s => s.kind === 'global');
  if (globals.length > 1) {
    throw new SiteError(409, `More than one global options block enabled: ${globals.map(g => `"${g.name}"`).join(', ')}`);
  }

  const out = [];
  const segments = [];
  let line = 0;
  for (const site of ordered) {
    const text = site.caddyfile.replace(/\r\n/g, '\n').replace(/\s+$/, '');
    // Caddy requires the global options block to be the first thing in the
    // file, so it gets no header comment
    if (site.kind !== 'global') {
      out.push(`# ---- caddymanager ${site.kind} "${site.name}" (id ${site.id}) ----`);
      line++;
    }
    const count = text.split('\n').length;
    segments.push({ siteId: String(site.id), name: site.name, kind: site.kind, startLine: line + 1, endLine: line + count });
    out.push(text, '');
    line += count + 1;
  }
  return { caddyfile: out.join('\n'), segments };
}

/** Map "Caddyfile:N" in a Caddy message to the site that owns line N. */
function locate(message, segments) {
  const m = /Caddyfile:(\d+)/.exec(message || '');
  if (!m) return null;
  const n = Number(m[1]);
  const seg = segments.find(s => n >= s.startLine && n <= s.endLine);
  if (!seg) return { line: n };
  return { siteId: seg.siteId, name: seg.name, kind: seg.kind, line: n - seg.startLine + 1 };
}

function caddyErrorMessage(err) {
  return err.response?.data?.error || err.message;
}

/** Caddyfile -> JSON with the server's own Caddy (POST /adapt). */
async function adapt(server, composed) {
  const client = caddyService.createAxiosInstance(server);
  try {
    const { data } = await client.post('/adapt', composed.caddyfile, {
      headers: { 'Content-Type': 'text/caddyfile' }
    });
    return {
      config: data.result,
      warnings: (data.warnings || []).map(w => ({
        message: w.message,
        directive: w.directive,
        ...(locate(`Caddyfile:${w.line}`, composed.segments) || {})
      }))
    };
  } catch (err) {
    if (!err.response) throw new SiteError(502, `Cannot reach Caddy admin API: ${err.message}`);
    const message = caddyErrorMessage(err);
    const where = locate(message, composed.segments);
    const prefix = where?.name ? `${where.kind} "${where.name}", line ${where.line}: ` : '';
    throw new SiteError(422, `${prefix}${message}`, { location: where });
  }
}

async function runningConfig(server) {
  const client = caddyService.createAxiosInstance(server);
  try {
    const { data } = await client.get('/config/');
    return data;
  } catch (err) {
    throw new SiteError(502, `Cannot read the running config: ${caddyErrorMessage(err)}`);
  }
}

const siteService = {
  SiteError,
  configHash,

  /**
   * Drift of a sites-mode server, given the config it is running now.
   * @returns {boolean|null} null when it was never applied (nothing to compare)
   */
  driftOf(server, runningConfig) {
    if (server.mode !== 'sites' || !server.lastAppliedHash) return null;
    return configHash(runningConfig) !== server.lastAppliedHash;
  },

  listSites() {
    assertSupported();
    return siteModel.findAll();
  },

  getSite(siteId) {
    assertSupported();
    return getSiteOr404(siteId);
  },

  async createSite(data, user) {
    assertSupported();
    const block = parseSiteText(data.caddyfile, data.kind);
    const links = (await normalizeLinks(data.servers)) || [];
    const name = (data.name || '').trim() || block.name;

    return siteModel.transaction(() => {
      const site = siteModel.create({
        name, kind: block.kind, caddyfile: data.caddyfile, description: data.description, locked: !!data.locked
      });
      for (const l of links) {
        if (l.enabled) assertNoSecondGlobal(l.serverId, site);
        siteModel.setLink(site.id, l.serverId, l.enabled);
      }
      return siteModel.findById(site.id);
    });
  },

  async updateSite(siteId, data, user) {
    assertSupported();
    const site = getSiteOr404(siteId);
    const update = {};
    if (data.caddyfile !== undefined) {
      const block = parseSiteText(data.caddyfile, data.kind || undefined);
      update.caddyfile = data.caddyfile;
      update.kind = block.kind;
    } else if (data.kind !== undefined && data.kind !== site.kind) {
      throw new SiteError(400, 'kind follows from the text; change caddyfile instead');
    }
    if (data.name !== undefined) {
      if (!String(data.name).trim()) throw new SiteError(400, 'name must not be empty');
      update.name = String(data.name).trim();
    }
    if (data.description !== undefined) update.description = data.description;
    if (data.locked !== undefined) update.locked = !!data.locked;

    const links = await normalizeLinks(data.servers);
    if (site.locked && data.locked !== false && links) {
      const kept = new Set(links.filter(l => l.enabled).map(l => String(l.serverId)));
      const dropped = site.servers.filter(s => s.enabled && !kept.has(s.serverId));
      if (dropped.length) {
        throw new SiteError(409, 'Site is locked: it cannot be detached or disabled; unlock it first');
      }
    }

    return siteModel.transaction(() => {
      siteModel.update(siteId, update, user);
      const updated = siteModel.findById(siteId);
      const enabledOn = links ? links.filter(l => l.enabled).map(l => l.serverId)
        : updated.servers.filter(s => s.enabled).map(s => s.serverId);
      for (const serverId of enabledOn) assertNoSecondGlobal(serverId, updated);
      if (links) siteModel.replaceLinks(siteId, links);
      return siteModel.findById(siteId);
    });
  },

  deleteSite(siteId) {
    assertSupported();
    const site = getSiteOr404(siteId);
    if (site.locked) throw new SiteError(409, 'Site is locked; unlock it before deleting');
    return siteModel.delete(siteId);
  },

  /** Attach a site to a server, or enable/disable it there. */
  async setSiteServer(siteId, serverId, enabled = true) {
    assertSupported();
    const site = getSiteOr404(siteId);
    await getServer(serverId);
    if (site.locked && !enabled) {
      throw new SiteError(409, 'Site is locked: it cannot be disabled; unlock it first');
    }
    if (enabled) assertNoSecondGlobal(serverId, site);
    siteModel.setLink(siteId, serverId, enabled);
    return siteModel.findById(siteId);
  },

  async removeSiteServer(siteId, serverId) {
    assertSupported();
    const site = getSiteOr404(siteId);
    if (site.locked) throw new SiteError(409, 'Site is locked: it cannot be detached; unlock it first');
    if (!siteModel.removeLink(siteId, serverId)) {
      throw new SiteError(404, 'Site is not attached to this server');
    }
    return siteModel.findById(siteId);
  },

  async listServerSites(serverId) {
    assertSupported();
    await getServer(serverId);
    return siteModel.findByServer(serverId);
  },

  /** Drop the links of a deleted server. No-op without sites support. */
  removeServerLinks(serverId) {
    if (!siteModel.supported) return 0;
    return siteModel.removeServerLinks(serverId);
  },

  /**
   * Compose and adapt without applying; compare with the running config.
   */
  async preview(serverId) {
    assertSupported();
    const server = await getServer(serverId);
    const sites = siteModel.findByServer(serverId, { enabledOnly: true });
    const composed = compose(sites);
    const result = {
      mode: server.mode,
      sites: composed.segments,
      caddyfile: composed.caddyfile,
      config: null,
      warnings: [],
      error: null,
      running: null,
      inSync: null,
      driftFromLastApplied: null,
      lastAppliedAt: server.lastAppliedAt || null
    };
    if (sites.length > 0) {
      try {
        const adapted = await adapt(server, composed);
        result.config = adapted.config;
        result.warnings = adapted.warnings;
      } catch (err) {
        if (!(err instanceof SiteError) || err.status === 502) throw err;
        result.error = { message: err.message, location: err.extra.location || null };
      }
    }
    result.running = await runningConfig(server);
    const runningHash = configHash(result.running);
    if (result.config) result.inSync = runningHash === configHash(result.config);
    if (server.lastAppliedHash) {
      result.driftFromLastApplied = runningHash !== server.lastAppliedHash;
      if (server.configDrift !== result.driftFromLastApplied) {
        await caddyServersRepository.findByIdAndUpdate(serverId, { configDrift: result.driftFromLastApplied }, { new: true });
      }
    }
    return result;
  },

  /**
   * Compose, adapt and load the server's sites.
   * @param {{force?: boolean}} options force: apply even if the admin API
   *   address would change
   */
  async apply(serverId, { force = false } = {}) {
    assertSupported();
    const server = await getServer(serverId);
    if (server.mode !== 'sites') {
      throw new SiteError(409, 'Server is not in sites mode; switch its mode to "sites" first');
    }
    const sites = siteModel.findByServer(serverId, { enabledOnly: true });
    if (sites.length === 0) {
      throw new SiteError(409, 'No enabled sites on this server; refusing to replace its config with an empty one');
    }
    const composed = compose(sites);
    const { config, warnings } = await adapt(server, composed);

    const running = await runningConfig(server);
    const before = adminListen(running);
    const after = adminListen(config);
    if (before !== after && !force) {
      throw new SiteError(409,
        `Applying would move the Caddy admin API from "${before}" to "${after}" and CaddyManager could lose ` +
        `access to this server. Set it in the global options block (admin ${before}) or apply with force.`,
        { adminBefore: before, adminAfter: after });
    }

    const client = caddyService.createAxiosInstance(server);
    try {
      await client.post('/load', config);
    } catch (err) {
      if (!err.response) throw new SiteError(502, `Cannot reach Caddy admin API: ${err.message}`);
      throw new SiteError(422, `Caddy rejected the config: ${caddyErrorMessage(err)}`);
    }

    const hash = configHash(config);
    const appliedAt = new Date();
    await caddyServersRepository.findByIdAndUpdate(serverId,
      { lastAppliedHash: hash, lastAppliedAt: appliedAt, configDrift: false }, { new: true });
    return { hash, appliedAt, sites: composed.segments, warnings };
  },

  /**
   * Split a Caddyfile into sites attached to a server.
   * @param {{caddyfile: string, dryRun?: boolean, enabled?: boolean}} options
   */
  async importCaddyfile(serverId, { caddyfile, dryRun = false, enabled = true } = {}) {
    assertSupported();
    await getServer(serverId);
    if (typeof caddyfile !== 'string' || caddyfile.trim() === '') {
      throw new SiteError(400, 'caddyfile is required');
    }
    let blocks;
    try {
      ({ blocks } = splitCaddyfile(caddyfile));
    } catch (err) {
      if (err instanceof CaddyfileSyntaxError) throw new SiteError(400, err.message, { line: err.line });
      throw err;
    }
    if (blocks.length === 0) throw new SiteError(400, 'No blocks found');
    if (dryRun) return { dryRun: true, blocks };

    return siteModel.transaction(() => {
      const created = [];
      for (const b of blocks) {
        const site = siteModel.create({ name: b.name, kind: b.kind, caddyfile: b.caddyfile });
        if (enabled) assertNoSecondGlobal(serverId, site);
        siteModel.setLink(site.id, serverId, enabled);
        created.push(siteModel.findById(site.id));
      }
      return { dryRun: false, sites: created };
    });
  }
};

module.exports = siteService;
