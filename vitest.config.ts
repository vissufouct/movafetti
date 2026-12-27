import { defineConfig } from 'vitest/config'

export default defineConfig({
  define: { __TEST_MODE_ALLOWED__: 'true' },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
})
