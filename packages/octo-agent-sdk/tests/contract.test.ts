import { expect, test } from 'vitest';
import { parse, parseTurnEvent, schemas } from '../src/contract.js';

test('invalid approval and terminal payloads report paths but never payload values', () => {
  expect(() =>
    parseTurnEvent({
      type: 'approval.requested',
      action: 'private',
      choices: ['yes'],
    }),
  ).toThrow(/requestId/);
  expect(() => parseTurnEvent({ type: 'private' })).not.toThrow(/private/);
  expect(() => parseTurnEvent({ type: 'failed' })).toThrow(/error/);
});

test('validates session config option schemas and rejects malformed payloads', () => {
  const options = parse(schemas.sessionConfigOptions, [
    {
      id: 'model',
      category: 'model',
      label: 'Model',
      currentValue: 'gpt-5',
      options: [
        { value: 'gpt-5', label: 'GPT-5', description: 'Balanced' },
        { value: 'o3', label: 'o3' },
      ],
    },
    {
      id: 'effort',
      category: 'effort',
      label: 'Effort',
      currentValue: 'medium',
      options: [{ value: 'medium', label: 'Medium' }],
    },
    {
      id: 'context_window',
      category: 'context_window',
      label: 'Context',
      currentValue: '128k',
      options: [{ value: '128k', label: '128K' }],
    },
  ]);
  expect(options).toHaveLength(3);
  expect(
    parse(schemas.setSessionConfig, { optionId: 'model', value: 'o3' }),
  ).toEqual({ optionId: 'model', value: 'o3' });

  expect(() =>
    parse(schemas.sessionConfigOption, {
      id: 'bad',
      category: 'secret-category',
      label: 'Bad',
      currentValue: 'a',
      options: [{ value: 'a', label: 'A' }],
    }),
  ).toThrow(/category/);
  expect(() =>
    parse(schemas.sessionConfigOption, {
      id: 'bad',
      category: 'secret-category',
      label: 'Bad',
      currentValue: 'a',
      options: [{ value: 'a', label: 'A' }],
    }),
  ).not.toThrow(/secret-category/);
  expect(() =>
    parse(schemas.sessionConfigOption, {
      id: 'model',
      category: 'model',
      label: 'Model',
      currentValue: 'a',
      options: [],
    }),
  ).toThrow(/options/);
  expect(() =>
    parse(schemas.setSessionConfig, { optionId: '', value: 'x' }),
  ).toThrow(/optionId/);
});

test('validates optional cwd on fresh and resume open session requests', () => {
  expect(
    parse(schemas.open, { start: 'fresh', branch: 'main', cwd: '/repo/a' }),
  ).toEqual({ start: 'fresh', branch: 'main', cwd: '/repo/a' });

  expect(
    parse(schemas.open, {
      start: 'resume',
      branch: 'main',
      tip: 't1',
      resumeToken: 'tok-1',
      cwd: '/repo/b',
    }),
  ).toEqual({
    start: 'resume',
    branch: 'main',
    tip: 't1',
    resumeToken: 'tok-1',
    cwd: '/repo/b',
  });

  expect(parse(schemas.open, { start: 'fresh', branch: 'main' })).toEqual({
    start: 'fresh',
    branch: 'main',
  });

  expect(() =>
    parse(schemas.open, { start: 'fresh', branch: 'main', cwd: '' }),
  ).toThrow(/cwd/);
  expect(() =>
    parse(schemas.open, {
      start: 'resume',
      branch: 'main',
      tip: null,
      resumeToken: 'tok-1',
      cwd: '',
    }),
  ).toThrow(/cwd/);
});
