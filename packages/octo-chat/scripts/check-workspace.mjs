import {
  createWorkspaceInspector,
  isMainModule,
  runWorkspaceCheck,
} from '../../../scripts/workspace-runner.mjs';

export const inspect = createWorkspaceInspector({
  entryUrl: import.meta.url,
  ignore: [
    '.artifacts',
    'node_modules',
    '.git',
    'test-results',
    'playwright-report',
  ],
  outputDir: 'dist',
  requiredOutputs: [
    'dist/index.js',
    'dist/index.d.ts',
    'dist/protocol.js',
    'dist/protocol.d.ts',
    'dist/server.js',
    'dist/server.d.ts',
    'dist/web/index.js',
    'dist/web/index.d.ts',
    'dist/web/style.css',
  ],
});

if (isMainModule(import.meta.url)) {
  await runWorkspaceCheck({
    entryUrl: import.meta.url,
    inspect,
    testFiles: ['tests/**/*.test.ts'],
    commands(selected) {
      const pre = [['format:check'], ['lint'], ['typecheck:implementation']];
      const unit = ['test:implementation'];
      const focused = [...unit, ...selected];
      const code = [...pre, unit, ['test:package']];
      const full = [...code, ['test:e2e']];
      return {
        'build-self': [['build:implementation']],
        'legacy-prepare': [['build:dependencies'], ['build:self']],
        local: [...pre, focused],
        focused: [focused],
        test: [unit],
        typecheck: [['typecheck:implementation']],
        code,
        integration: full,
        full,
        ci: full,
      };
    },
  });
}
