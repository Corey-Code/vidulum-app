export default {
  preset: 'ts-jest',
  testEnvironment: 'jsdom',
  setupFilesAfterEnv: ['<rootDir>/tests/setup.ts'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  transform: {
    '^.+\\.tsx?$': [
      'ts-jest',
      {
        tsconfig: {
          jsx: 'react-jsx',
          esModuleInterop: true,
        },
      },
    ],
    // Transform ES modules from @noble packages
    '^.+\\.js$': 'babel-jest',
  },
  transformIgnorePatterns: [
    // Transform ESM packages (incl. nested uuid under @gnolang/tm2-js-client)
    'node_modules/(?!(@noble|@scure|@gnolang|uuid|@walletconnect|@reown|uint8arrays|multiformats)/)',
  ],
};
