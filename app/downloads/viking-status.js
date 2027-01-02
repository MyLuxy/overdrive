// What the VikingFile account's two places, its page in Settings and its window in Downloads, say of it:
// one line for its state, and under it what that means for the player. Keys of the i18n catalogues.

  /**
   * `viking` is useVikingAccount's value with `busy` and `failed` of useVikingSignIn. `tone` is "ok", "warn"
   * or "", for the line; `alert` says that the notes are about something that went wrong.
   */
  function vikingSummary(viking) {
    const { linked, here, expired, state, hash, busy, failed } = viking;
    const signedIn = linked && !expired && state === "in";
    const line = !linked ? "add.vikingOut" : busy ? "add.vikingChecking" : expired ? "add.vikingExpired" : signedIn ? "add.vikingIn" : "add.vikingLinked";
    const notes = failed ? [failed]
      : !linked ? ["add.vikingNoteOut"]
        : here ? ["add.vikingHere"]
          : expired ? ["add.vikingNoteExpired", ...hash ? ["add.vikingNoteHash"] : []]
            : state === "unknown" ? ["add.vikingUnknown"]
              : signedIn ? ["add.vikingNoteIn"] : [];
    return { line, notes, tone: busy && linked ? "" : expired ? "warn" : signedIn ? "ok" : "", alert: Boolean(failed) };
  }

export { vikingSummary };
