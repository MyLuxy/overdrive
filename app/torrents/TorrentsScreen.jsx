// ../pub-game-store/native/torrents/TorrentsScreen.jsx
// The Torrents tab searches indexes and queues magnets in the console's embedded engine.

import '../assets/Inter-Regular.ttf';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import { useEffect, useRef, useState } from 'react';
import { URLDialog } from '../downloads/URLDialog.jsx';
import { useT } from '../i18n/index.js';
import { cancellation } from '../state/download-sources.js';
import { formatBytes } from '../state/size.js';
import { createApibaySource, createTorrentSearch, speedClass } from '../state/torrent-search.js';
import { Button2 } from '../ui/Button.jsx';
import { FocusRing } from '../ui/FocusRing.jsx';
import { Icon } from '../ui/Icon.jsx';
import { Spinner } from '../ui/Spinner.jsx';
import { colors } from '../ui/colors.js';
import { FocusScope, Http, ScrollView, Text, Torrents, View } from '@ps5-react/core';

  var META = { fontFamily: "Inter-Regular", fontSize: 20, color: "#8a8a94", numberOfLines: 1, ellipsizeMode: "tail" };
  var SPEED_TINT = { high: colors.ok, medium: colors.warn, low: colors.muted };

  function ResultFace({ result }) {
    const t2 = useT();
    const speed = speedClass(result.seeds);
    const tint = SPEED_TINT[speed];
    return /* @__PURE__ */ (0, jsxs)(View, { style: { flex: 1, gap: 6 }, children: [
      /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 23, fontWeight: 600, color: "#f2f2f3", numberOfLines: 1, ellipsizeMode: "tail" }, children: result.title }),
      /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", alignItems: "center", gap: 18 }, children: [
        /* @__PURE__ */ (0, jsx)(Text, { style: META, children: result.size ? formatBytes(result.size) : t2("torrents.size.unknown") }),
        /* @__PURE__ */ (0, jsx)(Text, { style: META, children: t2("torrents.swarm", { seeds: result.seeds, peers: result.peers }) }),
        /* @__PURE__ */ (0, jsx)(View, { style: { borderRadius: 4, backgroundColor: "#212125", paddingHorizontal: 9, paddingVertical: 2 }, children: /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 18, color: tint, lineHeight: 24 }, children: t2(`torrents.speed.${speed}`) }) }),
        /* @__PURE__ */ (0, jsx)(Text, { style: [META, { flex: 1, textAlign: "right" }], children: result.sourceName })
      ] })
    ] });
  }

  function ResultRow({ result, onPress }) {
    return /* @__PURE__ */ (0, jsx)(View, {
      focusKey: `torrents:row:${result.hash}`,
      onPress,
      style: (state) => [{ borderRadius: 12, backgroundColor: "#17171a", paddingHorizontal: 18, paddingVertical: 14 }, state.focused ? { backgroundColor: "#212125" } : null],
      children: /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", alignItems: "center", gap: 14 }, children: [
        /* @__PURE__ */ (0, jsx)(FocusRing, {}),
        /* @__PURE__ */ (0, jsx)(Icon, { name: "magnet", size: 20, color: colors.muted }),
        /* @__PURE__ */ (0, jsx)(ResultFace, { result })
      ] })
    });
  }

  function PreviewDialog({ title, preview, error, pending, canTransfer, onDownload, onRetry, onClose }) {
    const t = useT();
    const [page, setPage] = useState(0);
    const ready = preview?.status === "ready";
    const count = preview?.files?.length ?? 0;
    const pageSize = 8, pages = Math.ceil(count / pageSize);
    const message = !canTransfer ? t("torrents.preview.unavailable") : error
      || (pending ? t("torrents.transfer.busy") : !ready ? t(`torrents.preview.${preview?.status ?? "loading"}`) : "");
    return (
      <FocusScope trap autoFocus onBack={() => { if (!pending) onClose(); return true; }}>
        <View style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, zIndex: 50, alignItems: "center", justifyContent: "center", backgroundColor: "#000000f2" }}>
          <View style={{ width: 1100, gap: 16, borderRadius: 18, borderWidth: 2, borderColor: "#2a2a2f", backgroundColor: "#17171a", padding: 36 }}>
            <Text style={[META, { fontSize: 30, color: "#f2f2f3" }]}>{t("torrents.preview.title")}</Text>
            {title || ready ? <Text style={[META, { fontSize: 23, color: "#f2f2f3", numberOfLines: 2 }]}>{title || preview.name}</Text> : null}
            {message ? <Text style={[META, { numberOfLines: 3 }]}>{message}</Text> : null}
            {ready ? (
              <View style={{ gap: 12 }}>
                <Text style={META}>{t("torrents.preview.summary", { count, size: formatBytes(preview.total_size) })}</Text>
                {preview.files.slice(page * pageSize, (page + 1) * pageSize).map((file, index) => (
                  <View key={page * pageSize + index} style={{ flexDirection: "row", alignItems: "center", gap: 18 }}>
                    <Text style={[META, { flex: 1, color: "#f2f2f3", numberOfLines: 2 }]}>{file.name}</Text>
                    <Text style={META}>{formatBytes(file.length)}</Text>
                  </View>
                ))}
                {pages > 1 ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
                    {page > 0 ? <Button2 label={t("torrents.preview.previous")} onPress={() => setPage(page - 1)} /> : null}
                    <Text style={META}>{page + 1} / {pages}</Text>
                    {page + 1 < pages ? <Button2 label={t("torrents.preview.next")} onPress={() => setPage(page + 1)} /> : null}
                  </View>
                ) : null}
              </View>
            ) : null}
            <View style={{ flexDirection: "row", gap: 14 }}>
              <Button2 focusKey="torrents:preview:close" label={t("torrents.close")} onPress={() => { if (!pending) onClose(); }} />
              {ready && !pending ? <Button2 focusKey="torrents:preview:download" variant="primary" label={t("torrents.preview.download")} onPress={() => onDownload(preview.hash_string)} /> : null}
              {!ready && canTransfer && (error || ["timeout", "too_large"].includes(preview?.status)) ? (
                <Button2 label={t("update.retry")} onPress={() => { setPage(0); onRetry(); }} />
              ) : null}
            </View>
          </View>
        </View>
      </FocusScope>
    );
  }

  function TransferQueue({ snapshot, error, command }) {
    const t = useT();
    const rows = snapshot?.torrents ?? [];
    return (
      <ScrollView style={{ flex: 1 }}>
        <View style={{ gap: 12, paddingBottom: 24 }}>
          <Text style={META}>{t("torrents.transfer.scope")}</Text>
          {snapshot?.busy ? <Text style={META}>{t("torrents.transfer.busy")}</Text> : null}
          {error || snapshot?.error ? <Text style={[META, { color: colors.warn }]}>{error || snapshot.error}</Text> : null}
          {!rows.length && !snapshot?.busy ? <Text style={META}>{t("torrents.transfer.empty")}</Text> : null}
          {rows.map((row) => {
            const stopped = row.status === 0;
            const complete = row.metadata_percent_complete >= 1 && row.percent_done >= 1;
            const phase = complete ? "complete" : stopped ? "paused" : row.status <= 2 ? "checking"
              : row.status === 3 ? "queued" : row.metadata_percent_complete < 1 ? "metadata" : "downloading";
            const total = row.size_when_done;
            const written = Math.max(0, total - row.left_until_done);
            const progress = total > 0 && row.metadata_percent_complete >= 1
              ? `${Math.floor(100 * row.percent_done)}% · ${formatBytes(written)} / ${formatBytes(total)}` : "";
            const rate = row.rate_download > 0 ? `${formatBytes(row.rate_download)}/s` : "";
            const status = [t(`torrents.transfer.${phase}`), progress, rate].filter(Boolean).join(" · ");
            return (
              <View key={row.hash_string} style={{ flexDirection: "row", alignItems: "center", gap: 20, padding: 18, borderRadius: 12, backgroundColor: "#17171a" }}>
                <View style={{ flex: 1, gap: 6 }}>
                  <Text style={[META, { color: "#f2f2f3", fontSize: 23 }]}>{row.name}</Text>
                  <Text style={META}>{status}</Text>
                  {row.error_string ? <Text style={[META, { color: colors.warn }]}>{row.error_string}</Text> : null}
                </View>
                {!complete || !stopped ? (
                  <Button2
                    focusKey={`torrents:transfer:${row.hash_string}`}
                    label={t(stopped ? "torrents.transfer.resume" : "torrents.transfer.pause")}
                    onPress={() => {
                      if (!snapshot?.busy) command(stopped ? "resume" : "pause", row.hash_string);
                    }}
                  />
                ) : null}
              </View>
            );
          })}
        </View>
      </ScrollView>
    );
  }

  function TorrentsScreen() {
    const t2 = useT();
    const [service] = (0, useState)(() => createTorrentSearch({ sources: [createApibaySource({ http: Http })] }));
    const [query, setQuery] = (0, useState)("");
    const [state, setState] = (0, useState)({ searching: false, searched: false, results: [], errors: [] });
    // The tab's first question is the search itself, so the keyboard opens with it.
    const [dialog, setDialog] = (0, useState)({ kind: "query" });
    const [showTransfers, setShowTransfers] = useState(false);
    const [transfer, setTransfer] = useState(null);
    const [transferError, setTransferError] = useState("");
    const [preview, setPreview] = useState(null);
    const [previewError, setPreviewError] = useState("");
    const previewActive = useRef(false);
    const approving = useRef(false);
    const [pending, setPending] = useState(false);
    const canTransfer = Torrents.available;
    useEffect(() => {
      if (!showTransfers || !canTransfer || dialog?.kind === "preview") return undefined;
      const refresh = () => setTransfer(Torrents.snapshot());
      refresh();
      const timer = setInterval(refresh, 750);
      return () => clearInterval(timer);
    }, [showTransfers, canTransfer, dialog?.kind]);
    useEffect(() => {
      if (!canTransfer || dialog?.kind !== "preview") return undefined;
      function refresh() {
        if (!previewActive.current) return;
        const state = Torrents.snapshot();
        if (state.busy) return;
        setPreview(state.preview);
        setPreviewError(state.error);
        if (approving.current) {
          approving.current = false;
          setPending(false);
          if (!state.error) {
            previewActive.current = false;
            setTransfer(state);
            setTransferError("");
            setDialog(null);
            setShowTransfers(true);
          }
        }
      }
      const timer = setInterval(refresh, 750);
      return () => clearInterval(timer);
    }, [canTransfer, dialog?.kind]);
    useEffect(() => () => {
      if (previewActive.current && !approving.current) Torrents.cancelPreview();
    }, []);
    const command = (action, value) => {
      setTransferError("");
      try {
        Torrents[action](value);
        setTransfer(Torrents.snapshot());
      } catch (error) {
        setTransferError(error.message);
      }
    };
    const startPreview = (magnet, title = "") => {
      const link = String(magnet).trim();
      if (canTransfer) {
        Torrents.preview(link);
        previewActive.current = true;
      }
      setPreview(null);
      setPreviewError("");
      setDialog({ kind: "preview", link, title });
    };
    const selectResult = (result) => {
      try { startPreview(result.magnet, result.title); }
      catch (error) {
        setPreview(null);
        setPreviewError(error.message);
        setDialog({ kind: "preview", link: result.magnet, title: result.title });
      }
    };
    const closePreview = () => {
      if (previewActive.current) Torrents.cancelPreview();
      previewActive.current = false;
      setDialog(null);
    };
    const downloadPreview = (hash) => {
      if (approving.current) return;
      try {
        Torrents.downloadPreview(hash);
        approving.current = true;
        setPending(true);
        setPreviewError("");
      } catch (error) {
        setPreviewError(error.message);
      }
    };
    const active = (0, useRef)(null);
    (0, useEffect)(() => () => active.current?.cancel(), []);
    const run = async (text) => {
      active.current?.cancel();
      const request = cancellation();
      active.current = request;
      setState({ searching: true, searched: false, results: [], errors: [] });
      try {
        const { results, errors } = await service.search(text, { signal: request.signal });
        if (!request.signal.aborted) setState({ searching: false, searched: true, results, errors });
      } catch (error2) {
        if (!request.signal.aborted) setState({ searching: false, searched: true, results: [], errors: [{ message: error2.message }] });
      } finally {
        if (active.current === request) active.current = null;
      }
    };
    const submit = (value) => {
      const text = String(value ?? "").trim();
      if (!text) throw new Error(t2("torrents.query.required"));
      setQuery(text);
      run(text);
    };
    return /* @__PURE__ */ (0, jsxs)(View, { style: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0, paddingHorizontal: 96, paddingTop: 8, gap: 20 }, children: [
      /* @__PURE__ */ (0, jsxs)(View, { style: { gap: 6 }, children: [
        /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 34, fontWeight: 600, color: "#f2f2f3" }, children: t2("torrents.title") }),
        /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 20, color: "#8a8a94", lineHeight: 28 }, children: t2("torrents.lead") })
      ] }),
      canTransfer ? (
        <View style={{ flexDirection: "row", gap: 14 }}>
          <Button2 label={t2(showTransfers ? "hints.search" : "torrents.transfer.title")} onPress={() => {
            if (!showTransfers && !Torrents.snapshot().busy) command("open");
            setShowTransfers(!showTransfers);
          }} />
          <Button2 label={t2("torrents.transfer.magnet")} variant="outline" onPress={() => setDialog({ kind: "inputMagnet" })} />
        </View>
      ) : null,
      showTransfers ? (
        <TransferQueue snapshot={transfer} error={transferError} command={command} />
      ) : [
      /* @__PURE__ */ (0, jsx)(View, {
        focusKey: "torrents:query",
        autoFocus: true,
        onPress: () => setDialog({ kind: "query" }),
        style: (state2) => [{ flexDirection: "row", alignItems: "center", gap: 14, borderRadius: 12, backgroundColor: "#17171a", paddingHorizontal: 18, height: 72 }, state2.focused ? { backgroundColor: "#212125" } : null],
        children: /* @__PURE__ */ (0, jsxs)(Fragment, { children: [
          /* @__PURE__ */ (0, jsx)(FocusRing, {}),
          /* @__PURE__ */ (0, jsx)(Icon, { name: "search", size: 20, color: colors.muted }),
          /* @__PURE__ */ (0, jsx)(Text, { style: query ? { fontFamily: "Inter-Regular", fontSize: 23, color: "#f2f2f3", numberOfLines: 1, ellipsizeMode: "tail" } : { fontFamily: "Inter-Regular", fontSize: 23, color: "#8a8a94", numberOfLines: 1, ellipsizeMode: "tail" }, children: query || t2("torrents.query.placeholder") })
        ] })
      }),
      state.searching ? /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", alignItems: "center", gap: 12 }, children: [
        /* @__PURE__ */ (0, jsx)(Spinner, { size: 26 }),
        /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 20, color: "#8a8a94" }, children: t2("torrents.searching") })
      ] }) : null,
      /* @__PURE__ */ (0, jsx)(ScrollView, { style: { flex: 1 }, children: /* @__PURE__ */ (0, jsxs)(View, { style: { gap: 10, paddingBottom: 24 }, children: [
        ...state.results.map((result) => /* @__PURE__ */ (0, jsx)(ResultRow, { result, onPress: () => selectResult(result) }, result.hash)),
        state.searched && !state.results.length && !state.errors.length ? /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 21, color: "#8a8a94", lineHeight: 30 }, children: t2("torrents.empty") }) : null,
        ...state.errors.map((failure, index) => /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 18, color: colors.warn, lineHeight: 26 }, children: failure.sourceName ? t2("torrents.sourceFailed", { source: failure.sourceName, message: failure.message }) : failure.message }, `error:${index}`))
      ] }) }),
      ],
      dialog?.kind === "query" ? /* @__PURE__ */ (0, jsx)(URLDialog, {
        title: t2("torrents.search.title"),
        detail: t2("torrents.search.body"),
        initial: query,
        search: true,
        confirm: t2("hints.search"),
        submit,
        onClose: () => setDialog(null)
      }) : null,
      dialog?.kind === "inputMagnet" ? (
        <URLDialog
          title={t2("torrents.transfer.magnet")}
          detail={t2("torrents.transfer.magnetHelp")}
          initial="magnet:?xt=urn:btih:"
          confirm={t2("torrents.preview.title")}
          submit={startPreview}
          onClose={() => setDialog((current) => current?.kind === "inputMagnet" ? null : current)}
        />
      ) : null,
      dialog?.kind === "preview" ? (
        <PreviewDialog
          title={dialog.title}
          preview={preview}
          error={previewError}
          pending={pending}
          canTransfer={canTransfer}
          onDownload={downloadPreview}
          onRetry={() => selectResult({ magnet: dialog.link, title: dialog.title })}
          onClose={closePreview}
        />
      ) : null
    ] });
  }

export { TorrentsScreen };
