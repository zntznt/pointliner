
// reject URLs that could execute script; allow data:image only for <img>
function safeUrl(u, allowDataImage) {
  // Strip ALL C0 control chars and whitespace before the scheme test, not just via trim():
  // the WHATWG URL parser removes leading C0 controls (\x00-\x1F) before resolving the scheme,
  // so `\x01javascript:…` resolves to the javascript: scheme in the browser. A plain .trim()
  // leaves those in place and the anchored regex below is defeated by the leading control char,
  // letting a hostile markdown link (node.text is attacker-authorable via OPML import) through.
  const t = (u || '').replace(/[\u0000-\u0020]+/g, '');
  if (/^(javascript|vbscript):/i.test(t)) return '';
  if (/^data:/i.test(t) && !(allowDataImage && /^data:image\//i.test(t))) return '';
  return t;
}
// #1325: a REMOTE image reference makes a network request when it renders: it leaks the
// reader's IP + activity to the host. Local/relative/data:/blob: references never touch the network.
// #1792: decided on what the browser RESOLVES, not the spelling: after the URL parser drops controls and
// spaces, a leading pair of / or \ is protocol-relative (a web host from a hosted copy), any scheme but
// data/blob/file is remote even without slashes (https:host keeps the host from file://), and so is any
// file: URL but file:///path or file:path (two or 4+ slashes name a host, a network share on Windows). A one-letter "scheme" is a drive letter, left local.
function isRemoteUrl(u) { return /^(?:[\/\\]{2}|(?!(?:data|blob|file):)[a-z][a-z0-9+.-]+:|file:(?![\/\\]{3}[^\/\\]|[\/\\]?[^\/\\]))/i.test(String(u || '').replace(/[\u0000-\u0020]+/g, '')); }
// #1327: does this reference clearly point at an image? A data:image, or a URL/path (has a scheme or a
// slash — so a bare "cat.jpg" of prose is NOT hijacked) that ends in a known image extension, query/hash
// tolerated. Used to turn a pasted or dropped image address into a rendered ![](…).
function isImageUrl(s) {
  const t = String(s || '').trim();
  if (/^data:image\//i.test(t)) return true;
  if (/\s/.test(t)) return false;
  if (!/^(https?:|file:)\/\//i.test(t) && !t.includes('/')) return false;
  return /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)(?:[?#].*)?$/i.test(t);
}
// #1327: the src (+ alt) of a clipboard/drag "copy image" payload — text/html that LEADS with an <img>.
// Strict on the lead so a rich-text paste that merely contains an image is left as ordinary paste. Pure.
function imgSrcFromHtml(html) {
  const body = String(html || '').replace(/<meta[^>]*>/gi, '').trim();
  if (!/^<img\b/i.test(body)) return null;
  const src = (body.match(/\bsrc\s*=\s*"([^"]*)"/i) || body.match(/\bsrc\s*=\s*'([^']*)'/i) || [])[1] || '';
  if (!src) return null;
  const alt = (body.match(/\balt\s*=\s*"([^"]*)"/i) || body.match(/\balt\s*=\s*'([^']*)'/i) || [])[1] || '';
  return { src, alt };
}
// Whether THIS document has opted in to loading web images (default off — the zero-network promise). A
// per-document flag, so one shared doc's choice never changes another's. Read at render + insert time.
function webImagesAllowed() { return !!(typeof root !== 'undefined' && root && root.allowWebImages); }
// The host of a URL for the consent copy ("load pictures from example.com"); the bare string on a miss.
// A regex, not new URL(), so it is pure (no realm dependency) and works identically under file://.
function urlHost(u) { const m = /^(?:[a-z][a-z0-9+.-]*:)?[\/\\]*([^/\\?#]+)/i.exec(String(u || '')); return m ? m[1] : String(u || ''); }
// #1325: the stand-in for a not-yet-allowed remote image. Clickable (and keyboard-operable) — it opens the
// consent prompt for THIS document. `u` is already &<>-escaped by mdInline; escQ closes the attribute quote.
function webImageBlockedHtml(u, alt) {
  const host = urlHost(u);
  const name = alt ? String(alt) : 'Web image';
  // #1470: contenteditable="false" beside a tabindex="0" it keeps — this one IS meant to be in the
  // Tab order (a blocked image is a consent prompt worth tabbing to), so it takes the island half
  // of INLINE_CTL without the tabindex half.
  return `<span class="web-img-blocked" role="button" contenteditable="false" tabindex="0" data-webimg="${escQ(u)}"`
    + ` title="This document keeps your reading private and does not load web images yet. Click to allow images from ${escQ(host)}."`
    + ` aria-label="Blocked web image ${escQ(name)} from ${escQ(host)}. Activate to allow web images in this document.">`
    + `<i class="fa-regular fa-image" aria-hidden="true"></i> ${escHtml(name)}. Click to allow web images</span>`;
}
// #1325: the consent prompt. Shown the first time a web image is added, or when a blocked placeholder is
// activated. Granting sets the per-document flag (saved with the document) so every remote image in THIS
// document renders. Returns whether it was granted. No-op-returns-true if already allowed.
async function openWebImageConsent(url) {
  if (webImagesAllowed()) return true;
  const host = urlHost(url);
  const fromClause = host ? `pictures from ${host} and other sites` : 'pictures from the web';   // #1328: no host when toggled from Settings
  const ok = await openConfirmDialog({
    title: 'Show web images in this document?',
    message: `Pointliner loads nothing from the network by default, so your reading stays private. Allowing web images lets this document load ${fromClause}, which means your device requests them from their host every time the document is opened. This choice applies to this document only.`,
    confirmLabel: 'Allow web images',
    cancelLabel: 'Keep private',
  });
  if (ok) { root.allowWebImages = true; markDirty(); render(); flashHint('Web images are now shown in this document.'); }
  return ok;
}
// #1325: after a remote image is added, offer the opt-in right then (the "first time you add a web image"
// moment). Deferred a frame so the insert dialog finishes closing before the consent prompt opens.
function maybeOfferWebImageConsent(url) {
  if (isRemoteUrl(url) && !webImagesAllowed()) requestAnimationFrame(() => openWebImageConsent(url));
}
// #1326: the shared fields for both Insert-image dialogs — an address, alt text, and a live thumbnail that
// respects the opt-in: a local/relative/data reference previews at once (no network); a remote address
// previews only once the document allows web images, so the dialog itself never makes a request behind the
// privacy default. The hint names the local-file path so "attach a photo" has an honest, documented route.
function imageDialogFields(selected = '') {
  return [
    { key: 'url', label: 'Image address', placeholder: 'picture.png, or https://…/picture.png', required: true,
      hint: 'A file kept beside your saved document shows with no network: picture.png, or photos/build.jpg. A web address (https://…) loads only after you allow web images for this document.',
      preview: v => {
        const u = String(v || '').trim();
        if (!u) return '';
        const safe = safeUrl(u, true);
        if (!safe) return '<span class="io-preview-bad">That address can’t be shown.</span>';
        if (isRemoteUrl(safe) && !webImagesAllowed())
          return '<span style="color:var(--muted)">Web images are off for this document. You will be asked to allow them after you insert.</span>';
        return `<img src="${escQ(safe)}" alt="" style="max-width:100%;max-height:150px;border-radius:var(--r-sm);display:block">`;
      } },
    { key: 'alt', label: 'Alt text', placeholder: 'Describe the image (optional)', value: selected },
  ];
}
// url/alt/title arrive already &<>-escaped from the caller; only quotes remain
// Escape raw data for HTML text content / attributes (state names, etc.)
/* `String(s || '')`, not `(s || '')`: a truthy non-string (a Number desc) would throw and take its
   whole caller down with it. escHtml is the shared chokepoint for every rendered surface, so it is
   the right place to make that class impossible (UXP-262).
   `|| ''` is kept rather than `?? ''` to preserve today's falsy handling exactly: undefined, null,
   0, false and '' all still escape to '' (0 and false never threw, since `0 || ''` is ''). */
const escHtml = s => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const escAttr = s => escHtml(s).replace(/"/g,'&quot;');
// escQ is used ONLY inside attribute values. It must be a full attribute escaper, not
// quotes-only: a hostile sidecar field (d.expr, v.name, mk.name from a malicious OPML)
// containing "&<> would otherwise break out of the attribute. Alias to escAttr so every
// aria-label/title/data-* site is safe; a correct attribute escape is never wrong here.
const escQ = escAttr;
