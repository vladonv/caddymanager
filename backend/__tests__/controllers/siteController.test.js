const request = require('supertest');
const express = require('express');

jest.mock('../../services/auditService', () => ({ logAction: jest.fn() }));

const { getDB } = require('../../services/sqliteService');
const caddyServersRepository = require('../../repositories/caddyServersRepository');
const caddyService = require('../../services/caddyService');
const siteController = require('../../controllers/siteController');
const auditService = require('../../services/auditService');

describe('SiteController (HTTP)', () => {
  let app;
  let server;

  beforeEach(async () => {
    const db = getDB();
    db.prepare('DELETE FROM caddy_site_servers').run();
    db.prepare('DELETE FROM caddy_sites').run();
    db.prepare('DELETE FROM caddy_servers').run();
    jest.clearAllMocks();
    jest.restoreAllMocks();

    server = await caddyServersRepository.create({ name: 'srv', apiUrl: 'http://127.0.0.1', apiPort: 2019, mode: 'sites' });

    app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      req.user = { id: '1', username: 'tester' };
      next();
    });
    app.get('/sites', siteController.listSites);
    app.post('/sites', siteController.createSite);
    app.put('/sites/:id', siteController.updateSite);
    app.delete('/sites/:id', siteController.deleteSite);
    app.put('/sites/:id/servers/:serverId', siteController.setSiteServer);
    app.post('/servers/:id/sites/apply', siteController.applyServerSites);
    app.post('/servers/:id/sites/import', siteController.importServerSites);
  });

  test('create -> 201 with the site, audited', async () => {
    const res = await request(app)
      .post('/sites')
      .send({ caddyfile: 'a.com {\n\trespond a\n}', servers: [{ serverId: server.id }] })
      .expect(201);
    expect(res.body.data).toMatchObject({ name: 'a.com', kind: 'site', servers: [{ serverId: server.id, enabled: true }] });
    expect(auditService.logAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'create_site', resourceType: 'site' }));
  });

  test('service errors keep their status and message', async () => {
    await request(app).post('/sites').send({ caddyfile: 'a.com {' }).expect(400);
    await request(app).delete('/sites/12345').expect(404);

    const { body } = await request(app)
      .post('/sites')
      .send({ caddyfile: ':80 {\n}', locked: true })
      .expect(201);
    const res = await request(app).delete(`/sites/${body.data.id}`).expect(409);
    expect(res.body).toEqual({ success: false, message: expect.stringMatching(/locked/) });
  });

  test('apply failure is audited with its status', async () => {
    jest.spyOn(caddyService, 'createAxiosInstance').mockReturnValue({ get: jest.fn(), post: jest.fn() });
    await request(app).post(`/servers/${server.id}/sites/apply`).expect(409); // no sites
    expect(auditService.logAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'apply_sites',
      statusCode: 409,
      details: expect.objectContaining({ error: expect.stringMatching(/No enabled sites/) })
    }));
  });

  test('import dry run is 200 and not audited; real import is 201', async () => {
    const caddyfile = 'a.com {\n}\nb.com {\n}\n';
    const dry = await request(app).post(`/servers/${server.id}/sites/import`).send({ caddyfile, dryRun: true }).expect(200);
    expect(dry.body.data.blocks).toHaveLength(2);
    expect(auditService.logAction).not.toHaveBeenCalled();

    const real = await request(app).post(`/servers/${server.id}/sites/import`).send({ caddyfile }).expect(201);
    expect(real.body.data.sites.map(s => s.name)).toEqual(['a.com', 'b.com']);
  });
});
