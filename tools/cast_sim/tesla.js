// Each paint has eight body highlights and shadows, shared by the side view,
// rear view and the circular swatches. Space Gray is the simulator default.
const paints={
  gray:["Space Gray",["#343840","#afb7c1","#535a65","#9098a4","#5d646f","#30343d","#626a78","#242830"]],
  white:["Pearl White",["#b1b8c3","#ffffff","#e6eaf0","#ffffff","#f6f7fa","#bfc6d0","#fcfdff","#939ba6"]],
  silver:["Quicksilver",["#828a93","#f5f7fa","#a6adb6","#e9edf1","#bfc4cb","#828894","#d3d7db","#747980"]],
  black:["Diamond Black",["#0c0d11","#767983","#1b1d22","#50535a","#22252a","#090b0f","#32343c","#08090c"]],
  frost:["Frost Blue",["#6d849e","#eefaff","#9cbad3","#dbf2ff","#accbe6","#6385a9","#b6d6ef","#48607a"]],
  blue:["Marine Blue",["#091940","#648ddd","#123d87","#406fba","#164592","#071f55","#2254a7","#071634"]],
  red:["Ultra Red",["#74121c","#f55b60","#ad071a","#f04249","#b90e25","#770717","#c31529","#5c0814"]]
};
function teslaOptions(params,saved=new URLSearchParams()) {
  const legacy=params.get("design");
  const model=params.get("model")??(["8","10"].includes(legacy)?"y":legacy==="9"?"3":saved.get("model"));
  const background=params.get("background")??(legacy==="8"?"night":["9","10"].includes(legacy)?"studio":saved.get("background"));
  const paint=params.get("paint")??saved.get("paint");
  return {model:model==="y"?"y":"3",background:background==="night"?"night":"studio",
    paint:Object.hasOwn(paints,paint)?paint:"gray"};
}
function savedTeslaOptions() {
  return teslaOptions(new URLSearchParams(location.search),new URLSearchParams(localStorage.getItem("sim.tesla")||""));
}

// Original elevations. Units in the side views are 10 mm. Axle spacing,
// overhangs and heights follow the Tesla manual tables linked in README.
function alloyWheel(x,y,r,modelY) {
  const blades=Array.from({length:modelY?7:10},(_,i)=>
    `<g transform="rotate(${i*360/(modelY?7:10)})">
      <path fill="url(#rim)" d="${modelY?
        'M-4-4-10-23-3-25 0-15 9-23 11-21 5-4Z':
        'M-3-3-9-22-4-24 1-12 4-24 7-24 4-4Z'}"/>
      <path fill="#1b2026" d="M-2-5-6-20-3-19 2-5Z"/>
      <path d="M-3-5-8-22" fill="none" stroke="#ccd0d5" stroke-width=".5"/>
    </g>`).join("");
  return `<g transform="translate(${x} ${y}) scale(${r/34})">
    <circle r="34" fill="url(#tyre)"/><circle r="31.7" fill="none" stroke="#48494c" stroke-width=".35"/>
    <circle r="27" fill="#0e1012" stroke="#55585d" stroke-width=".7"/>
    <circle r="21.5" fill="url(#brake)" stroke="#434449"/>
    <path d="M-17-12Q-24-2-18 12L-14 10-12-10Z" fill="${modelY?"#55575a":"#ae2125"}"/>
    ${blades}<circle r="25" fill="none" stroke="url(#rim)" stroke-width="1.4"/>
    <circle r="6.8" fill="#26282e" stroke="#565860" stroke-width=".6"/>
    <path fill="#c8c9ce" d="M-3.4-2Q0-3.2 3.4-2L2.7-1 1-1.4 0 3.8-1-1.4-2.7-1Z"/>
  </g>`;
}

