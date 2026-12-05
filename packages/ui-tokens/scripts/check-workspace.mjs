import {
  createWorkspaceInspector,
  isMainModule,
  runWorkspaceCheck,
} from '../../../scripts/workspace-runner.mjs';

export const inspect = createWorkspaceInspector({
  entryUrl: import.meta.url,
  rootInputs: [
    'package.json',
    'README.md',
    'AGENTS.md',
    '*.mjs',
    '*.config.*',
    'tsconfig*.json',
    '.prettier*',
    '*.yml',
    '*.yaml',
    '*.html',
    '.gitignore',
    '.gitattributes',
  ],
  inputDirectories: ['src', 'scripts', 'tests', 'examples'],
  ignore: ['node_modules', '.artifacts', '.git'],
  outputDir: 'dist',
  requiredOutputs: ['dist/style.css'],
});

if (isMainModule(import.meta.url)) {
  await runWorkspaceCheck({
    entryUrl: import.meta.url,
    inspect,
    testFiles: ['tests/**/*.test.ts'],
    commands: (selected) => {
      const preflight = [
        ['format:check'],
        ['lint'],
        ['typecheck:implementation'],
      ];
      const unit = ['test:implementation'];
      const focused = ['test:implementation', ...selected];
      const code = [...preflight, unit];
      return {
        'build-self': [['build:implementation']],
        'legacy-prepare': [['build:self']],
        code,
        full: code,
        ci: code,
        local: [...preflight, focused],
        integration: code,
        test: [unit],
        focused: [focused],
        typecheck: [['typecheck:implementation']],
      };
    },
  });
}
