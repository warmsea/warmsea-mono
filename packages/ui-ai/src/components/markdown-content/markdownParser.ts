export type MarkdownInlineNode =
  | { type: 'text'; value: string }
  | { type: 'strong'; children: MarkdownInlineNode[] }
  | { type: 'emphasis'; children: MarkdownInlineNode[] }
  | { type: 'strikethrough'; children: MarkdownInlineNode[] }
  | { type: 'code'; value: string }
  | { type: 'link'; href: string; children: MarkdownInlineNode[] }
  | { type: 'line-break' };

export interface MarkdownListItemNode {
  children: MarkdownBlockNode[];
}

export type MarkdownBlockNode =
  | {
      type: 'heading';
      level: 1 | 2 | 3 | 4 | 5 | 6;
      children: MarkdownInlineNode[];
    }
  | { type: 'paragraph'; children: MarkdownInlineNode[] }
  | { type: 'code-block'; language: string; code: string }
  | { type: 'blockquote'; children: MarkdownBlockNode[] }
  | {
      type: 'list';
      ordered: boolean;
      start: number;
      items: MarkdownListItemNode[];
    }
  | { type: 'thematic-break' };

const MAX_NESTING_DEPTH = 16;
const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

export function sanitizeMarkdownUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (!SAFE_PROTOCOLS.has(parsed.protocol)) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

const HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*(.*)$/;
const THEMATIC_BREAK_RE =
  /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const BLOCKQUOTE_RE = /^ {0,3}> ?(.*)$/;
const LIST_ITEM_RE = /^([ \t]*)([-*+]|(\d{1,9})[.)])[ \t]+(.*)$/;
const ESCAPABLE_CHARS = new Set([
  '\\',
  '`',
  '*',
  '_',
  '{',
  '}',
  '[',
  ']',
  '(',
  ')',
  '#',
  '+',
  '-',
  '.',
  '!',
  '~',
  '<',
  '>',
  '|',
]);

function normalizeLineEndings(input: string): string {
  return input.replace(/\r\n?/g, '\n');
}

function expandIndent(prefix: string): number {
  let width = 0;
  for (const ch of prefix) {
    width += ch === '\t' ? 2 : 1;
  }
  return width;
}

