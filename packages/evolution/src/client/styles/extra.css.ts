/** Layout/geometry overrides & additions per PLAN §6.3/§6.4 (target values; scoped). */
export const extraCss = String.raw`
:where(.evo-workbench) { display: flex; height: 100%; min-height: 0; min-width: 0; width: 100%; background: var(--evo-bg); color: var(--evo-ink); font-size: var(--evo-fs-14); }
:where(.evo-workbench) .evo-view { display: flex; flex: 1; min-height: 0; flex-direction: column; overflow: hidden; }
.evo-nav { overflow: auto; min-height: 0; }
.evo-nav-label { margin: 0; }
.evo-nav-spacer { flex: 1 1 auto; min-height: 8px; }
.evo-main { container-type: inline-size; container-name: evo-main; }
.evo-page-head { flex: 0 0 auto; height: auto; min-height: calc(64px + var(--evo-font-delta) * 1.6); padding: 6px 24px; flex-wrap: wrap; gap: 8px 16px; }
.evo-page-head-copy { min-width: 0; flex: 1 1 auto; }
.evo-page-title { white-space: normal; overflow-wrap: anywhere; line-height: 1.4; }
.evo-page-lede { overflow-wrap: anywhere; }
.evo-head-actions { flex: 0 1 auto; max-width: 100%; min-width: 0; flex-wrap: wrap; justify-content: flex-end; }
.evo-head-actions .evo-btn, .evo-head-actions .evo-head-tab { max-width: 100%; height: auto; min-height: var(--evo-control-h-md); padding-block: 4px; white-space: normal; text-align: center; }
.evo-head-tabs { flex-wrap: wrap; min-width: 0; max-width: 100%; }
.evo-view-pad { overflow-x: hidden; min-width: 0; }
.evo-view-pad > * { flex-shrink: 0; min-width: 0; }
.evo-view-body { flex: 1; min-height: 0; min-width: 0; display: flex; overflow: hidden; }
.evo-empty-pad { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; }
.evo-skills-split { flex: 1; min-height: 0; min-width: 0; display: flex; overflow: hidden; }
.evo-skills-aside { flex: 0 0 280px; width: 280px; min-height: 0; min-width: 0; display: flex; flex-direction: column; border-right: .5px solid var(--evo-line-soft); }
.evo-skills-controls { flex: none; padding: 12px 12px 8px; display: flex; flex-direction: column; gap: 8px; }
.evo-skills-search { width: 100%; height: var(--evo-control-h-md); padding: 0 11px; border: .5px solid var(--evo-line); border-radius: 9px; background: var(--evo-surface); color: var(--evo-ink); font-size: var(--evo-fs-13); }
.evo-skills-filters { display: flex; flex-wrap: wrap; gap: 3px; }
.evo-skills-filter { border: 0; background: transparent; border-radius: 7px; min-height: var(--evo-control-h-sm); padding: 2px 8px; font-size: var(--evo-fs-12); color: var(--evo-ink-2); display: inline-flex; align-items: center; gap: 4px; }
.evo-skills-filter b { font-weight: 650; font-variant-numeric: tabular-nums; }
.evo-skills-filter.is-active { background: var(--evo-active); color: var(--evo-ink); font-weight: 600; }
.evo-skills-list-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 0 8px 8px; display: flex; flex-direction: column; gap: 1px; }
.evo-skills-aside-foot { flex: none; padding: 8px 12px; border-top: .5px solid var(--evo-line-soft); color: var(--evo-ink-3); font-size: var(--evo-fs-12); }
.evo-skill-row { border: 0; background: transparent; text-align: left; border-radius: 8px; padding: 8px; width: 100%; display: block; }
.evo-skill-row.is-active { background: var(--evo-active); }
.evo-skill-name { display: block; font-size: var(--evo-fs-14); font-weight: 600; color: var(--evo-ink); line-height: 1.4; overflow-wrap: anywhere; }
.evo-skill-row:not(.is-active) .evo-skill-name { color: var(--evo-ink-2); font-weight: 500; }
.evo-skill-desc { margin: 3px 0 0; font-size: var(--evo-fs-12-5); line-height: 1.55; color: var(--evo-ink-2); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.evo-skill-meta { display: block; margin-top: 5px; font-size: var(--evo-fs-12); color: var(--evo-ink-3); font-variant-numeric: tabular-nums; }
.evo-skill-badges { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 5px; }
.evo-skills-detail { flex: 1; min-width: 0; min-height: 0; overflow-y: auto; }
.evo-skill-detail { padding: 12px 22px 16px 20px; min-width: 0; }
.evo-detail-title-row { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; margin-bottom: 6px; flex-wrap: wrap; }
.evo-detail-title { margin: 0; font-size: var(--evo-fs-20); line-height: 1.4; font-weight: 700; letter-spacing: -.005em; overflow-wrap: anywhere; }
.evo-detail-age { font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); white-space: nowrap; }
.evo-desc-wrap { display: flex; flex-direction: column; gap: 10px; align-items: flex-start; margin-bottom: 8px; max-width: 720px; }
.evo-desc-clamp { margin: 0; font-size: var(--evo-fs-14); line-height: 1.75; color: var(--evo-ink-2); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.evo-desc-clamp.is-expanded { display: block; -webkit-line-clamp: unset; overflow: visible; }
.evo-chip-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 9px; }
.evo-action-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 14px; }
.evo-detail-section { margin-top: 12px; min-width: 0; }
.evo-detail-section > h3 { margin: 0 0 4px; font-size: var(--evo-fs-14); font-weight: 650; color: var(--evo-ink); }
.evo-hint { margin: 0 0 8px; font-size: var(--evo-fs-12-5); line-height: 1.65; color: var(--evo-ink-2); }
.evo-codeblock { margin: 0; padding: 11px 13px; border: .5px solid var(--evo-line-soft); border-radius: 8px; background: var(--evo-code-bg); color: var(--evo-ink); font-family: var(--evo-mono); font-size: var(--evo-fs-12-5); line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; }
.evo-version-list { display: flex; flex-direction: column; }
.evo-version-row { padding: 8px 0; border-top: .5px solid var(--evo-line-soft); }
.evo-version-row:first-child { border-top: 0; padding-top: 4px; }
.evo-version-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.evo-version-name { font-size: var(--evo-fs-13-5); font-weight: 650; color: var(--evo-ink); font-variant-numeric: tabular-nums; }
.evo-version-meta { font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); font-variant-numeric: tabular-nums; }
.evo-version-source { margin-left: auto; max-width: 100%; padding: 1px 7px; border: .5px solid var(--evo-line-soft); border-radius: 999px; font-size: var(--evo-fs-12); color: var(--evo-ink-3); white-space: normal; overflow-wrap: anywhere; }
.evo-version-group { margin: 6px 0 2px; padding-left: 10px; border-left: 2px solid var(--evo-line); }
.evo-version-group-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; margin: 0; padding: 3px 0 0; font-size: var(--evo-fs-12-5); font-weight: 650; color: var(--evo-ink-2); }
.evo-version-group-count { font-weight: 400; font-size: var(--evo-fs-12); color: var(--evo-ink-3); }
.evo-version-summary { margin: 3px 0 6px; font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); line-height: 1.6; }
.evo-version-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
/* buttons / pills */
.evo-btn { height: auto; min-height: var(--evo-control-h-md); max-width: 100%; padding: 4px 12px; white-space: normal; overflow-wrap: anywhere; text-align: center; background: var(--evo-surface); color: var(--evo-ink); }
.evo-btn:disabled { color: var(--evo-disabled-ink); background: var(--evo-disabled-bg); border-color: var(--evo-disabled-line); cursor: default; }
.evo-btn-sm { height: auto; min-height: var(--evo-control-h-sm); padding: 4px 10px; font-size: var(--evo-fs-12-5); border-radius: 7px; }
.evo-btn-accent { background: var(--evo-accent-solid); border-color: transparent; color: var(--evo-on-accent); font-weight: 600; }
@media (hover: hover) { .evo-btn-accent:hover { background: var(--evo-accent-solid-hover); } }
.evo-btn-ink { background: var(--evo-ink-solid); border-color: transparent; color: var(--evo-on-ink); font-weight: 600; }
@media (hover: hover) { .evo-btn-ink:hover { background: var(--evo-ink-solid-hover); } }
.evo-btn-ghost { border-color: transparent; background: transparent; color: var(--evo-ink-2); padding: 4px 6px; }
@media (hover: hover) { .evo-btn-ghost:hover { background: var(--evo-hover); color: var(--evo-ink); } }
.evo-pill { height: auto; max-width: 100%; padding: 2px 8px; white-space: normal; overflow-wrap: anywhere; text-align: left; background: var(--evo-chip-neutral-bg); }
.evo-pill.ok { color: var(--evo-accent); background: var(--evo-accent-weak); }
.evo-pill.warn { color: var(--evo-warn); background: var(--evo-warn-weak); }
.evo-pill.danger { color: var(--evo-danger); background: var(--evo-danger-weak); }
.evo-pill.neutral { color: var(--evo-ink-2); background: var(--evo-chip-neutral-bg); }
.evo-pill.info { color: var(--evo-info); background: var(--evo-info-weak); }
.evo-pill.outline { border: .5px solid var(--evo-line); background: transparent; color: var(--evo-ink-2); font-weight: 500; }
.evo-summary-pills { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; min-width: 0; max-width: 100%; }
.evo-summary-pills .evo-pill { min-height: 24px; }
.evo-pill-row, .evo-actions, .evo-decision-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; max-width: 100%; }
.evo-queue-tabs { flex-wrap: wrap; min-width: 0; max-width: 100%; }
.evo-queue-tab { flex: 0 1 auto; max-width: 100%; white-space: normal; overflow-wrap: anywhere; height: auto; min-height: var(--evo-control-h-md); padding-block: 4px; }
/* stats */
.evo-stat-row { display: flex; flex-wrap: wrap; align-items: stretch; gap: 8px; min-width: 0; --evo-stat-min: calc(140px + var(--evo-font-delta) * 8); }
.evo-stat { flex: 1 1 0; min-width: var(--evo-stat-min, 140px); min-height: 44px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: .5px solid var(--evo-line); border-radius: 10px; background: var(--evo-surface); }
.evo-stat.is-wide { flex: 1.7 1 0; min-width: calc(var(--evo-stat-min, 140px) * 1.7); }
.evo-stat.is-stacked { flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 3px; padding: 10px 12px 9px; }
.evo-stat.is-stacked .evo-stat-hint { min-height: calc(2 * 1.45em); text-wrap: balance; overflow-wrap: normal; word-break: normal; }
.evo-stat-link { appearance: none; text-align: left; font: inherit; color: inherit; cursor: pointer; width: 100%; }
@media (hover: hover) { .evo-stat-link:hover { border-color: var(--evo-accent-line); background: var(--evo-stat-hover-bg); } }
.evo-stat-top { min-width: 0; flex-wrap: wrap; }
.evo-stat-open { margin-top: auto; }
.evo-stat .evo-k { font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); white-space: nowrap; }
.evo-stat .evo-v { font-size: var(--evo-fs-17); line-height: 1.25; font-weight: 700; color: var(--evo-ink); font-variant-numeric: tabular-nums; white-space: nowrap; }
.evo-stat .evo-v.is-warn { color: var(--evo-warn); }
.evo-stat .evo-v.is-ok { color: var(--evo-accent); }
.evo-stat .evo-v.is-muted { color: var(--evo-ink-3); font-weight: 600; }
/* facts/tables/containers */
.evo-facts-grid { display: grid; grid-template-columns: max-content minmax(0, 1fr) max-content minmax(0, 1fr); gap: 6px 18px; min-width: 0; }
.evo-facts-grid dt { white-space: nowrap; }
.evo-facts-grid dd { min-width: 0; margin: 0; overflow-wrap: anywhere; }
.evo-card, .evo-decision, .evo-flat-section, .evo-table-card, .evo-banner, .evo-callout-card, .evo-soft-card { min-width: 0; overflow-wrap: anywhere; }
.evo-code, .evo-pre, .evo-path, .evo-mono { overflow-wrap: anywhere; word-break: break-word; }
.evo-table-wrap { max-width: 100%; overflow-x: auto; }
.evo-table-wrap > table { min-width: 100%; }
.evo-table-wrap > table.evo-params-table { min-width: 900px; }
.evo-table-wrap > table.evo-doctor-table { min-width: 860px; table-layout: fixed; }
.evo-doctor-table th:nth-child(1) { width: 24%; }
.evo-doctor-table th:nth-child(2) { width: 36%; }
.evo-doctor-table th:nth-child(3) { width: 40%; }
.evo-params-table th, .evo-params-table td { padding-left: 9px; padding-right: 9px; }
.evo-params-table td.evo-params-id { white-space: normal; }
.evo-params-table td.evo-params-id code { overflow-wrap: anywhere; }
.evo-params-alias { display: block; margin-top: 1px; overflow-wrap: anywhere; }
.evo-table-head strong { white-space: nowrap; flex: 0 0 auto; }
.evo-table-wrap .evo-pill, .evo-pill-row .evo-pill { white-space: nowrap; overflow-wrap: normal; }
.evo-head-actions { margin-left: auto; }
.evo-stat-top { flex-wrap: nowrap; align-items: flex-start; justify-content: space-between; gap: 8px; }
.evo-stat.is-stacked .evo-k { white-space: normal; overflow-wrap: anywhere; min-width: 0; }
.evo-stat .evo-v { flex: 0 0 auto; }
.evo-stat .evo-v.evo-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; word-break: break-word; text-align: right; }
@media (max-width: 640px) {
  .evo-table-wrap > table { min-width: 680px; }
  .evo-table-wrap > table.evo-params-table { min-width: 960px; }
}
.evo-section-line { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin: 2px 0 -4px; }
.evo-section-title { margin: 0; font-size: var(--evo-fs-14); font-weight: 650; color: var(--evo-ink); }
.evo-section-hint { font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); }
.evo-radio-tabs { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.evo-filter-pill { min-height: var(--evo-control-h-md); height: auto; white-space: normal; }
.evo-banner { flex-wrap: wrap; }
.evo-banner.warn { border-color: var(--evo-warn-line); background: var(--evo-warn-weak); color: var(--evo-banner-warn-ink); }
.evo-banner .evo-banner-main { display: flex; align-items: center; gap: 8px; font-size: var(--evo-fs-13-5); font-weight: 650; flex-wrap: wrap; }
.evo-banner .evo-ring { width: 17px; height: 17px; border-radius: 50%; background: var(--evo-accent); color: var(--evo-on-accent); display: grid; place-items: center; font-size: var(--evo-fs-10); font-weight: 700; flex: none; }
.evo-banner.warn .evo-ring { background: var(--evo-warn); }
.evo-notice { border: .5px solid var(--evo-line); border-radius: 9px; padding: 9px 12px; font-size: var(--evo-fs-12-5); line-height: 1.55; background: var(--evo-surface); }
.evo-notice.warn { border-color: var(--evo-warn-line); background: var(--evo-notice-warn-bg); color: var(--evo-notice-warn-ink); }
.evo-notice.danger { border-color: var(--evo-danger-line); background: var(--evo-notice-danger-bg); color: var(--evo-notice-danger-ink); }
.evo-notice.ok { border-color: var(--evo-accent-line); background: var(--evo-notice-ok-bg); color: var(--evo-notice-ok-ink); }
.evo-notice.info { border-color: var(--evo-line); background: var(--evo-surface); color: var(--evo-ink); }
.evo-skip-line { margin: 0 0 8px; font-size: var(--evo-fs-13); line-height: 1.5; color: var(--evo-ink); overflow-wrap: anywhere; }
.evo-wl-section { padding: 12px 0 4px; border-top: .5px solid var(--evo-line-soft); display: flex; flex-direction: column; gap: 10px; }
.evo-wl-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.evo-wl-head > div:first-child { flex: 1 1 220px; min-width: 0; }
.evo-wl-head .evo-field-help { margin-bottom: 0; }
.evo-wl-section .evo-notice { margin: 0; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.evo-wl-section .evo-notice p { margin: 0; flex: 1 1 180px; }
.evo-wl-panel { border: .5px solid var(--evo-line); background: var(--evo-hover); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.evo-wl-models { display: flex; flex-direction: column; gap: 2px; }
.evo-wl-option { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 8px; font-size: var(--evo-fs-12-5); color: var(--evo-ink); cursor: pointer; overflow-wrap: anywhere; }
.evo-wl-option:hover { background: var(--evo-surface); }
.evo-wl-option input { width: 15px; height: 15px; margin: 0; accent-color: var(--evo-accent-solid); flex: none; }
.evo-wl-option .evo-meta { margin-left: auto; flex: none; }
.evo-notice strong { font-weight: 650; }
/* help popover (portal to body) */
.evo-popover { font-family: var(--evo-font); font-size: var(--evo-fs-14); line-height: 1.55; color: var(--evo-ink); }
.evo-help-pop { position: fixed; width: min(286px, calc(100vw - 16px)); max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow-y: auto; z-index: 1000; background: var(--evo-surface); border: .5px solid var(--evo-line); border-radius: 11px; box-shadow: var(--evo-shadow-dialog); padding: 12px 13px; }
.evo-help-pop strong { display: block; font-size: var(--evo-fs-13-5); margin-bottom: 4px; color: var(--evo-ink); }
.evo-help-pop p { margin: 0; font-size: var(--evo-fs-12-5); line-height: 1.65; color: var(--evo-ink-2); }
.evo-help-pop .evo-pop-tip { margin-top: 8px; padding-top: 8px; border-top: .5px solid var(--evo-line-soft); font-size: var(--evo-fs-12); color: var(--evo-ink-3); }
.evo-help-trigger { display: inline-flex; align-items: center; gap: 6px; border: 0; background: transparent; color: var(--evo-ink-2); font-size: var(--evo-fs-12-5); padding: 5px 10px; border-radius: 7px; }
@media (hover: hover) { .evo-help-trigger:hover { background: var(--evo-hover); color: var(--evo-ink); } }
/* switch */
.evo-switch { width: 36px; height: 20px; border-radius: 999px; background: var(--evo-switch-off-bg); border: .5px solid var(--evo-switch-off-line); position: relative; flex: none; padding: 0; }
.evo-switch::after { content: ""; position: absolute; width: 15px; height: 15px; border-radius: 50%; background: var(--evo-switch-thumb); top: 1.5px; left: 2px; box-shadow: var(--evo-shadow-thumb); }
.evo-switch[aria-checked="true"] { background: var(--evo-accent-solid); border-color: transparent; }
.evo-switch[aria-checked="true"]::after { left: 17px; }
.evo-switch:disabled { opacity: 1; }
/* compact / narrow */
.evo-workbench[data-layout="compact"] { flex-direction: column; }
.evo-workbench[data-layout="compact"] .evo-nav { width: 100%; flex: 0 0 auto; flex-direction: row; flex-wrap: wrap; align-items: center; overflow: visible; padding: 8px 12px; gap: 4px 8px; border-bottom: .5px solid var(--evo-line-soft); }
.evo-workbench[data-layout="compact"] .evo-nav-group { flex-direction: row; flex-wrap: wrap; gap: 4px; flex: 1 1 auto; min-width: 0; }
.evo-workbench[data-layout="compact"] .evo-nav-label { display: inline; white-space: normal; overflow-wrap: anywhere; line-height: 1.35; }
.evo-workbench[data-layout="compact"] .evo-nav-group-title { display: none; }
.evo-workbench[data-layout="compact"] .evo-nav-item { width: auto; flex: 0 1 auto; white-space: normal; overflow-wrap: anywhere; height: auto; min-height: var(--evo-control-h-md); padding: 4px 8px; }
.evo-workbench[data-layout="compact"] .evo-nav-spacer { display: none; }
.evo-workbench[data-layout="compact"] .evo-help-trigger { flex: 0 1 auto; white-space: normal; height: auto; min-height: var(--evo-control-h-md); padding-block: 4px; }
.evo-workbench[data-layout="compact"] .evo-main { width: 100%; flex: 1 1 auto; min-height: 0; height: auto; }
.evo-workbench[data-layout="compact"] .evo-page-head { padding: 6px 16px; }
.evo-workbench[data-layout="compact"] .evo-view-pad { padding: 6px 16px 20px; }
.evo-workbench[data-layout="compact"] .evo-head-actions { justify-content: flex-start; flex-basis: 100%; }
.evo-skills-split[data-narrow="true"] { flex-direction: column; }
.evo-skills-split[data-narrow="true"] .evo-skills-aside { flex: 1 1 auto; width: 100%; border-right: 0; }
.evo-skills-split[data-narrow="true"] .evo-skills-detail { width: 100%; flex: 1 1 auto; }
@container evo-main (max-width: 760px) {
  .evo-facts-grid { grid-template-columns: max-content minmax(0, 1fr); }
  .evo-stat.is-stacked .evo-stat-hint { overflow-wrap: anywhere; }
  .evo-facts-grid dt { white-space: normal; overflow-wrap: anywhere; }
  .evo-pair-preview { grid-template-columns: 1fr; }
  .evo-health-row { grid-template-columns: minmax(0, 1fr); align-items: start; }
  .evo-latest-row { grid-template-columns: minmax(0, 1fr); gap: 2px; }
  .evo-settings-field-control { align-items: flex-start; }
}
@container evo-main (max-width: 460px) {
  .evo-facts-grid { grid-template-columns: minmax(0, 1fr); }
  .evo-facts-grid dd { margin: 0 0 6px; }
  .evo-stat { flex-basis: 100%; }
  .evo-stat.is-wide { flex-basis: 100%; }
}
/* settings plugin content */
.evo-settings-page { display: flex; flex-direction: column; min-width: 0; height: 100%; color: var(--evo-ink); background: var(--evo-bg); }
.evo-settings-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 16px 22px 10px; }
.evo-settings-head h2 { margin: 0; font-size: var(--evo-fs-19); font-weight: 700; letter-spacing: -.01em; }
.evo-settings-head-actions { display: flex; gap: 8px; align-items: center; }
.evo-settings-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 0 22px 24px; display: flex; flex-direction: column; gap: 9px; scroll-padding-block: 16px; }
.evo-settings-lede { margin: 0 0 2px; font-size: var(--evo-fs-12-5); line-height: 1.65; color: var(--evo-ink-2); }
.evo-settings-version { margin: 0 0 5px; font-size: var(--evo-fs-12); color: var(--evo-ink-3); }
.evo-settings-group { margin: 8px 2px 0; font-size: var(--evo-fs-12); font-weight: 600; color: var(--evo-ink-3); letter-spacing: .02em; }
.evo-acc { border: .5px solid var(--evo-line); border-radius: 9px; background: var(--evo-surface); overflow: hidden; }
.evo-acc-head { width: 100%; border: 0; background: transparent; display: flex; align-items: flex-start; gap: 8px; padding: 11px 13px; text-align: left; }
.evo-acc-title { font-size: var(--evo-fs-13-5); line-height: 1.55; font-weight: 650; color: var(--evo-ink); flex: none; }
.evo-acc-sub { flex: 1; min-width: 0; font-size: var(--evo-fs-12-5); line-height: 1.55; color: var(--evo-ink-2); overflow-wrap: anywhere; }
.evo-acc-count { font-size: var(--evo-fs-12); line-height: 1.7; color: var(--evo-ink-3); white-space: nowrap; flex: none; }
.evo-acc-chevron { color: var(--evo-ink-3); font-size: var(--evo-fs-10); line-height: 1.9; flex: none; }
.evo-acc-body { border-top: .5px solid var(--evo-line-soft); padding: 0 13px 12px; }
.evo-acc:not(.is-open) .evo-acc-body { display: none; }
.evo-acc:not(.is-open) .evo-acc-chevron { transform: rotate(-90deg); }
.evo-field { padding: 10px 0; min-width: 0; }
.evo-field + .evo-field { border-top: .5px solid var(--evo-line-soft); }
.evo-field-label-row { display: flex; align-items: center; gap: 7px; margin-bottom: 3px; flex-wrap: wrap; }
.evo-field-label { font-size: var(--evo-fs-13-5); font-weight: 650; color: var(--evo-ink); }
.evo-field-state { font-size: var(--evo-fs-12); color: var(--evo-ink-2); }
.evo-field-help { margin: 0 0 8px; font-size: var(--evo-fs-12-5); line-height: 1.65; color: var(--evo-ink-2); }
.evo-field-control { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.evo-input { height: 34px; min-width: 0; max-width: 100%; width: 170px; border: .5px solid var(--evo-line); border-radius: 8px; background: var(--evo-surface); padding: 0 10px; font-size: var(--evo-fs-13); color: var(--evo-ink); }
.evo-input:disabled { background: var(--evo-input-disabled-bg); color: var(--evo-input-disabled-ink); border-color: var(--evo-input-disabled-line); }
.evo-select { height: 34px; max-width: 100%; min-width: 108px; border: .5px solid var(--evo-line); border-radius: 8px; background: var(--evo-surface); padding: 0 8px; font-size: var(--evo-fs-13); color: var(--evo-ink); }
.evo-select:disabled { background: var(--evo-input-disabled-bg); color: var(--evo-input-disabled-ink); border-color: var(--evo-input-disabled-line); }
.evo-unit { font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); }
.evo-acc-foot { display: flex; justify-content: flex-end; gap: 8px; padding-top: 4px; flex-wrap: wrap; }
.evo-saved-note { border: .5px solid var(--evo-accent-line); background: var(--evo-saved-bg); color: var(--evo-quiet-ink); border-radius: 9px; padding: 9px 12px; font-size: var(--evo-fs-13); font-weight: 500; margin: 9px 0 0; }
.evo-notice-inline { margin: 0; padding: 8px 10px; border: .5px solid var(--evo-warn-line); background: var(--evo-notice-inline-bg); border-radius: 8px; font-size: var(--evo-fs-13); line-height: 1.6; color: var(--evo-banner-warn-ink); }
.evo-compat-note { margin: 10px 0 0; padding-top: 8px; border-top: .5px solid var(--evo-line-soft); font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; }
.evo-settings-page .evo-diag-live { box-shadow: none; }
.evo-install-scope { padding: 10px 0; color: var(--evo-ink); }
.evo-install-scope-title { font-size: var(--evo-fs-13-5); font-weight: 650; margin: 0 0 4px; }
.evo-install-scope-text { font-size: var(--evo-fs-12-5); line-height: 1.65; color: var(--evo-ink-2); margin: 0; }
/* misc lists/rows used by pages */
.evo-finding-list { display: flex; flex-direction: column; }
.evo-finding { display: flex; align-items: flex-start; gap: 10px; padding: 10px 0; border-top: .5px solid var(--evo-line-soft); }
.evo-finding:first-child { border-top: 0; padding-top: 2px; }
.evo-finding-main { flex: 1; min-width: 0; }
.evo-finding-title { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; font-size: var(--evo-fs-14); font-weight: 650; color: var(--evo-ink); margin: 0 0 3px; }
.evo-finding-desc { margin: 0; font-size: var(--evo-fs-13); line-height: 1.65; color: var(--evo-ink-2); }
.evo-finding-actions { display: flex; align-items: center; gap: 6px; flex: none; padding-top: 1px; flex-wrap: wrap; }
.evo-reading { max-width: 880px; display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.evo-meter-row { display: flex; align-items: center; gap: 10px; margin-top: -4px; padding: 0 2px; }
.evo-meter { flex: 1; height: 5px; border-radius: 999px; background: var(--evo-meter-track); overflow: hidden; }
.evo-meter > i { display: block; height: 100%; border-radius: 999px; background: var(--evo-meter-fill); }
.evo-meter-value { font-size: var(--evo-fs-12); color: var(--evo-ink-3); width: 44px; text-align: right; font-variant-numeric: tabular-nums; }
.evo-entry-list { display: flex; flex-direction: column; border-top: .5px solid var(--evo-line-soft); }
.evo-entry { padding: 10px 0 11px; border-bottom: .5px solid var(--evo-line-soft); }
.evo-entry:last-child { border-bottom: 0; }
.evo-entry-meta { display: flex; align-items: center; gap: 8px; margin-bottom: 3px; font-size: var(--evo-fs-12); color: var(--evo-ink-3); font-variant-numeric: tabular-nums; }
.evo-entry-text { margin: 0; font-size: var(--evo-fs-14); line-height: 1.75; color: var(--evo-ink-2); white-space: pre-wrap; overflow-wrap: anywhere; }
.evo-curator-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 7px 0; border-bottom: .5px solid var(--evo-line-soft); }
.evo-curator-row:last-child { border-bottom: 0; padding-bottom: 0; }
.evo-curator-row .evo-name { border: 0; background: transparent; padding: 0; font: inherit; font-size: var(--evo-fs-13-5); font-weight: 600; color: var(--evo-ink); cursor: pointer; }
@media (hover: hover) { .evo-curator-row .evo-name:hover { color: var(--evo-accent); text-decoration: underline; text-underline-offset: 3px; } }
.evo-curator-row .evo-meta { font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); }
.evo-curator-row .evo-grow { flex: 1; min-width: 8px; }
.evo-diag-live { border: .5px solid var(--evo-line); border-radius: 10px; background: var(--evo-surface); padding: 10px 12px; display: flex; flex-direction: column; gap: 7px; }
.evo-diag-live-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.evo-diag-live-head strong { font-size: var(--evo-fs-13-5); color: var(--evo-ink); font-weight: 650; }
.evo-diag-counts { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); }
.evo-diag-counts b { color: var(--evo-ink); font-weight: 650; }
.evo-mstat { display: flex; flex-direction: column; gap: 1px; padding: 6px 11px 5px; border: .5px solid var(--evo-line); border-radius: 8px; min-width: 78px; }
.evo-mstat b { font-size: var(--evo-fs-15); line-height: 19px; font-weight: 700; color: var(--evo-ink); font-variant-numeric: tabular-nums; }
.evo-mstat span { font-size: var(--evo-fs-12); color: var(--evo-ink-3); }
.evo-pair-preview { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 2px; }
.evo-pair-side { border: .5px solid var(--evo-line-soft); border-radius: 8px; background: var(--evo-code-bg); padding: 8px 10px; min-width: 0; }
.evo-pair-side h4 { margin: 0 0 4px; font-size: var(--evo-fs-12-5); font-weight: 650; color: var(--evo-ink); }
.evo-pair-side p { margin: 0; font-size: var(--evo-fs-12-5); line-height: 1.65; color: var(--evo-ink-2); }
.evo-footnote { margin: 2px 0 0; font-size: var(--evo-fs-12-5); color: var(--evo-ink-3); line-height: 1.6; }
.evo-diff { margin: 2px 0 0; border: .5px solid var(--evo-line-soft); border-radius: 8px; background: var(--evo-code-bg); padding: 8px 10px; font-family: var(--evo-mono); font-size: var(--evo-fs-12); line-height: 1.65; color: var(--evo-ink-2); white-space: pre-wrap; overflow-wrap: anywhere; }
.evo-diff .evo-del { color: var(--evo-danger); }
.evo-diff .evo-add { color: var(--evo-accent); }
.evo-diff .evo-ctx { color: var(--evo-ink-3); }
.evo-attention { display: flex; align-items: center; gap: 6px 14px; flex-wrap: wrap; border: .5px solid var(--evo-warn-line); background: var(--evo-notice-warn-bg); border-radius: 9px; padding: 9px 12px; }
.evo-attention-title { display: inline-flex; align-items: center; gap: 6px; font-size: var(--evo-fs-13); font-weight: 650; color: var(--evo-attention-ink); }
.evo-attention-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--evo-attention-dot); flex: none; }
.evo-attention-link { border: 0; background: transparent; padding: 0; font-size: var(--evo-fs-13); color: var(--evo-attention-link); text-decoration: underline; text-decoration-color: var(--evo-attention-underline); text-underline-offset: 3px; }
.evo-attention-link b { font-weight: 700; font-variant-numeric: tabular-nums; }
.evo-quiet-line { display: flex; align-items: center; gap: 8px; font-size: var(--evo-fs-13-5); font-weight: 500; color: var(--evo-quiet-ink); background: var(--evo-quiet-bg); border: .5px solid var(--evo-accent-line); border-radius: 9px; padding: 9px 12px; }
.evo-quiet-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--evo-accent); opacity: .9; flex: none; }
.evo-activity-line { display: flex; gap: 20px; align-items: center; margin-top: -3px; flex-wrap: wrap; }
.evo-activity-line span b { font-weight: 600; color: var(--evo-ink-2); font-variant-numeric: tabular-nums; }
.evo-chat-fallback { margin-top: 12px; border: .5px solid var(--evo-line); border-radius: 9px; background: var(--evo-code-bg); padding: 10px 12px; text-align: left; display: flex; flex-direction: column; gap: 7px; }
.evo-chat-fallback p { margin: 0; font-size: var(--evo-fs-12-5); line-height: 1.65; color: var(--evo-ink-2); }
.evo-chat-fallback pre { margin: 0; font-family: var(--evo-mono); font-size: var(--evo-fs-12); line-height: 1.65; color: var(--evo-ink); white-space: pre-wrap; overflow-wrap: anywhere; user-select: text; }
/* Large callout panel (curator result); the small target-style strip stays .evo-soft-card in pages.css. */
.evo-callout-card { border: .5px solid var(--evo-line); border-radius: 12px; background: var(--evo-surface); padding: 18px 20px; display: flex; gap: 14px; align-items: flex-start; }
.evo-callout-card h2 { margin: 0 0 6px; font-size: var(--evo-fs-18); line-height: 1.45; font-weight: 700; color: var(--evo-ink); }
.evo-callout-card p { margin: 0; font-size: var(--evo-fs-13-5); line-height: 1.72; color: var(--evo-ink-2); max-width: 60em; }
.evo-callout-copy { flex: 1; min-width: 0; }
.evo-tech { margin-top: 5px; font-size: var(--evo-fs-12); color: var(--evo-ink-3); }
.evo-tech summary { cursor: pointer; width: fit-content; color: var(--evo-ink-2); font-size: var(--evo-fs-12); }
.evo-tech-body { margin-top: 5px; padding: 7px 9px; border: .5px solid var(--evo-line-soft); border-radius: 7px; background: var(--evo-tech-body-bg); font-family: var(--evo-mono); font-size: var(--evo-fs-12); line-height: 1.6; color: var(--evo-ink-2); white-space: pre-wrap; overflow-wrap: anywhere; }
.evo-raw-inline { display: inline; }
.evo-raw-inline summary { display: inline; cursor: pointer; list-style: none; margin-left: 4px; color: var(--evo-accent); font-size: var(--evo-fs-12); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; white-space: nowrap; }
.evo-raw-inline summary::-webkit-details-marker { display: none; }
.evo-raw-body { display: block; margin: 6px 0 2px; padding: 8px 10px; border: .5px solid var(--evo-line-soft); border-radius: 8px; background: var(--evo-code-bg); font-family: var(--evo-mono); font-size: var(--evo-fs-12); line-height: 1.6; color: var(--evo-ink-2); white-space: pre-wrap; overflow-wrap: anywhere; }
.evo-status-line { display: flex; align-items: center; gap: 8px; margin-top: -3px; font-size: var(--evo-fs-12-5); color: var(--evo-ink-2); flex-wrap: wrap; }
.evo-status-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--evo-status-dot-ok); flex: none; }
.evo-status-dot.warn { background: var(--evo-attention-dot); }
.evo-status-dot.muted { background: var(--evo-status-dot-muted); }
.evo-meter-label { font-size: var(--evo-fs-12); color: var(--evo-ink-3); white-space: nowrap; }
.evo-btn .evo-spinner { width: 13px; height: 13px; border: 1.5px solid currentColor; border-right-color: transparent; border-radius: 50%; display: inline-block; }
.evo-loading { display: inline-flex; align-items: center; gap: 7px; font-size: var(--evo-fs-13); color: var(--evo-ink-2); }
.evo-reading-bar { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin: 0 0 8px; flex-wrap: wrap; }
.evo-reading-toggle { display: inline-flex; align-items: center; gap: 0; padding: 2px; border: .5px solid var(--evo-line); border-radius: 8px; background: var(--evo-surface); }
.evo-reading-option { border: 0; background: transparent; color: var(--evo-ink-2); font-size: var(--evo-fs-12); line-height: 1.4; padding: 3px 9px; border-radius: 6px; cursor: pointer; font-family: inherit; }
.evo-reading-option.is-active { background: var(--evo-active); color: var(--evo-ink); font-weight: 600; }
.evo-reading-option:focus-visible { outline: 2px solid var(--evo-accent); outline-offset: 2px; }
.evo-md { min-width: 0; max-width: min(100%, 72ch); overflow-wrap: anywhere; }
.evo-skill-detail .evo-md h1 { font-size: var(--evo-fs-18); line-height: 1.4; font-weight: 650; margin: 12px 0 8px; }
.evo-skill-detail .evo-md h2 { font-size: calc(16px + var(--evo-font-delta)); line-height: 1.4; font-weight: 650; margin: 12px 0 6px; }
.evo-skill-detail .evo-md h3 { font-size: var(--evo-fs-14-5); line-height: 1.45; font-weight: 650; margin: 10px 0 4px; }
.evo-skill-detail .evo-md :is(h4, h5, h6) { font-size: var(--evo-fs-14); line-height: 1.45; font-weight: 650; margin: 10px 0 4px; }
.evo-skill-detail .evo-md :is(p, ul, ol, blockquote) { margin: 8px 0; }
.evo-compare-scroll { max-height: min(70vh, 720px); overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; padding-right: 4px; border-top: .5px solid var(--evo-line-soft); border-bottom: .5px solid var(--evo-line-soft); }
.evo-compare-scroll:focus-visible { outline: 2px solid var(--evo-accent); outline-offset: 2px; }
.evo-compare-side { padding: 10px 0; }
.evo-compare-side + .evo-compare-side { border-top: .5px solid var(--evo-line-soft); }
.evo-compare-title { margin: 0 0 6px; font-size: var(--evo-fs-13); font-weight: 650; color: var(--evo-ink); }
.evo-reading-warn { margin: 0 0 6px; }
.evo-change-summary { margin: 0 0 6px; }
.evo-change-summary-line { margin: 0 0 3px; font-size: var(--evo-fs-13); line-height: 1.55; color: var(--evo-ink-2); overflow-wrap: anywhere; }
.evo-change-summary-line:first-child { color: var(--evo-ink); font-weight: 600; }
.evo-changes-scroll { max-height: min(70vh, 720px); overflow-y: auto; overscroll-behavior: contain; scrollbar-gutter: stable; padding-right: 4px; border-top: .5px solid var(--evo-line-soft); border-bottom: .5px solid var(--evo-line-soft); }
.evo-changes-scroll:focus-visible { outline: 2px solid var(--evo-accent); outline-offset: 2px; }
.evo-change-card { padding: 10px 0; border-top: .5px solid var(--evo-line-soft); min-width: 0; }
.evo-change-card:first-child { border-top: 0; }
.evo-change-head { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; margin-bottom: 6px; }
.evo-change-tag { display: inline-block; padding: 1px 7px; border-radius: 999px; border: .5px solid var(--evo-accent-line); background: var(--evo-accent-weak); color: var(--evo-ink); font-size: var(--evo-fs-12); font-weight: 650; line-height: 1.6; }
.evo-change-tag.is-removed { border-color: var(--evo-danger-line); background: var(--evo-danger-weak); color: var(--evo-danger); }
.evo-change-tag.is-modified { border-color: var(--evo-line); background: var(--evo-notice-warn-bg); color: var(--evo-notice-warn-ink); }
.evo-change-where { font-size: var(--evo-fs-12); color: var(--evo-ink-3); overflow-wrap: anywhere; }
.evo-change-hint { margin: 4px 0 6px; font-size: var(--evo-fs-12-5); line-height: 1.6; color: var(--evo-ink-2); overflow-wrap: anywhere; }
.evo-change-focus { margin: 0 0 8px; padding: 7px 9px; border: .5px solid var(--evo-line-soft); border-radius: 8px; background: var(--evo-code-bg); }
.evo-change-focus-label { display: block; margin-bottom: 4px; font-size: var(--evo-fs-12); font-weight: 650; color: var(--evo-ink-2); }
.evo-change-focus-body { min-width: 0; }
.evo-change-focus-line { margin: 0 0 3px; font-size: var(--evo-fs-12-5); line-height: 1.6; color: var(--evo-ink); overflow-wrap: anywhere; }
.evo-change-focus-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.evo-change-side { display: inline-block; margin-right: 6px; font-size: var(--evo-fs-12); font-weight: 650; color: var(--evo-ink-2); white-space: nowrap; }
.evo-change-side.is-after { color: var(--evo-ink); }
.evo-change-old, .evo-change-new { min-width: 0; padding: 4px 0 6px 10px; margin: 4px 0; }
.evo-change-old { border-left: 2px solid var(--evo-danger-line); }
.evo-change-new { border-left: 2px solid var(--evo-accent-line); }
.evo-change-before { margin: 6px 0 2px; }
.evo-change-before > summary { cursor: pointer; width: fit-content; margin-bottom: 4px; font-size: var(--evo-fs-12); color: var(--evo-ink-2); }
.evo-change-meta { padding: 8px 0; }
.evo-change-meta-label { font-size: var(--evo-fs-13); font-weight: 650; color: var(--evo-ink); }
.evo-change-meta-row { margin: 5px 0 0; font-size: var(--evo-fs-13); line-height: 1.65; color: var(--evo-ink); overflow-wrap: anywhere; }
.evo-change-meta-value { white-space: pre-wrap; overflow-wrap: anywhere; }
.evo-change-plain { margin: 4px 0; }
`;
