export const pagesCss = String.raw`
/* ---------- Evolution left navigation (kept) ---------- */
.evo-nav { width: 204px; flex: 0 0 204px; padding: 16px 10px 12px; display: flex; flex-direction: column; gap: 14px; background: var(--evo-bg); }
.evo-nav-group { display: flex; flex-direction: column; gap: 2px; }
.evo-nav-label { padding: 0 10px 4px; color: var(--evo-ink-3); font-size: var(--evo-fs-12); font-weight: 600; letter-spacing: .02em; }
.evo-nav-item { height: 32px; border: 0; background: transparent; text-align: left; padding: 0 10px; border-radius: 8px; color: var(--evo-ink-2); font-size: var(--evo-fs-13-5); width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.evo-nav-badge { min-width: 20px; height: 20px; padding: 0 6px; border-radius: 999px; background: var(--evo-warn-weak); border: .5px solid var(--evo-warn-line); color: var(--evo-warn-badge-ink); font-size: var(--evo-fs-12); font-weight: 650; display: inline-flex; align-items: center; justify-content: center; line-height: 1; }
@media (hover: hover) { .evo-nav-item:hover { background: var(--evo-hover); } }
.evo-nav-item.is-active { background: var(--evo-active); color: var(--evo-ink); font-weight: 500; }
/* ---------- Main shell ---------- */
.evo-main { flex: 1; min-width: 0; height: 100%; background: var(--evo-bg); display: flex; flex-direction: column; overflow: hidden; }
.evo-view { display: none; flex: 1; min-height: 0; flex-direction: column; overflow: hidden; }
.evo-view.is-active { display: flex; }
.evo-page-head { flex: 0 0 64px; height: 64px; padding: 0 24px; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.evo-page-title { margin: 0; font-size: var(--evo-fs-20); line-height: 28px; font-weight: 700; letter-spacing: -.01em; color: var(--evo-ink); white-space: nowrap; }
.evo-page-head-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.evo-page-lede { margin: 0; font-size: var(--evo-fs-13); line-height: 1.5; color: var(--evo-ink-2); font-weight: 400; }
.evo-page-title small { margin-left: 10px; font-size: var(--evo-fs-12); font-weight: 400; letter-spacing: 0; color: var(--evo-ink-3); }
.evo-head-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
.evo-head-tabs { display: flex; align-items: center; gap: 2px; }
.evo-head-tab { height: 32px; padding: 0 12px; border: 0; border-radius: 8px; background: transparent; color: var(--evo-ink-2); font-size: var(--evo-fs-13-5); font-weight: 500; }
@media (hover: hover) { .evo-head-tab:hover { color: var(--evo-ink-2); } }
.evo-head-tab.is-active { background: var(--evo-active); color: var(--evo-ink); font-weight: 600; }
.evo-head-note { font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); margin-right: 2px; }
/* ---------- Primitives ---------- */
.evo-btn { height: 32px; padding: 0 12px; display: inline-flex; align-items: center; justify-content: center; gap: 5px; border: .5px solid var(--evo-line); border-radius: 8px; background: var(--evo-surface); color: var(--evo-ink); font-size: var(--evo-fs-13); font-weight: 500; white-space: nowrap; }
@media (hover: hover) { .evo-btn:hover { background: var(--evo-hover); } }
.evo-btn:disabled { color: var(--evo-disabled-ink); background: var(--evo-disabled-bg); cursor: default; }
.evo-btn-sm { height: 28px; padding: 0 10px; font-size: var(--evo-fs-12-5); border-radius: 7px; }
.evo-btn-accent { background: var(--evo-accent); border-color: transparent; color: var(--evo-surface); font-weight: 600; }
@media (hover: hover) { .evo-btn-accent:hover { background: var(--evo-accent-solid-hover); } }
.evo-btn-ink { background: var(--evo-ink-solid); border-color: transparent; color: var(--evo-surface); font-weight: 600; }
@media (hover: hover) { .evo-btn-ink:hover { background: var(--evo-ink-solid-hover); } }
.evo-btn-ghost { border-color: transparent; background: transparent; color: var(--evo-ink-2); padding: 0 6px; }
@media (hover: hover) { .evo-btn-ghost:hover { background: var(--evo-hover); color: var(--evo-ink); } }
.evo-pill { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 999px; font-size: var(--evo-fs-12); font-weight: 650; white-space: nowrap; letter-spacing: .01em; }
.evo-pill.ok { color: var(--evo-accent); background: var(--evo-accent-weak); }
.evo-pill.warn { color: var(--evo-warn); background: var(--evo-warn-weak); }
.evo-pill.danger { color: var(--evo-danger); background: var(--evo-danger-weak); }
.evo-pill.neutral { color: var(--evo-ink-2); background: var(--evo-chip-neutral-bg); }
.evo-pill.info { color: var(--evo-info); background: var(--evo-info-weak); }
.evo-pill.outline { border: .5px solid var(--evo-line); background: transparent; color: var(--evo-ink-2); font-weight: 500; height: 22px; padding: 0 8px; }
.evo-view-pad { flex: 1; min-height: 0; overflow-y: auto; padding: 6px 24px 20px; display: flex; flex-direction: column; gap: 12px; }
.evo-view-pad > * { flex-shrink: 0; }
.evo-stat-row { display: flex; gap: 8px; flex-wrap: nowrap; }
.evo-stat { flex: 1 1 0; min-width: 0; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: .5px solid var(--evo-line); border-radius: 10px; background: var(--evo-surface); min-height: 44px; }
.evo-stat.is-wide { flex: 1.7 1 0; }
.evo-stat.is-stacked { flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 3px; padding: 10px 12px 9px; }
.evo-stat.is-stacked .evo-stat-hint { min-height: calc(2 * 1.45em); text-wrap: balance; overflow-wrap: normal; word-break: normal; }
.evo-stat-link { appearance: none; font-family: inherit; text-align: left; color: inherit; cursor: pointer; }
@media (hover: hover) { .evo-stat-link:hover { border-color: var(--evo-accent-line); background: var(--evo-stat-hover-bg); } }
.evo-stat-link:focus-visible { outline: 2px solid var(--evo-accent); outline-offset: 2px; }
.evo-stat-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.evo-stat-hint { margin: 0; font-size: var(--evo-fs-12); line-height: 1.45; color: var(--evo-ink-3); }
.evo-stat-open { margin: auto 0 0; padding-top: 1px; font-size: var(--evo-fs-12); color: var(--evo-ink-3); }
.evo-stat .evo-k { font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); white-space: nowrap; }
.evo-stat .evo-v { font-size: var(--evo-fs-17); line-height: 21px; font-weight: 700; color: var(--evo-ink); font-variant-numeric: tabular-nums; white-space: nowrap; }
.evo-stat .evo-v.evo-text { font-size: var(--evo-fs-13); font-weight: 600; white-space: normal; text-align: right; line-height: 1.35; }
.evo-stat .evo-v.is-warn { color: var(--evo-warn); }
.evo-stat .evo-v.is-ok { color: var(--evo-accent); }
.evo-stat .evo-v.is-muted { color: var(--evo-ink-3); font-weight: 600; }
.evo-stat .evo-v .evo-pill { vertical-align: middle; }
.evo-tiny { font-size: var(--evo-fs-12-5); line-height: 1.6; color: var(--evo-ink-3); }
.evo-muted { color: var(--evo-ink-2); }
.evo-mono { font-family: var(--evo-mono); font-variant-numeric: tabular-nums; }
.evo-section-line { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin: 2px 0 -4px; }
.evo-section-title { margin: 0; font-size: var(--evo-fs-14); font-weight: 650; color: var(--evo-ink); }
.evo-section-hint { font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); }
.evo-notice { border: .5px solid var(--evo-line); border-radius: 9px; padding: 9px 12px; font-size: var(--evo-fs-12-5); line-height: 1.55; background: var(--evo-surface); }
.evo-notice.warn { border-color: var(--evo-warn-line); background: var(--evo-notice-warn-bg); color: var(--evo-notice-warn-ink); }
.evo-notice.danger { border-color: var(--evo-danger-line); background: var(--evo-notice-danger-bg); color: var(--evo-notice-danger-ink); }
.evo-notice.ok { border-color: var(--evo-accent-line); background: var(--evo-notice-ok-bg); color: var(--evo-notice-ok-ink); }
.evo-notice strong { font-weight: 650; }
.evo-table-card { border: .5px solid var(--evo-line); border-radius: 12px; background: var(--evo-surface); overflow: hidden; }
.evo-table-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; padding: 10px 12px; border-bottom: .5px solid var(--evo-line-soft); }
.evo-table-head strong { font-size: var(--evo-fs-13-5); font-weight: 650; color: var(--evo-ink); }
.evo-table-head span { font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) table { width: 100%; border-collapse: collapse; font-size: var(--evo-fs-13-5); }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) th { text-align: left; font-size: var(--evo-fs-12-5); font-weight: 600; color: var(--evo-ink-2); padding: 7px 12px 6px; border-bottom: .5px solid var(--evo-line-soft); white-space: nowrap; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) td { padding: 8px 12px; border-bottom: .5px solid var(--evo-line-soft); vertical-align: top; line-height: 1.55; color: var(--evo-ink-2); }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) tr:last-child td { border-bottom: 0; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) td.evo-strong { color: var(--evo-ink); font-weight: 600; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) td.evo-num, th.evo-num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) td.evo-nowrap, th.evo-nowrap { white-space: nowrap; }
.evo-link { border: 0; background: transparent; padding: 0; color: var(--evo-ink); font-weight: 600; text-decoration: underline; text-decoration-color: var(--evo-link-underline); text-underline-offset: 3px; }
@media (hover: hover) { .evo-link:hover { color: var(--evo-accent); text-decoration-color: var(--evo-accent-line); } }
.evo-empty { display: flex; flex-direction: column; align-items: center; text-align: center; padding: 46px 20px 40px; color: var(--evo-ink-2); }
.evo-empty h3 { margin: 0 0 7px; font-size: var(--evo-fs-18); font-weight: 650; color: var(--evo-ink); }
.evo-empty p { margin: 0 0 16px; max-width: 34em; font-size: var(--evo-fs-13-5); line-height: 1.7; color: var(--evo-ink-2); }
.evo-empty > p { max-width: 36em; word-break: keep-all; overflow-wrap: anywhere; text-wrap: pretty; }
.evo-empty-actions { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }
.evo-rule { border: 0; border-top: .5px solid var(--evo-line-soft); margin: 0; }
/* ---------- 01 overview ---------- */
.evo-attention { display: flex; align-items: center; gap: 6px 14px; flex-wrap: wrap; border: .5px solid var(--evo-warn-line); background: var(--evo-notice-warn-bg); border-radius: 9px; padding: 9px 12px; }
.evo-attention-title { display: inline-flex; align-items: center; gap: 6px; font-size: var(--evo-fs-13); font-weight: 650; color: var(--evo-attention-ink); }
.evo-attention-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--evo-attention-dot); }
.evo-attention-link { border: 0; background: transparent; padding: 0; font-size: var(--evo-fs-13); color: var(--evo-attention-link); text-decoration: underline; text-decoration-color: var(--evo-attention-underline); text-underline-offset: 3px; }
.evo-attention-link b { font-weight: 700; font-variant-numeric: tabular-nums; }
.evo-quiet-line { display: flex; align-items: center; gap: 8px; font-size: var(--evo-fs-13-5); font-weight: 500; color: var(--evo-quiet-ink); background: var(--evo-quiet-bg); border: .5px solid var(--evo-accent-line); border-radius: 9px; padding: 9px 12px; }
.evo-quiet-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--evo-accent); opacity: .9; }
.evo-activity-line { display: flex; gap: 20px; align-items: center; margin-top: -3px; flex-wrap: wrap; }
.evo-activity-line span b { font-weight: 600; color: var(--evo-ink-2); font-variant-numeric: tabular-nums; }
/* ---------- 02 skills (v0.69.1 history rail) ---------- */
.evo-split { flex: 1; min-height: 0; display: flex; overflow: hidden; }
.evo-hist-aside { width: 280px; flex: 0 0 280px; border-right: .5px solid var(--evo-line); display: flex; flex-direction: column; min-height: 0; }
.evo-hist-search { padding: 2px 12px 6px; }
.evo-hist-search input { width: 100%; height: 38px; padding: 0 11px; border: .5px solid var(--evo-line); border-radius: 9px; background: var(--evo-surface); color: var(--evo-ink); font-size: var(--evo-fs-13); outline: 0; }
.evo-hist-search input::placeholder { color: var(--evo-ink-3); }
.evo-hist-list { padding: 2px 8px 12px; overflow-y: auto; display: flex; flex-direction: column; gap: 1px; }
.evo-hist-item { border: 0; background: transparent; text-align: left; border-radius: 8px; padding: 8px; width: 100%; }
@media (hover: hover) { .evo-hist-item:hover { background: var(--evo-hover); } }
.evo-hist-item.is-active { background: var(--evo-active); }
.evo-hist-name { display: block; font-size: var(--evo-fs-14); font-weight: 600; color: var(--evo-ink); line-height: 1.4; }
.evo-hist-item:not(.is-active) .evo-hist-name { color: var(--evo-ink-2); font-weight: 500; }
.evo-hist-desc { margin: 3px 0 0; font-size: var(--evo-fs-12-5); line-height: 1.55; color: var(--evo-ink-2); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.evo-hist-meta { display: block; margin-top: 5px; font-size: var(--evo-fs-12); color: var(--evo-ink-3); font-variant-numeric: tabular-nums; }
.evo-hist-badges { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 5px; }
.evo-hist-foot { padding: 8px 16px; color: var(--evo-ink-3); font-size: var(--evo-fs-12); }
.evo-hist-filters { display: flex; flex-wrap: wrap; gap: 3px; padding: 0 12px 7px; }
.evo-hist-filter { border: 0; background: transparent; border-radius: 7px; height: 27px; padding: 0 8px; font-size: var(--evo-fs-12); color: var(--evo-ink-2); display: inline-flex; align-items: center; gap: 4px; }
.evo-hist-filter b { font-weight: 650; font-variant-numeric: tabular-nums; }
.evo-hist-filter.is-active { background: var(--evo-active); color: var(--evo-ink); font-weight: 600; }
.evo-hist-main { flex: 1; min-width: 0; overflow-y: auto; padding: 12px 22px 16px 20px; }
.evo-detail-title-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 6px; }
.evo-detail-title { margin: 0; font-size: var(--evo-fs-20); line-height: 28px; font-weight: 700; letter-spacing: -.005em; }
.evo-detail-age { font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); white-space: nowrap; }
.evo-desc-wrap { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; margin-bottom: 8px; max-width: 720px; }
.evo-desc-clamp { margin: 0; font-size: var(--evo-fs-14); line-height: 1.75; color: var(--evo-ink-2); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.evo-desc-clamp.is-expanded { display: block; -webkit-line-clamp: unset; overflow: visible; }
.evo-desc-ellipsis { display: block; max-width: 560px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.evo-desc-wrap .evo-btn { flex: none; }
.evo-when { margin: 0 0 9px; font-size: var(--evo-fs-13); color: var(--evo-ink-2); max-width: 720px; line-height: 1.65; }
.evo-chip-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 9px; }
.evo-action-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 14px; }
.evo-detail-section { margin-top: 12px; }
.evo-detail-section > h3 { margin: 0 0 4px; font-size: var(--evo-fs-14); font-weight: 650; color: var(--evo-ink); }
.evo-detail-section > .evo-hint { margin: 0 0 8px; font-size: var(--evo-fs-12-5); line-height: 1.65; color: var(--evo-ink-2); }
.evo-codeblock { margin: 0; padding: 11px 13px; border: .5px solid var(--evo-line-soft); border-radius: 8px; background: var(--evo-code-bg); color: var(--evo-ink); font-family: var(--evo-mono); font-size: var(--evo-fs-12-5); line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.evo-version-list { display: flex; flex-direction: column; }
.evo-version-row { padding: 8px 0; border-top: .5px solid var(--evo-line-soft); }
.evo-version-row:first-child { border-top: 0; padding-top: 4px; }
.evo-version-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.evo-version-name { font-size: var(--evo-fs-13-5); font-weight: 650; color: var(--evo-ink); font-variant-numeric: tabular-nums; }
.evo-version-meta { font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); font-variant-numeric: tabular-nums; }
.evo-version-summary { margin: 3px 0 6px; font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); line-height: 1.6; }
.evo-version-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
/* ---------- 03 memory ---------- */
.evo-reading { max-width: 880px; display: flex; flex-direction: column; gap: 14px; }
.evo-meter-row { display: flex; align-items: center; gap: 10px; margin-top: -4px; padding: 0 2px; }
.evo-meter-label { font-size: var(--evo-fs-12); color: var(--evo-ink-3); white-space: nowrap; }
.evo-meter { flex: 1; height: 5px; border-radius: 999px; background: var(--evo-meter-track); overflow: hidden; }
.evo-meter > i { display: block; height: 100%; width: 18%; border-radius: 999px; background: var(--evo-meter-fill); }
.evo-meter-value { font-size: var(--evo-fs-12); color: var(--evo-ink-3); width: 34px; text-align: right; font-variant-numeric: tabular-nums; }
.evo-entry-list { display: flex; flex-direction: column; border-top: .5px solid var(--evo-line-soft); }
.evo-entry { padding: 10px 0 11px; border-bottom: .5px solid var(--evo-line-soft); }
.evo-entry:last-child { border-bottom: 0; }
.evo-entry-meta { display: flex; align-items: center; gap: 8px; margin-bottom: 3px; font-size: var(--evo-fs-12); color: var(--evo-ink-3); font-variant-numeric: tabular-nums; }
.evo-entry-text { margin: 0; font-size: var(--evo-fs-14); line-height: 1.75; color: var(--evo-ink-2); white-space: pre-wrap; }
.evo-flat-section { border-top: .5px solid var(--evo-line-soft); padding-top: 11px; }
.evo-flat-section h3 { margin: 0 0 5px; font-size: var(--evo-fs-14); font-weight: 650; color: var(--evo-ink); }
.evo-flat-section p { margin: 0; font-size: var(--evo-fs-13); line-height: 1.7; color: var(--evo-ink-2); }
.evo-flat-section p + p { margin-top: 3px; }
.evo-curator-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 7px 0; border-bottom: .5px solid var(--evo-line-soft); }
.evo-curator-row:last-child { border-bottom: 0; padding-bottom: 0; }
.evo-curator-row .evo-name { border: 0; background: transparent; padding: 0; font: inherit; font-size: var(--evo-fs-13-5); font-weight: 600; color: var(--evo-ink); cursor: pointer; }
@media (hover: hover) { .evo-curator-row .evo-name:hover { color: var(--evo-accent); text-decoration: underline; text-underline-offset: 3px; } }
.evo-curator-row .evo-meta { font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); }
.evo-curator-row .evo-grow { flex: 1; min-width: 8px; }
.evo-curator-row .evo-reason { flex-basis: 100%; margin: 0; font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); line-height: 1.55; }
.evo-facts-map { margin: 0; padding: 7px 12px 9px; font-size: var(--evo-fs-12); line-height: 1.6; color: var(--evo-ink-3); border-top: .5px solid var(--evo-line-soft); }
.evo-raw-inline-details { display: inline; }
.evo-raw-inline-details summary { display: inline; cursor: pointer; list-style: none; margin-left: 4px; color: var(--evo-accent); font-size: var(--evo-fs-12); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; white-space: nowrap; }
.evo-raw-inline-details summary::-webkit-details-marker { display: none; }
.evo-diag-live { border: .5px solid var(--evo-line); border-radius: 10px; background: var(--evo-surface); padding: 10px 12px; display: flex; flex-direction: column; gap: 7px; }
.evo-diag-live-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.evo-diag-live-head strong { font-size: var(--evo-fs-13-5); color: var(--evo-ink); font-weight: 650; }
.evo-diag-live-head .evo-spacer { flex: 1; }
.evo-diag-counts { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); }
.evo-diag-counts b { color: var(--evo-ink); font-weight: 650; }
.evo-diag-live p { margin: 0; font-size: var(--evo-fs-12-5); line-height: 1.6; color: var(--evo-ink-2); }
/* ---------- 04 review ---------- */
.evo-finding-list { display: flex; flex-direction: column; }
.evo-finding { display: flex; align-items: flex-start; gap: 10px; padding: 10px 0; border-top: .5px solid var(--evo-line-soft); }
.evo-finding:first-child { border-top: 0; padding-top: 2px; }
.evo-finding-main { flex: 1; min-width: 0; }
.evo-finding-title { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: var(--evo-fs-14); font-weight: 650; color: var(--evo-ink); margin: 0 0 3px; }
.evo-finding-desc { margin: 0; font-size: var(--evo-fs-13); line-height: 1.65; color: var(--evo-ink-2); }
.evo-finding-link { flex: none; margin-top: 1px; }
/* ---------- 05 approval / 06 merge decisions ---------- */
.evo-decision-list { display: flex; flex-direction: column; gap: 10px; max-width: 900px; }
.evo-decision { border: .5px solid var(--evo-line); border-radius: 9px; background: var(--evo-surface); padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.evo-decision.is-expired { background: var(--evo-expired-bg); border-color: var(--evo-line-soft); }
.evo-decision.is-expired .evo-decision-title { color: var(--evo-ink-2); }
.evo-decision.is-expired .evo-facts-grid dt { color: var(--evo-ink-3); }
.evo-decision.is-expired .evo-facts-grid dd { color: var(--evo-ink-2); }
.evo-decision-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.evo-decision-title { margin: 0; font-size: var(--evo-fs-14-5); font-weight: 650; color: var(--evo-ink); line-height: 1.5; }
.evo-decision-summary { margin: 0; font-size: var(--evo-fs-13); line-height: 1.65; color: var(--evo-ink-2); }
.evo-facts-grid { display: grid; grid-template-columns: max-content minmax(0, 1fr) max-content minmax(0, 1fr); gap: 5px 12px; margin: 1px 0 0; font-size: var(--evo-fs-12-5); }
.evo-facts-grid dt { color: var(--evo-ink-3); white-space: nowrap; }
.evo-facts-grid dd { margin: 0; color: var(--evo-ink); min-width: 0; overflow-wrap: anywhere; }
.evo-facts-grid dd.evo-mono { font-size: var(--evo-fs-12); }
.evo-decision-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding-top: 5px; }
.evo-decision-hint { margin: 0; font-size: var(--evo-fs-12-5); line-height: 1.6; color: var(--evo-ink-2); }
.evo-decision-meta-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 1px; }
.evo-diff { margin: 2px 0 0; border: .5px solid var(--evo-line-soft); border-radius: 8px; background: var(--evo-code-bg); padding: 8px 10px; font-family: var(--evo-mono); font-size: var(--evo-fs-12); line-height: 1.65; color: var(--evo-ink-2); }
.evo-diff .evo-del { color: var(--evo-danger); }
.evo-diff .evo-add { color: var(--evo-accent); }
.evo-diff .evo-ctx { color: var(--evo-ink-3); }
.evo-queue-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 8px; border-bottom: .5px solid var(--evo-line); }
.evo-queue-tabs { display: flex; gap: 4px; }
.evo-queue-tab { border: 0; border-bottom: 1px solid transparent; background: transparent; padding: 7px 10px 8px; font-size: var(--evo-fs-13-5); color: var(--evo-ink-2); margin-bottom: -1px; }
.evo-queue-tab.is-active { color: var(--evo-ink); font-weight: 600; border-bottom-color: var(--evo-ink); }
.evo-queue-tab .evo-count { font-size: var(--evo-fs-12); color: var(--evo-ink-3); margin-left: 3px; font-variant-numeric: tabular-nums; }
.evo-queue-filter { display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 10px; border: .5px solid var(--evo-line); border-radius: 8px; background: transparent; color: var(--evo-ink-2); font-size: var(--evo-fs-12-5); margin-bottom: 4px; }
.evo-merge-stats { display: flex; gap: 8px; flex-wrap: wrap; }
.evo-mstat { display: flex; flex-direction: column; gap: 1px; padding: 6px 11px 5px; border: .5px solid var(--evo-line); border-radius: 8px; min-width: 78px; }
.evo-mstat b { font-size: var(--evo-fs-15); line-height: 19px; font-weight: 700; color: var(--evo-ink); font-variant-numeric: tabular-nums; }
.evo-mstat span { font-size: var(--evo-fs-12); color: var(--evo-ink-3); }
.evo-mstat.is-warn b { color: var(--evo-warn); }
.evo-pair-preview { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 2px; }
.evo-pair-side { border: .5px solid var(--evo-line-soft); border-radius: 8px; background: var(--evo-code-bg); padding: 8px 10px; min-width: 0; }
.evo-pair-side h4 { margin: 0 0 4px; font-size: var(--evo-fs-12-5); font-weight: 650; color: var(--evo-ink); }
.evo-pair-side p { margin: 0; font-size: var(--evo-fs-12-5); line-height: 1.65; color: var(--evo-ink-2); }
.evo-footnote { margin: 2px 0 0; font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); line-height: 1.6; }
/* ---------- 07 curator / 08 maintenance / 09 health / 10 diagnostics ---------- */
.evo-status-line { display: flex; align-items: center; gap: 8px; margin-top: -3px; font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); }
.evo-status-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--evo-status-dot-ok); }
.evo-status-dot.warn { background: var(--evo-attention-dot); }
.evo-status-dot.evo-muted { background: var(--evo-status-dot-muted); }
.evo-banner { display: flex; align-items: center; justify-content: space-between; gap: 12px; border: .5px solid var(--evo-accent-line); background: var(--evo-notice-ok-bg); border-radius: 9px; padding: 10px 12px; color: var(--evo-notice-ok-ink); }
.evo-banner.warn { border-color: var(--evo-warn-line); background: var(--evo-warn-weak); color: var(--evo-banner-warn-ink); }
.evo-banner.warn .evo-banner-main .evo-ring { background: var(--evo-warn); }
.evo-banner-main { display: flex; align-items: center; gap: 8px; font-size: var(--evo-fs-13-5); font-weight: 650; }
.evo-banner-main .evo-ring { width: 17px; height: 17px; border-radius: 50%; background: var(--evo-accent); color: var(--evo-surface); display: grid; place-items: center; font-size: var(--evo-fs-10); font-weight: 700; flex: none; }
.evo-banner-side { font-size: var(--evo-fs-12); color: var(--evo-banner-ok-ink); }
.evo-pair-note { margin-left: 5px; font-size: var(--evo-fs-12); font-weight: 500; color: var(--evo-ink-3); }
.evo-pair-open-row { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin: 6px 0 0; }
.evo-pair-open { font-size: var(--evo-fs-12); }
.evo-pair-skill { font-size: inherit; font-weight: inherit; color: inherit; }
.evo-handoff { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; border: .5px solid var(--evo-line); border-radius: 9px; padding: 9px 12px; }
.evo-handoff-copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.evo-handoff-title { display: flex; align-items: center; gap: 7px; font-size: var(--evo-fs-13-5); font-weight: 650; color: var(--evo-ink); }
.evo-handoff-desc { font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); line-height: 1.55; }
.evo-plan-grid { display: flex; flex-direction: column; gap: 0; }
.evo-plan-row { display: flex; align-items: baseline; gap: 12px; padding: 8px 0; border-top: .5px solid var(--evo-line-soft); font-size: var(--evo-fs-13); }
.evo-plan-row:first-child { border-top: 0; padding-top: 2px; }
.evo-plan-k { flex: 0 0 82px; color: var(--evo-ink-2); font-size: var(--evo-fs-12-5); }
.evo-plan-v { flex: 1; min-width: 0; color: var(--evo-ink-2); line-height: 1.6; }
.evo-health-intro { margin: -2px 0 0; font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); line-height: 1.6; }
.evo-filter-pills { display: flex; gap: 6px; flex-wrap: wrap; }
.evo-filter-pill { display: inline-flex; align-items: center; gap: 5px; height: 32px; padding: 0 12px; border: .5px solid var(--evo-line); border-radius: 999px; background: transparent; color: var(--evo-ink-2); font-size: var(--evo-fs-12-5); }
.evo-filter-pill b { font-weight: 650; color: var(--evo-ink); font-variant-numeric: tabular-nums; }
.evo-filter-pill.is-active { border-color: var(--evo-accent-line); background: var(--evo-accent-weak); color: var(--evo-notice-ok-ink); }
.evo-filter-pill.is-active b { color: var(--evo-accent); }
.evo-filter-pill[data-tone="ok"] { box-shadow: inset 2px 0 0 var(--evo-filter-ok); }
.evo-filter-pill[data-tone="warn"] { box-shadow: inset 2px 0 0 var(--evo-filter-warn); }
.evo-filter-pill[data-tone="error"] { box-shadow: inset 2px 0 0 var(--evo-filter-error); }
.evo-health-row { display: grid; grid-template-columns: minmax(150px, 1.1fr) auto minmax(0, 1.4fr) auto; align-items: center; gap: 10px; padding: 9px 11px; border: .5px solid var(--evo-line); border-radius: 8px; background: var(--evo-surface); }
.evo-health-name { font-size: var(--evo-fs-13-5); font-weight: 650; color: var(--evo-ink); }
.evo-health-dims { font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); font-variant-numeric: tabular-nums; }
.evo-health-findings { display: flex; gap: 5px; flex-wrap: wrap; }
.evo-health-actions { display: flex; gap: 5px; }
.evo-health-controls { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: flex-end; }
.evo-health-search { height: 34px; width: 190px; padding: 0 11px; border: .5px solid var(--evo-line); border-radius: 9px; background: var(--evo-surface); color: var(--evo-ink); font-size: var(--evo-fs-13); }
.evo-health-search::placeholder { color: var(--evo-ink-3); }
.evo-signal-note { font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); }
.evo-rule-table td:first-child { width: 34%; }
.evo-rule-table td:last-child, .evo-rule-table th:last-child { text-align: right; white-space: nowrap; }
/* ---------- v2 additions: first-run, empty library, plain-language raw details, nav help ---------- */
.evo-nav-help-wrap { margin-top: auto; position: relative; }
.evo-nav-help-link { display: inline-flex; align-items: center; gap: 6px; border: 0; background: transparent; color: var(--evo-ink-2); font-size: var(--evo-fs-12-5); padding: 5px 10px; border-radius: 7px; }
@media (hover: hover) { .evo-nav-help-link:hover { background: var(--evo-hover); color: var(--evo-ink); } }
.evo-nav-help-pop { position: absolute; left: 8px; bottom: 36px; width: 286px; background: var(--evo-surface); border: .5px solid var(--evo-line); border-radius: 11px; box-shadow: 0 10px 30px rgba(20, 24, 21, .14); padding: 12px 13px; z-index: 10; display: none; }
.evo-nav-help-pop.is-shown { display: block; }
.evo-nav-help-pop strong { display: block; font-size: var(--evo-fs-13-5); margin-bottom: 4px; color: var(--evo-ink); }
.evo-nav-help-pop p { margin: 0; font-size: var(--evo-fs-12-5); line-height: 1.65; color: var(--evo-ink-2); }
.evo-nav-help-pop .evo-pop-tip { margin-top: 8px; padding-top: 8px; border-top: .5px solid var(--evo-line-soft); font-size: var(--evo-fs-12); color: var(--evo-ink-3); }
.evo-first-run { border: .5px solid var(--evo-line); border-radius: 12px; background: var(--evo-surface); padding: 22px 24px; display: flex; gap: 18px; align-items: flex-start; }
.evo-first-run-mark { width: 42px; height: 42px; flex: none; border-radius: 12px; background: var(--evo-accent-weak); border: .5px solid var(--evo-accent-line); display: grid; place-items: center; color: var(--evo-accent); }
.evo-first-run-mark svg { width: 22px; height: 22px; }
.evo-first-run-copy { flex: 1; min-width: 0; }
.evo-first-run h2 { margin: 0 0 6px; font-size: var(--evo-fs-18); line-height: 26px; font-weight: 700; color: var(--evo-ink); letter-spacing: -.01em; }
.evo-first-run p { margin: 0; font-size: var(--evo-fs-13-5); line-height: 1.72; color: var(--evo-ink-2); max-width: 60em; }
.evo-first-run-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
.evo-first-run-steps { display: flex; gap: 10px; align-items: stretch; flex-wrap: wrap; margin-top: 16px; }
.evo-first-step { flex: 1 1 170px; border: .5px solid var(--evo-line-soft); border-radius: 9px; padding: 10px 12px; background: var(--evo-expired-bg); }
.evo-first-step b { display: block; font-size: var(--evo-fs-12-5); color: var(--evo-ink); margin-bottom: 2px; }
.evo-first-step span { font-size: var(--evo-fs-12-5); line-height: 1.55; color: var(--evo-ink-2); }
.evo-first-run-facts { margin: 14px 0 0; padding-top: 10px; border-top: .5px solid var(--evo-line-soft); font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); display: flex; gap: 8px 18px; flex-wrap: wrap; }
.evo-first-run-facts b { color: var(--evo-ink-2); font-weight: 600; }
.evo-empty-main { flex: 1; display: flex; align-items: center; justify-content: center; padding: 32px 24px 56px; }
.evo-empty-main .evo-empty { max-width: 520px; padding: 0; }
.evo-empty-main .evo-empty h3 { font-size: var(--evo-fs-20); margin-bottom: 8px; }
.evo-empty-main .evo-empty p { font-size: var(--evo-fs-13-5); margin-bottom: 18px; }
.evo-empty-glyph { width: 52px; height: 52px; border-radius: 14px; background: var(--evo-glyph-bg); border: .5px solid var(--evo-line); display: grid; place-items: center; color: var(--evo-ink-2); margin-bottom: 14px; }
.evo-empty-glyph svg { width: 26px; height: 26px; }
.evo-empty-meta { margin-top: 16px; font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); }
.evo-empty-guide { margin-top: 18px; border: .5px solid var(--evo-line-soft); border-radius: 9px; background: var(--evo-expired-bg); padding: 10px 12px; text-align: left; width: 100%; display: none; }
.evo-empty-guide.is-shown { display: block; }
.evo-empty-guide b { display: block; font-size: var(--evo-fs-12-5); color: var(--evo-ink); margin-bottom: 3px; }
.evo-empty-guide p { margin: 0; font-size: var(--evo-fs-12-5); line-height: 1.65; color: var(--evo-ink-2); }
.evo-latest-list { display: flex; flex-direction: column; }
.evo-latest-row { display: grid; grid-template-columns: minmax(140px, 1fr) auto auto; gap: 12px; align-items: center; padding: 10px 12px; border-top: .5px solid var(--evo-line-soft); }
.evo-latest-row:first-child { border-top: 0; }
.evo-latest-name { font-size: var(--evo-fs-13-5); font-weight: 600; color: var(--evo-ink); border: 0; background: transparent; padding: 0; text-align: left; text-decoration: underline; text-decoration-color: var(--evo-latest-underline); text-underline-offset: 3px; }
@media (hover: hover) { .evo-latest-name:hover { color: var(--evo-accent); } }
.evo-latest-meta { font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); white-space: nowrap; }
.evo-latest-ver { font-size: var(--evo-fs-12); color: var(--evo-ink-2); background: var(--evo-latest-ver-bg); border-radius: 6px; padding: 1px 6px; font-family: var(--evo-mono); white-space: nowrap; }
.evo-tech { margin-top: 5px; font-size: var(--evo-fs-12); color: var(--evo-ink-3); }
.evo-tech summary { cursor: pointer; width: fit-content; color: var(--evo-ink-2); font-size: var(--evo-fs-12); }
@media (hover: hover) { .evo-tech summary:hover { color: var(--evo-ink); } }
.evo-finding-actions { display: flex; align-items: center; gap: 6px; flex: none; padding-top: 1px; }
.evo-finding-title .evo-plain { font-size: var(--evo-fs-14); font-weight: 650; color: var(--evo-ink); }
.evo-compat-note { margin: 10px 0 0; padding-top: 8px; border-top: .5px solid var(--evo-line-soft); font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.evo-compat-note b { color: var(--evo-ink-2); font-weight: 600; }
.evo-compat-note code { font-family: var(--evo-mono); font-size: var(--evo-fs-12); background: var(--evo-inline-code-bg); padding: 1px 5px; border-radius: 5px; color: var(--evo-ink-2); }
.evo-saved-note { border: .5px solid var(--evo-accent-line); background: var(--evo-saved-bg); color: var(--evo-quiet-ink); border-radius: 9px; padding: 9px 12px; font-size: var(--evo-fs-13); font-weight: 500; margin: 9px 0 0; }
.evo-restore-btn { height: 28px; padding: 0 10px; border: .5px solid var(--evo-line); border-radius: 7px; background: var(--evo-surface); font-size: var(--evo-fs-12-5); color: var(--evo-ink); }
.evo-summary-pills { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.evo-summary-pills .evo-pill { height: 24px; }
.evo-disclose-line { font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); display: flex; align-items: center; gap: 6px; margin-top: 2px; }
.evo-disclose-line button { border: 0; background: transparent; padding: 0; color: var(--evo-accent); font-weight: 600; font-size: var(--evo-fs-12-5); text-decoration: underline; text-underline-offset: 3px; }
.evo-merge-rationale { margin: 0; font-size: var(--evo-fs-13); line-height: 1.65; color: var(--evo-ink-2); }
.evo-merge-rationale b { font-weight: 650; color: var(--evo-ink); }
.evo-notice-inline { margin: 0; padding: 8px 10px; border: .5px solid var(--evo-warn-line); background: var(--evo-notice-inline-bg); border-radius: 8px; font-size: var(--evo-fs-13); line-height: 1.6; color: var(--evo-banner-warn-ink); }
.evo-soft-card { border: .5px solid var(--evo-line); border-radius: 10px; background: var(--evo-expired-bg); padding: 10px 12px; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.evo-soft-card p { margin: 0; font-size: var(--evo-fs-13); color: var(--evo-ink-2); line-height: 1.6; }
.evo-soft-card b { color: var(--evo-ink); font-weight: 650; }
.evo-raw-list { margin: 8px 0 0; padding: 8px 10px; border: .5px solid var(--evo-line-soft); border-radius: 8px; background: var(--evo-tech-body-bg); font-size: var(--evo-fs-12); line-height: 1.65; color: var(--evo-ink-2); }
.evo-raw-list code { font-family: var(--evo-mono); color: var(--evo-ink-2); overflow-wrap: anywhere; }
`
