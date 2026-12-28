import { escapeHtml } from '../utils/escapeHtml';

/** The typo is plain text; `help` is the only control, and it is named what it does. The terminal body is a live log, so this is announced without a role of its own. */
export const unknownCommandHtml = (input) => `<div>Command not found: <strong>${escapeHtml(input)}</strong></div><div style="color:#ccc;">Type <span class="command-highlight" data-cmd="help">help</span> to see the available commands.</div><br>`;