function stripClosingHashes(text: string): string {
  return text.replace(/[ \t]+#+[ \t]*$/, '');
}

function isBlockBoundary(line: string): boolean {
  if (!line.trim()) return true;
  if (HEADING_RE.test(line)) return true;
  if (FENCE_OPEN_RE.test(line)) return true;
  if (THEMATIC_BREAK_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (LIST_ITEM_RE.test(line)) return true;
  return false;
}

function stripIndent(line: string, maxSpaces: number): string {
  let removed = 0;
  let index = 0;
  while (index < line.length && removed < maxSpaces) {
    const ch = line[index];
    if (ch === ' ') {
      removed += 1;
      index += 1;
    } else if (ch === '\t') {
      removed += 2;
      index += 1;
    } else {
      break;
    }
  }
  return line.slice(index);
}

function parseList(
  lines: string[],
  startIndex: number,
  depth: number,
): { node: MarkdownBlockNode; nextIndex: number } {
  const firstMatch = LIST_ITEM_RE.exec(lines[startIndex] ?? '');
  if (!firstMatch) {
    return {
      node: { type: 'paragraph', children: [] },
      nextIndex: startIndex + 1,
    };
  }

  const baseIndent = expandIndent(firstMatch[1] ?? '');
  const ordered = firstMatch[3] !== undefined;
  const start = ordered ? Number.parseInt(firstMatch[3] ?? '1', 10) : 1;
  const items: MarkdownListItemNode[] = [];
  let i = startIndex;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const match = LIST_ITEM_RE.exec(line);
    if (!match) break;

    const indent = expandIndent(match[1] ?? '');
    const itemOrdered = match[3] !== undefined;
    if (indent !== baseIndent || itemOrdered !== ordered) break;

    const markerLength = (match[2] ?? '').length + 1;
    const contentIndent = baseIndent + markerLength;
    const itemLines: string[] = [match[4] ?? ''];
    i++;

    while (i < lines.length) {
      const nextLine = lines[i] ?? '';
      if (!nextLine.trim()) {
        let lookahead = i + 1;
        while (lookahead < lines.length && !(lines[lookahead] ?? '').trim()) {
          lookahead++;
        }
        const afterBlank = lines[lookahead];
        if (afterBlank === undefined) {
          i = lookahead;
          break;
        }
        const nextMatch = LIST_ITEM_RE.exec(afterBlank);
        const afterIndent = expandIndent(
          /^([ \t]*)/.exec(afterBlank)?.[1] ?? '',
        );
        if (
          afterIndent > baseIndent ||
          (nextMatch && expandIndent(nextMatch[1] ?? '') > baseIndent)
        ) {
          itemLines.push('');
          i++;
          continue;
        }
        if (
          nextMatch &&
          expandIndent(nextMatch[1] ?? '') === baseIndent &&
          (nextMatch[3] !== undefined) === ordered
        ) {
          i = lookahead;
          break;
        }
        break;
      }

      const nextMatch = LIST_ITEM_RE.exec(nextLine);
      if (nextMatch) {
        const nextIndent = expandIndent(nextMatch[1] ?? '');
        if (nextIndent <= baseIndent) break;
        itemLines.push(
          stripIndent(nextLine, Math.min(nextIndent, contentIndent)),
        );
        i++;
        continue;
      }

      const leadingWhitespace = /^([ \t]*)/.exec(nextLine)?.[1] ?? '';
      const nextIndent = expandIndent(leadingWhitespace);
      if (nextIndent > baseIndent) {
        itemLines.push(
          stripIndent(nextLine, Math.min(nextIndent, contentIndent)),
        );
        i++;
        continue;
      }

      if (isBlockBoundary(nextLine)) break;
      itemLines.push(nextLine.trimStart());
      i++;
    }

    const children =
      depth >= MAX_NESTING_DEPTH
        ? [
            {
              type: 'paragraph' as const,
              children: parseInline(itemLines.join('\n'), depth + 1),
            },
          ]
        : parseBlocks(itemLines, depth + 1);

    items.push({ children });
  }

  return {
    node: { type: 'list', ordered, start, items },
    nextIndex: i,
  };
}

function parseBlocks(lines: string[], depth: number): MarkdownBlockNode[] {
  const blocks: MarkdownBlockNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? '';

    if (!line.trim()) {
      i++;
      continue;
    }

    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const fence = fenceMatch[1] ?? '```';
      const fenceChar = fence[0] ?? '`';
      const fenceLength = fence.length;
      const info = (fenceMatch[2] ?? '').trim();
      const language = info.split(/\s+/)[0] ?? '';
      const codeLines: string[] = [];
      i++;

      while (i < lines.length) {
        const candidate = lines[i] ?? '';
        const trimmed = candidate.replace(/^ {0,3}/, '');
        if (
          trimmed.startsWith(fenceChar.repeat(fenceLength)) &&
          trimmed
            .slice(fenceLength)
            .replace(new RegExp(`^${fenceChar}*`), '')
            .trim() === ''
        ) {
          i++;
          break;
        }
        codeLines.push(candidate);
        i++;
      }

      blocks.push({
        type: 'code-block',
        language,
        code: codeLines.join('\n'),
      });
      continue;
    }

    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = (headingMatch[1]?.length ?? 1) as 1 | 2 | 3 | 4 | 5 | 6;
      const text = stripClosingHashes(headingMatch[2] ?? '');
      blocks.push({
        type: 'heading',
        level,
        children: parseInline(text, 0),
      });
      i++;
      continue;
    }

    if (THEMATIC_BREAK_RE.test(line)) {
      blocks.push({ type: 'thematic-break' });
      i++;
      continue;
    }

    const quoteMatch = BLOCKQUOTE_RE.exec(line);
    if (quoteMatch) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const current = lines[i] ?? '';
        const match = BLOCKQUOTE_RE.exec(current);
        if (!match) break;
        quoteLines.push(match[1] ?? '');
        i++;
      }
      const children =
        depth >= MAX_NESTING_DEPTH
          ? [
              {
                type: 'paragraph' as const,
                children: parseInline(quoteLines.join('\n'), depth + 1),
              },
            ]
          : parseBlocks(quoteLines, depth + 1);
      blocks.push({ type: 'blockquote', children });
      continue;
    }

    if (LIST_ITEM_RE.test(line)) {
      const { node, nextIndex } = parseList(lines, i, depth);
      blocks.push(node);
      i = nextIndex;
      continue;
    }

    const paragraphLines: string[] = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i] ?? '';
      if (isBlockBoundary(next)) break;
      paragraphLines.push(next);
      i++;
    }
    blocks.push({
      type: 'paragraph',
      children: parseParagraphLines(paragraphLines),
    });
  }

  return blocks;
}

