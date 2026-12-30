const rootConfig = require('../../jest.config.js');
// Root jest.config.js overrides TZ to America/Los_Angeles; pin UTC to match TS/SQL rows.
process.env.TZ = 'UTC';
const dbProject = rootConfig.projects.find(p => p.displayName === 'db');

module.exports = {
  rootDir: '../..',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/blood/measure/record_db_rows.test.ts'],
  moduleFileExtensions: dbProject.moduleFileExtensions,
  transform: dbProject.transform,
  transformIgnorePatterns: dbProject.transformIgnorePatterns,
  moduleNameMapper: dbProject.moduleNameMapper,
  setupFilesAfterEnv: dbProject.setupFilesAfterEnv,
  testTimeout: 15000,
};
