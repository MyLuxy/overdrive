// The Archive.org and VikingFile accounts' sign-ins, shared by the two places that offer them: the
// Downloads page's link card and the linked services in Settings.

import { useEffect, useRef, useState } from 'react';
import { builtInState } from '../state/browser-mode.js';

  /** Archive.org: the attempt under way and why the last one failed. */
  function useArchiveSignIn(account) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const { user, passwordSet } = account;
    (0, useEffect)(() => setError(""), [user, passwordSet]);
    const signIn = async () => {
      setBusy(true);
      setError("");
      try {
        await account.signIn();
      } catch (failure) {
        setError(failure.message);
      } finally {
        setBusy(false);
      }
    };
    const signOut = async () => {
      setError("");
      try {
        await account.signOut();
      } catch (failure) {
        setError(failure.message);
      }
    };
    return { busy, error, signIn, signOut };
  }

  /**
   * VikingFile (issue #224): its own page in the browser inside Overdrive, shown by VikingSignIn.jsx while
   * `open`, and the session it leaves. The PS5's browser cannot pass that page's check. `failed` is the key
   * of what went wrong, or "".
   */
  function useVikingSignIn(viking) {
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState("");
    const [open, setOpen] = useState(false);
    const live = useRef(true);
    (0, useEffect)(() => {
      live.current = true;
      return () => {
        live.current = false;
      };
    }, []);
    const check = async () => {
      setBusy(true);
      setFailed("");
      await viking.check();
      if (live.current) setBusy(false);
    };
    const signIn = () => {
      const { state, detail } = builtInState();
      if (state !== "ready") console.log(`[viking] sign-in page not opened: the built-in browser is ${state}${detail ? ` (${detail})` : ""}`);
      setFailed(state === "ready" ? "" : "add.vikingBrowser");
      setOpen(state === "ready");
    };
    const close = (reason = "") => {
      setOpen(false);
      setFailed(reason);
    };
    return { busy, failed, open, check, signIn, close };
  }

export { useArchiveSignIn, useVikingSignIn };