function parseParagraphLines(lines: string[]): MarkdownInlineNode[] {
  const result: MarkdownInlineNode[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx] ?? '';
    const isLast = idx === lines.length - 1;
    const hardBreak = !isLast && /(?: {2,}|\\)$/.test(raw);
    const cleaned = hardBreak ? raw.replace(/(?: {2,}|\\)$/, '') : raw;
    appendInlineNodes(result, parseInline(cleaned, 0));
    if (!isLast) {
      if (hardBreak) {
        result.push({ type: 'line-break' });
      } else {
        appendText(result, ' ');
      }
    }
  }
  return result;
}

function appendText(nodes: MarkdownInlineNode[], value: string): void {
  if (!value) return;
  const last = nodes[nodes.length - 1];
  if (last && last.type === 'text') {
    last.value += value;
  } else {
    nodes.push({ type: 'text', value });
  }
}

function appendInlineNodes(
  target: MarkdownInlineNode[],
  incoming: MarkdownInlineNode[],
): void {
  for (const node of incoming) {
    if (node.type === 'text') {
      appendText(target, node.value);
    } else {
      target.push(node);
    }
  }
}

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[A-Za-z0-9_]/.test(ch);
}

function skipInlineCode(input: string, start: number): number {
  let tickCount = 0;
  while (input[start + tickCount] === '`') tickCount++;
  const closing = '`'.repeat(tickCount);
  let pos = start + tickCount;
  while (pos < input.length) {
    const found = input.indexOf(closing, pos);
    if (found === -1) return start;
    const before = input[found - 1];
    const after = input[found + tickCount];
    if (before !== '`' && after !== '`') {
      return found + tickCount;
    }
    pos = found + 1;
  }
  return start;
}

function findClosingDelimiter(
  input: string,
  from: number,
  delimiter: string,
  requireWordBoundary: boolean,
): number {
  let index = from;
  while (index < input.length) {
    const ch = input[index];
    if (ch === '\\' && index + 1 < input.length) {
      index += 2;
      continue;
    }
    if (ch === '`') {
      const spanEnd = skipInlineCode(input, index);
      index = spanEnd > index ? spanEnd : index + 1;
      continue;
    }
    if (input.startsWith(delimiter, index)) {
      const prev = input[index - 1];
      const next = input[index + delimiter.length];
      const validBoundary = !requireWordBoundary || !isWordChar(next);
      if (prev && !/\s/.test(prev) && validBoundary) {
        return index;
      }
    }
    index++;
  }
  return -1;
}

