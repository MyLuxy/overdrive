import {useRef} from 'react';
import {Image,Path,Svg,Text,View,useFocus} from '@ps5-react/core';
import background from '../assets/link-banner-background.png';
import devices from '../assets/link-banner-devices.png';
import {useLocale,useT} from '../i18n/index.js';
import {useNavActions} from '../state/nav.jsx';
import {Button2} from '../ui/Button.jsx';
import {Icon} from '../ui/Icon.jsx';
import {LogoMark} from '../ui/Logo.jsx';
import {logical} from '../ui/scale.js';
import {FIRST_ADDED} from './AddedRail.jsx';
import {FIRST_POPULAR} from './PopularRail.jsx';
import {bannerFocusProps,LINK_BANNER_FOCUS,LINK_SETTINGS_SCREEN} from './link-banner-navigation.js';

const font={fontFamily:'Inter-Regular',color:'#f2f2f3'};
export function LinkBanner(){
  const t=useT(),{rtl}=useLocale(),{push}=useNavActions(),{focusedKey}=useFocus();
  const previousPopular=useRef(FIRST_POPULAR);
  if(focusedKey?.startsWith('popular:'))previousPopular.current=focusedKey;
  const direction={writingDirection:rtl?'rtl':'ltr',textAlign:rtl?'right':'left'};
  const row=rtl?'row-reverse':'row';
  return <View scrollAnchor style={{height:326,borderRadius:22,borderWidth:1,borderColor:'#303036',backgroundColor:'#000',overflow:'hidden'}}>
    {/* Both images are local and baked at display size. The background already
        includes the approved crop, right offset, 65% opacity and dark gradient. */}
    <Image source={background} resizeMode="stretch" style={{position:'absolute',top:0,bottom:0,left:0,right:0}}/>
    <View style={{position:'absolute',top:13,...(rtl?{left:26}:{right:26}),width:690,height:300,alignItems:'center'}}>
      <Image source={devices} resizeMode="contain" style={{width:650,height:300}}/>
    </View>
    <View style={{position:'absolute',top:26,bottom:26,...(rtl?{right:44}:{left:44}),width:1060,justifyContent:'space-between'}}>
      <View style={{height:34,flexDirection:row,alignItems:'center',gap:12}}>
        <LogoMark size={logical(34)} color="#bdddd0"/>
        <Text style={{...font,fontSize:24,lineHeight:34,fontWeight:600,letterSpacing:-.5,writingDirection:'ltr'}}>overdrive Link</Text>
        <View style={{width:1,height:20,backgroundColor:'#586a64',marginHorizontal:5}}/>
        <Text style={{...font,...direction,fontSize:18,lineHeight:26,color:'#a4b9b0',numberOfLines:1}}>{t('linkBanner.badge')}</Text>
      </View>
      <Text style={{...font,...direction,fontSize:46,lineHeight:54,fontWeight:600,letterSpacing:-1.6,numberOfLines:1}}>{t('linkBanner.title')}</Text>
      <View>
        <Text style={{...font,...direction,fontSize:24,lineHeight:36,color:'#b6c0bd',numberOfLines:1}}>{t('linkBanner.description')}</Text>
        <Text style={{...font,...direction,fontSize:24,lineHeight:36,color:'#b6c0bd',numberOfLines:1}}>{t('linkBanner.whilePlaying')}</Text>
      </View>
      <Button2 variant="primary" size="lg" halo={false}
        {...bannerFocusProps(previousPopular.current,FIRST_ADDED ? "added:all" : null)}
        onPress={()=>push({...LINK_SETTINGS_SCREEN},LINK_BANNER_FOCUS)}
        style={{height:60,paddingHorizontal:24,gap:17,flexDirection:row,alignSelf:rtl?'flex-end':'flex-start'}}>
        <Icon name="link" size={16} color="#0d0d0f" strokeWidth={1.7}/>
        <Text style={{...font,...direction,fontSize:23,lineHeight:30,color:'#0d0d0f'}}>{t('linkBanner.action')}</Text>
        <Svg width={24} height={24} viewBox="0 0 24 24"><Path d={rtl?'M20 12H4m7-7-7 7 7 7':'M4 12h16m-7-7 7 7-7 7'} fill="none" stroke="#0d0d0f" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"/></Svg>
      </Button2>
    </View>
  </View>;
}
