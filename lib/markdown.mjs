/* ── Markdown → safe HTML ───────────────────────────────────────────────────
 * Runs on the server so every client renders identically and the browser only
 * ever receives HTML this file produced.
 *
 * Safety model: escape ALL input first, then reintroduce a fixed allowlist of
 * tags. Raw HTML in a message can never survive, because `<` is already `&lt;`
 * before any rule runs. URLs are scheme-checked. Placeholder sentinels use
 * \u0000, which normMessage strips from stored bodies, so they cannot collide
 * with user text.
 * --------------------------------------------------------------------- */

const escapeHtml = s => String(s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const SAFE_SCHEME = /^(https?:\/\/|mailto:)/i;

function safeUrl(raw) {
  const url = String(raw).trim();
  if (!SAFE_SCHEME.test(url)) return null;
  // The text is already HTML-escaped at this point; keep quotes encoded.
  return url.replace(/"/g, '%22').replace(/</g, '%3C').replace(/>/g, '%3E');
}

/**
 * @param {string} raw        message body as stored
 * @param {object} [opts]
 * @param {Map<string,{id:string,displayName:string}>} [opts.mentions] username -> user
 * @param {Map<string,string>} [opts.emoji] custom emoji name -> image url
 * @returns {string} HTML safe to insert with innerHTML
 */
export function renderMarkdown(raw, opts = {}) {
  const mentionMap = opts.mentions || new Map();
  const emojiMap = opts.emoji || new Map();
  let text = String(raw ?? '').slice(0, 8000);
  if (!text) return '';

  const vault = [];
  const stash = html => `\u0000${vault.push(html) - 1}\u0000`;

  // 1. Fenced code blocks — contents are literal, no further rules apply.
  text = text.replace(/```([A-Za-z0-9_+-]*)\n?([\s\S]*?)```/g, (_m, lang, code) => {
    const cls = lang ? ` class="lang-${escapeHtml(lang.slice(0, 20))}"` : '';
    return stash(`<pre><code${cls}>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`);
  });

  // 2. Inline code — also literal.
  text = text.replace(/`([^`\n]{1,400})`/g, (_m, code) => stash(`<code>${escapeHtml(code)}</code>`));

  // 3. Escape everything that remains.
  text = escapeHtml(text);

  // 4. Explicit links [label](url) — label may contain no further markup.
  text = text.replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]{1,600}|mailto:[^\s)]{1,200})\)/g,
    (whole, label, url) => {
      const href = safeUrl(url.replace(/&amp;/g, '&'));
      if (!href) return whole;
      return stash(`<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer nofollow">${label}</a>`);
    });

  // 5. Bare URLs.
  text = text.replace(/(^|[\s(])((?:https?:\/\/)[^\s<>()]{2,600})/g, (whole, lead, url) => {
    const trailing = url.replace(/[.,!?:;]+$/, '');
    const tail = url.slice(trailing.length);
    const href = safeUrl(trailing.replace(/&amp;/g, '&'));
    if (!href) return whole;
    const shown = trailing.length > 70 ? trailing.slice(0, 67) + '…' : trailing;
    return lead + stash(`<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer nofollow">${shown}</a>`) + tail;
  });

  // 6. Mentions @username
  text = text.replace(/(^|[\s(>])@([a-z0-9_]{3,20})\b/gi, (whole, lead, name) => {
    const user = mentionMap.get(String(name).toLowerCase());
    if (!user) return whole;
    return lead + stash(`<span class="mention" data-user-id="${escapeHtml(user.id)}" data-username="${escapeHtml(name.toLowerCase())}">@${escapeHtml(user.displayName)}</span>`);
  });
  text = text.replace(/(^|[\s(>])@(everyone|here)\b/gi,
    (whole, lead, word) => lead + stash(`<span class="mention mention-all">@${escapeHtml(word.toLowerCase())}</span>`));

  // 7. Custom emoji :name:
  if (emojiMap.size) {
    text = text.replace(/:([a-z0-9_]{2,32}):/gi, (whole, name) => {
      const url = emojiMap.get(String(name).toLowerCase());
      if (!url) return whole;
      return stash(`<img class="custom-emoji" src="${escapeHtml(url)}" alt=":${escapeHtml(name)}:" title=":${escapeHtml(name)}:">`);
    });
  }

  // 8. Block-level pass, line by line.
  const lines = text.split('\n');
  const out = [];
  let listType = null;      // 'ul' | 'ol'
  let quoteDepth = 0;
  let paragraph = [];

  const flushParagraph = () => {
    if (paragraph.length) { out.push(`<p>${paragraph.join('<br>')}</p>`); paragraph = []; }
  };
  const closeList = () => { if (listType) { out.push(`</${listType}>`); listType = null; } };
  const closeQuotes = () => { while (quoteDepth > 0) { out.push('</blockquote>'); quoteDepth--; } };

  for (const line of lines) {
    const quote = /^(\s*)&gt;\s?(.*)$/.exec(line);
    if (quote) {
      flushParagraph(); closeList();
      if (quoteDepth === 0) { out.push('<blockquote>'); quoteDepth = 1; }
      if (quote[2].trim()) out.push(`<p>${inline(quote[2])}</p>`);
      continue;
    }
    closeQuotes();

    const heading = /^(\s*)(#{1,3})\s+(.{1,200})$/.exec(line);
    if (heading) {
      flushParagraph(); closeList();
      const level = heading[2].length;
      out.push(`<h${level} class="md-h">${inline(heading[3])}</h${level}>`);
      continue;
    }

    const bullet = /^\s*[-*+]\s+(.+)$/.exec(line);
    const ordered = /^\s*(\d{1,3})[.)]\s+(.+)$/.exec(line);
    if (bullet || ordered) {
      flushParagraph();
      const want = bullet ? 'ul' : 'ol';
      if (listType !== want) { closeList(); out.push(`<${want}>`); listType = want; }
      out.push(`<li>${inline(bullet ? bullet[1] : ordered[2])}</li>`);
      continue;
    }
    closeList();

    if (/^\s*(?:---|\*\*\*|___)\s*$/.test(line)) {
      flushParagraph(); out.push('<hr>'); continue;
    }

    if (!line.trim()) { flushParagraph(); continue; }
    paragraph.push(inline(line));
  }
  flushParagraph(); closeList(); closeQuotes();

  let html = out.join('');
  // 9. Restore protected fragments.
  html = html.replace(/\u0000(\d+)\u0000/g, (_m, i) => vault[Number(i)] ?? '');
  return html;
}

/** Inline emphasis. Input is already escaped. */
function inline(s) {
  return s
    .replace(/\|\|([\s\S]+?)\|\|/g, '<span class="spoiler" tabindex="0" role="button" aria-label="Spoiler, click to reveal">$1</span>')
    .replace(/\*\*\*([\s\S]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*([\s\S]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([\s\S]+?)__/g, '<u>$1</u>')
    .replace(/~~([\s\S]+?)~~/g, '<s>$1</s>')
    .replace(/(^|[^\w*])\*([^*\n]+?)\*(?=[^\w*]|$)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w_])_([^_\n]+?)_(?=[^\w_]|$)/g, '$1<em>$2</em>');
}

/** Extract @mentions and attachments-worthy URLs from a raw body. */
export function parseMentions(raw) {
  const names = new Set();
  let everyone = false;
  const text = String(raw ?? '');
  // Ignore anything inside code spans/blocks.
  const stripped = text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  for (const m of stripped.matchAll(/(?:^|[\s(>])@([a-z0-9_]{3,20})\b/gi)) {
    const name = m[1].toLowerCase();
    if (name === 'everyone' || name === 'here') everyone = true;
    else names.add(name);
  }
  return { names: [...names], everyone };
}

/** First http(s) URL in a body, for link previews. */
export function firstUrl(raw) {
  const stripped = String(raw ?? '').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  const m = /https?:\/\/[^\s<>()]{4,600}/.exec(stripped);
  return m ? m[0].replace(/[.,!?:;]+$/, '') : null;
}

/** Plain-text preview for chat lists and notifications. */
export function plainPreview(raw, max = 120) {
  const text = String(raw ?? '')
    .replace(/```[\s\S]*?```/g, ' code ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\|\|([\s\S]*?)\|\|/g, 'spoiler')
    .replace(/[*_~#>]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}
