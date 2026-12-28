const fs=require('fs');const {chromium}=require('playwright');const W='/home/user/Log-Notes/web/';
const L=fs.readFileSync(W+'favicon.svg','utf8').match(/<path[^>]*d="([^"]+)"/)[1];
const tex=n=>'data:image/webp;base64,'+fs.readFileSync(W+'textures/'+n+'.webp').toString('base64');
const T='rotate(-6 60 60) translate(60 60) scale(S) translate(-62.4 -63.4)';
const path=(s,fill,x=0,y=0,extra='')=>`<g transform="translate(${x} ${y})"><path transform="${T.replace('S',s)}" d="${L}" fill="${fill}" ${extra}/></g>`;
const thick=(s,n,step,a,b)=>Array.from({length:n},(_,i)=>{const k=(n-i);return path(s,i===0?b:a,k*step,k*step)}).join('');
const defs=`<defs>
<linearGradient id="bg" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="#957FD0"/><stop offset=".55" stop-color="#7561AC"/><stop offset="1" stop-color="#54428A"/></linearGradient>
<linearGradient id="face" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#DDE4F6"/></linearGradient>
<linearGradient id="card" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FDFDFF"/><stop offset="1" stop-color="#E2DDF2"/></linearGradient>
<radialGradient id="lit" cx=".25" cy=".1" r="1"><stop offset="0" stop-color="#fff" stop-opacity=".34"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/></radialGradient>
<pattern id="weave" width="84" height="84" patternUnits="userSpaceOnUse"><image href="${tex('cloth')}" width="84" height="84"/></pattern>
<pattern id="grain" width="90" height="90" patternUnits="userSpaceOnUse"><image href="${tex('paper')}" width="90" height="90"/></pattern>
<filter id="b1" x="-30%" y="-30%" width="170%" height="170%"><feGaussianBlur stdDeviation="1.2"/></filter>
<filter id="b3" x="-30%" y="-30%" width="170%" height="170%"><feGaussianBlur stdDeviation="3.4"/></filter>
<filter id="ink" x="-5%" y="-5%" width="110%" height="110%"><feTurbulence type="fractalNoise" baseFrequency=".55" numOctaves="2" seed="4" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale=".6" result="d"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -7 5.9" result="m"/><feComposite in="d" in2="m" operator="in"/></filter></defs>`;
const cloth=`<rect width="120" height="120" fill="url(#bg)"/><rect width="120" height="120" fill="url(#weave)" style="mix-blend-mode:soft-light"/><rect width="120" height="120" fill="url(#weave)" opacity="1" style="mix-blend-mode:overlay"/><rect width="120" height="120" fill="url(#lit)"/>`;
const box=(i,r,a)=>`<rect x="${i}" y="${i}" width="${120-2*i}" height="${120-2*i}" rx="${r}" ${a} transform="rotate(-6 60 60)"/>`;
const at=(x,y,s)=>`<g transform="translate(${x} ${y})">${s}</g>`;
const D={
 a:`${cloth}${at(4,6,box(17,15,'fill="#1E1147" opacity=".62" filter="url(#b3)"'))}${at(1.6,1.8,box(17,15,'fill="#1E1147" opacity=".5" filter="url(#b1)"'))}
 ${at(1.8,1.8,box(17,15,'fill="#8F80BC"'))}${at(1.2,1.2,box(17,15,'fill="#B4A8D6"'))}${at(.6,.6,box(17,15,'fill="#D3CBE9"'))}
 ${box(17,15,'fill="url(#card)"')}${box(17,15,'fill="url(#grain)" style="mix-blend-mode:multiply" opacity=".8"')}${box(17.4,14.6,'fill="none" stroke="#fff" stroke-width=".8" opacity=".9"')}
 <g filter="url(#ink)">${box(22,10.5,'fill="none" stroke="#6A54A6" stroke-width="2"')}${path(1.06,'#6A54A6')}</g>`,
 b:`${cloth}${at(-.7,-.7,box(17,14,'fill="none" stroke="#2A1A58" stroke-width="3.4" opacity=".75"'))}${at(.8,.8,box(17,14,'fill="none" stroke="#C9BCF0" stroke-width="3.2" opacity=".75"'))}${box(17,14,'fill="none" stroke="#503E88" stroke-width="3"')}
 <g filter="url(#b3)" opacity=".7">${path(1.14,'#1A0D3F',5,7)}</g>${thick(1.14,9,.36,'#B3A3E0','#8370BC')}${path(1.14,'url(#face)')}<g style="mix-blend-mode:multiply" opacity=".7">${path(1.14,'url(#grain)')}</g>`,
 c:`<rect width="120" height="120" fill="url(#bg)"/><rect width="120" height="120" fill="url(#lit)"/>
 ${at(0,2.6,box(17,16,'fill="#1E1147" opacity=".4" filter="url(#b3)"'))}${box(17,16,'fill="#8571C2"')}${box(17,16,'fill="url(#lit)"')}${box(17.6,15.5,'fill="none" stroke="#fff" stroke-width="1.3" opacity=".55"')}
 <g filter="url(#b1)" opacity=".5">${path(1.1,'#1A0D3F',.6,2.6)}</g>${path(1.1,'url(#face)')}`};

const stamp=D.a.slice(cloth.length);
const S=(inner,wh)=>`<svg xmlns="http://www.w3.org/2000/svg" width="432" height="432" viewBox="${wh}" style="display:block;isolation:isolate">${defs}${inner}</svg>`;
(async()=>{const b=await chromium.launch();const go=async(h,f,sz=432,t=true)=>{const p=await b.newPage({viewport:{width:sz,height:sz}});await p.setContent(`<body style="margin:0;background:transparent">${h}</body>`);await p.waitForTimeout(400);await p.screenshot({path:f,omitBackground:t});await p.close()};
await go(S(cloth,"0 0 120 120"),'icon_cloth.png');
await go(S(stamp,"-30 -30 180 180"),'icon_stamp.png');
const u=f=>'data:image/png;base64,'+require('fs').readFileSync(f).toString('base64');
const lay=r=>`<div style="position:relative;width:288px;height:288px;overflow:hidden;border-radius:${r};margin:12px"><img src="${u('icon_cloth.png')}" style="position:absolute;left:-72px;top:-72px"><img src="${u('icon_stamp.png')}" style="position:absolute;left:-72px;top:-72px"></div>`;
await go(`<div style="display:flex;background:#e8edf5;width:640px;height:640px">${lay('50%')}${lay('28%')}</div>`,'preview.png',640);
await b.close()})();