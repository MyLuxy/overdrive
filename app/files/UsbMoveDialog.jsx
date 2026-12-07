import '../assets/Inter-Regular.ttf';
import {useEffect,useState} from 'react';
import {FocusScope,Text,View} from '@ps5-react/core';
import {useT} from '../i18n/index.js';
import {useNavActions} from '../state/nav.jsx';
import {driveName,storageRoots} from '../state/downloads.js';
import {Button2} from '../ui/Button.jsx';
import {colors} from '../ui/colors.js';
import {usbRoots} from './usb-package-move.js';

export function UsbMoveDialog({file,onClose,onMove}) {
  const t=useT(),{focusLater}=useNavActions();
  const [roots]=useState(()=>usbRoots(storageRoots()).filter(root=>`${root}/${file.name}`!==file.path));
  const [selected,setSelected]=useState(roots[0]||null);
  useEffect(()=>{focusLater('usb-move:cancel');},[]);
  const close=()=>{onClose();return true;};
  return <FocusScope trap autoFocus onBack={close} onAction={()=>true}>
    <View style={{position:'absolute',top:0,right:0,bottom:0,left:0,zIndex:60,alignItems:'center',justifyContent:'center',backgroundColor:'#000000d9'}}>
      <View style={{width:1040,gap:24,borderRadius:24,borderWidth:2,borderColor:colors.line,backgroundColor:colors.surface,padding:48}}>
        <Text style={{fontFamily:'Inter-Regular',fontSize:36,lineHeight:44,color:colors.fg}}>{t('files.move.title')}</Text>
        <Text style={{fontFamily:'Inter-Regular',fontSize:21,lineHeight:30,color:colors.muted}}>{t('files.move.body')}</Text>
        <Text style={{fontFamily:'Inter-Regular',fontSize:20,lineHeight:28,color:colors.fg,numberOfLines:2,ellipsizeMode:'middle'}}>{file.name}</Text>
        {roots.map(root=><Button2 key={root} label={`${selected===root?'●  ':''}${driveName(root)}  ·  ${root}/`} icon="hardDrive" focusKey={`usb-move:${root}`} onPress={()=>setSelected(root)}/>)}
        {!roots.length&&<Text style={{fontFamily:'Inter-Regular',fontSize:22,lineHeight:32,color:colors.muted}}>{t('files.move.noUsb')}</Text>}
        <View style={{flexDirection:'row',gap:20,paddingTop:12}}>
          {selected&&<Button2 variant="primary" halo={false} label={t('files.move.confirm')} focusKey="usb-move:confirm" onPress={()=>{onClose();onMove(selected);}}/>}
          <Button2 label={t('add.cancel')} focusKey="usb-move:cancel" onPress={close}/>
        </View>
      </View>
    </View>
  </FocusScope>;
}
