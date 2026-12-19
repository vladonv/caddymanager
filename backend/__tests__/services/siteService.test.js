const { getDB } = require('../../services/sqliteService');
const caddyServersRepository = require('../../repositories/caddyServersRepository');
const caddyService = require('../../services/caddyService');
const siteService = require('../../services/siteService');

const { SiteError } = siteService;

/** Fake Caddy admin API: /adapt echoes a config made from the text. */
function fakeCaddy({ running = { admin: { listen: 'localhost:2019' } }, adaptError, loadError } = {}) {
  const state = { running, loaded: null, adapted: null };
  const client = {
    get: jest.fn(async (url) => {
      if (url === '/config/') return { data: state.running };
      throw new Error(`unexpected GET ${url}`);
    }),
    post: jest.fn(async (url, body) => {
      if (url === '/adapt') {
        state.adapted = body;
        if (adaptError) {
          const err = new Error('Request failed with status code 400');
          err.response = { status: 400, data: { error: adaptError } };
          throw err;
        }
        const admin = /admin\s+(\S+)/.exec(body);
        return {
          data: {
            result: {
              ...(admin ? { admin: { listen: admin[1] } } : {}),
              apps: { http: { servers: { srv0: { caddyfile: body } } } }
            },
            warnings: []
          }
        };
      }
      if (url === '/load') {
        if (loadError) {
          const err = new Error('Request failed with status code 400');
          err.response = { status: 400, data: { error: loadError } };
          throw err;
        }
        state.loaded = body;
        state.running = body;
        return { data: {} };
      }
      throw new Error(`unexpected POST ${url}`);
    })
  };
  jest.spyOn(caddyService, 'createAxiosInstance').mockReturnValue(client);
  return { client, state };
}

const newServer = (name = 'node', extra = {}) => caddyServersRepository.create({
  name, apiUrl: 'http://127.0.0.1', apiPort: 2019, adminApiPath: '/config/', ...extra
});

const site = (name, body = '\trespond "ok"') => `${name} {\n${body}\n}`;

