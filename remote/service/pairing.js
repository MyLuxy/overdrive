const MAX_PAIR_MS=5*60*1000;

// Parse IMF-fixdate explicitly: non-ISO Date.parse formats vary across JS engines.
function httpDate(value) {
  const match=typeof value==='string'&&/^[A-Za-z]{3}, (\d{2}) ([A-Za-z]{3}) (\d{4}) (\d{2}):(\d{2}):(\d{2}) GMT$/.exec(value);
  if(!match)return NaN;
  const month=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].indexOf(match[2]);
  if(month<0)return NaN;
  const time=Date.UTC(+match[3],month,+match[1],+match[4],+match[5],+match[6]);
  const date=new Date(time);
  return date.getUTCMonth()===month&&date.getUTCDate()===+match[1]&&
    date.getUTCHours()===+match[4]&&date.getUTCMinutes()===+match[5]&&
    date.getUTCSeconds()===+match[6]?time:NaN;
}

// Relay timestamps use its clock, which can differ from the console's clock.
// The Date header keeps existing relay deployments compatible with this client.
export function localPairing(reply,headers,started,received) {
  const date=headers?.get?.('date')??headers?.date??headers?.Date;
  const serverTime=httpDate(date);
  const duration=Number.isFinite(reply.expiresInMs)?reply.expiresInMs:
    Number.isFinite(serverTime)&&Number.isFinite(reply.expires)?reply.expires-serverTime:NaN;
  const remaining=Math.min(MAX_PAIR_MS,duration)-Math.max(0,received-started);
  if(!/^[A-Z0-9]{8}$/.test(reply.code)||typeof reply.url!=='string'||
      !Number.isFinite(remaining)||remaining<=0)
    throw Object.assign(new Error('The pairing code is unavailable or expired. Please try again.'),
      {publicMessage:'The pairing code is unavailable or expired. Please try again.'});
  return {...reply,expires:received+remaining,expiresInMs:remaining};
}
