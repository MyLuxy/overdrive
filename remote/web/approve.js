// Plain script for the PS5 system WebKit. This grant displays pairing status for
// one console and expires quickly; it cannot read the catalogue, queue or device tokens.
(function(){
  var grant=location.hash.slice(1);
  history.replaceState(null,'',location.pathname);
  var pending=false;
  function api(path,body){return fetch('/api/remote/pair/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.assign({grant:grant},body||{})),cache:'no-store'}).then(function(response){return response.json().then(function(value){if(!response.ok)throw new Error(value.error);return value;});});}
  function refresh(){
    if(pending)return;pending=true;
    api('console-state').then(function(state){
      document.getElementById('code').textContent=state.code.slice(0,4)+' '+state.code.slice(4);
      document.getElementById('message').textContent=state.paired?(state.deviceName||'Device')+' connected. You can close this page.':'Enter this code on your device to connect automatically.';
    }).catch(function(error){document.getElementById('message').textContent=error.message;}).then(function(){pending=false;});
  }
  if(!/^[A-Za-z0-9_-]{43}$/.test(grant)){document.getElementById('message').textContent='Start the Overdrive service to open a new pairing page.';return;}
  refresh();setInterval(refresh,2000);
})();
