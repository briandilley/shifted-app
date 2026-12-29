/**
 * Which files a connected agent can attach to a draft without a question. This module
 * needs no Electron, so that unit tests can use it.
 *
 * Every path here is a real path (`realpath`), so that a symbolic link cannot lead out of
 * an allowed folder.
 */
import { dirname, isAbsolute, parse, relative, sep } from 'node:path'
import type { AttachRule } from '../../shared/api'

/** Gmail sends at most 25 MB of attachments. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

/** True when a file or folder on the path has a name that starts with a dot. */
export function isHiddenPath(path: string): boolean {
  return path.split(sep).some((part) => part.startsWith('.') && part !== '.' && part !== '..')
}

/** True when `path` is inside `folder`, at any depth. */
export function isInside(path: string, folder: string): boolean {
  const between = relative(folder, path)
  return (
    between !== '' && between !== '..' && !between.startsWith(`..${sep}`) && !isAbsolute(between)
  )
}

/** True when a rule allows the file. A hidden file always needs a question. */
export function isAllowedFile(path: string, rules: readonly AttachRule[]): boolean {
  if (isHiddenPath(path)) return false
  return rules.some((rule) =>
    rule.kind === 'file' ? rule.path === path : isInside(path, rule.path)
  )
}

/**
 * The rules that "Always allow" can make for these files. There is none for a hidden file,
 * and no folder rule for the home folder, a folder above it, or a whole disk.
 */
export function rulesToOffer(
  paths: readonly string[],
  home: string
): { files: AttachRule[]; folders: AttachRule[] } {
  if (paths.some(isHiddenPath)) return { files: [], folders: [] }
  const folders = [...new Set(paths.map((path) => dirname(path)))]
  const tooWide = folders.some(
    (folder) => folder === parse(folder).root || folder === home || isInside(home, folder)
  )
  return {
    files: paths.map((path) => ({ kind: 'file', path })),
    folders: tooWide ? [] : folders.map((path) => ({ kind: 'folder', path }))
  }
}
