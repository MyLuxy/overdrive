import '../assets/Inter-Regular.ttf';
import '../assets/JetBrainsMono-Regular.ttf';
import {jsx,jsxs} from 'react/jsx-runtime';
import {useEffect,useRef,useState} from 'react';
import {FocusScope,Text,View} from '@ps5-react/core';
import {serviceAvailable,serviceClient} from '../state/remote-service.js';
import {Button2} from './Button.jsx';
import {Icon} from './Icon.jsx';
import {QRCode} from './QRCode.jsx';
import {colors} from './colors.js';

const text={fontFamily:'Inter-Regular',fontSize:24,lineHeight:35,color:colors.fg};
function Step({number,title,description}) {
  return jsxs(View,{style:{flexDirection:'row',alignItems:'center',gap:24},children:[
    jsx(Text,{style:{...text,width:32,fontSize:34,lineHeight:44,color:colors.subtle},children:number}),
    jsxs(View,{style:{flex:1,gap:5},children:[
      jsx(Text,{style:{...text,fontSize:27,fontWeight:600},children:title}),
      jsx(Text,{style:{...text,fontSize:22,lineHeight:32,color:colors.muted},children:description})
    ]})
  ]});
}

export function RemoteSetup({onClose}) {
  const available=serviceAvailable(),control=available?serviceClient():null;
  const cached=control?.state?.remote;
  const cachedCode=cached?.code?.expires>Date.now()?cached.code:null;
  const [state,setState]=useState(control?.state||null),[error,setError]=useState(''),[code,setCode]=useState(cachedCode);
  const [phase,setPhase]=useState(cachedCode?'waiting':cached?.linked?'connected':'starting'),[connected,setConnected]=useState(cached?.deviceName||''),[time,setTime]=useState(Date.now);
  const busy=useRef(false),mounted=useRef(false);
  async function pair(resume=false) {
    if(!control||busy.current)return;
    busy.current=true;setError('');
    if(!resume){setConnected('');setCode(null);setPhase('starting');}
    try {
      if(resume){
        const remote=await control.request('service.connect');
        if(mounted.current){
          const next=remote.code?.expires>Date.now()?remote.code:null;
          setCode(next);setConnected(remote.deviceName||'');setTime(Date.now());
          setPhase(next?'waiting':remote.linked?'connected':'error');
        }
        return;
      }
      await control.request('service.enable',{enabled:true});
      if(!mounted.current)return;
      const next=await control.request('service.pair');
      if(mounted.current){setCode(next);setTime(Date.now());setPhase('waiting');}
    } catch(e) {if(mounted.current){setError(e.message);setPhase('error');}}
    finally {busy.current=false;}
  }
  useEffect(()=>{
    mounted.current=true;
    const unsubscribe=control?.subscribe(setState);
    if(control)void pair(true);
    return()=>{mounted.current=false;unsubscribe?.();};
  },[control]);
  useEffect(()=>{
    const remote=state?.remote;
    if(remote?.linked&&!remote.code){setConnected(remote.deviceName||'');setCode(null);setError('');setPhase('connected');}
  },[state?.remote?.linked,state?.remote?.code,state?.remote?.deviceName]);
  useEffect(()=>{
    if(!code||phase!=='waiting')return;
    const timer=setInterval(()=>{
      const now=Date.now();setTime(now);
      if(now>=code.expires)void pair();
    },1000);
    return()=>clearInterval(timer);
  },[code,phase]);
  const seconds=code?Math.max(0,Math.ceil((code.expires-time)/1000)):0;
  const activeCode=code&&seconds>0;
  return jsx(FocusScope,{focusKey:'settings:remote-page',autoFocus:true,trap:true,onBack:()=>{onClose();return true;},children:
    jsx(View,{style:{flex:1,justifyContent:'center',paddingHorizontal:96,paddingVertical:30},children:
      jsxs(View,{style:{flexDirection:'row',alignItems:'center',gap:72},children:[
        jsxs(View,{style:{width:980},children:[
          jsx(Text,{style:{...text,fontSize:46,lineHeight:58,fontWeight:600,letterSpacing:-1.2},children:'Connect a device'}),
          jsx(Text,{style:{...text,width:800,color:colors.muted,marginTop:4,marginBottom:36},children:'Browse your library and manage downloads from your phone or computer.'}),
          jsxs(View,{style:{gap:28,marginBottom:36},children:[
            jsx(Step,{number:'1',title:'Open Overdrive on your device.',description:'Scan the QR code or go to overdriveps5.dev/connect.'}),
            jsx(Step,{number:'2',title:'Enter the code on your device.',description:'Your device connects automatically. No confirmation is needed here.'})
          ]}),
          !available?jsx(Text,{style:{...text,fontSize:22,color:colors.warn},children:'Browser access is not available in this build.'}):null,
          available?jsx(Button2,{label:phase==='error'?'Try again':phase==='starting'?'Preparing connection...':phase==='connected'?'Connect another device':'New pairing code',icon:'link',focusKey:'settings:remote:pair',autoFocus:true,onPress:()=>{if(phase!=='starting')void pair();},style:{alignSelf:'flex-start'}}):null,
          error?jsx(Text,{style:{...text,width:900,fontSize:21,lineHeight:31,color:colors.warn,marginTop:24},children:error}):null
        ]}),
        jsxs(View,{style:{width:676,minHeight:600,borderRadius:26,backgroundColor:colors.surface,paddingVertical:40,paddingHorizontal:48,alignItems:'center',justifyContent:'center',gap:22},children:[
          activeCode?jsx(QRCode,{text:code.url,size:300}):jsx(View,{style:{width:300,height:300,borderRadius:22,backgroundColor:colors.surface2,alignItems:'center',justifyContent:'center'},children:jsx(Icon,{name:phase==='connected'?'check':'link',size:80,color:phase==='connected'?colors.fg:colors.subtle})}),
          jsx(Text,{style:{...text,fontFamily:activeCode?'JetBrainsMono-Regular':'Inter-Regular',fontSize:activeCode?52:30,lineHeight:activeCode?64:42,fontWeight:600,letterSpacing:activeCode?3:-.5,textAlign:'center'},children:!available?'Browser access unavailable':activeCode?code.code.slice(0,4)+' '+code.code.slice(4):phase==='connected'?'Device paired':phase==='error'?'Connection unavailable':'Preparing your code...'}),
          jsx(Text,{style:{...text,fontSize:23,lineHeight:32,color:colors.muted,textAlign:'center'},children:phase==='connected'?connected:'overdriveps5.dev/connect'}),
          activeCode?jsx(Text,{style:{...text,fontSize:19,lineHeight:28,color:colors.subtle},children:'Expires in '+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')}):null
        ]})
      ]})
    })
  });
}
