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
  inputDirectories: [
    'src',
    'scripts',
    'tests',
    'examples',
    'docs',
    '.storybook',
  ],
  ignore: ['node_modules', '.artifacts', '.git'],
  outputDir: 'dist',
  requiredOutputs: ['dist/index.js', 'dist/index.d.ts', 'dist/style.css'],
});

if (isMainModule(import.meta.url)) {
  await runWorkspaceCheck({
    entryUrl: import.meta.url,
    inspect,
    testFiles: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    commands: (selected) => {
      const preflight = [
        ['format:check'],
        ['lint'],
        ['typecheck:implementation'],
      ];
      const unit = ['test:implementation'];
      const focused = ['test:implementation', ...selected];
      const code = [...preflight, unit, ['test:package'], ['build:storybook']];
      const full = [...code, ['test:browser'], ['test:storybook']];
      return {
        'build-self': [['build:implementation']],
        'artifact-build': [['build:storybook:implementation']],
        'legacy-prepare': [['build:dependencies'], ['build:self']],
        code,
        full,
        ci: full,
        local: [...preflight, focused],
        integration: [
          ...code,
          ['test:browser', '--project=chromium'],
          ['test:storybook'],
        ],
        test: [unit],
        focused: [focused],
        typecheck: [['typecheck:implementation']],
      };
    },
  });
}