function sideView(modelY,paint) {
  const length=modelY?479:472, height=modelY?162.4:144;
  const x=modelY?88.9:86.8, r=modelY?36.5:33.5, rear=x+(modelY?289:287.5);
  const profile=modelY?
    'M0 118 2 108 2 94Q6 90 16 86C40 71 80 58 118 54L160 30C204 3 233 0 279 0 356 0 411 28 464 39L477 40 474 50 469 54 475 74 476 97 479 103 477 124 458 136 415 144 127 146 9 140 0 134 3 129Z':
    'M0 119 3 109 0 88Q22 67 73 56L120 50 165 25Q208 0 284 0C353 0 402 23 453 36L467 37 465 45 470 53 467 60 471 80 472 104 466 122 448 128 412 132 20 130 1 125Z';
  const glass=modelY?
    'M134 61Q197 3 267 5C328 4 369 14 404 26Q393 39 362 43L134 61Z':
    'M134 56Q198 3 278 5C336 5 372 16 399 26Q386 37 353 40Z';
  return `<svg class="vehicle profile" viewBox="-18 -10 515 194" aria-hidden="true">
  <defs>
    <linearGradient id="bodywork" x2=".018" y2="1">
      ${[0,.07,.32,.446,.48,.75,.91,1].map((stop,i)=>'<stop offset="'+stop+'" stop-color="'+paint[i]+'"/>').join("")}
    </linearGradient>
    <linearGradient id="reflection" x2=".92" y2=".15">
      <stop stop-color="#fff" stop-opacity=".64"/><stop offset=".44" stop-color="#fff" stop-opacity=".05"/>
      <stop offset=".87" stop-color="#fff" stop-opacity=".32"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="side-glass" x2=".2" y2="1"><stop stop-color="#1a1d21"/><stop offset=".22" stop-color="#40444a"/><stop offset=".6" stop-color="#63696f"/><stop offset="1" stop-color="#262a32"/></linearGradient>
    <linearGradient id="rim" x2=".8" y2=".7"><stop stop-color="#91959a"/><stop offset=".26" stop-color="#55585c"/><stop offset=".5" stop-color="#a8acb1"/><stop offset=".82" stop-color="#383c42"/><stop offset="1" stop-color="#62656a"/></linearGradient>
    <linearGradient id="tyre" x2=".15" y2="1"><stop stop-color="#151517"/><stop offset=".7" stop-color="#242529"/><stop offset="1" stop-color="#0e0e10"/></linearGradient>
    <linearGradient id="brake"><stop stop-color="#404147"/><stop offset=".5" stop-color="#151619"/><stop offset="1" stop-color="#58595e"/></linearGradient>
    <radialGradient id="floor"><stop stop-opacity=".61"/><stop offset=".77" stop-opacity=".29"/><stop offset="1" stop-opacity="0"/></radialGradient>
    <clipPath id="body-outline"><path d="${profile}"/></clipPath>
  </defs>
  <g transform="translate(0 ${(163-height)/2})">
  <ellipse cx="237" cy="${height-1}" rx="256" ry="11" fill="url(#floor)"/>
  <ellipse cx="235" cy="${height}" rx="211" ry="4" fill="url(#floor)"/>
  <g clip-path="url(#body-outline)">
    <path d="${profile}" fill="url(#bodywork)" stroke="#33232b" stroke-width=".6"/>
    <path fill="url(#reflection)" opacity=".55" d="M4 89Q45 60 126 53L404 20 482 36 483 64 427 45 367 47 152 65 99 59Q70 54 4 89"/>
    <path fill="#fff" opacity=".33" d="M52 66Q94 50 154 55L383 38Q436 34 467 42L357 44 150 62Q122 50 52 66"/>
    <path d="M119 52 165 25Q224-10 317 2L301 4Q225 0 175 28L132 55Z" fill="#383d44"/>
    <path d="M120 51 178 22Q227-3 295 1" fill="none" stroke="#b6c6cf" stroke-width="1.5"/>
    <path d="${glass}" fill="url(#side-glass)" stroke="#15171b" stroke-width="3"/>
    <path d="M149 49Q221-15 361 17Q241-8 149 49" fill="#b0bdc9" opacity=".48"/>
    <path d="M264 6 281 6 275 46 253 48ZM351 15 363 18 358 40 346 40Z" fill="#1d2026"/>
    <path d="M281 9Q318 9 348 17L345 39 277 43ZM366 21 392 27 364 35Z" fill="#b0bac5" opacity=".14"/>
    <path d="M146 62Q173 76 239 68L372 48 358 95 156 114Z" fill="#000" opacity=".075"/>
    <path d="${modelY?'M141 129 341 105 329 139 142 142Z':'M141 110 342 96 314 114 285 118 152 120Z'}" fill="url(#reflection)" opacity=".44"/>
    <path d="${modelY?'M137 58Q128 85 136 144M263 48Q252 96 256 142M364 43Q380 54 358 79L319 140':'M137 53Q131 74 140 120L295 118Q314 116 324 102L369 48 364 39M263 46Q255 87 258 119'}" fill="none" stroke="#130c12" stroke-opacity=".56" stroke-width=".7"/>
    <path d="M121 62 133 61 128 67Z" fill="#101318"/>
    <path d="M157 56 150 53Q151 41 165 43L172 50 171 55Z" fill="url(#bodywork)" stroke="#333" stroke-width=".7"/>
    <path d="M147 55 172 52 171 56 151 59Z" fill="#24262a"/>
    <path d="${modelY?'M231 66 250 64 252 62M338 59 357 56 359 54':'M227 61 246 59 248 57M332 55 352 53 354 51'}" stroke="#24252a" stroke-linecap="round" fill="none" stroke-width="2.2"/>
    ${modelY?
    '<path d="M0 92 47 78 33 88Z M6 101 33 98 28 108 10 108Z" fill="#242831"/><path d="M2 92 39 81" stroke="#faffff" stroke-width="1.8"/><path d="M425 52 476 53 468 69 444 66Z" fill="#262932"/><path d="M439 58H470" stroke="#b62730" stroke-width="2"/><path d="M0 133 129 140 352 136 443 126 468 100 481 99V153H0Z" fill="#2d2e30"/>':
    '<path d="M3 88Q24 70 55 68L38 79Z" fill="#2c3038"/><path d="M9 85 37 73 27 80Z" fill="#eaf3ff"/><path d="M6 111 16 104 12 119 5 119Z" fill="#1b1c21"/><path d="M424 45 470 46 469 62 447 60Z" fill="#351820"/><path d="M431 49 463 50 456 55 443 55Z" fill="#f84240"/><path d="M0 121 55 127 406 128 449 120 472 99V137H0Z" fill="#242426"/>'}
    ${[x,rear].map(cx=>'<circle cx="'+cx+'" cy="'+(height-r)+'" r="'+(r+6)+'" fill="#0c0d10" stroke="'+(modelY?'#343639':paint[7])+'" stroke-width="'+(modelY?5:1.4)+'"/>').join("")}
  </g>
  ${alloyWheel(x,height-r,r,modelY)}${alloyWheel(rear,height-r,r,modelY)}
  </g></svg>`;
}

