module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/tests/**/*.test.js'],
  collectCoverageFrom: ['src/**/*.js'],
  coverageThreshold: {
    global: { lines: 60 },
  },
  coverageReporters: ['text', 'lcov'],
  setupFiles: ['./tests/setup.js'],
};
