import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import * as library from '../../index';
import MarkdownContent from './MarkdownContent.vue';

const wrappers: { unmount(): void }[] = [];
afterEach(() => wrappers.splice(0).forEach((wrapper) => wrapper.unmount()));

function render(content: string, attrs: Record<string, unknown> = {}) {
  const wrapper = mount(MarkdownContent, {
    props: { content },
    attrs,
  });
  wrappers.push(wrapper);
  return wrapper;
}

describe('MarkdownContent', () => {
  it('is exported from the package entry and renders paragraphs and inline formatting', () => {
    expect(library).toHaveProperty('MarkdownContent', MarkdownContent);
    const wrapper = render(
      'Hello **bold**, *italic*, ~~deleted~~, and `inline_code` with snake_case_identifier and window.__flag + obj.__other.',
    );
    expect(wrapper.find('.wui-markdown-content').exists()).toBe(true);
    expect(wrapper.get('p.wui-markdown-content__paragraph').text()).toBe(
      'Hello bold, italic, deleted, and inline_code with snake_case_identifier and window.__flag + obj.__other.',
    );
    expect(wrapper.findAll('em')).toHaveLength(1);
    expect(wrapper.get('strong.wui-markdown-content__strong').text()).toBe(
      'bold',
    );
    expect(wrapper.get('em.wui-markdown-content__em').text()).toBe('italic');
    expect(wrapper.get('del.wui-markdown-content__del').text()).toBe('deleted');
    expect(wrapper.get('code.wui-markdown-content__inline-code').text()).toBe(
      'inline_code',
    );
  });

  it('renders headings h1 through h6', () => {
    const wrapper = render(
      [
        '# Heading 1',
        '## Heading 2',
        '### Heading 3',
        '#### Heading 4',
        '##### Heading 5',
        '###### Heading 6',
      ].join('\n'),
    );
    for (let level = 1; level <= 6; level++) {
      const heading = wrapper.get(
        `h${level}.wui-markdown-content__heading--${level}`,
      );
      expect(heading.text()).toBe(`Heading ${level}`);
    }
  });

  it('renders fenced code blocks with optional language header and preserves raw text', () => {
    const wrapper = render(
      [
        '```ts',
        'const html = "<script>alert(1)</script>";',
        'console.log(html);',
        '```',
        '',
        '~~~',
        'plain code block',
        '~~~',
      ].join('\n'),
    );
    const blocks = wrapper.findAll('.wui-markdown-content__code-block');
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.get('.wui-markdown-content__code-language').text()).toBe(
      'ts',
    );
    expect(blocks[0]?.get('code.wui-markdown-content__code').text()).toBe(
      'const html = "<script>alert(1)</script>";\nconsole.log(html);',
    );
    expect(blocks[0]?.find('script').exists()).toBe(false);
    expect(blocks[1]?.find('.wui-markdown-content__code-header').exists()).toBe(
      false,
    );
    expect(blocks[1]?.get('code.wui-markdown-content__code').text()).toBe(
      'plain code block',
    );
  });

  it('renders ordered, unordered, and nested lists', () => {
    const wrapper = render(
      [
        '- First item',
        '  - Nested bullet',
        '  - Second nested',
        '- Second item',
        '',
        '3. Third step',
        '4. Fourth step',
      ].join('\n'),
    );
    const unordered = wrapper.findAll(
      'ul.wui-markdown-content__list--unordered',
    );
    expect(unordered).toHaveLength(2);
    expect(
      unordered[1]?.findAll(':scope > li').map((item) => item.text()),
    ).toEqual(['Nested bullet', 'Second nested']);

    const ordered = wrapper.get('ol.wui-markdown-content__list--ordered');
    expect(ordered.attributes('start')).toBe('3');
    expect(ordered.findAll(':scope > li').map((item) => item.text())).toEqual([
      'Third step',
      'Fourth step',
    ]);
  });

  it('renders blockquotes and horizontal rules', () => {
    const wrapper = render(
      [
        '> Quoted **guidance**',
        '> Second line',
        '',
        '---',
        '',
        'After rule',
      ].join('\n'),
    );
    const quote = wrapper.get('blockquote.wui-markdown-content__blockquote');
    expect(quote.text()).toBe('Quoted guidance Second line');
    expect(quote.get('strong').text()).toBe('guidance');
    expect(wrapper.find('hr.wui-markdown-content__hr').exists()).toBe(true);
  });

  it('renders safe http, https, and mailto links with rel="noopener noreferrer"', () => {
    const wrapper = render(
      'Visit [Docs](https://example.com/docs), [Legacy](http://example.com), or [Email](mailto:team@example.com) and <https://warmsea.dev>.',
    );
    const links = wrapper.findAll('a.wui-markdown-content__link');
    expect(links).toHaveLength(4);
    expect(links[0]?.attributes('href')).toBe('https://example.com/docs');
    expect(links[0]?.attributes('target')).toBe('_blank');
    expect(links[0]?.attributes('rel')).toBe('noopener noreferrer');

    expect(links[1]?.attributes('href')).toBe('http://example.com/');
    expect(links[1]?.attributes('target')).toBe('_blank');
    expect(links[1]?.attributes('rel')).toBe('noopener noreferrer');

    expect(links[2]?.attributes('href')).toBe('mailto:team@example.com');
    expect(links[2]?.attributes('target')).toBeUndefined();
    expect(links[2]?.attributes('rel')).toBe('noopener noreferrer');

    expect(links[3]?.attributes('href')).toBe('https://warmsea.dev/');
    expect(links[3]?.attributes('rel')).toBe('noopener noreferrer');
  });

  it('escapes raw HTML tags as literal text and never injects executable elements', () => {
    const payload = [
      '<script>window.__xss = true;</script>',
      '<img src="x" onerror="window.__xss = true" />',
      '<iframe src="https://evil.example"></iframe>',
      'Inline <svg onload="alert(1)">text</svg> remains escaped.',
    ].join('\n\n');

    const wrapper = render(payload);
    expect(wrapper.find('script').exists()).toBe(false);
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.find('iframe').exists()).toBe(false);
    expect(wrapper.find('svg').exists()).toBe(false);
    expect(wrapper.text()).toContain('<script>window.__xss = true;</script>');
    expect(wrapper.text()).toContain(
      '<img src="x" onerror="window.__xss = true" />',
    );
    expect(wrapper.text()).toContain(
      '<iframe src="https://evil.example"></iframe>',
    );
  });

  it('rejects and neutralizes javascript:, data:, vbscript:, and obfuscated unsafe URLs', () => {
    const wrapper = render(
      [
        '[Click js](javascript:alert(1))',
        '[Click upper](JaVaScRiPt:alert(1))',
        '[Click tab](java\tscript:alert(1))',
        '[Click data](data:text/html,<script>alert(1)</script>)',
        '[Click vb](vbscript:msgbox(1))',
        '[Click relative](/internal/path)',
        '<javascript:alert(1)>',
      ].join('\n'),
    );
    expect(wrapper.findAll('a')).toHaveLength(0);
    expect(wrapper.text()).toContain('Click js');
    expect(wrapper.text()).toContain('Click upper');
    expect(wrapper.text()).toContain('Click tab');
    expect(wrapper.text()).toContain('Click data');
    expect(wrapper.text()).toContain('Click vb');
    expect(wrapper.text()).toContain('Click relative');
    expect(wrapper.text()).toContain('<javascript:alert(1)>');
  });

  it('handles partial and streaming markdown gracefully without throwing', async () => {
    const wrapper = render('');
    expect(wrapper.text()).toBe('');

    await wrapper.setProps({ content: 'Starting **bold and `code' });
    expect(wrapper.text()).toBe('Starting **bold and `code');

    await wrapper.setProps({ content: '```ts\nconst x = 1;' });
    expect(wrapper.get('code.wui-markdown-content__code').text()).toBe(
      'const x = 1;',
    );
    expect(wrapper.get('.wui-markdown-content__code-language').text()).toBe(
      'ts',
    );

    await wrapper.setProps({
      content: '```ts\nconst x = 1;\n```\n\nDone with [unfinished](https://ex',
    });
    expect(wrapper.get('code.wui-markdown-content__code').text()).toBe(
      'const x = 1;',
    );
    expect(wrapper.text()).toContain('Done with [unfinished](https://ex');
  });

  it('forwards native attributes and merges classes onto the root container', () => {
    const wrapper = render('Hello', {
      id: 'md-1',
      class: 'custom-markdown',
      dir: 'rtl',
      'data-testid': 'md',
    });
    const root = wrapper.get('div.wui-markdown-content');
    expect(root.attributes('id')).toBe('md-1');
    expect(root.attributes('dir')).toBe('rtl');
    expect(root.attributes('data-testid')).toBe('md');
    expect(root.classes()).toContain('custom-markdown');
  });
});
