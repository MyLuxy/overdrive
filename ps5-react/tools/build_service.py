"""Build the independent Overdrive ELF using the same queue and native I/O as the TV app.

No renderer/GL/audio/image workers are linked. Startup extracts only CA roots and
the locale; embedded release metadata and helpers materialize on first use.
"""
import argparse,hashlib,json,os,subprocess
from pathlib import Path
from common import ROOT,DEPS,dependency,digest,run,resource_files
from network_ports import ports
from ca_bundle import ca_bundle

def build(app_dir,sdk,qjs,payloads,output,env=None,desktop=False):
    repo=ROOT.parent
    work=ROOT/('.build/overdrive-service-desktop' if desktop else '.build/overdrive-service')
    work.mkdir(parents=True,exist_ok=True)
    def write(path,content):
        data=content if isinstance(content,bytes) else content.encode()
        if not path.exists() or path.read_bytes()!=data:path.write_bytes(data)
    bundle=work/'service.js'
    run(['node',repo/'tools/bundle-service.mjs',bundle])
    assets={}
    config=json.loads((app_dir/'app.json').read_text())
    for relative,path in resource_files(app_dir,config).items():
        if relative.as_posix().startswith('data/'):
            assets[relative.as_posix()]=path
    for path in sorted((app_dir/'i18n/locales').glob('*.json')):
        assets['i18n/locales/'+path.name]=path
    assets['certs/cacert.pem']=ca_bundle()
    for name in ['browser-capture.elf','pkg-installer.elf','pkg-helper.elf','rar-extract.elf']:
        path=payloads/name
        if not path.is_file():raise RuntimeError('Build the TV app helper payloads first: '+str(path))
        assets[name]=path
    for path in sorted((payloads/'notices').rglob('*')):
        if path.is_file():assets['notices/'+path.relative_to(payloads/'notices').as_posix()]=path
    blob=bytearray();table=[]
    for name,path in assets.items():
        content=path.read_bytes();table.append((name,len(blob),len(content)));blob.extend(content)
    write(work/'assets.bin',bytes(blob))
    identity=hashlib.sha256(bundle.read_bytes()+blob).hexdigest()
    source=bundle.read_text()
    delimiter='OD_SERVICE_JS'
    assert ')'+delimiter+'"' not in source
    header='#pragma once\n#include <cstddef>\n'
    header+='inline constexpr const char kServiceIdentity[]="'+identity+'";\n'
    header+='inline constexpr const char kServiceBundle[]=R"'+delimiter+'('+source+')'+delimiter+'";\n'
    header+='extern const unsigned char kServiceData[];\nstruct ServiceAsset { const char* name; std::size_t offset,size; };\n'
    header+='inline constexpr ServiceAsset kServiceAssets[]={'+','.join('{'+json.dumps(name)+','+str(offset)+','+str(size)+'}' for name,offset,size in table)+'};\n'
    write(work/'service.generated.hpp',header)
    write(work/'assets.S','.section .rodata\n.global kServiceData\nkServiceData:\n.incbin '+json.dumps(str(work/'assets.bin'))+'\n')
    config=json.loads((app_dir/'app.json').read_text())
    if config.get('titleId')!='PPSA99058':raise RuntimeError('The independent service currently targets Overdrive PPSA99058 only.')
    write(work/'app_config.hpp','#pragma once\n#define PS5_REACT_NETWORKING 1\n#define PS5_REACT_REFRESH_RATE 60\n#define PS5_REACT_REFRESH_RATES 1\n#define PS5_REACT_USER_AGENT '+json.dumps(config['name']+'/'+config['version'])+'\n')
    prefix=None if desktop else ports()
    compat=dependency('filesystemHelperClient')/'examples/pacbrew-curl'
    quickjs=dependency('quickjsSource')
    sources=[ROOT/'native/service/main.cpp',ROOT/'native/service/platform.cpp',work/'assets.S']
    sources += [ROOT/'native/shared'/name for name in ['host_api.cpp','removals.cpp','network.cpp','network_api.cpp',
        'archives.cpp','archive_preflight.cpp','rar5_password.cpp','archive_writer.cpp','archive_api.cpp',
        'browser_capture_api.cpp','package_api.cpp','pkg_proxy.cpp','archive_reader.cpp','archive_http.cpp','lan.cpp','lan_api.cpp']]
    # The payload SDK supplies its own libc: title-only localtime/dladdr shims conflict with it.
    if desktop:
        sources += [ROOT/'native/desktop/browser_capture.cpp',ROOT/'native/desktop/package_installer.cpp',ROOT/'native/service/desktop_payloads.cpp']
    else:
        sources += [ROOT/'native/ps5'/name for name in ['browser_capture.cpp','package_installer.cpp','payload_loader.cpp','archive_compat.c','title_folder.cpp']]
        sources += [compat/'netdb.c']
    includes=[work,ROOT/'native/service',ROOT/'native/shared',ROOT/'native/ps5',quickjs]+([] if desktop else [prefix/'include'])
    env=env or dict(os.environ,PS5_PAYLOAD_SDK=str(sdk))
    objects=[]
    for i,source in enumerate(sources):
        obj=work/(str(i)+'-'+source.name+'.o');cpp=source.suffix=='.cpp'
        compiler=(os.environ.get('CXX','g++') if cpp else os.environ.get('CC','gcc')) if desktop else sdk/'bin'/('prospero-clang++' if cpp else 'prospero-clang')
        flags=['-std=c++20','-fexceptions'] if cpp else [] if source.suffix=='.S' else ['-std=gnu11']
        dep=work/(str(i)+'.d')
        args=[compiler,*flags,'-O2',
            *([] if desktop else ['-DPROSPERO=1','-D__PROSPERO__=1']),'-DPS5_REACT_HEADLESS=1',
            *[flag for path in includes for flag in ['-I',path]],'-MMD','-MF',dep,'-c',source,'-o',obj]
        key=work/(str(i)+'.command.json');serialized=json.dumps([str(a) for a in args])
        dependencies=[source]+([work/'assets.bin'] if source.suffix=='.S' else [])
        if dep.exists():dependencies += [Path(name) for name in dep.read_text().replace('\\\n',' ').split(':',1)[-1].split()]
        cached=obj.exists() and key.exists() and key.read_text()==serialized and dep.exists() and all(path.exists() and path.stat().st_mtime<=obj.stat().st_mtime for path in dependencies)
        if not cached:
            run(args,env=env,log=work/f'compile-{i}.log');key.write_text(serialized)
        objects.append(obj)
    libraries=(subprocess.check_output(['pkg-config','--libs','libcurl','libarchive','openssl'],text=True).split()+['-lz','-lzstd','-llzma','-lbz2']) if desktop else [prefix/'lib'/name for name in ['libarchive.a','libcurl.a','libssl.a','libcrypto.a','liblzma.a','libbz2.a','libzstd.a','libz.a','libpsl.a']]
    output.parent.mkdir(parents=True,exist_ok=True)
    run([os.environ.get('CXX','g++') if desktop else sdk/'bin/prospero-clang++','-fexceptions','-o',output,*objects,'-Wl,--start-group',qjs,*libraries,'-Wl,--end-group',
        *(['-pthread','-ldl'] if desktop else ['-lSceNet','-lSceSystemService','-lSceUserService'])],env=env,log=work/'link.log')
    receipt={'protocol':1,'version':config['version'],'identity':identity,'elf_sha256':digest(output),'hardware_tested':False,
        'queue_source_sha256':digest(repo/'app/state/download-queue.js'),
        'queue':'app/state/download-queue.js','rendering':False,
        'resources':{name:digest(path) for name,path in assets.items()},
        'sources':{str(p.relative_to(repo)):digest(p) for base in [repo/'remote',ROOT/'native',ROOT/'runtime',ROOT/'tools'] for p in sorted(base.rglob('*')) if p.is_file() and '.local' not in p.parts and '__pycache__' not in p.parts}}
    output.with_suffix('.receipt.json').write_text(json.dumps(receipt,indent=2)+'\n')
    print('Independent service ELF:',output,flush=True)
    return output

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--app-dir',type=Path,required=True)
    p.add_argument('--sdk',type=Path,default=DEPS/'sdk/ps5-payload-sdk')
    p.add_argument('--quickjs-library',type=Path,required=True);p.add_argument('--payloads',type=Path,required=True)
    p.add_argument('--output',type=Path,required=True);p.add_argument('--desktop',action='store_true')
    a=p.parse_args();build(a.app_dir.resolve(),a.sdk.resolve(),a.quickjs_library.resolve(),a.payloads.resolve(),a.output.resolve(),desktop=a.desktop)
