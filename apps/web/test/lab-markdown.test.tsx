import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LabMarkdown } from '../src/components/lab/LabMarkdown.js';

describe('LabMarkdown sanitization and rendering', () => {
  it('neutralizes script tags, onerror attributes, and javascript: links', () => {
    const dirty = [
      '# Lesson',
      '<script>window.__xss = true;</script>',
      '<img src="x" onerror="window.__xssImg = true" alt="bad">',
      '[click me](javascript:alert(1))',
      '[official](https://man7.org/linux/man-pages/man8/ip.8.html)',
    ].join('\n\n');

    const { container } = render(<LabMarkdown content={dirty} />);

    expect(container.querySelector('script')).toBeNull();
    const img = container.querySelector('img');
    if (img) {
      expect(img.getAttribute('onerror')).toBeNull();
    }

    const links = Array.from(container.querySelectorAll('a'));
    for (const a of links) {
      const href = a.getAttribute('href') ?? '';
      expect(href.toLowerCase()).not.toMatch(/^javascript:/);
    }

    const external = screen.getByRole('link', { name: 'official' });
    expect(external).toHaveAttribute('target', '_blank');
    expect(external).toHaveAttribute('rel', 'noreferrer noopener');
  });
});
