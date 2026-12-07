# Next release: notes to include

User requirement: the release description must explicitly list resolved GitHub
issues with their numbers, links and a short description. Review all changes
included since the previous release before publishing; the entries below are
the currently recorded changes, not an exhaustive release description.

## Included in the tested 1.1.5 artifact

- [#139](https://github.com/MyLuxy/overdrive/issues/139): cancelling extraction
  removes the downloaded archive, completion receipt and incomplete extracted
  output, then clears the queue entry. Pause preserves files; failed cleanup can
  be retried. Automated regression tests pass.
- [#99](https://github.com/MyLuxy/overdrive/issues/99): add a Files action to move
  PS4 PKGs to the root of a selected USB drive for PS4Mount, with progress,
  cancellation and storage checks. Automated tests pass.

The user reports overall positive console results for build
`48b0a432518f+af542275d497` and has requested release preparation. Manual test
reminders are closed. The proposed release description is in
[release-notes-v1.1.5.md](release-notes-v1.1.5.md). The user approved publication
after removing the USB-root feature from the introduction and shortening its
opening sentence. The detailed feature descriptions remain in the release notes.

Do not list #134 or #141 as fixed: neither has been changed. Keep other deferred
issues out of the resolved list unless subsequent work actually fixes them.
