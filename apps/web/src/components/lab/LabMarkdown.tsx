import React from 'react';
import Markdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import remarkGfm from 'remark-gfm';
import { cn } from '@/lib/utils.js';

export interface LabMarkdownProps {
  content: string;
  className?: string;
}

function isSameOriginOrRelativeUrl(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed || trimmed.startsWith('//')) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1';
      return new URL(trimmed).origin === origin;
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Renders sanitized lesson Markdown (no raw HTML, no javascript:/data: links, no remote images).
 * Code blocks, inline code and links wrap long lines so lessons never scroll sideways (DESIGN.md).
 */
export const LabMarkdown: React.FC<LabMarkdownProps> = ({ content, className }) => (
  <div data-testid="lab-markdown" className={cn('space-y-3 text-sm leading-relaxed text-foreground', className)}>
    <Markdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeSanitize]}
      components={{
        h1: ({ children }) => <h2 className="mt-4 text-lg font-semibold text-foreground">{children}</h2>,
        h2: ({ children }) => <h2 className="mt-4 text-base font-semibold text-foreground">{children}</h2>,
        h3: ({ children }) => <h3 className="mt-3 text-sm font-semibold text-foreground">{children}</h3>,
        p: ({ children }) => <p className="leading-relaxed">{children}</p>,
        ul: ({ children }) => <ul className="list-disc space-y-1 pl-5">{children}</ul>,
        ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5">{children}</ol>,
        li: ({ children }) => <li className="leading-relaxed">{children}</li>,
        a: ({ href, children }) => {
          const isExternal = Boolean(href && (/^https?:\/\//i.test(href) || href.startsWith('//')));
          return (
            <a
              href={href}
              target={isExternal ? '_blank' : undefined}
              rel={isExternal ? 'noreferrer noopener' : undefined}
              className="text-link underline underline-offset-2 [overflow-wrap:anywhere] hover:opacity-80"
            >
              {children}
            </a>
          );
        },
        img: ({ src, alt, title }) => {
          if (!src || !isSameOriginOrRelativeUrl(src)) {
            return alt ? <span className="text-muted-foreground">{alt}</span> : null;
          }
          return <img src={src} alt={alt ?? ''} title={title} className="max-w-full rounded-md border border-border" />;
        },
        code: ({ className: codeClassName, children }) => {
          const isBlock = Boolean(codeClassName && codeClassName.startsWith('language-'));
          if (isBlock) {
            return (
              <code className={cn('font-mono text-xs text-foreground', codeClassName)}>{children}</code>
            );
          }
          return (
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground [overflow-wrap:anywhere]">
              {children}
            </code>
          );
        },
        pre: ({ children }) => (
          <pre className="rounded-md border border-border bg-muted/40 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
            {children}
          </pre>
        ),
        blockquote: ({ children }) => (
          <blockquote className="border-l-2 border-gold pl-3 text-muted-foreground">{children}</blockquote>
        ),
        table: ({ children }) => (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full border-collapse text-left text-xs">{children}</table>
          </div>
        ),
        th: ({ children }) => <th className="border-b border-border bg-muted/40 px-3 py-2 font-semibold">{children}</th>,
        td: ({ children }) => <td className="border-t border-border px-3 py-2">{children}</td>,
      }}
    >
      {content}
    </Markdown>
  </div>
);
