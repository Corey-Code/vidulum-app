#!/usr/bin/env node
/**
 * Generate static Terms / Privacy HTML for the web (Cloudflare Pages) build.
 *
 * Source of substance: TERMS_OF_USE.md and PRIVACY_POLICY.md (not invented).
 * Output is JS-free so deep links, refresh, and crawlers get real content.
 */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(__dirname, '..');

/** Escape text for HTML text nodes / attributes. */
export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Inline markdown: **bold**, [label](url), backticks. */
export function renderInline(text) {
  const escaped = escapeHtml(text);
  return escaped
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,
      '<a href="$2" rel="noopener noreferrer">$1</a>'
    );
}

/**
 * Convert the subset of Markdown used by TERMS_OF_USE.md / PRIVACY_POLICY.md.
 */
export function markdownToHtml(markdown) {
  const lines = String(markdown).replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  let inList = false;

  const closeList = () => {
    if (inList) {
      out.push('</ul>');
      inList = false;
    }
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      closeList();
      i += 1;
      continue;
    }

    if (trimmed.startsWith('# ')) {
      closeList();
      // Page template owns the <h1>; skip the document title heading.
      i += 1;
      continue;
    }

    if (trimmed.startsWith('### ')) {
      closeList();
      out.push(`<h3>${renderInline(trimmed.slice(4))}</h3>`);
      i += 1;
      continue;
    }

    if (trimmed.startsWith('## ')) {
      closeList();
      out.push(`<h2>${renderInline(trimmed.slice(3))}</h2>`);
      i += 1;
      continue;
    }

    if (trimmed.startsWith('- ')) {
      if (!inList) {
        out.push('<ul>');
        inList = true;
      }
      out.push(`<li>${renderInline(trimmed.slice(2))}</li>`);
      i += 1;
      continue;
    }

    closeList();
    out.push(`<p>${renderInline(trimmed)}</p>`);
    i += 1;
  }

  closeList();
  return out.join('\n');
}

