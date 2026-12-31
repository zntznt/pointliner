

// ═════════════════════ DOMAIN: Document model & caches ═════════════════════
// Before any document or workspace UI renders, keep a detached shell for Shareable HTML.
// A reopened share already contains an outline. Never retain it in the export template.
const shareableShell = document.documentElement.cloneNode(true);
shareableShell.querySelector('#pl-embedded-doc').replaceChildren();
