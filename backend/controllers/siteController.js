const siteService = require('../services/siteService');
const auditService = require('../services/auditService');

const { SiteError } = siteService;

/** Wrap a handler: SiteError -> its status, anything else -> 500. */
const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof SiteError) {
      return res.status(err.status).json({ success: false, message: err.message, ...err.extra });
    }
    console.error('Sites API error:', err);
    res.status(500).json({ success: false, message: 'Internal error', error: err.message });
  }
};

const audit = (req, action, resourceId, details, statusCode = 200) =>
  auditService.logAction({
    action,
    user: req.user,
    resourceType: 'site',
    resourceId,
    details,
    statusCode,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent']
  });

const siteController = {
  listSites: handle(async (req, res) => {
    const sites = siteService.listSites();
    res.json({ success: true, count: sites.length, data: sites });
  }),

  getSite: handle(async (req, res) => {
    res.json({ success: true, data: siteService.getSite(req.params.id) });
  }),

  createSite: handle(async (req, res) => {
    const site = await siteService.createSite(req.body || {}, req.user);
    await audit(req, 'create_site', site.id, { name: site.name, kind: site.kind, servers: site.servers }, 201);
    res.status(201).json({ success: true, data: site });
  }),

  updateSite: handle(async (req, res) => {
    const site = await siteService.updateSite(req.params.id, req.body || {}, req.user);
    await audit(req, 'update_site', site.id, {
      name: site.name,
      fields: Object.keys(req.body || {}),
      servers: site.servers
    });
    res.json({ success: true, data: site });
  }),

  deleteSite: handle(async (req, res) => {
    const site = siteService.deleteSite(req.params.id);
    await audit(req, 'delete_site', site.id, { name: site.name, kind: site.kind });
    res.json({ success: true, data: site });
  }),

  setSiteServer: handle(async (req, res) => {
    const enabled = req.body?.enabled !== false;
    const site = await siteService.setSiteServer(req.params.id, req.params.serverId, enabled);
    await audit(req, 'set_site_server', site.id, { name: site.name, serverId: req.params.serverId, enabled });
    res.json({ success: true, data: site });
  }),

  removeSiteServer: handle(async (req, res) => {
    const site = await siteService.removeSiteServer(req.params.id, req.params.serverId);
    await audit(req, 'remove_site_server', site.id, { name: site.name, serverId: req.params.serverId });
    res.json({ success: true, data: site });
  }),

  listServerSites: handle(async (req, res) => {
    const sites = await siteService.listServerSites(req.params.id);
    res.json({ success: true, count: sites.length, data: sites });
  }),

  previewServerSites: handle(async (req, res) => {
    res.json({ success: true, data: await siteService.preview(req.params.id) });
  }),

  applyServerSites: handle(async (req, res) => {
    const force = req.body?.force === true;
    try {
      const result = await siteService.apply(req.params.id, { force });
      await audit(req, 'apply_sites', req.params.id, {
        serverId: req.params.id,
        sites: result.sites.map(s => ({ id: s.siteId, name: s.name })),
        hash: result.hash,
        force
      });
      res.json({ success: true, data: result });
    } catch (err) {
      if (err instanceof SiteError) {
        await audit(req, 'apply_sites', req.params.id, { serverId: req.params.id, error: err.message, force }, err.status);
      }
      throw err;
    }
  }),

  importServerSites: handle(async (req, res) => {
    const body = req.body || {};
    const result = await siteService.importCaddyfile(req.params.id, {
      caddyfile: body.caddyfile,
      dryRun: body.dryRun === true,
      enabled: body.enabled !== false
    });
    if (!result.dryRun) {
      await audit(req, 'import_sites', req.params.id, {
        serverId: req.params.id,
        sites: result.sites.map(s => ({ id: s.id, name: s.name, kind: s.kind }))
      }, 201);
    }
    res.status(result.dryRun ? 200 : 201).json({ success: true, data: result });
  })
};

module.exports = siteController;