describe('siteService', () => {
  beforeEach(() => {
    const db = getDB();
    db.prepare('DELETE FROM caddy_site_servers').run();
    db.prepare('DELETE FROM caddy_sites').run();
    db.prepare('DELETE FROM caddy_servers').run();
    jest.restoreAllMocks();
  });

  describe('sites CRUD', () => {
    test('creates a site, derives name and kind from the text, links servers', async () => {
      const a = await newServer('a');
      const b = await newServer('b');
      const created = await siteService.createSite({
        caddyfile: site('example.com, www.example.com'),
        servers: [{ serverId: a.id }, { serverId: b.id, enabled: false }]
      });
      expect(created.name).toBe('example.com, www.example.com');
      expect(created.kind).toBe('site');
      expect(created.servers).toEqual([
        { serverId: a.id, enabled: true },
        { serverId: b.id, enabled: false }
      ]);
      expect((await siteService.listServerSites(b.id))[0].enabled).toBe(false);
    });

    test('rejects text that is not exactly one block', async () => {
      await expect(siteService.createSite({ caddyfile: `${site('a.com')}\n${site('b.com')}` }))
        .rejects.toThrow(/exactly one block, found 2/);
      await expect(siteService.createSite({ caddyfile: 'a.com {\n' }))
        .rejects.toMatchObject({ status: 400 });
      await expect(siteService.createSite({ caddyfile: site('a.com'), kind: 'global' }))
        .rejects.toThrow(/Declared kind "global"/);
    });

    test('rejects links to unknown servers', async () => {
      await expect(siteService.createSite({ caddyfile: site('a.com'), servers: [{ serverId: 999 }] }))
        .rejects.toMatchObject({ status: 404 });
    });

    test('keeps previous text in history on update', async () => {
      const s = await siteService.createSite({ caddyfile: site('a.com', '\trespond "1"') });
      const updated = await siteService.updateSite(s.id, { caddyfile: site('a.com', '\trespond "2"') }, { username: 'vlad' });
      expect(updated.caddyfile).toContain('"2"');
      expect(updated.history).toHaveLength(1);
      expect(updated.history[0]).toMatchObject({ caddyfile: site('a.com', '\trespond "1"'), replacedBy: 'vlad' });
    });

    test('a server gets at most one enabled global options block', async () => {
      const srv = await newServer();
      await siteService.createSite({ caddyfile: '{\n\tadmin localhost:2019\n}', servers: [{ serverId: srv.id }] });
      const second = await siteService.createSite({ caddyfile: '{\n\tdebug\n}' });
      await expect(siteService.setSiteServer(second.id, srv.id, true)).rejects.toMatchObject({ status: 409 });
      // attaching it disabled is fine
      await expect(siteService.setSiteServer(second.id, srv.id, false)).resolves.toBeDefined();
      // and creating one directly enabled rolls back entirely
      const before = siteService.listSites().length;
      await expect(siteService.createSite({ caddyfile: '{\n\tdebug\n}', servers: [{ serverId: srv.id }] }))
        .rejects.toMatchObject({ status: 409 });
      expect(siteService.listSites()).toHaveLength(before);
    });

    test('locked sites cannot be deleted, disabled or detached', async () => {
      const srv = await newServer();
      const s = await siteService.createSite({ caddyfile: site(':80'), locked: true, servers: [{ serverId: srv.id }] });
      expect(() => siteService.deleteSite(s.id)).toThrow(/locked/);
      await expect(siteService.setSiteServer(s.id, srv.id, false)).rejects.toMatchObject({ status: 409 });
      await expect(siteService.removeSiteServer(s.id, srv.id)).rejects.toMatchObject({ status: 409 });
      await expect(siteService.updateSite(s.id, { servers: [] })).rejects.toMatchObject({ status: 409 });
      // content can still be edited; unlocking allows the rest
      await siteService.updateSite(s.id, { caddyfile: site(':80', '\trespond "edited"') });
      await siteService.updateSite(s.id, { locked: false });
      expect(siteService.deleteSite(s.id).id).toBe(s.id);
    });

    test('deleting a server drops only its links', async () => {
      const a = await newServer('a');
      const b = await newServer('b');
      const s = await siteService.createSite({ caddyfile: site('a.com'), servers: [{ serverId: a.id }, { serverId: b.id }] });
      siteService.removeServerLinks(a.id);
      expect(siteService.getSite(s.id).servers).toEqual([{ serverId: b.id, enabled: true }]);
    });
  });

  describe('compose / preview / apply', () => {
    test('composes global first, then snippets, then sites, only enabled ones', async () => {
      const srv = await newServer('srv', { mode: 'sites' });
      await siteService.createSite({ caddyfile: site('b.com'), servers: [{ serverId: srv.id }] });
      await siteService.createSite({ caddyfile: site('a.com'), servers: [{ serverId: srv.id }] });
      await siteService.createSite({ caddyfile: site('off.com'), servers: [{ serverId: srv.id, enabled: false }] });
      await siteService.createSite({ caddyfile: '(common) {\n\tencode gzip\n}', servers: [{ serverId: srv.id }] });
      await siteService.createSite({ caddyfile: '{\n\tadmin localhost:2019\n}', servers: [{ serverId: srv.id }] });
      fakeCaddy();

      const p = await siteService.preview(srv.id);
      expect(p.sites.map(s => s.name)).toEqual(['global', 'common', 'a.com', 'b.com']);
      expect(p.caddyfile.startsWith('{\n\tadmin localhost:2019\n}')).toBe(true);
      expect(p.caddyfile).not.toContain('off.com');
      expect(p.error).toBeNull();
      expect(p.inSync).toBe(false);
    });

    test('maps an adapt error line to the site that owns it', async () => {
      const srv = await newServer('srv', { mode: 'sites' });
      await siteService.createSite({ caddyfile: site('a.com'), servers: [{ serverId: srv.id }] });
      await siteService.createSite({ caddyfile: site('b.com', '\trespond "ok"\n\tbogus x'), servers: [{ serverId: srv.id }] });
      // composed: 1 header, 2-4 a.com, 5 blank, 6 header, 7-10 b.com -> "bogus" on line 9
      fakeCaddy({ adaptError: 'adapting config using caddyfile adapter: Caddyfile:9: unrecognized directive: bogus' });

      const p = await siteService.preview(srv.id);
      expect(p.error.location).toEqual({ siteId: expect.any(String), name: 'b.com', kind: 'site', line: 3 });
      expect(p.error.message).toMatch(/^site "b.com", line 3: /);

      await expect(siteService.apply(srv.id)).rejects.toMatchObject({ status: 422 });
    });

    test('applies the composed config and records its hash; preview then reports in sync', async () => {
      const srv = await newServer('srv', { mode: 'sites' });
      await siteService.createSite({ caddyfile: site('a.com'), servers: [{ serverId: srv.id }] });
      const { state } = fakeCaddy();

      const result = await siteService.apply(srv.id);
      expect(state.loaded.apps.http.servers.srv0.caddyfile).toContain('a.com {');
      const stored = await caddyServersRepository.findById(srv.id);
      expect(stored.lastAppliedHash).toBe(result.hash);
      expect(stored.lastAppliedAt).toBeInstanceOf(Date);

      const p = await siteService.preview(srv.id);
      expect(p.inSync).toBe(true);
      expect(p.driftFromLastApplied).toBe(false);

      expect(stored.configDrift).toBe(false);

      state.running = { apps: {} }; // e.g. Caddy restarted from its Caddyfile
      expect((await siteService.preview(srv.id)).driftFromLastApplied).toBe(true);
      expect((await caddyServersRepository.findById(srv.id)).configDrift).toBe(true);

      await siteService.apply(srv.id);
      expect((await caddyServersRepository.findById(srv.id)).configDrift).toBe(false);
    });

    test('refuses to apply outside sites mode or with nothing enabled', async () => {
      const cfg = await newServer('cfg');
      await siteService.createSite({ caddyfile: site('a.com'), servers: [{ serverId: cfg.id }] });
      fakeCaddy();
      await expect(siteService.apply(cfg.id)).rejects.toThrow(/not in sites mode/);

      const empty = await newServer('empty', { mode: 'sites' });
      await expect(siteService.apply(empty.id)).rejects.toThrow(/No enabled sites/);
    });

    test('refuses to move the admin API address unless forced', async () => {
      const srv = await newServer('srv', { mode: 'sites' });
      await siteService.createSite({ caddyfile: site('a.com'), servers: [{ serverId: srv.id }] });
      const { state } = fakeCaddy({ running: { admin: { listen: '0.0.0.0:2019' } } });

      await expect(siteService.apply(srv.id)).rejects.toMatchObject({
        status: 409,
        extra: { adminBefore: '0.0.0.0:2019', adminAfter: 'localhost:2019' }
      });
      expect(state.loaded).toBeNull();

      await siteService.apply(srv.id, { force: true });
      expect(state.loaded).not.toBeNull();
    });

    test('a load rejected by Caddy is a 422 and records nothing', async () => {
      const srv = await newServer('srv', { mode: 'sites' });
      await siteService.createSite({ caddyfile: site('a.com'), servers: [{ serverId: srv.id }] });
      fakeCaddy({ loadError: 'loading new config: listen tcp :80: bind: permission denied' });
      await expect(siteService.apply(srv.id)).rejects.toMatchObject({ status: 422 });
      expect((await caddyServersRepository.findById(srv.id)).lastAppliedHash).toBeNull();
    });
  });

  describe('import', () => {
    const caddyfile = '{\n\tadmin localhost:2019\n}\n\n# app\na.com {\n\trespond a\n}\n\nb.com {\n\trespond b\n}\n';

    test('dry run only reports the blocks', async () => {
      const srv = await newServer();
      const r = await siteService.importCaddyfile(srv.id, { caddyfile, dryRun: true });
      expect(r.blocks.map(b => b.name)).toEqual(['global', 'a.com', 'b.com']);
      expect(siteService.listSites()).toHaveLength(0);
    });

    test('creates one site per block attached to the server', async () => {
      const srv = await newServer();
      const r = await siteService.importCaddyfile(srv.id, { caddyfile });
      expect(r.sites.map(s => [s.kind, s.name])).toEqual([['global', 'global'], ['site', 'a.com'], ['site', 'b.com']]);
      expect(r.sites[1].caddyfile).toBe('# app\na.com {\n\trespond a\n}');
      expect(await siteService.listServerSites(srv.id)).toHaveLength(3);
    });

    test('is all-or-nothing when a block conflicts', async () => {
      const srv = await newServer();
      await siteService.createSite({ caddyfile: '{\n\tdebug\n}', servers: [{ serverId: srv.id }] });
      await expect(siteService.importCaddyfile(srv.id, { caddyfile })).rejects.toBeInstanceOf(SiteError);
      expect(siteService.listSites()).toHaveLength(1);
    });
  });
});
