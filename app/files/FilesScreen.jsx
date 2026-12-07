// ../pub-game-store/native/files/FilesScreen.jsx
// reconstructed from the esbuild bundle in eboot.bin

import '../assets/Inter-Regular.ttf';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import { useEffect, useMemo, useState, useRef } from 'react';
import { FileRow } from './FileRow.jsx';
import { StorageBar } from './StorageBar.jsx';
import { KINDS, isPackage, totals } from './scan.js';
import { useFiles } from './useFiles.js';
import {UsbMoveDialog} from './UsbMoveDialog.jsx';
import {isPs4Package} from './usb-package-move.js';
import {movePs4Package,cancelUsbPackageMove} from './usb-package-move-client.js';
import { useT } from '../i18n/index.js';
import {formatPercent2} from '../i18n/core.js';
import { driveName, storageRoots } from '../state/downloads.js';
import { useNavActions } from '../state/nav.jsx';
import { formatBytes } from '../state/size.js';
import { ButtonHints } from '../ui/ButtonHints.jsx';
import { FocusRing } from '../ui/FocusRing.jsx';
import { Icon } from '../ui/Icon.jsx';
import { HINT } from '../ui/Legend.jsx';
import { colors } from '../ui/colors.js';
import { FileSystem, FocusScope, ScrollView, Text, View, useIsFocused } from '@ps5-react/core';

  var LIST_WIDTH = 904;
  var ARM_MS2 = 4e3;
  var RAIL_HINTS = [HINT.select, HINT.back];
  var PACKAGE_HINTS = [{ button: "cross", label: "hints.install" }, { button: "square", label: "hints.delete" }, HINT.back];
  var FILE_HINTS = [{ button: "square", label: "hints.delete" }, HINT.back];
  var ARMED_HINTS = [{ button: "square", label: "hints.confirmDelete" }, HINT.back];
  var fileKey = (path) => `files:${path}`;
  function RailFace({ icon, label, detail: detail2, current }) {
    const focused = useIsFocused();
    return /* @__PURE__ */ (0, jsxs)(Fragment, { children: [
      /* @__PURE__ */ (0, jsx)(FocusRing, {}),
      /* @__PURE__ */ (0, jsx)(Icon, { name: icon, size: 18, color: current || focused ? colors.fg : colors.subtle }),
      /* @__PURE__ */ (0, jsxs)(View, { style: { flex: 1, gap: 3 }, children: [
        /* @__PURE__ */ (0, jsx)(Text, { style: current ? { fontFamily: "Inter-Regular", fontSize: 23, fontWeight: 600, color: "#f2f2f3", numberOfLines: 1, ellipsizeMode: "tail" } : { fontFamily: "Inter-Regular", fontSize: 23, color: "#a3a3ab", numberOfLines: 1, ellipsizeMode: "tail" }, children: label }),
        detail2 ? /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 20, color: "#8a8a94", numberOfLines: 1, ellipsizeMode: "tail" }, children: detail2 }) : null
      ] }),
      current ? /* @__PURE__ */ (0, jsx)(View, { style: { height: 9, width: 9, borderRadius: 14999, backgroundColor: "#f2f2f3" } }) : null
    ] });
  }
  function RailItem({ onPress, focusKey, autoFocus, onFocus, ...face }) {
    return /* @__PURE__ */ (0, jsx)(View, { focusKey, autoFocus, onPress, onFocus, style: (_state) => face.current ? { height: 84, flexDirection: "row", alignItems: "center", gap: 18, borderRadius: 12, backgroundColor: "#17171a", paddingHorizontal: 18 } : [{ height: 84, flexDirection: "row", alignItems: "center", gap: 18, borderRadius: 12, paddingHorizontal: 18 }, _state.focused ? { backgroundColor: "#212125" } : null], children: /* @__PURE__ */ (0, jsx)(RailFace, { ...face }) });
  }
  function Label({ children }) {
    return /* @__PURE__ */ (0, jsx)(Text, { style: { paddingHorizontal: 18, paddingBottom: 6, fontFamily: "Inter-Regular", fontSize: 20, fontWeight: 600, color: "#8a8a94", letterSpacing: 1 }, children });
  }
  function ShadowMountStatus({ up }) {
    const t2 = useT();
    return /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", gap: 18, paddingHorizontal: 18, paddingTop: 6 }, children: [
      /* @__PURE__ */ (0, jsx)(View, { style: up ? { marginTop: 9, height: 12, width: 12, borderRadius: 14999, backgroundColor: "#f2f2f3" } : { marginTop: 9, height: 12, width: 12, borderRadius: 14999, borderWidth: 2, borderColor: "#8a8a94" } }),
      /* @__PURE__ */ (0, jsxs)(View, { style: { flex: 1, gap: 3 }, children: [
        /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 20, color: "#a3a3ab" }, children: t2(up ? "files.shadowMountOn" : "files.shadowMountOff") }),
        up ? null : /* @__PURE__ */ (0, jsx)(Text, { style: { fontFamily: "Inter-Regular", fontSize: 20, color: "#8a8a94", numberOfLines: 3, ellipsizeMode: "tail" }, children: t2("shadowMount.offAction") })
      ] })
    ] });
  }
  function Empty2() {
    const t2 = useT();
    return /* @__PURE__ */ (0, jsxs)(View, { style: { flex: 1, alignItems: "center", justifyContent: "center", paddingBottom: 96 }, children: [
      /* @__PURE__ */ (0, jsx)(Icon, { name: "folder", size: 32, color: colors.subtle }),
      /* @__PURE__ */ (0, jsx)(Text, { style: { marginTop: 24, fontFamily: "Inter-Regular", fontSize: 27, fontWeight: 600, color: "#f2f2f3", lineHeight: 42 }, children: t2("files.empty") }),
      /* @__PURE__ */ (0, jsx)(Text, { style: { marginTop: 6, width: 660, textAlign: "center", fontFamily: "Inter-Regular", fontSize: 24, color: "#a3a3ab", numberOfLines: 2, ellipsizeMode: "tail", lineHeight: 36 }, children: t2("files.emptyDetail") })
    ] });
  }
  function FilesScreen({ onBack }) {
    const t2 = useT();
    const [roots,setRoots] = (0, useState)(storageRoots);
    const [drive, setDrive] = (0, useState)(0);
    const [kind, setKind] = (0, useState)("all");
    const root2 = roots[drive];
    const { files, installing, install, remove, shadowMount, moving } = useFiles(root2);
    const moveBusy=moving&&!['completed','failed','cancelled'].includes(moving.state);
    const installBusy=installing&&!installing.done&&!installing.error;
    const [moveDialog,setMoveDialog]=useState(null);
    const alive=useRef(true), focusedRef=useRef(null);
    useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
    const sums = (0, useMemo)(() => totals(files), [files]);
    const shown = kind === "all" ? files : files.filter((file) => file.kind === kind);
    const usage = (0, useMemo)(() => {
      try {
        return FileSystem.diskUsage(root2);
      } catch {
        return null;
      }
    }, [root2, files]);
    const [focused, setFocused] = (0, useState)(null);
    const [armed, setArmed] = (0, useState)(null);
    const [notice, setNotice] = (0, useState)("");
    const { focusLater } = useNavActions();
    (0, useEffect)(() => {
      if (!armed) return void 0;
      const timer = setTimeout(() => setArmed(null), ARM_MS2);
      return () => clearTimeout(timer);
    }, [armed]);
    const focusFile = (file) => {
      focusedRef.current=file;
      setFocused(file);
      if (armed && armed !== file.path) setArmed(null);
    };
    const onAction = (action) => {
      if(action==='triangle'){
        if(moveBusy){cancelUsbPackageMove();return true;}
        if(focused&&isPs4Package(focused)&&!installBusy){setArmed(null);setMoveDialog(focused);return true;}
      }
      if(moveBusy&&action==='square')return true;
      if (action !== "square" || !focused) return false;
      if (armed !== focused.path) {
        setArmed(focused.path);
        return true;
      }
      setArmed(null);
      const index = shown.indexOf(focused);
      const next = shown[index + 1] ?? shown[index - 1];
      const file = focused;
      remove(file).then(() => {
        focusLater(next ? fileKey(next.path) : `files-kind:${kind}`);
        setNotice(t2("files.deleted", { name: file.game?.title ?? file.name }));
      }, (error2) => setNotice(/ShadowMount/.test(error2.message) ? error2.message : t2("files.deleteFailed")));
      return true;
    };
    const back2 = () => {
      if (armed) setArmed(null);
      else onBack();
      return true;
    };
    const hints = !focused ? RAIL_HINTS : armed === focused.path ? ARMED_HINTS : isPackage(focused.name) ? PACKAGE_HINTS : FILE_HINTS;
    const shownHints=moveBusy ? moving.state==='committing'?[HINT.back]:[{button:'triangle',label:'add.cancel'},HINT.back]
      : focused&&isPs4Package(focused)&&!installBusy&&armed!==focused.path ? [...hints.slice(0,-1),{button:'triangle',label:'hints.moveUsb'},HINT.back] : hints;
    const closeMove=()=>{setMoveDialog(null);if(focusedRef.current)focusLater(fileKey(focusedRef.current.path));};
    const moveFile=(file,targetRoot)=>{
      setNotice('');
      void movePs4Package(file.path,targetRoot).then(result=>{
        if(!alive.current)return;
        setNotice(t2(result.keptSource?'files.move.keptSource':'files.move.done'));
        if(focusedRef.current?.path===file.path){
          const nextRoots=storageRoots();setRoots(nextRoots);setDrive(Math.max(0,nextRoots.indexOf(targetRoot)));setKind('packages');
          if(nextRoots.includes(targetRoot))focusLater(fileKey(result.destination));
        }
      },error=>{
        if(!alive.current)return;
        const code=error.moveCode;
        const key=code==='exists'?'exists':code==='space'?'space':code==='notPs4'||code==='invalidFile'?'notPs4':code==='busy'||code==='busyFile'?'busy':code==='storageChanged'||code==='recovery'?'storage':code==='unsupported'?'unsupported':code==='cancelled'?'cancelled':code==='interrupted'?'interrupted':'failed';
        setNotice(t2(`files.move.${key}`));
      });
    };
    const free = usage ? t2("files.free", { free: formatBytes(usage.free), total: formatBytes(usage.total) }) : "";
    return /* @__PURE__ */ (0, jsx)(FocusScope, { autoFocus: true, onBack: back2, onAction, children: /* @__PURE__ */ (0, jsxs)(View, { style: { flex: 1 }, children: [
      /* @__PURE__ */ (0, jsxs)(View, { style: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", paddingHorizontal: 48, paddingTop: 48, paddingBottom: 36 }, children: [
        /* @__PURE__ */ (0, jsxs)(Text, { style: { width: 1140, fontFamily: "Inter-Regular", fontSize: 30, fontWeight: 600, color: "#f2f2f3", numberOfLines: 1, ellipsizeMode: "tail", lineHeight: 42, letterSpacing: -0.75 }, children: [
          t2("files.title"),
          /* @__PURE__ */ (0, jsx)(Text, { style: { fontWeight: 400, color: "#8a8a94" }, children: `  ${t2("files.summary", { count: sums.all.count, size: formatBytes(sums.all.size) })}` })
        ] }),
          /* @__PURE__ */ (0, jsx)(Text, { style: { width: 600, textAlign: "end", fontFamily: "Inter-Regular", fontSize: 21, color: "#a3a3ab", numberOfLines: 2, ellipsizeMode: "tail", lineHeight: 30 }, children: moveBusy?t2('files.move.progress',{percent:formatPercent2(Math.round((moving.written||0)/(moving.total||1)*100))}):notice })
      ] }),
      /* @__PURE__ */ (0, jsxs)(View, { style: { flex: 1, flexDirection: "row", gap: 48, paddingHorizontal: 48 }, children: [
        /* @__PURE__ */ (0, jsxs)(View, { style: { width: 372, gap: 6 }, children: [
          /* @__PURE__ */ (0, jsx)(Label, { children: t2("files.drives") }),
          roots.map(
            (path, index) => /* @__PURE__ */ (0, jsx)(
              RailItem,
              {
                icon: "hardDrive",
                label: driveName(path),
                current: index === drive,
                detail: index === drive ? free : null,
                focusKey: `files-drive:${path}`,
                onFocus: () => {setFocused(null);focusedRef.current=null;},
                onPress: () => {
                  setDrive(index);
                  setArmed(null);
                }
              },
              path
            )
          ),
          /* @__PURE__ */ (0, jsx)(ShadowMountStatus, { up: shadowMount }),
          /* @__PURE__ */ (0, jsx)(View, { style: { height: 30 } }),
          /* @__PURE__ */ (0, jsx)(Label, { children: t2("files.kinds") }),
          [{ key: "all", icon: "layers" }, ...KINDS].map(
            (item) => /* @__PURE__ */ (0, jsx)(
              RailItem,
              {
                icon: item.icon,
                label: t2(`files.kind.${item.key}`),
                current: kind === item.key,
                detail: sums[item.key].count ? formatBytes(sums[item.key].size) : null,
                focusKey: `files-kind:${item.key}`,
                onFocus: () => {setFocused(null);focusedRef.current=null;},
                onPress: () => setKind(item.key),
                autoFocus: !files.length && item.key === "all"
              },
              item.key
            )
          )
        ] }),
        /* @__PURE__ */ (0, jsxs)(View, { style: { flex: 1, gap: 36 }, children: [
          /* @__PURE__ */ (0, jsx)(StorageBar, { usage, sums, focus: focused?.kind ?? (kind === "all" ? null : kind), width: LIST_WIDTH }),
          shown.length ? /* @__PURE__ */ (0, jsx)(ScrollView, { style: { flex: 1 }, children: /* @__PURE__ */ (0, jsx)(View, { style: { gap: 6, paddingBottom: 48 }, children: shown.map(
            (file, index) => /* @__PURE__ */ (0, jsx)(
              FileRow,
              {
                file,
                focusKey: fileKey(file.path),
                autoFocus: index === 0,
                armed: armed === file.path,
                installing: moveBusy&&moving.path===file.path ? {move:true,fraction:(moving.written||0)/(moving.total||1)} : installing?.path === file.path ? installing : null,
                shadowMount,
                onFocus: () => focusFile(file),
                onPress: isPackage(file.name)&&!moveBusy ? () => install(file) : void 0
              },
              file.path
            )
          ) }) }) : /* @__PURE__ */ (0, jsx)(Empty2, {})
        ] })
      ] }),
      /* @__PURE__ */ (0, jsx)(ButtonHints, { hints:shownHints }),
      moveDialog ? (0,jsx)(UsbMoveDialog,{file:moveDialog,onClose:closeMove,onMove:root=>moveFile(moveDialog,root)}) : null
    ] }) });
  }

export { FilesScreen };
