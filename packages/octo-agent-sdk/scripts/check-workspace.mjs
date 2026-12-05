import {
  createWorkspaceInspector,
  isMainModule,
  runWorkspaceCheck,
} from '../../../scripts/workspace-runner.mjs';

export const inspect = createWorkspaceInspector({
  entryUrl: import.meta.url,
  ignore: ['.artifacts', 'node_modules', '.git'],
  outputDir: 'dist',
  requiredOutputs: [
    'dist/index.js',
    'dist/index.d.ts',
    'dist/bridge/index.js',
    'dist/bridge/index.d.ts',
    'dist/plugin/index.js',
    'dist/plugin/index.d.ts',
    'dist/schemas/octo.agent.json',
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
      const full = [...pre, unit, ['test:package']];
      return {
        'build-self': [['build:implementation']],
        'legacy-prepare': [['build:dependencies'], ['build:self']],
        local: [...pre, focused],
        focused: [focused],
        test: [unit],
        typecheck: [['typecheck:implementation']],
        code: full,
        integration: full,
        full,
        ci: full,
      };
    },
  });
}
