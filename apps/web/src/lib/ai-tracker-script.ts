/**
 * The script sites without WordPress add to their pages (/t.js). It sets no
 * cookie and does nothing for visitors who did not come from an AI assistant,
 * or who ask not to be tracked (Do Not Track, Global Privacy Control). For the
 * others it reports the landing page once per browsing session, and the
 * conversions the site declares with mentazia("conversion", {...}). The visit
 * id lives in sessionStorage and dies with the tab.
 */

import { REFERRER_HOSTS, UTM_SOURCES } from "@workspace/config/ai-referral";

const HOSTS = Object.keys(REFERRER_HOSTS);
const UTMS = Object.keys(UTM_SOURCES);

export function trackerScript(): string {
	return `(function(w,d){var s=d.currentScript,site=s&&s.getAttribute("data-site");if(!site)return;
var api=(s.getAttribute("data-api")||new URL(s.src).origin)+"/api/collect/v1/events",n=w.navigator,
off=n.doNotTrack=="1"||w.doNotTrack=="1"||n.globalPrivacyControl===true,K="mentazia_ai",cur=null,st=null,
H=${JSON.stringify(HOSTS)},U=${JSON.stringify(UTMS)};
try{st=w.sessionStorage;cur=JSON.parse(st.getItem(K)||"null")}catch(e){}
function bare(h){return String(h||"").toLowerCase().replace(/^www\\./,"")}
function send(ev){if(off)return;var b=JSON.stringify({site:site,events:[ev]});
try{if(n.sendBeacon&&n.sendBeacon(api,new Blob([b],{type:"text/plain"})))return}catch(e){}
try{fetch(api,{method:"POST",body:b,keepalive:true,mode:"cors",credentials:"omit",headers:{"Content-Type":"text/plain"}})}catch(e){}}
function rid(){return w.crypto&&crypto.randomUUID?crypto.randomUUID():Math.random().toString(36).slice(2)+Date.now().toString(36)}
var ref="",host="";try{var r=new URL(d.referrer);ref=r.origin;host=bare(r.hostname)}catch(e){}
var utm=bare(new URLSearchParams(location.search).get("utm_source")),fromAi=U.indexOf(utm)>=0;
for(var i=0;i<H.length;i++)if(host==H[i]||host.slice(-H[i].length-1)=="."+H[i])fromAi=true;
if(!off&&fromAi&&!cur){cur={v:rid()};try{st.setItem(K,JSON.stringify(cur))}catch(e){}
send({type:"visit",id:"v:"+cur.v,referrer:ref,url:location.pathname+(utm?"?utm_source="+encodeURIComponent(utm):""),visitId:cur.v})}
function m(cmd,p){if(cmd!="conversion"||!cur||!p||!p.name)return;
send({type:"conversion",id:"c:"+cur.v+":"+String(p.id||Date.now()).slice(0,80),visitId:cur.v,name:String(p.name).slice(0,64),
value:Number(p.value)||0,currency:p.currency?String(p.currency).slice(0,3):undefined})}
var q=(w.mentazia&&w.mentazia.q)||[];w.mentazia=m;for(var j=0;j<q.length;j++)m.apply(null,q[j]);
})(window,document);
`;
}