function nightRoad(modelY,paint) {
  return `<svg class="night-road" viewBox="0 0 1200 510" preserveAspectRatio="none" aria-hidden="true">
  <defs>
    <linearGradient id="tarmac" x2="0" y2="1"><stop stop-color="#283444"/><stop offset="1" stop-color="#0a0d13"/></linearGradient>
    <linearGradient id="path" x2="0" y2="1"><stop stop-color="#489bff"/><stop offset=".55" stop-color="#1769d2" stop-opacity=".65"/><stop offset="1" stop-color="#123789" stop-opacity=".05"/></linearGradient>
    <linearGradient id="mark" x2="0" y2="1"><stop stop-color="#b5c7dc"/><stop offset="1" stop-color="#384556"/></linearGradient>
  </defs>
  <path fill="#202a39" d="M0 95 106 68 148 73 230 55 354 101 409 88 530 112 697 110 766 90 834 83 947 49 1011 61 1094 38 1200 66V510H0Z"/>
  <path fill="#131924" d="M0 76 220 116 354 105 510 123 704 123 873 107 953 90 1073 84 1200 50V510H0Z"/>
  <path fill="url(#tarmac)" d="M565 122H634L1520 510H-320Z"/>
  <path fill="url(#path)" d="M597 122H603L855 510H345Z"/>
  <path fill="url(#mark)" d="M591 124 207 510H176ZM609 124 993 510H1024Z"/>
  <path fill="url(#mark)" d="M550 141 533 151H538L553 141ZM490 177 447 205H454L495 177ZM358 257 246 329H267L368 257ZM77 430-45 510H0L103 430Z"/>
  <path fill="url(#mark)" d="M650 141 667 151H662L647 141ZM710 177 753 205H746L705 177ZM842 257 954 329H933L832 257ZM1123 430 1245 510H1200L1097 430Z"/>
  </svg>
  ${rearElevation(modelY,paint)}`;
}

