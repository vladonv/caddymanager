// Sites are implemented for SQLite only (for now). With another DB_ENGINE the
// model reports `supported: false` and the sites API answers 501.
const dbEngine = process.env.DB_ENGINE || 'sqlite';

if (dbEngine === 'sqlite') {
	module.exports = require('./caddySiteSQLiteModel');
} else {
	module.exports = { supported: false };
}
