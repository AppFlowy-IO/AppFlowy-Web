const { compilerOptions } = require('./tsconfig.json');
const { pathsToModuleNameMapper } = require('ts-jest');
const esModules = ['lodash-es', 'nanoid', 'uuid', 'unified', 'rehype-parse', 'remark-parse', 'remark-gfm', 'remark-math', 'mdast-util-math', 'micromark-extension-math', 'hast-.*', 'hastscript', 'web-namespaces', 'vfile-location', 'property-information', 'space-separated-tokens', 'comma-separated-tokens', 'mdast-.*', 'unist-.*', 'vfile', 'bail', 'is-plain-obj', 'trough', 'micromark', 'decode-named-character-reference', 'character-entities', 'mdast-util-.*', 'micromark-.*', 'ccount', 'escape-string-regexp', 'markdown-table', 'devlop', 'zwitch', 'longest-streak', 'trim-lines'].join('|');

/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'jsdom',
  setupFiles: ['<rootDir>/jest.setup.cjs'],
  roots: ['<rootDir>'],
  modulePaths: [compilerOptions.baseUrl],
  moduleNameMapper: {
    '^.+\\.(css|scss)$': '<rootDir>/src/__mocks__/styleMock.ts',
    '^.+\\?worker&url$': '<rootDir>/src/__mocks__/fileMock.ts',
    '^.+\\.svg$': '<rootDir>/src/__mocks__/svgrMock.tsx',
    '^.+\\.svg\\?url$': '<rootDir>/src/__mocks__/fileMock.ts',
    '^.+\\.(png|jpe?g|gif|webp|avif|ttf|woff2?)$': '<rootDir>/src/__mocks__/fileMock.ts',
    '^@/utils/runtime-config$': '<rootDir>/src/__mocks__/runtime-config.ts',
    ...pathsToModuleNameMapper(compilerOptions.paths),
    '^lodash-es(/(.*)|$)': 'lodash$1',
    '^nanoid(/(.*)|$)': 'nanoid$1',
    '^dayjs$': '<rootDir>/node_modules/dayjs/dayjs.min.js',
  },
  'transform': {
    '^.+\\.(j|t)sx?$': ['ts-jest', {
      tsconfig: {
        esModuleInterop: true,
        allowSyntheticDefaultImports: true,
      },
    }],
    '(.*)/node_modules/nanoid/.+\\.(j|t)sx?$': 'ts-jest',
  },
  'transformIgnorePatterns': [
    `node_modules/(?!.pnpm|${esModules})`,
  ],
  testMatch: ['**/*.test.ts', '**/*.test.tsx'],
  testPathIgnorePatterns: ['/node_modules/', '/\\.claude/', '\\.integration\\.test\\.ts$'],
  modulePathIgnorePatterns: ['<rootDir>/\\.claude/'],
  coverageDirectory: '<rootDir>/coverage/jest',
  collectCoverage: true,
  // Merge coverage after each suite instead of retaining every suite's V8 source maps.
  coverageProvider: 'babel',
  workerIdleMemoryLimit: '1GB',
  coveragePathIgnorePatterns: [
    '/cypress/',
    '/coverage/',
    '/node_modules/',
    '/__tests__/',
    '/__mocks__/',
    '/__fixtures__/',
    '/__helpers__/',
    '/__utils__/',
    '/__constants__/',
    '/__types__/',
    '/__mocks__/',
    '/__stubs__/',
    '/__fixtures__/',
    '/application/folder-yjs/',
  ],
};