// Rear elevations use a common 340-unit body width. Reflect details around
// the vehicle centreline so highlights and lamp signatures meet exactly.
function bothSides(detail) {
  return detail+'<g transform="scale(-1 1)">'+detail+'</g>';
}
function rearElevation(modelY,paint) {
  const height=modelY?276:253;
  const shell=modelY?
    'M-169 218Q-174 152-164 123L-150 89Q-148 84-127 71L-110 17Q-107 6-98 5Q0-6 98 5Q107 6 110 17L127 71Q148 84 150 89L164 123Q174 152 169 218Q168 236 151 239H-151Q-168 236-169 218Z':
    'M-169 175Q-174 120-161 102L-148 78Q-145 75-131 70L-111 19Q-108 8-100 7Q0-6 100 7Q108 8 111 19L131 70Q145 75 148 78L161 102Q174 120 169 175Q168 213 151 222L131 225H-131L-151 222Q-168 213-169 175Z';
  function gradient(id,stops,horizontal=false) {
    return '<linearGradient id="'+id+'" x2="'+(horizontal?1:0)+'" y2="'+(horizontal?0:1)+'">'+
      stops.map(([offset,color,alpha=1])=>'<stop offset="'+offset+'" stop-color="'+color+'" stop-opacity="'+alpha+'"/>').join("")+
      '</linearGradient>';
  }
  const [shade,sky,mid,gloss,base,low,light,dark]=paint;
  const belt=modelY?159:150;
  const plateY=modelY?196:106;
  return `<svg class="vehicle rear" viewBox="-199 -8 398 ${height+40}" aria-hidden="true">
    <defs>
      ${gradient("enamel",[[0,mid],[.13,low],[.28,gloss],[.32,base],[.41,shade],[.56,mid],[.67,light],[.68,base],[.88,low],[1,dark]])}
      ${gradient("shoulders",[[0,"#070c1a",.86],[.05,"#071321",.37],[.15,"#e2f0ff",.22],[.27,"#15233d",.12],[.5,"#060e23",.34],[.73,"#15233d",.12],[.85,"#e2f0ff",.22],[.95,"#071321",.37],[1,"#070c1a",.86]],true)}
      ${gradient("deck",[[0,sky],[.08,gloss],[.22,mid],[.77,shade],[1,dark]])}
      ${gradient("window",[[0,"#35425a"],[.23,"#1c2535"],[.31,"#101725"],[.88,"#070b12"],[1,"#172330"]])}
      ${gradient("bumper",[[0,base],[.05,mid],[.43,low],[1,dark]])}
      ${gradient("diffuser",[[0,"#070a0f"],[.15,"#242832"],[.4,"#141820"],[.66,"#10141a"],[.72,"#242831"],[1,"#05070c"]])}
      ${gradient("tyre-rear",[[0,"#05070c"],[.2,"#171c23"],[.82,"#0c0f16"],[1,"#020306"]],true)}
      ${gradient("lens",[[0,"#030409"],[.43,"#11141c"],[.88,"#2f3340"],[1,"#080912"]])}
      ${gradient("led",[[0,"#76020f"],[.28,"#ff1c32"],[.52,"#ff5a62"],[.75,"#ff1832"],[1,"#9d0719"]])}
      <radialGradient id="ground-shadow"><stop stop-color="#020408"/><stop offset=".7" stop-color="#020408" stop-opacity=".83"/><stop offset="1" stop-color="#020408" stop-opacity="0"/></radialGradient>
      <radialGradient id="tail-shine"><stop stop-color="#ff293d" stop-opacity=".66"/><stop offset="1" stop-color="#e20025" stop-opacity="0"/></radialGradient>
      <clipPath id="rear-shell"><path d="${shell}"/></clipPath>
    </defs>
    <ellipse cy="${height-10}" rx="199" ry="32" fill="url(#ground-shadow)"/>
    <path d="M-148 ${height-53}H148L134 ${height-9}Q0 ${height-19} -134 ${height-9}Z" fill="#04070c"/>
    ${bothSides(`<ellipse cx="127" cy="${height+6}" rx="64" ry="15" opacity=".35" fill="url(#tail-shine)"/>
      <g transform="translate(0 ${height})">
        <path d="M119-67H169V-17Q169-1 162 0H128Q120 0 119-12Z" fill="url(#tyre-rear)"/>
        <path d="M130-28L131-2M138-28L139-2M149-28L150-2M158-28L159-2" stroke="#020409" opacity=".9" stroke-width="2"/>
      </g>
      <g transform="translate(0 ${modelY?0:1})">
        <path d="M128 76L132 70Q149 68 153 75L158 85Q158 91 143 91Z" fill="#060914"/>
        <path d="M134 72Q153 69 155 86L145 88Z" fill="url(#deck)"/>
      </g>`)}
    <g clip-path="url(#rear-shell)">
      <path d="${shell}" fill="url(#enamel)"/>
      <path d="M-174 ${belt+5}Q0 ${belt-7} 174 ${belt+5}V250H-174Z" fill="url(#bumper)"/>
      <path d="${shell}" fill="url(#shoulders)"/>
      ${bothSides(`<path d="M97 3Q105 42 110 62L129 73 107 5Z" fill="url(#deck)" opacity=".62"/>
        <path d="M109 15Q111 55 127 69L132 71Z" fill="#081323"/>
        <path d="M148 91Q153 98 151 ${belt-10}L169 ${belt-7}" fill="none" stroke="#090d18" opacity=".4"/>
        <path d="M105 8Q116 54 130 69L146 80" stroke="#dceaff" stroke-width="2" opacity=".4" fill="none"/>`)}
      ${modelY?modelYRear():model3Rear()}
      <path d="M-153 ${belt+4}Q0 ${belt-6} 153 ${belt+4}Q0 ${belt-3} -153 ${belt+4}" fill="#fff" opacity=".28"/>
      ${rearBumper(modelY)}
      <g transform="translate(0 ${plateY})">
        <rect x="-30" width="60" height="23" rx="3" fill="#03060a" opacity=".65"/>
        <rect x="-27" y="2" width="54" height="19" rx="2" fill="#19202b" stroke="#616974" stroke-width=".75"/>
        <path d="M-19 5H-17M17 5H19" stroke="#a4acb8" stroke-width="1.5"/>
        <path d="M-28-2H-16M16-2H28" stroke="#f0f6ff" opacity=".85"/>
      </g>
    </g>
    <path d="${shell}" fill="none" stroke="#b6daff" stroke-width="1.4" opacity=".38"/>
  </svg>`;
}

