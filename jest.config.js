import { jestConfig } from '@salesforce/sfdx-lwc-jest/config.js';

export default {
    ...jestConfig,
    modulePathIgnorePatterns: ['<rootDir>/.localdevserver', '<rootDir>/standin', '<rootDir>/var'],
    testPathIgnorePatterns: ['/node_modules/', '<rootDir>/e2e/', '<rootDir>/standin/']
};
