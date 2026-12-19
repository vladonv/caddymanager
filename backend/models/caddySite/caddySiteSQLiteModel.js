const { getDB, connectToSQLite } = require('../../services/sqliteService');

/**
 * Sites: Caddyfile blocks (a site, a snippet or the global options) that are
 * attached to one or more servers. A server in "sites" mode gets the
 * composition of its enabled sites.
 *
 * caddy_sites         one row per block
 * caddy_site_servers  site <-> server links, each enabled or not
 */

const HISTORY_LIMIT = 20;
// list in composition order: global options, snippets, sites
const KIND_ORDER_SQL = "CASE kind WHEN 'global' THEN 0 WHEN 'snippet' THEN 1 ELSE 2 END";
const KINDS = ['global', 'snippet', 'site'];

function db() {
	if (!getDB()) connectToSQLite();
	return getDB();
}

function ensureTables() {
	try {
		const d = db();
		d.prepare(`CREATE TABLE IF NOT EXISTS caddy_sites (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			name TEXT NOT NULL,
			kind TEXT NOT NULL DEFAULT 'site',
			caddyfile TEXT NOT NULL,
			description TEXT,
			locked INTEGER NOT NULL DEFAULT 0,
			history TEXT NOT NULL DEFAULT '[]',
			createdAt TEXT NOT NULL,
			updatedAt TEXT NOT NULL
		)`).run();
		d.prepare(`CREATE TABLE IF NOT EXISTS caddy_site_servers (
			siteId INTEGER NOT NULL,
			serverId INTEGER NOT NULL,
			enabled INTEGER NOT NULL DEFAULT 1,
			PRIMARY KEY (siteId, serverId)
		)`).run();
		d.prepare('CREATE INDEX IF NOT EXISTS idx_caddy_site_servers_server ON caddy_site_servers (serverId)').run();
	} catch (error) {
		console.error('Error ensuring caddy_sites tables:', error.message);
	}
}

ensureTables();

function formatRow(row, links) {
	return {
		id: String(row.id),
		_id: String(row.id),
		name: row.name,
		kind: row.kind,
		caddyfile: row.caddyfile,
		description: row.description || '',
		locked: !!row.locked,
		history: row.history ? JSON.parse(row.history) : [],
		servers: (links || []).map(l => ({ serverId: String(l.serverId), enabled: !!l.enabled })),
		createdAt: row.createdAt ? new Date(row.createdAt) : null,
		updatedAt: row.updatedAt ? new Date(row.updatedAt) : null
	};
}

function linksFor(siteIds) {
	if (siteIds.length === 0) return new Map();
	const rows = db()
		.prepare(`SELECT * FROM caddy_site_servers WHERE siteId IN (${siteIds.map(() => '?').join(',')}) ORDER BY serverId`)
		.all(...siteIds);
	const map = new Map();
	for (const r of rows) {
		if (!map.has(r.siteId)) map.set(r.siteId, []);
		map.get(r.siteId).push(r);
	}
	return map;
}

