jest.mock('axios');
const axios = require('axios');
const { getDB } = require('../../services/sqliteService');
const caddyServersRepository = require('../../repositories/caddyServersRepository');
const siteService = require('../../services/siteService');
const { pingServer } = require('../../services/pingService');

describe('pingService drift check (sites mode)', () => {
  const applied = { apps: { http: { servers: { a: { listen: [':80'] } } } } };

  beforeEach(() => {
    getDB().prepare('DELETE FROM caddy_servers').run();
    axios.get.mockReset();
  });

  const sitesServer = async (extra = {}) => {
    const s = await caddyServersRepository.create({ name: 's', apiUrl: 'http://127.0.0.1', apiPort: 2019, mode: 'sites', ...extra });
    await caddyServersRepository.findByIdAndUpdate(s.id, { lastAppliedHash: siteService.configHash(applied) }, { new: true });
    return caddyServersRepository.findById(s.id);
  };

  test('marks drift when the running config differs, clears it when it matches', async () => {
    const server = await sitesServer();
    axios.get.mockResolvedValueOnce({ status: 200, data: { apps: {} } });
    await pingServer(server);
    let s = await caddyServersRepository.findById(server.id);
    expect(s.status).toBe('online');
    expect(s.configDrift).toBe(true);

    axios.get.mockResolvedValueOnce({ status: 200, data: applied });
    await pingServer(s);
    s = await caddyServersRepository.findById(server.id);
    expect(s.configDrift).toBe(false);
    expect(axios.get).toHaveBeenCalledTimes(2); // the ping response itself was used
  });

  test('fetches /config/ separately when adminApiPath is not the whole config', async () => {
    const server = await sitesServer({ adminApiPath: '/config/apps/' });
    axios.get
      .mockResolvedValueOnce({ status: 200, data: applied.apps })
      .mockResolvedValueOnce({ status: 200, data: applied });
    await pingServer(server);
    expect(axios.get).toHaveBeenLastCalledWith('http://127.0.0.1:2019/config/', expect.any(Object));
    expect((await caddyServersRepository.findById(server.id)).configDrift).toBe(false);
  });

  test('leaves config-mode and never-applied servers alone', async () => {
    const cfg = await caddyServersRepository.create({ name: 'c', apiUrl: 'http://127.0.0.1', apiPort: 2019 });
    axios.get.mockResolvedValueOnce({ status: 200, data: { apps: {} } });
    await pingServer(cfg);
    expect((await caddyServersRepository.findById(cfg.id)).configDrift).toBeNull();
  });
});
