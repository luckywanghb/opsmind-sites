'use client';

import { Fragment, type ReactNode } from 'react';

/**
 * Render the small Markdown subset used by knowledge documents as React text
 * nodes. Raw HTML is intentionally treated as text, so an edited document
 * cannot inject markup into the owner settings page.
 */
function inlineText(value: string): ReactNode[] {
  const parts = value.split(/(`[^`]*`)/u);
  return parts.map((part, index) =>
    part.startsWith('`') && part.endsWith('`') ? (
      <code key={`${part}-${index}`}>{part.slice(1, -1)}</code>
    ) : (
      <Fragment key={`${part}-${index}`}>{part}</Fragment>
    ),
  );
}

export function MarkdownPreview({ content }: { content: string }) {
  const lines = content.replaceAll('\r\n', '\n').split('\n');
  const blocks: ReactNode[] = [];
  let listItems: string[] = [];
  let codeLines: string[] = [];
  let inCode = false;

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`list-${blocks.length}`}>
        {listItems.map((item, index) => (
          <li key={`${item}-${index}`}>{inlineText(item)}</li>
        ))}
      </ul>,
    );
    listItems = [];
  };

  const flushCode = () => {
    if (codeLines.length === 0) return;
    blocks.push(
      <pre key={`code-${blocks.length}`}>
        <code>{codeLines.join('\n')}</code>
      </pre>,
    );
    codeLines = [];
  };

  lines.forEach((line, index) => {
    if (line.trim().startsWith('```')) {
      if (inCode) flushCode();
      else {
        flushList();
        codeLines = [];
      }
      inCode = !inCode;
      return;
    }

    if (inCode) {
      codeLines.push(line);
      return;
    }

    const heading = /^(#{1,3})\s+(.+)$/u.exec(line);
    if (heading) {
      flushList();
      const level = heading[1].length;
      const Heading = level === 1 ? 'h3' : level === 2 ? 'h4' : 'h5';
      blocks.push(
        <Heading key={`heading-${index}`}>{inlineText(heading[2])}</Heading>,
      );
      return;
    }

    const listItem = /^\s*[-*]\s+(.+)$/u.exec(line);
    if (listItem) {
      listItems.push(listItem[1]);
      return;
    }

    flushList();
    if (line.trim()) {
      blocks.push(<p key={`paragraph-${index}`}>{inlineText(line)}</p>);
    }
  });

  if (inCode) flushCode();
  flushList();

  if (blocks.length === 0) {
    return <p className="settings-preview__empty">暂无可预览内容。</p>;
  }
  return <div className="settings-markdown-preview">{blocks}</div>;
}