function rearBumper(modelY) {
  return `<g transform="translate(0 ${modelY?180:178}) scale(1 ${modelY?1:.77})">
    <path d="M-174 38L-148 40Q-137 0-118 0Q0-4 118 0Q137 0 148 40L174 38V68H-174Z" fill="#090d14"/>
    <path d="M-146 58Q-137 5-116 4Q0 1 116 4Q137 5 146 58Z" fill="url(#diffuser)"/>
    <path d="M-150 47Q-137 1-118 1Q0-2 118 1Q137 1 150 47" stroke="#69717c" stroke-width="2.5" fill="none" opacity=".72"/>
    <path d="M-143 54H-87C-74 54-73 39-58 39H58C73 39 74 54 87 54H143" stroke="#3d444e" stroke-width="2" fill="none"/>
    ${bothSides(`<path d="M65 5H113Q120 5 125 11L78 10Z" fill="#52101d"/>
      <path d="M70 6L116 7" stroke="#db3341" stroke-width="1.8"/>
      <path d="M57 42 61 58H56L54 42ZM20 42 22 58H18L17 42Z" fill="#030507"/>`)}
  </g>`;
}

function model3Rear() {
  return `<path d="M-100 4Q0-6 100 4L96 35Q95 45 78 46H-78Q-95 45-96 35Z" fill="url(#window)"/>
    <path d="M-98 16Q0 6 98 16M-95 37Q0 33 95 37" stroke="#74859b" opacity=".25" fill="none"/>
    <path d="M-138 75C-87 52 87 52 138 75L125 80Q0 70-125 80Z" fill="url(#deck)"/>
    <path d="M-139 75Q-102 58 0 58Q102 58 139 75Q92 61 0 61Q-92 61-139 75" fill="#e7f4ff" opacity=".7"/>
    <path d="M-115 99Q-112 138-96 138H96Q112 138 115 99M-132 97H132" fill="none" stroke="#0e1421" stroke-width="1.6" opacity=".78"/>
    <path d="M-103 97Q0 110 103 97" fill="#070b15" opacity=".75"/>
    <text x="4" y="91" text-anchor="middle" style="font:650 9px system-ui;letter-spacing:10px;fill:#ced4de;stroke:#111827;stroke-width:.6px;paint-order:stroke">TESLA</text>
    ${bothSides(`<path d="M73 76L138 75Q148 76 150 86L152 105H112L101 97H134L132 91Q131 87 123 87H72Z" fill="url(#lens)" stroke="#0b1018" stroke-width="2"/>
      <ellipse cx="119" cy="87" rx="61" ry="23" fill="url(#tail-shine)" opacity=".52"/>
      <path d="M73 82Q106 78 135 80Q142 80 143 87L145 101L111 100" stroke="#ee122a" stroke-width="7" fill="none" stroke-linejoin="round"/>
      <path d="M73 82Q106 79 135 81Q141 81 142 87L144 100L111 100" stroke="#ff9383" stroke-width="2.5" fill="none"/>
      <path d="M103 95H133L131 92H99Z" fill="#bbc5ce"/>
      <ellipse cx="138" cy="107" rx="26" ry="9" opacity=".42" fill="url(#tail-shine)"/>`)}`;
}

