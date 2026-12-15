import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SCRIPT = join(process.cwd(), 'scripts/generate-legal-pages.mjs');

function evalGenerator(snippet: string): string {
  return execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
      import { pathToFileURL } from 'node:url';
      import { join } from 'node:path';
      const mod = await import(pathToFileURL(join(process.cwd(), 'scripts/generate-legal-pages.mjs')).href);
      ${snippet}
      `,
    ],
    { cwd: process.cwd(), encoding: 'utf8' }
  ).trim();
}

describe('generate-legal-pages', () => {
  it('renders markdown headings, lists, and bold without inventing copy', () => {
    const payload = evalGenerator(`
      const sample = [
        '# Title Skipped',
        '',
        'Last Updated: See Commit Time',
        '',
        '## Data Collection',
        '',
        '**We do not collect any data.**',
        '',
        '- No cookies',
        '',
        '### Nested',
        '',
        'Plain paragraph with [link](https://example.com).',
      ].join('\\n');
      process.stdout.write(JSON.stringify({
        html: mod.markdownToHtml(sample),
        inline: mod.renderInline('a **b** c'),
      }));
    `);

    const { html, inline } = JSON.parse(payload) as { html: string; inline: string };
    expect(html).not.toContain('<h1>');
    expect(html).toContain('<h2>Data Collection</h2>');
    expect(html).toContain('<strong>We do not collect any data.</strong>');
    expect(html).toContain('<li>No cookies</li>');
    expect(html).toContain('<h3>Nested</h3>');
    expect(html).toContain('href="https://example.com"');
    expect(inline).toContain('<strong>b</strong>');
  });

  it('writes static terms/privacy HTML variants into outDir', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'vidulum-legal-'));
    try {
      execFileSync(process.execPath, [SCRIPT, '--out', outDir], {
        cwd: process.cwd(),
        encoding: 'utf8',
      });

      const termsIndex = join(outDir, 'terms', 'index.html');
      const privacyFlat = join(outDir, 'privacy.html');
      expect(existsSync(termsIndex)).toBe(true);
      expect(existsSync(privacyFlat)).toBe(true);
      expect(existsSync(join(outDir, 'terms.html'))).toBe(true);
      expect(existsSync(join(outDir, 'privacy', 'index.html'))).toBe(true);

      const terms = readFileSync(termsIndex, 'utf8');
      const privacy = readFileSync(privacyFlat, 'utf8');

      expect(terms).toContain('<title>Terms of Use | Vidulum Wallet</title>');
      expect(terms).toContain('canonical" href="https://vidulum.app/terms"');
      expect(terms).toContain('Non-custodial');
      expect(terms).toContain('Back to app');
      expect(terms).not.toContain('main.tsx');
      expect(terms).not.toContain('id="root"');

      expect(privacy).toContain('<title>Privacy Policy | Vidulum Wallet</title>');
      expect(privacy).toContain('We do not collect any data');
      expect(privacy).toContain('Last updated:');
      // No contact email is published in repo docs — page must not invent one.
      expect(privacy).not.toMatch(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
