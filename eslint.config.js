// SPDX-License-Identifier: GPL-3.0-or-later

import js from '@eslint/js';
import stylistic from '@stylistic/eslint-plugin';
import globals from 'globals';

// Globals provided by GJS / GNOME Shell at runtime.
const gjsGlobals = {
    ...globals.es2024,
    console: 'readonly',
    globalThis: 'readonly',
    imports: 'readonly',
    log: 'readonly',
    logError: 'readonly',
    print: 'readonly',
    printerr: 'readonly',
    ARGV: 'readonly',
    TextEncoder: 'readonly',
    TextDecoder: 'readonly',
    setTimeout: 'readonly',
    clearTimeout: 'readonly',
    setInterval: 'readonly',
    clearInterval: 'readonly',
};

export default [
    {
        ignores: ['build/**', 'node_modules/**', 'coverage/**'],
    },
    js.configs.recommended,
    {
        files: ['**/*.js'],
        plugins: {'@stylistic': stylistic},
        languageOptions: {
            ecmaVersion: 2024,
            sourceType: 'module',
            globals: gjsGlobals,
        },
        rules: {
            '@stylistic/indent': ['error', 4, {SwitchCase: 0}],
            '@stylistic/quotes': ['error', 'single', {avoidEscape: true}],
            '@stylistic/semi': ['error', 'always'],
            '@stylistic/comma-dangle': ['error', 'always-multiline'],
            '@stylistic/no-trailing-spaces': 'error',
            '@stylistic/eol-last': 'error',
            'camelcase': ['error', {properties: 'never'}],
            'eqeqeq': ['error', 'always'],
            'no-unused-vars': ['error', {argsIgnorePattern: '^_'}],
            'prefer-const': 'error',
            'no-var': 'error',
        },
    },
    {
        // ADR 0006: core logic is pure JavaScript, unit-testable under Node.
        files: ['src/core/**/*.js', 'logger.js'],
        rules: {
            'no-restricted-imports': ['error', {
                patterns: [{
                    regex: '^(gi|resource)://',
                    message: 'src/core and logger.js must stay free of GJS/GNOME Shell imports (ADR 0006). Inject the dependency instead.',
                }],
            }],
        },
    },
    {
        // Unit tests and dev tooling run under Node.
        files: ['tests/unit/**/*.js', 'eslint.config.js'],
        languageOptions: {
            globals: {...globals.node},
        },
    },
];