function modelYRear() {
  return `<path d="M-99 5Q0-6 99 5L96 58Q0 54-96 58Z" fill="url(#window)"/>
    <path d="M-99 19Q0 9 99 19M-97 37Q0 31 97 37" stroke="#8094b3" opacity=".24" fill="none"/>
    <path d="M-130 72Q-115 54 0 55Q115 54 130 72L143 84H-143Z" fill="url(#deck)"/>
    <path d="M-125 69Q-89 53 0 55Q89 53 125 69Q83 57 0 57Q-83 57-125 69" fill="#dceaff" opacity=".8"/>
    <path d="M-119 106L-115 181M119 106L115 181" stroke="#0a0d18" stroke-width="1.6" opacity=".82"/>
    <path d="M-149 92Q-149 83-138 82Q0 79 138 82Q149 83 149 92L151 107Q151 113 145 113H105L93 106H-93L-105 113H-145Q-151 113-151 107Z" fill="url(#lens)" stroke="#060a12" stroke-width="2"/>
    <path d="M-143 105L-140 92Q-138 85-127 85H127Q138 85 140 92L143 105L137 103Q132 91 124 91H-124Q-132 91-137 103Z" fill="#434651"/>
    <ellipse cy="93" rx="150" ry="17" fill="url(#tail-shine)"/>
    <path d="M-129 91Q-127 88-115 88Q0 85 115 88Q127 88 129 91L119 97Q0 100-119 97Z" fill="url(#led)"/>
    <path d="M-124 91Q0 87 124 91" stroke="#ff7a71" stroke-width="1.6" fill="none"/>
    <path d="M-138 106H138L143 109H-143Z" fill="#c0c8d7" opacity=".7"/>
    <text x="3" y="104" text-anchor="middle" style="font:650 6px system-ui;letter-spacing:8px;fill:#090b14">TESLA</text>
    <ellipse cy="113" rx="124" ry="12" fill="url(#tail-shine)" opacity=".21"/>`;
}

function teslaScene(options) {
  const modelY=options.model==="y",paint=paints[options.paint][1];
  const night=options.background==="night";
  const time='<div class="today"></div><div class="clock"></div>';
  const status='<div class="ev-status">Waiting for your phone</div>';
  return '<div class="'+(night?"drive":"studio")+'-time">'+time+status+'</div>'+
    (night?nightRoad(modelY,paint):sideView(modelY,paint));
}
