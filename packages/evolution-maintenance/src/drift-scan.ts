/**
 * Skill-library snapshot assembly for drift scanning.
 *
 * `computeDriftSignals` (evolution-core) is a pure function over a plain
 * snapshot; this module converts a SkillLibrary-like reader into that snapshot.
 * Quality score and usage-window status are caller-provided —
 * when absent they stay `undefined`, which the signal layer reports as
 * `unknown` (never a fabricated verdict).
 */

import { resolveCitations, type DriftSkillSnapshot, type SkillLiveness } from '@deepseek-ai/dsh-evolution-core'

/** The SkillLibrary reader surface needed for snapshot assembly (platform type, no shadow). */
export type SkillLibraryReader = {
  list(): Promise<ReadonlyArray<{ name: string }>>
  read(name: string): Promise<string | null | undefined>
}

/** Support-file contents for one skill, plus whether every listed file could be
 * read: the drift pointer signal associates a body-level pointer with the links
 * a support file carries, and a PARTIAL scan must not read as clean. */
export interface SupportContentScan {
  /** Present file bytes, skill-root-relative path -> content. */
  files: ReadonlyMap<string, string>
  /** False when at least one file-shaped support file could not be read. */
  complete: boolean
}

export interface SnapshotOptions {
  /** E-9 (v18): called when one skill's body cannot be read; the scan skips
   * that skill instead of aborting the whole run. */
  onReadError?: ((name: string, error: unknown) => void) | undefined
  /** Support-file relative paths per skill name, when the caller has them. */
  supportFiles?: ReadonlyMap<string, readonly string[]> | undefined
  /** Support-file bytes per skill name (see {@link SupportContentScan}). */
  supportContents?: ReadonlyMap<string, SupportContentScan> | undefined
  /** Parsed frontmatter description per skill name, when available. */
  descriptions?: ReadonlyMap<string, string> | undefined
  /** Quality score per skill name, when the caller computed it. */
  quality?: ReadonlyMap<string, number> | undefined
  /** Protection marker per skill name (0.3.11). */
  protected?: ReadonlyMap<string, string> | undefined
  /** Skills whose frontmatter the strict-YAML catalog cannot load (0.3.11). */
  catalogInvalid?: ReadonlyMap<string, boolean> | undefined
  /** Usage observation window status (library-wide, applied to every snapshot
   * — the same value the facts block injects). The probe reads it straight off
   * the snapshot (E-36): without it the probe always answered 'unknown' while
   * the facts block reported the enrichment value. */
  usageObserved?: boolean | undefined
  /** Per-support-file read counts per skill (design §5.5). */
  demand?: ReadonlyMap<string, Readonly<Record<string, number>>> | undefined
  /** Idle age per skill (design §5.6). */
  liveness?: ReadonlyMap<string, SkillLiveness> | undefined
  /** Support-file char counts for files that can exceed the cap (design §16.6). */
  supportChars?: ReadonlyMap<string, Readonly<Record<string, number>>> | undefined
}

/**
 * Assemble drift snapshots from a library reader and optional enrichment.
 * Missing enrichment stays `undefined` → signal layer reports `unknown`.
 * @param library - the reader; only `list`/`read` are required.
 * @param options - measured enrichment.
 * @returns one snapshot per readable skill, with citation scans when the
 *   support listing (and, for support files, their contents) were measured.
 */
export async function snapshotFromLibrary(
  library: SkillLibraryReader,
  options: SnapshotOptions = {},
): Promise<DriftSkillSnapshot[]> {
  const entries = await library.list()
  const snapshots: DriftSkillSnapshot[] = []
  for (const entry of entries) {
    // E-9 (v18): a single EACCES/EIO read used to reject the whole scan.
    let body: string | null | undefined
    try {
      body = await library.read(entry.name)
    } catch (error) {
      options.onReadError?.(entry.name, error)
      continue
    }
    if (body === undefined || body === null) {
      // V27 M-02: a `list()` entry whose body reads as null is NOT an empty
      // library — it is a directory the reader could not turn into a skill (no
      // SKILL.md, or a name the skill-name rule refuses while the directory is
      // still listed). The old silent skip let a wholly unreadable tree present
      // itself to `runMaintain` as "no skills", which the scan then reported as
      // a clean verdict. The trace is what makes that state visible.
      options.onReadError?.(entry.name, new Error('no readable SKILL.md (missing file, or the directory name is not a valid skill name)'))
      continue
    }
    const supportFiles = options.supportFiles?.get(entry.name)
    const contentScan = options.supportContents?.get(entry.name)
    // A citation scan needs the file list to decide existence: without it the
    // field stays absent and the signal answers `unknown` rather than a
    // fabricated pass (design §5.2). Support-file scans use EACH FILE's own
    // directory as the base (a moved section's links are relative to it).
    const supportCitations = contentScan === undefined || supportFiles === undefined
      ? undefined
      : new Map([...contentScan.files].map(([path, content]) => [path, resolveCitations({ content, file: path, files: supportFiles })]))
    snapshots.push({
      name: entry.name,
      body,
      description: options.descriptions?.get(entry.name),
      supportFiles,
      ...(supportFiles === undefined ? {} : { citations: resolveCitations({ content: body, file: 'SKILL.md', files: supportFiles }) }),
      ...(supportCitations === undefined ? {} : { supportCitations, supportCitationsComplete: contentScan?.complete ?? false }),
      quality: options.quality?.get(entry.name),
      ...(options.protected?.get(entry.name) !== undefined ? { protected: options.protected.get(entry.name) } : {}),
      ...(options.catalogInvalid?.get(entry.name) === true ? { catalogInvalid: true } : {}),
      ...(options.usageObserved !== undefined ? { usageObserved: options.usageObserved } : {}),
      ...(options.demand?.get(entry.name) === undefined ? {} : { demand: options.demand.get(entry.name) }),
      ...(options.liveness?.get(entry.name) === undefined ? {} : { liveness: options.liveness.get(entry.name) }),
      ...(options.supportChars?.get(entry.name) === undefined ? {} : { supportChars: options.supportChars.get(entry.name) }),
    })
  }
  return snapshots
}
