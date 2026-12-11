import { describe, expect, it } from 'vitest';
import {
  detectLemonSqueezyInHtml,
  isPathDisallowedByRobots,
} from '../outreach/lead-checker.js';

describe('Outreach Lead Checker (pure helpers)', () => {
  it('detects lemon.js and lemonsqueezy.com checkout links in public HTML', () => {
    const html = `
      <html>
        <head><script src="https://app.lemonsqueezy.com/assets/lemon.js" defer></script></head>
        <body>
          <a class="lemonsqueezy-button" href="https://acme.lemonsqueezy.com/buy/abc-123">Buy</a>
        </body>
      </html>
    `;

    const res = detectLemonSqueezyInHtml(html);
    expect(res.signals).toContain('lemon.js');
    expect(res.signals).toContain('lemonsqueezy.com-checkout');
    expect(res.signals).toContain('lemonsqueezy-button');
    expect(res.matchedUrls).toContain('https://acme.lemonsqueezy.com/buy/abc-123');
  });

  it('respects robots.txt wildcard Disallow rules', () => {
    const robots = `
      User-agent: *
      Disallow: /pricing
      Disallow: /admin
    `;

    expect(isPathDisallowedByRobots(robots, '/')).toBe(false);
    expect(isPathDisallowedByRobots(robots, '/pricing')).toBe(true);
    expect(isPathDisallowedByRobots('User-agent: *\nDisallow: /', '/')).toBe(true);
  });
});
