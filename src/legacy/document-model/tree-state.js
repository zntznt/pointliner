
// ─── model ───────────────────────────────────────────────────────────────────

let root      = mkRoot();
let undoStack = [];
let redoStack = [];

import { mkRoot, uid, ensureDocId, mkNode } from '../../core/document-factories.mjs';
