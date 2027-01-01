import { defineConfig } from 'vitest/config';

// The words of the site are English in the tests.
export default defineConfig({ test: { setupFiles: ['tests/setup.ts'] } });
