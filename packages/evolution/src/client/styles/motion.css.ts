/** Must be concatenated LAST. Transitions/animations only inside no-preference; reduce fallback at end (PLAN §6.3). */
export const motionCss = String.raw`
@media (prefers-reduced-motion: no-preference) {
  .evo-btn, .evo-nav-item, .evo-help-trigger, .evo-stat-link, .evo-skill-row, .evo-head-tab, .evo-queue-tab, .evo-skills-filter, .evo-filter-pill, .evo-acc-head { transition: background-color .12s ease, border-color .12s ease, color .12s ease; }
  .evo-switch::after { transition: left .12s ease; }
  .evo-spinner { animation: evo-spin .8s linear infinite; }
  @keyframes evo-spin { to { transform: rotate(360deg); } }
}
@media (prefers-reduced-motion: reduce) {
  .evo-workbench, .evo-workbench *, .evo-workbench *::before, .evo-workbench *::after,
  .evo-settings-page, .evo-settings-page *, .evo-settings-page *::before, .evo-settings-page *::after,
  .evo-install-scope *, .evo-popover, .evo-popover *, .evo-popover *::before, .evo-popover *::after {
    animation: none; transition: none; scroll-behavior: auto;
  }
}
`;
