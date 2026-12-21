export const baseCss = String.raw`
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover), :where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) * { box-sizing: border-box; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) { font-family: var(--evo-font); font-size: var(--evo-fs-14); line-height: 1.55; color: var(--evo-ink); -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) :where(button, input, select, textarea) { font: inherit; color: inherit; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) :where(button) { cursor: pointer; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) :where(button:disabled) { cursor: default; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) :where(svg) { flex: none; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) :where(a) { color: var(--evo-accent); text-decoration: none; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) :where(button, summary, input, select, textarea, a):focus-visible { outline: 2px solid var(--evo-focus); outline-offset: 2px; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) ::placeholder { color: var(--evo-ink-3); opacity: 1; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) :where(h1, h2, h3, h4, p) { overflow-wrap: anywhere; }
.evo-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
.evo-mono { font-family: var(--evo-mono); font-variant-numeric: tabular-nums; }
.evo-tiny { font-size: var(--evo-fs-12-5); line-height: 1.6; color: var(--evo-ink-3); }
.evo-muted { color: var(--evo-ink-2); }
.evo-strong { color: var(--evo-ink); font-weight: 600; }
.evo-nowrap { white-space: nowrap; }
.evo-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.evo-link { border: 0; background: transparent; padding: 0; color: var(--evo-ink); font-weight: 600; text-decoration: underline; text-decoration-color: var(--evo-link-underline); text-underline-offset: 3px; text-align: left; }
@media (hover: hover) { .evo-link:hover { color: var(--evo-accent); text-decoration-color: var(--evo-accent-line); } }
.evo-plain { font-weight: 650; color: var(--evo-ink); }
.evo-text { font-size: var(--evo-fs-13); font-weight: 600; white-space: normal; text-align: right; line-height: 1.35; }
.evo-hidden { display: none; }
`;