const CaddySiteSQLiteModel = {
	supported: true,
	KINDS,

	create({ name, kind = 'site', caddyfile, description = '', locked = false }) {
		const now = new Date().toISOString();
		const info = db().prepare(`INSERT INTO caddy_sites
			(name, kind, caddyfile, description, locked, history, createdAt, updatedAt)
			VALUES (?, ?, ?, ?, ?, '[]', ?, ?)`)
			.run(name, kind, caddyfile, description || null, locked ? 1 : 0, now, now);
		return this.findById(info.lastInsertRowid);
	},

	findById(id) {
		const row = db().prepare('SELECT * FROM caddy_sites WHERE id = ?').get(id);
		if (!row) return null;
		return formatRow(row, linksFor([row.id]).get(row.id));
	},

	findAll() {
		const rows = db().prepare(`SELECT * FROM caddy_sites ORDER BY ${KIND_ORDER_SQL}, name, id`).all();
		const links = linksFor(rows.map(r => r.id));
		return rows.map(r => formatRow(r, links.get(r.id)));
	},

	/**
	 * Sites attached to a server; each carries `enabled` for that server.
	 * @param {string|number} serverId
	 * @param {{enabledOnly?: boolean}} options
	 */
	findByServer(serverId, { enabledOnly = false } = {}) {
		const rows = db().prepare(`SELECT s.*, l.enabled AS linkEnabled
			FROM caddy_sites s JOIN caddy_site_servers l ON l.siteId = s.id
			WHERE l.serverId = ? ${enabledOnly ? 'AND l.enabled = 1' : ''}
			ORDER BY ${KIND_ORDER_SQL.replace('kind', 's.kind')}, s.name, s.id`).all(serverId);
		const links = linksFor(rows.map(r => r.id));
		return rows.map(r => ({ ...formatRow(r, links.get(r.id)), enabled: !!r.linkEnabled }));
	},

	/**
	 * Update fields; a changed caddyfile pushes the previous text to history.
	 */
	update(id, data, user = null) {
		const existing = db().prepare('SELECT * FROM caddy_sites WHERE id = ?').get(id);
		if (!existing) return null;

		const fields = [];
		const values = [];
		for (const key of ['name', 'kind', 'caddyfile', 'description']) {
			if (data[key] !== undefined) {
				fields.push(`${key} = ?`);
				values.push(data[key]);
			}
		}
		if (data.locked !== undefined) {
			fields.push('locked = ?');
			values.push(data.locked ? 1 : 0);
		}
		if (data.caddyfile !== undefined && data.caddyfile !== existing.caddyfile) {
			const history = JSON.parse(existing.history || '[]');
			history.unshift({
				caddyfile: existing.caddyfile,
				replacedAt: new Date().toISOString(),
				replacedBy: user?.username || null
			});
			fields.push('history = ?');
			values.push(JSON.stringify(history.slice(0, HISTORY_LIMIT)));
		}
		if (fields.length === 0) return this.findById(id);

		fields.push('updatedAt = ?');
		values.push(new Date().toISOString(), id);
		db().prepare(`UPDATE caddy_sites SET ${fields.join(', ')} WHERE id = ?`).run(...values);
		return this.findById(id);
	},

	delete(id) {
		const site = this.findById(id);
		if (!site) return null;
		const d = db();
		d.transaction(() => {
			d.prepare('DELETE FROM caddy_site_servers WHERE siteId = ?').run(id);
			d.prepare('DELETE FROM caddy_sites WHERE id = ?').run(id);
		})();
		return site;
	},

	/** Attach a site to a server, or change `enabled` of an existing link. */
	setLink(siteId, serverId, enabled = true) {
		db().prepare(`INSERT INTO caddy_site_servers (siteId, serverId, enabled) VALUES (?, ?, ?)
			ON CONFLICT (siteId, serverId) DO UPDATE SET enabled = excluded.enabled`)
			.run(siteId, serverId, enabled ? 1 : 0);
	},

	removeLink(siteId, serverId) {
		return db().prepare('DELETE FROM caddy_site_servers WHERE siteId = ? AND serverId = ?')
			.run(siteId, serverId).changes > 0;
	},

	/** Replace all links of a site with `links` ([{serverId, enabled}]). */
	replaceLinks(siteId, links) {
		const d = db();
		d.transaction(() => {
			d.prepare('DELETE FROM caddy_site_servers WHERE siteId = ?').run(siteId);
			const ins = d.prepare('INSERT INTO caddy_site_servers (siteId, serverId, enabled) VALUES (?, ?, ?)');
			for (const l of links) ins.run(siteId, l.serverId, l.enabled === false ? 0 : 1);
		})();
	},

	/** Drop every link of a server (when the server is deleted). */
	removeServerLinks(serverId) {
		return db().prepare('DELETE FROM caddy_site_servers WHERE serverId = ?').run(serverId).changes;
	},

	/** Run fn inside one SQLite transaction. */
	transaction(fn) {
		return db().transaction(fn)();
	}
};

module.exports = CaddySiteSQLiteModel;
