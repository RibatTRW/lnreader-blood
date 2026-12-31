const { projects } = require('../../../../jest.config.js');
const rn = projects.find(p => p.displayName === 'rn');

module.exports = {
  ...rn,
  rootDir: '../../../..',
  // The screens are recorded as Android shows them; the plain preset stands for an iPhone.
  preset: 'jest-expo/android',
  roots: ['<rootDir>/blood/parts/reader_settings/tools'],
  testMatch: ['**/record_flows.test.tsx'],
  // Without LNReader's own stand-in, which answers every pick with nothing.
  moduleNameMapper: {
    ...rn.moduleNameMapper,
    '^react-native-webview$':
      '<rootDir>/blood/parts/reader_settings/tools/web_page.tsx',
  },
};
