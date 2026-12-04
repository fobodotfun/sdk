import { defineConfig } from 'tsup'

export default defineConfig({
    entry: ['src/index.ts'],
    // both: a server on `import` and one still on `require` load it the same
    format: ['esm', 'cjs'],
    target: 'es2022',
    dts: true,
    clean: true,
})