function parseLink(
  input: string,
  start: number,
  depth: number,
): { nodes: MarkdownInlineNode[]; nextIndex: number } | null {
  let pos = start + 1;
  let bracketDepth = 1;
  while (pos < input.length && bracketDepth > 0) {
    const ch = input[pos];
    if (ch === '\\' && pos + 1 < input.length) {
      pos += 2;
      continue;
    }
    if (ch === '`') {
      const end = skipInlineCode(input, pos);
      pos = end > pos ? end : pos + 1;
      continue;
    }
    if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth--;
    if (bracketDepth > 0) pos++;
  }
  if (bracketDepth !== 0 || input[pos + 1] !== '(') return null;

  const labelText = input.slice(start + 1, pos);
  let destPos = pos + 2;
  let parenDepth = 1;
  while (destPos < input.length && parenDepth > 0) {
    const ch = input[destPos];
    if (ch === '\\' && destPos + 1 < input.length) {
      destPos += 2;
      continue;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth--;
    if (parenDepth > 0) destPos++;
  }
  if (parenDepth !== 0) return null;

  const rawDestination = input.slice(pos + 2, destPos).trim();
  let urlPart = rawDestination;
  if (urlPart.startsWith('<')) {
    const angleEnd = urlPart.indexOf('>');
    if (angleEnd !== -1) {
      urlPart = urlPart.slice(1, angleEnd);
    }
  } else {
    const titleSplit = urlPart.match(/^(\S+)(?:\s+(?:"[^"]*"|'[^']*'))?$/);
    if (titleSplit && titleSplit[1]) {
      urlPart = titleSplit[1];
    }
  }

  const labelNodes = parseInline(labelText, depth + 1);
  const safeHref = sanitizeMarkdownUrl(urlPart);
  if (!safeHref) {
    return {
      nodes: labelNodes,
      nextIndex: destPos + 1,
    };
  }
  return {
    nodes: [{ type: 'link', href: safeHref, children: labelNodes }],
    nextIndex: destPos + 1,
  };
}

function parseInline(input: string, depth: number): MarkdownInlineNode[] {
  if (!input) return [];
  if (depth >= MAX_NESTING_DEPTH) {
    return [{ type: 'text', value: input }];
  }

  const nodes: MarkdownInlineNode[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i] ?? '';

    if (ch === '\\' && i + 1 < input.length) {
      const next = input[i + 1] ?? '';
      if (ESCAPABLE_CHARS.has(next)) {
        appendText(nodes, next);
        i += 2;
        continue;
      }
    }

    if (ch === '`') {
      let tickCount = 0;
      while (input[i + tickCount] === '`') tickCount++;
      const end = skipInlineCode(input, i);
      if (end > i) {
        let code = input.slice(i + tickCount, end - tickCount);
        if (
          code.length >= 2 &&
          code.startsWith(' ') &&
          code.endsWith(' ') &&
          code.trim().length > 0
        ) {
          code = code.slice(1, -1);
        }
        nodes.push({ type: 'code', value: code });
        i = end;
        continue;
      }
      appendText(nodes, '`'.repeat(tickCount));
      i += tickCount;
      continue;
    }

    if (ch === '[') {
      const parsedLink = parseLink(input, i, depth);
      if (parsedLink) {
        appendInlineNodes(nodes, parsedLink.nodes);
        i = parsedLink.nextIndex;
        continue;
      }
    }

    if (ch === '<') {
      const closeAngle = input.indexOf('>', i + 1);
      if (closeAngle > i + 1) {
        const inner = input.slice(i + 1, closeAngle);
        if (!/\s/.test(inner)) {
          const safeHref = sanitizeMarkdownUrl(inner);
          if (safeHref) {
            nodes.push({
              type: 'link',
              href: safeHref,
              children: [{ type: 'text', value: inner }],
            });
            i = closeAngle + 1;
            continue;
          }
        }
      }
    }

    if (
      input.startsWith('~~', i) &&
      input[i + 2] &&
      !/\s/.test(input[i + 2] ?? '')
    ) {
      const close = findClosingDelimiter(input, i + 2, '~~', false);
      if (close > i + 2) {
        nodes.push({
          type: 'strikethrough',
          children: parseInline(input.slice(i + 2, close), depth + 1),
        });
        i = close + 2;
        continue;
      }
    }

    if (input.startsWith('**', i) || input.startsWith('__', i)) {
      const delim = input.slice(i, i + 2);
      const isUnderscore = delim === '__';
      const prev = input[i - 1];
      const after = input[i + 2];
      if (after && !/\s/.test(after) && (!isUnderscore || !isWordChar(prev))) {
        const close = findClosingDelimiter(input, i + 2, delim, isUnderscore);
        if (close > i + 2) {
          nodes.push({
            type: 'strong',
            children: parseInline(input.slice(i + 2, close), depth + 1),
          });
          i = close + 2;
          continue;
        }
      }
    }

    if (ch === '*' || ch === '_') {
      const isUnderscore = ch === '_';
      const prev = input[i - 1];
      const after = input[i + 1];
      if (
        after &&
        after !== ch &&
        !/\s/.test(after) &&
        (!isUnderscore || !isWordChar(prev))
      ) {
        const close = findClosingDelimiter(input, i + 1, ch, isUnderscore);
        if (close > i + 1) {
          nodes.push({
            type: 'emphasis',
            children: parseInline(input.slice(i + 1, close), depth + 1),
          });
          i = close + 1;
          continue;
        }
      }
    }

    appendText(nodes, ch);
    i++;
  }

  return nodes;
}

export function parseMarkdown(content: string): MarkdownBlockNode[] {
  if (!content) return [];
  const normalized = normalizeLineEndings(content);
  const lines = normalized.split('\n');
  return parseBlocks(lines, 0);
}
