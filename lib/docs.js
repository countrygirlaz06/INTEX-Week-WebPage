// Handoff documents shown inside the admin site (Resources), so SR&C staff never need GitHub to
// find the admin guide or the runbook. The Markdown files in docs/ and README.md stay the single
// source: edit the file, push, and the page updates on the next deploy.
//
// The renderer below handles only the Markdown these files use (headings, paragraphs, lists,
// tables, code blocks, bold, italics, inline code, links). It escapes every character of the
// source first, so nothing in a document can inject HTML or script; links are kept only when they
// point to https/http, mailto, a page on this site, or a heading in the same document.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DOCS = [
  { slug: 'admin-guide', file: 'docs/admin-guide.md', title: 'Admin Guide', roles: ['admin', 'editor', 'viewer'],
    blurb: 'Step-by-step help for everyday work: inquiries, field entries, the website, accounts and sign-in codes. Written for staff, no technical knowledge needed.' },
  { slug: 'runbook', file: 'docs/runbook.md', title: 'Runbook', roles: ['admin'],
    blurb: 'What to do when something needs fixing: deploys and rollbacks, database access, restoring a backup, email, secrets and monthly costs.' },
  { slug: 'readme', file: 'README.md', title: 'Technical README', roles: ['admin'],
    blurb: 'How the system is built: the parts, how data moves through them, running it locally, tests, the AI features and what they cost.' },
  { slug: 'ai-triage-eval', file: 'docs/ai-triage-eval.md', title: 'AI Triage Accuracy', roles: ['admin', 'editor', 'viewer'],
    blurb: 'How often the AI sorts inquiries correctly (type, pillars, value, spam, owner), tested on 34 realistic inquiries.' },
  { slug: 's3-photo-storage', file: 'docs/s3-photo-migration.md', title: 'Photo Storage (S3) Setup', roles: ['admin'],
    blurb: 'How uploaded photos move from the database to private S3 storage, and how to switch it on or pause it.' },
];

// Links between the files point at each other's paths (e.g. docs/runbook.md); send those to the
// matching Resources page instead of a GitHub-style path that doesn't exist on this site.
const BY_FILE = new Map(DOCS.flatMap((d) => [[d.file, d.slug], [path.basename(d.file), d.slug]]));

const escape = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function slugify(text, used) {
  const base = text.toLowerCase().replace(/<[^>]*>/g, '').replace(/&[a-z#0-9]+;/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'section';
  let id = base;
  for (let n = 2; used.has(id); n += 1) id = `${base}-${n}`;
  used.add(id);
  return id;
}

function safeHref(raw) {
  const href = raw.replace(/&amp;/g, '&');
  const [file, hash] = href.split('#');
  if (!/^[a-z]+:/i.test(href) && BY_FILE.has(file.replace(/^\.\//, ''))) {
    return `/admin/resources/${BY_FILE.get(file.replace(/^\.\//, ''))}${hash ? `#${escape(hash)}` : ''}`;
  }
  if (/^(https?:|mailto:)/i.test(href) || /^\/(?!\/)/.test(href) || href.startsWith('#')) return escape(href);
  return null;
}

// Inline formatting on text that is already escaped. Code spans are pulled out first so nothing
// inside them is formatted.
function inline(escaped) {
  const codes = [];
  let s = escaped.replace(/`([^`]+)`/g, (m, code) => { codes.push(code); return `\u0000${codes.length - 1}\u0000`; });
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, href) => {
    const safe = safeHref(href);
    if (!safe) return label;
    const external = /^https?:/i.test(safe) ? ' rel="noopener" target="_blank"' : '';
    return `<a href="${safe}"${external}>${label}</a>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^\w*])\*([^*\s][^*]*)\*(?=[^\w*]|$)/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => `<code>${codes[Number(i)]}</code>`);
}

const isTableRow = (line) => /^\s*\|.*\|\s*$/.test(line);
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
const listItem = (line) => /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line);

function render(markdown) {
  const lines = escape(markdown.replace(/\r\n?/g, '\n')).split('\n');
  const out = [];
  const toc = [];
  const used = new Set();
  let title = '';
  let para = [];
  const flush = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flush();
      const body = [];
      for (i += 1; i < lines.length && !/^```/.test(lines[i]); i += 1) body.push(lines[i]);
      out.push(`<pre><code>${body.join('\n')}</code></pre>`);
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (heading) {
      flush();
      const level = heading[1].length;
      const html = inline(heading[2]);
      if (level === 1 && !title) { title = html.replace(/<[^>]*>/g, ''); continue; }
      const id = slugify(html, used);
      if (level <= 3) toc.push({ id, level, text: html.replace(/<[^>]*>/g, '') });
      out.push(`<h${Math.min(level + 1, 6)} id="${id}">${html}</h${Math.min(level + 1, 6)}>`);
      continue;
    }
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { flush(); out.push('<hr>'); continue; }
    if (isTableRow(line) && isTableRow(lines[i + 1] || '') && /^[\s|:-]+$/.test(lines[i + 1])) {
      flush();
      const head = cells(line);
      const rows = [];
      for (i += 2; i < lines.length && isTableRow(lines[i]); i += 1) rows.push(cells(lines[i]));
      i -= 1;
      out.push(`<div class="doc-table"><table><thead><tr>${head.map((c) => `<th scope="col">${inline(c)}</th>`).join('')}</tr></thead><tbody>${
        rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const item = listItem(line);
    if (item && item[1].length < 2) {
      flush();
      const ordered = /\d/.test(item[2]);
      const start = ordered ? Number(item[2]) : 1;
      const items = [];
      for (; i < lines.length; i += 1) {
        const m = listItem(lines[i]);
        if (m && m[1].length < 2 && /\d/.test(m[2]) === ordered) { items.push({ text: [m[3]], sub: [] }); continue; }
        if (m && m[1].length >= 2 && items.length) { items[items.length - 1].sub.push(m[3]); continue; }
        // indented continuation lines (and indented code inside a step) belong to the last item
        if (/^\s{2,}\S/.test(lines[i]) && items.length) { items[items.length - 1].text.push(lines[i].trim()); continue; }
        if (lines[i].trim() === '' && listItem(lines[i + 1] || '') && items.length) continue;
        break;
      }
      i -= 1;
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}${ordered && start !== 1 ? ` start="${start}"` : ''}>${items.map((it) => `<li>${inline(it.text.join(' '))}${
        it.sub.length ? `<ul>${it.sub.map((s) => `<li>${inline(s)}</li>`).join('')}</ul>` : ''}</li>`).join('')}</${tag}>`);
      continue;
    }
    if (line.trim() === '') { flush(); continue; }
    para.push(line.trim());
  }
  flush();
  return { title, toc, html: out.join('\n') };
}

// Rendered once per deploy (the files only change when the app is redeployed).
const cache = new Map();
function load(doc) {
  if (!cache.has(doc.slug)) {
    const source = fs.readFileSync(path.join(ROOT, doc.file), 'utf8');
    const stat = fs.statSync(path.join(ROOT, doc.file));
    cache.set(doc.slug, { ...render(source), updated: stat.mtime });
  }
  return cache.get(doc.slug);
}

const forRole = (role) => DOCS.filter((d) => d.roles.includes(role));
const find = (slug) => DOCS.find((d) => d.slug === slug) || null;

module.exports = { DOCS, forRole, find, load, render };