export function fileLastUpdatedLabel(repoRoot, relativePath) {
  try {
    const ad = execSync(`git log -1 --date=format:'%B %d, %Y' --format='%ad' -- ${relativePath}`, {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim();
    if (ad) return ad;
  } catch {
    // Fall through when git is unavailable (rare in CI/dev).
  }
  return 'See repository history';
}

/**
 * Strip the markdown "Last Updated: ..." line from body HTML; page chrome shows the date.
 */
export function stripLastUpdatedParagraph(bodyHtml) {
  return bodyHtml.replace(/<p>Last Updated:.*?<\/p>\n?/i, '');
}

export function buildLegalPageHtml({
  title,
  description,
  canonicalPath,
  lastUpdated,
  bodyHtml,
  contactNote,
}) {
  const canonical = `https://vidulum.app${canonicalPath}`;
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#0a0a0a" />
    <meta name="color-scheme" content="dark" />
    <title>${escapeHtml(title)} | Vidulum Wallet</title>
    <meta name="description" content="${escapeHtml(description)}" />
    <meta name="robots" content="index,follow" />
    <link rel="canonical" href="${canonical}" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${canonical}" />
    <meta property="og:title" content="${escapeHtml(title)} | Vidulum Wallet" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    <meta property="og:site_name" content="Vidulum Wallet" />
    <meta property="og:image" content="https://vidulum.app/og-image.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(title)} | Vidulum Wallet" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    <meta name="twitter:image" content="https://vidulum.app/og-image.png" />
    <style>
      :root {
        --bg0: #0a0a0a;
        --bg1: #12121c;
        --panel: rgba(18, 18, 28, 0.92);
        --text: #f3f3f5;
        --muted: #a0a3b1;
        --accent: #e60000;
        --link: #7dd3fc;
        --border: rgba(255, 255, 255, 0.12);
      }
      * { box-sizing: border-box; }
      html, body {
        margin: 0;
        min-height: 100%;
        background:
          radial-gradient(1200px 600px at 10% -10%, rgba(230, 0, 0, 0.18), transparent 55%),
          radial-gradient(900px 500px at 90% 0%, rgba(22, 33, 62, 0.9), transparent 50%),
          linear-gradient(160deg, #1a1a2e 0%, #16213e 45%, #0f0f23 100%);
        color: var(--text);
        font-family: "Segoe UI", "Helvetica Neue", Helvetica, Arial, sans-serif;
        line-height: 1.65;
      }
      a { color: var(--link); }
      a:hover { text-decoration: underline; }
      .wrap {
        width: min(760px, calc(100% - 2rem));
        margin: 0 auto;
        padding: 1.5rem 0 3rem;
      }
      header.top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        flex-wrap: wrap;
        margin-bottom: 1.25rem;
      }
      .brand {
        display: inline-flex;
        align-items: center;
        gap: 0.75rem;
        color: var(--text);
        text-decoration: none;
        font-weight: 700;
        letter-spacing: 0.02em;
      }
      .brand img {
        width: 36px;
        height: 36px;
        border-radius: 8px;
      }
      .back {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        padding: 0.45rem 0.85rem;
        border: 1px solid var(--border);
        border-radius: 999px;
        color: var(--text);
        text-decoration: none;
        background: rgba(255, 255, 255, 0.04);
        font-size: 0.92rem;
      }
      .back:hover { background: rgba(255, 255, 255, 0.08); text-decoration: none; }
      article {
        background: var(--panel);
        border: 1px solid var(--border);
        border-radius: 16px;
        padding: clamp(1.25rem, 3vw, 2rem);
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.35);
      }
      h1 {
        margin: 0 0 0.35rem;
        font-size: clamp(1.75rem, 4vw, 2.25rem);
        line-height: 1.2;
      }
      .meta {
        color: var(--muted);
        font-size: 0.95rem;
        margin: 0 0 1.5rem;
      }
      h2 {
        margin: 1.75rem 0 0.65rem;
        font-size: 1.25rem;
        border-top: 1px solid var(--border);
        padding-top: 1.25rem;
      }
      h3 {
        margin: 1.1rem 0 0.4rem;
        font-size: 1.05rem;
        color: #e8e8ef;
      }
      p { margin: 0.65rem 0; }
      ul {
        margin: 0.5rem 0 0.85rem;
        padding-left: 1.25rem;
      }
      li { margin: 0.3rem 0; }
      strong { color: #fff; }
      code {
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 0.92em;
        background: rgba(255, 255, 255, 0.06);
        padding: 0.1em 0.35em;
        border-radius: 4px;
      }
      footer.note {
        margin-top: 1.75rem;
        padding-top: 1rem;
        border-top: 1px solid var(--border);
        color: var(--muted);
        font-size: 0.92rem;
      }
      footer.note a { color: var(--link); }
      @media (max-width: 480px) {
        .wrap { width: min(100%, calc(100% - 1.25rem)); }
        article { border-radius: 12px; }
      }
    </style>
  </head>
  <body>
    <div class="wrap">
      <header class="top">
        <a class="brand" href="/">
          <img src="/vdl-logo.png" alt="" width="36" height="36" />
          <span>Vidulum</span>
        </a>
        <a class="back" href="/">← Back to app</a>
      </header>
      <article>
        <h1>${escapeHtml(title)}</h1>
        <p class="meta">Last updated: ${escapeHtml(lastUpdated)}</p>
        ${bodyHtml}
        <footer class="note">
          ${contactNote}
          <p>Source documents live in the
            <a href="https://github.com/Corey-Code/vidulum-app" rel="noopener noreferrer">Vidulum App repository</a>.
          </p>
        </footer>
      </article>
    </div>
  </body>
</html>
`;
}

const PAGES = [
  {
    id: 'terms',
    source: 'TERMS_OF_USE.md',
    title: 'Terms of Use',
    description:
      'Terms of Use for Vidulum Wallet — non-custodial software, user responsibilities, and limitations of liability.',
    canonicalPath: '/terms',
    contactNote:
      '<p>Questions about these terms: open an issue in the project repository. No support email is published in the repository docs.</p>',
  },
  {
    id: 'privacy',
    source: 'PRIVACY_POLICY.md',
    title: 'Privacy Policy',
    description:
      'Privacy Policy for Vidulum Wallet — local storage, no custodial key access, and third-party network interactions.',
    canonicalPath: '/privacy',
    contactNote:
      '<p>For privacy concerns, open an issue in the <a href="https://github.com/Corey-Code/vidulum-app/issues" rel="noopener noreferrer">project repository</a>. No support email is published in the repository docs.</p>',
  },
];

export function generateLegalPages({ repoRoot = DEFAULT_ROOT, outDir } = {}) {
  if (!outDir) {
    throw new Error('generateLegalPages requires outDir');
  }

  const written = [];
  for (const page of PAGES) {
    const mdPath = join(repoRoot, page.source);
    const markdown = readFileSync(mdPath, 'utf8');
    const lastUpdated = fileLastUpdatedLabel(repoRoot, page.source);
    const bodyHtml = stripLastUpdatedParagraph(markdownToHtml(markdown));
    const html = buildLegalPageHtml({
      title: page.title,
      description: page.description,
      canonicalPath: page.canonicalPath,
      lastUpdated,
      bodyHtml,
      contactNote: page.contactNote,
    });

    const dir = join(outDir, page.id);
    mkdirSync(dir, { recursive: true });
    const indexPath = join(dir, 'index.html');
    writeFileSync(indexPath, html, 'utf8');
    written.push(indexPath);

    // Flat .html variant for explicit /terms.html style fetches.
    const flatPath = join(outDir, `${page.id}.html`);
    writeFileSync(flatPath, html, 'utf8');
    written.push(flatPath);
  }

  return written;
}

function parseArgs(argv) {
  const args = { outDir: null, repoRoot: DEFAULT_ROOT };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--out' || a === '--outDir') {
      args.outDir = resolve(argv[i + 1]);
      i += 1;
    } else if (a === '--root') {
      args.repoRoot = resolve(argv[i + 1]);
      i += 1;
    }
  }
  return args;
}

function main() {
  const { outDir, repoRoot } = parseArgs(process.argv.slice(2));
  const target = outDir || join(repoRoot, 'dist-web');
  const written = generateLegalPages({ repoRoot, outDir: target });
  console.log(`Generated ${written.length} legal page files in ${target}`);
  for (const p of written) {
    console.log(`  ✓ ${p}`);
  }
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isDirectRun) {
  main();
}
