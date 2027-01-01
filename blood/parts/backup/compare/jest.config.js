const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '../../../..');
const db = require(path.join(root, 'jest.config.js')).projects.find(
  p => p.displayName === 'db',
);
// The root config pins another zone; the Blood tests run in UTC.
process.env.TZ = 'UTC';
process.env.LNB_ROOT ??= fs.mkdtempSync(path.join(os.tmpdir(), 'lnb-backups-'));

module.exports = {
  ...db,
  rootDir: root,
  roots: ['<rootDir>/blood/parts/backup/compare'],
  testMatch: ['<rootDir>/blood/parts/backup/compare/*.test.ts'],
  setupFilesAfterEnv: [],
  testTimeout: 60000,
};
