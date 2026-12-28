// Security regression suite (weekly security shift). Pure render and code checks, no database,
// no network.   node --test tests/security/*.test.js
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const V = require('../../src/views');
const ROOT = path.join(__dirname, '..', '..');

const XSS = '<script>alert(1)</script><img src=x onerror=alert(1)>';
const p = { slug: 'show', title: 'Show', author: 'Host', image_url: '' };
const e = { slug: 'ep', title: 'Ep', summary: 's', transcript: XSS + '\n\n[click](javascript:alert(1))', episode_url: 'javascript:alert(1)' };

function noScript(html, label) {
  assert.ok(!/<script>alert\(1\)<\/script>/.test(html), label + ': raw script tag rendered');
  assert.ok(!/<img src=x onerror/i.test(html), label + ': raw event handler rendered');
  assert.ok(!/href="\s*javascript:/i.test(html), label + ': javascript: link rendered');
}

test('episode page: transcript HTML and feed links cannot run code', () => {
  noScript(V.episodePage({ p, e, articles: [] }), 'episodePage');
});

test('answer page: AI-written sections (built from feed text) cannot run code', () => {
  const a = { slug: 'q', question: 'Q?', meta_description: 'd', body: { intro: 'i', sections: [{ heading: 'h', body: XSS + ' [x](javascript:alert(1)) [y](&#106;avascript:alert(1))', quote: { text: 't' } }], faq: [], keyTakeaways: [] } };
  noScript(V.articlePage({ a, p, e: Object.assign({}, e, { transcript: '' }), related: [], moreFromShow: [] }), 'articlePage');
});

test('blog posts: markdown links to javascript: are neutralised', () => {
  const html = V.blogPost({ b: { title: 't', body_md: '[a](javascript:alert(1)) [ok](https://example.com)', published_at: new Date() }, recent: [] });
  assert.ok(!/href="javascript:/i.test(html));
  assert.ok(/href="https:\/\/example\.com"/.test(html), 'normal links still work');
});

test('admin leads table never renders a javascript: feed link', () => {
  const html = V.admin({ leads: [{ created_at: new Date(), name: 'n', email: 'e@x.com', podcast_name: 'p', feed_url: 'javascript:alert(1)', plan: 'x', message: 'm' }], podcasts: [], key: 'k' });
  assert.ok(!/href="javascript:/i.test(html));
});

test('login has a limit on guesses and the next= redirect stays on site', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/server.js'), 'utf8');
  assert.match(src, /tooManyLogins\('ip:' \+ req\.ip\) \|\| tooManyLogins\('em:' \+ em\)/);
  const m = src.match(/const safeNext = (\(n\) => [^\n]+);/);
  assert.ok(m, 'safeNext exists');
  const safeNext = eval(m[1]);
  assert.strictEqual(safeNext('//evil.example'), null);
  assert.strictEqual(safeNext('/\\evil.example'), null);
  assert.strictEqual(safeNext('https://evil.example'), null);
  assert.strictEqual(safeNext('/account'), '/account');
  assert.ok(!/res\.redirect\(b\.next && b\.next\.startsWith/.test(src), 'no unchecked next redirect left');
});

test('session secret has no public fallback in production', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/auth.js'), 'utf8');
  assert.match(src, /IS_PROD && process\.env\.DATABASE_URL/);
});

test('Stripe webhook verifies the signature and admin pages need the key', () => {
  const billing = fs.readFileSync(path.join(ROOT, 'src/billing.js'), 'utf8');
  assert.match(billing, /if \(!stripe \|\| !secret\) throw/);
  assert.match(billing, /webhooks\.constructEvent\(/);
  const src = fs.readFileSync(path.join(ROOT, 'src/server.js'), 'utf8');
  for (const m of src.matchAll(/app\.(get|post)\('(\/admin[^']*)',\s*([a-zA-Z]+)/g)) assert.strictEqual(m[3], 'adminOnly', m[2] + ' must use adminOnly');
});
