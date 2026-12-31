const path = require('node:path');

const root = path.resolve(__dirname, '../../../..');
const db = require(path.join(root, 'jest.config.js')).projects.find(
  p => p.displayName === 'db',
);
// The root config pins another zone; the Blood tests run in UTC.
process.env.TZ = 'UTC';

module.exports = {
  ...db,
  rootDir: root,
  roots: ['<rootDir>/blood/parts/tasks/compare'],
  testMatch: ['<rootDir>/blood/parts/tasks/compare/*.test.ts'],
  setupFilesAfterEnv: [],
  testTimeout: 60000,
};
