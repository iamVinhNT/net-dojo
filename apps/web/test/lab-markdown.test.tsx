import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LabMarkdown } from '../src/components/lab/LabMarkdown.js';

describe('LabMarkdown sanitization and rendering', () => {
  it('neutralizes script, onerror, javascript:/data: links, protocol-relative links, and remote images', () => {
    const dirty = [
      '# Lesson',
      '<script>window.__xss = true;</script>',
      '<img src="/local.png" onerror="window.__xssImg = true" alt="local-pic">',
      '![remote-alt](https://evil.example/track.png)',
      '[js-link](javascript:alert(1))',
      '[data-link](data:text/html,<script>alert(1)</script>)',
      '[proto-link](//cdn.example/doc)',
      '[official](https://man7.org/linux/man-pages/man8/ip.8.html)',
    ].join('\n\n');

    const { container } = render(<LabMarkdown content={dirty} />);

    expect(container.querySelector('script')).toBeNull();

    // Remote image must not render an <img> tag, only its alt text
    expect(container.querySelector('img[src*="evil.example"]')).toBeNull();
    expect(screen.getByText('remote-alt')).toBeInTheDocument();

    // Local image has onerror stripped (or is absent if sanitized)
    const localImgs = Array.from(container.querySelectorAll('img'));
    for (const img of localImgs) {
      expect(img.getAttribute('onerror')).toBeNull();
    }

    // No javascript: or data: hrefs anywhere
    const links = Array.from(container.querySelectorAll('a'));
    for (const a of links) {
      const href = a.getAttribute('href') ?? '';
      expect(href.toLowerCase()).not.toMatch(/^(javascript|data):/);
    }

    // Protocol-relative and external links carry target=_blank and rel=noreferrer noopener
    const proto = screen.getByRole('link', { name: 'proto-link' });
    expect(proto).toHaveAttribute('target', '_blank');
    expect(proto).toHaveAttribute('rel', 'noreferrer noopener');

    const external = screen.getByRole('link', { name: 'official' });
    expect(external).toHaveAttribute('target', '_blank');
    expect(external).toHaveAttribute('rel', 'noreferrer noopener');
  });
});
