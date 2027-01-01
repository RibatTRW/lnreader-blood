const rootConfig = require('../../jest.config.js');
// Root jest.config.js pins Los Angeles; the port's tests run in UTC.
process.env.TZ = 'UTC';
const rn = rootConfig.projects.find(p => p.displayName === 'rn');

module.exports = {
  ...rn,
  rootDir: '../..',
  roots: ['<rootDir>/blood/measure'],
  testMatch: ['<rootDir>/blood/measure/record_cloud_rows.test.ts'],
  setupFiles: [
    ...rn.setupFiles,
    '<rootDir>/blood/measure/fixtures/cloud_fetch.js',
  ],
};
