#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
bump.py - bump the CSS cache-busting query string across every HTML file.

WHY THIS EXISTS
    Every stylesheet on this site is referenced as `<file>.css?v=N`. Vercel
    serves CSS with a long cache lifetime, so after ANY edit to a .css file you
    must bump N or the client keeps seeing the old styles. There is no build
    step to do it for you.

    Only CSS carries `?v=`. The JS files deliberately do not.

WHY IT IS NOT A sed ONE-LINER
    Every HTML file in this repo is CRLF in the working tree while everything
    under src/js/ is LF, and `core.autocrlf` is true. `sed -i` from the Bash
    tool silently rewrites CRLF files as LF, and git hides the damage: status
    stays clean and `git diff --stat` is unchanged, because autocrlf normalises
    both sides before comparing. This script opens every file with
    newline='' in BOTH directions, so whatever line endings a file had, it
    keeps. See the [[crlf-line-endings]] memory note.

USAGE
    python .claude/scripts/bump.py                # current N -> N+1
    python .claude/scripts/bump.py --to 80        # set an explicit version
    python .claude/scripts/bump.py --dry-run      # report only, change nothing

SAFETY
    It counts every occurrence first, writes nothing unless the replacement
    count for a file exactly matches what was found there, and prints a
    per-file EOL check afterwards so a mangled file cannot pass silently.
"""

import argparse
import io
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SKIP_DIRS = {'.git', 'node_modules', '.vercel', 'shots'}
PATTERN = re.compile(r'(\.css\?v=)(\d+)')


def html_files(root):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for name in filenames:
            if name.lower().endswith('.html'):
                yield os.path.join(dirpath, name)


def eol_kind(text):
    """Classify a file's line endings from the string we just read with
    newline='' (so \\r\\n survives intact)."""
    crlf = text.count('\r\n')
    lf = text.count('\n') - crlf
    if crlf and not lf:
        return 'CRLF'
    if lf and not crlf:
        return 'LF'
    if not crlf and not lf:
        return 'none'
    return 'MIXED(%d CRLF / %d LF)' % (crlf, lf)


def main():
    ap = argparse.ArgumentParser(description='Bump the CSS ?v= cache-buster.')
    ap.add_argument('--to', type=int, default=None,
                    help='explicit new version (default: current max + 1)')
    ap.add_argument('--dry-run', action='store_true',
                    help='report what would change, write nothing')
    args = ap.parse_args()

    files = sorted(html_files(ROOT))
    found = {}          # path -> (text, eol, [versions])
    versions = set()

    for path in files:
        with io.open(path, 'r', encoding='utf-8', newline='') as fh:
            text = fh.read()
        hits = PATTERN.findall(text)
        if not hits:
            continue
        found[path] = (text, eol_kind(text), [int(v) for _, v in hits])
        versions.update(int(v) for _, v in hits)

    if not found:
        print('bump.py: no `.css?v=N` references found under', ROOT)
        return 1

    total = sum(len(v[2]) for v in found.values())
    current = max(versions)
    new = args.to if args.to is not None else current + 1

    print('scanned   : %d HTML files under %s' % (len(files), ROOT))
    print('references: %d `.css?v=` across %d files' % (total, len(found)))
    print('versions  : %s' % sorted(versions))
    print('bumping   : %d -> %d%s' % (current, new, '  (DRY RUN)' if args.dry_run else ''))

    if len(versions) > 1:
        print('WARNING: more than one version is in use - they will all be '
              'unified to %d.' % new, file=sys.stderr)

    if new <= current and args.to is None:
        print('refusing to bump downwards', file=sys.stderr)
        return 1

    if args.dry_run:
        for path in sorted(found):
            text, eol, hits = found[path]
            print('  %-60s %3d refs  %s' % (os.path.relpath(path, ROOT), len(hits), eol))
        return 0

    written = 0
    changed_refs = 0
    for path, (text, eol, hits) in sorted(found.items()):
        new_text, n = PATTERN.subn(lambda m: m.group(1) + str(new), text)
        if n != len(hits):
            print('ABORT: %s expected %d replacements, got %d - nothing more written'
                  % (path, len(hits), n), file=sys.stderr)
            return 1
        if new_text == text:
            continue
        with io.open(path, 'w', encoding='utf-8', newline='') as fh:
            fh.write(new_text)
        written += 1
        changed_refs += n

    # Re-read and prove the line endings survived and the version really landed.
    bad = []
    for path, (_, eol_before, _) in sorted(found.items()):
        with io.open(path, 'r', encoding='utf-8', newline='') as fh:
            after = fh.read()
        eol_after = eol_kind(after)
        stale = [int(v) for _, v in PATTERN.findall(after) if int(v) != new]
        if eol_after != eol_before or stale:
            bad.append((path, eol_before, eol_after, stale))

    print('wrote     : %d files, %d references now at v=%d' % (written, changed_refs, new))
    if bad:
        print('VERIFY FAILED:', file=sys.stderr)
        for path, b, a, stale in bad:
            print('  %s  eol %s -> %s  stale=%s' % (path, b, a, stale), file=sys.stderr)
        return 1
    print('verified  : every file kept its line endings and carries v=%d' % new)
    return 0


if __name__ == '__main__':
    sys.exit(main())
