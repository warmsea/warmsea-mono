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
  inputDirectories: ['src', 'scripts', 'tests', 'docs', '.storybook'],
  ignore: ['node_modules', '.artifacts', '.git'],
  outputDir: 'dist',
  requiredOutputs: ['dist/index.js', 'dist/index.d.ts', 'dist/style.css'],
});

if (isMainModule(import.meta.url)) {
  const mode = process.argv[2];
  const selectors = process.argv.slice(3);
  if (mode === 'artifact-build' && selectors[0] === 'contracts') {
    selectors.shift();
    process.env.WUI_STORYBOOK_CONTRACTS = '1';
    selectors.push('--output-dir', '.artifacts/storybook/static');
  }
  await runWorkspaceCheck({
    entryUrl: import.meta.url,
    mode,
    selectors,
    inspect,
    testFiles: ['src/**/*.test.ts', 'docs/**/*.test.ts', 'tests/**/*.test.ts'],
    commands: (selected) => {
      const preflight = [
        ['format:check'],
        ['lint'],
        ['typecheck:implementation'],
      ];
      const unit = ['test:implementation'];
      const focused = ['test:implementation', ...selected];
      const code = [
        ...preflight,
        unit,
        ['test:package'],
        ['build:storybook:test'],
      ];
      const full = [...code, ['test:browsers']];
      return {
        'build-self': [['build:implementation']],
        'artifact-build': [['build:storybook:implementation']],
        'artifact-check': [['test:browsers:implementation']],
        'legacy-prepare': [['build:dependencies'], ['build:self']],
        code,
        full,
        ci: [['check:ci:implementation']],
        local: [...preflight, focused],
        integration: [...code, ['test:browsers', '--project=chromium']],
        test: [unit],
        focused: [focused],
        typecheck: [['typecheck:implementation']],
      };
    },
  });
}
