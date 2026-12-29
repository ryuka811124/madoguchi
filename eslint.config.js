import { defineConfig } from 'eslint/config';
import lwcRecommended from '@salesforce/eslint-config-lwc/recommended.js';
import globals from 'globals';

export default defineConfig([
    {
        files: ['force-app/**/lwc/**/*.js'],
        extends: [lwcRecommended]
    },
    {
        files: ['force-app/**/lwc/**/*.test.js'],
        extends: [lwcRecommended],
        rules: {
            '@lwc/lwc/no-unexpected-wire-adapter-usages': 'off',
            '@lwc/lwc/no-async-operation': 'off'
        },
        languageOptions: {
            globals: { ...globals.node, ...globals.jest }
        }
    }
]);
