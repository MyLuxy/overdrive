// The Archive.org and VikingFile accounts' sign-ins, shared by the two places that offer them: the
// Downloads page's link card and the linked services in Settings.

import { useEffect, useRef, useState } from 'react';
import { VIKING_LOGIN } from '../state/viking-account.js';
import { Linking, Users } from '@ps5-react/core';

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

  /** VikingFile (issue #224): its own page, in the console's browser, and the session it leaves. */
  function useVikingSignIn(viking) {
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const live = useRef(true);
    (0, useEffect)(() => {
      live.current = true;
      return () => {
        live.current = false;
      };
    }, []);
    const check = async () => {
      setBusy(true);
      setFailed(false);
      await viking.check();
      if (live.current) setBusy(false);
    };
    const signIn = () => {
      try {
        const user = Users.getForeground()?.id;
        if (!user) throw new Error("no console user");
        viking.link(user);
        if (!Linking.openURL(VIKING_LOGIN)) throw new Error("the browser did not open");
        setFailed(false);
      } catch (error2) {
        console.log("[viking] sign-in page not opened:", error2.message);
        setFailed(true);
      }
    };
    return { busy, failed, check, signIn };
  }

export { useArchiveSignIn, useVikingSignIn };
