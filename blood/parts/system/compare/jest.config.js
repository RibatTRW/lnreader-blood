const path = require('node:path');

const root = path.resolve(__dirname, '../../../..');
const rn = require(path.join(root, 'jest.config.js')).projects.find(
  p => p.displayName === 'rn',
);
// The root config pins another zone; the Blood tests run in UTC.
process.env.TZ = 'UTC';

module.exports = {
  ...rn,
  rootDir: root,
  roots: ['<rootDir>/blood/parts/system/compare', '<rootDir>/src'],
  testMatch: ['<rootDir>/blood/parts/system/compare/*.test.ts'],
};
