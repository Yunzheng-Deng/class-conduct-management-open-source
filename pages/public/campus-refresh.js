// Artwork lives in a shadow tree so its SVG references and palette stay local.
const artwork=`<style>
:host{position:fixed;left:50%;transform:translateX(-50%);width:min(100%,520px);pointer-events:none;z-index:45;overflow:hidden;border-radius:0 0 18px 18px}
:host([hidden]){display:none}
#sky{height:100%;overflow:hidden;position:relative}
#scene{position:absolute;width:100%;bottom:0;left:0}
#message{position:absolute;top:6px;left:50%;transform:translateX(-50%);padding:3px 12px;border-radius:20px;background:#ffffffed;color:#193735;font:600 12px/18px system-ui;max-width:90%;width:max-content;text-align:center}
#sky{background:linear-gradient(var(--top),var(--mid) 54%,var(--low));isolation:isolate}
#sun>circle:first-child{opacity:.24}#sun>circle:nth-child(2){filter:drop-shadow(0 1px 4px #34446630)}
#rays{stroke-width:3}#scene{height:174px}
:host([data-mode="5"]) #windows rect{fill:#ffdf86}
:host([data-mode="5"]) #cloud,:host([data-mode="5"]) #birds,:host([data-mode="5"]) #rays,:host([data-mode="6"]) #birds{display:none}
:host([data-mode="6"]) #cloud{opacity:.93}
:host([data-mode="6"]) #rays{opacity:.42}
:host([data-mode="2"]) #grove circle{fill:#ffb3cb}
:host([data-mode="3"]) #grove circle{fill:#ffc343}
:host([data-mode="7"]) #grove circle{fill:#e6f6ff}
#sky #gate path[fill="#23585c"]{fill:var(--accent)}
#sky #wall stop:last-child{stop-color:#e7e4db}
</style><div id="sky"><svg id="scene" viewBox="0 0 420 174" preserveAspectRatio="none">
<defs><radialGradient id="shine"><stop stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<pattern id="win" width="14" height="17" patternUnits="userSpaceOnUse"><rect x="3" y="2" width="6" height="10" rx="1" fill="white" opacity=".42"/></pattern>
<g id="tree"><rect x="-2" width="4" height="36"/><ellipse cy="-1" rx="10" ry="20"/></g></defs>
<g id="atmos"></g><g id="sun"><circle r="70" fill="url(#shine)"/><circle r="19" fill="#fff"/><path id="moon" fill="#fff" d="M7 -20A21 21 0 1 0 20 9A18 18 0 0 1 7 -20"/><g id="rays" stroke="white" stroke-width="4" stroke-linecap="round"></g></g>
<g id="cloud" fill="white" opacity=".65"><path d="M14 51q1-7 16-7a14 14 0 0 1 27-3q13-2 17 10Z M330 73q1-8 16-8a17 17 0 0 1 33 0q12-3 19 8Z"/></g>
<defs>
<linearGradient id="wall" x2="0" y2="1"><stop stop-color="#f8fffc"/><stop offset="1" stop-color="#d2eee7"/></linearGradient>
<pattern id="windows" width="6" height="7" patternUnits="userSpaceOnUse"><rect width="4" height="4.5" rx=".5" fill="var(--e)"/><path d="M1 0v4" stroke="var(--c)" stroke-width=".6"/></pattern>
<pattern id="rail" width="5" height="12" patternUnits="userSpaceOnUse"><path d="M0 0L5 12M5 0L0 12" stroke="var(--e)" stroke-width=".9"/></pattern>
<g id="gate">
<path fill="var(--b)" d="M0 114H31V146H24V121H9V146H0Z"/>
<path fill="var(--e)" d="M32 79H87V148H32Z" fill-rule="evenodd"/><path fill="var(--c)" d="M46 87H80V110H46Z"/>
<path fill="var(--b)" d="M46 87H80V110H46Z"/><path fill="var(--e)" d="M51 110V101L67 96V110"/>
<path fill="var(--a)" fill-rule="evenodd" d="M29 77H82V148H29Z M40 87H72V110H40Z"/>
<path fill="var(--e)" d="M29 77H82V82H29Z M40 124H72V148H40Z"/>
<path d="M42 126H70V147H42Z" fill="#23585c"/><path d="M49 126V147M56 126V147M63 126V147M42 133H70" stroke="var(--b)" stroke-width="1"/>
<path d="M21 69H95L83 77H31Z" fill="var(--e)"/><path d="M21 69H95" stroke="var(--a)" stroke-width="2"/>
<path d="M86 135H135V147H86Z" fill="url(#rail)" stroke="var(--e)"/>
</g>
<g id="grove"><path stroke="var(--e)" stroke-width="2" d="M0 0V-24M14 0V-30M27 0V-20"/><g fill="var(--a)"><circle cy="-18" r="8"/><circle cx="14" cy="-25" r="10"/><circle cx="27" cy="-15" r="7"/></g><path d="M-8 0Q0-18 12-8Q27-22 35 0" fill="var(--e)"/></g>
</defs>
<g id="birds" stroke="var(--e)" stroke-width="1.6" fill="none"><path d="M0 0q5-2 9 4q2-6 9-6M25 -11q4-1 6 3q2-5 7-5M44 5q4-1 6 3q3-4 7-4"/></g><g id="far" fill="var(--b)"><path d="M0 116Q50 66 103 95T214 99T350 92T420 92V174H0Z"/>
<path d="M72 135V109H110V98H157V135M263 135V98H310V109H350V135" fill="var(--a)"/>
<path d="M80 128V113H116V103H153V128M267 128V103H304V113H340V128" fill="url(#windows)"/>
</g>
<g id="school">
<path fill="var(--a)" fill-rule="evenodd" d="M142 130V66Q210 59 278 66V130Z M199 78H221V100H199Z"/>
<path d="M144 69Q210 62 276 69" stroke="var(--e)" stroke-width="2" fill="none"/>
<path fill="url(#windows)" fill-rule="evenodd" d="M147 73H273V123H147Z M195 73H225V103H195Z"/>
<path fill="var(--e)" d="M198 73H222V78H198Z"/>
<rect x="120" y="101" width="180" height="24" fill="url(#wall)" rx="5"/>
<rect x="124" y="105" width="172" height="15" fill="var(--e)" rx="2"/>
<path fill="url(#wall)" d="M169 126V97H251V126Z"/>
<path fill="var(--e)" d="M176 126V102H244V126Z"/>
<path fill="var(--c)" d="M181 126V106H239V126Z"/>
<path fill="url(#windows)" d="M186 126V109H234V126Z"/>
<path fill="var(--e)" d="M200 126V116H220V126Z"/>
<path stroke="var(--e)" d="M210 126V85"/><path id="flag" fill="#ec9470"/>
<path fill="var(--c)" d="M0 127H420V174H0Z"/><path fill="url(#wall)" d="M161 127H259L335 170H85Z"/>
<path stroke="var(--b)" d="M151 130H269M144 133H276M135 137H285"/>
<use href="#grove" transform="translate(99 133) scale(.83)"/><use href="#grove" transform="translate(130 130) scale(.56)"/><use href="#grove" transform="translate(321 133) scale(-.83 .83)"/><use href="#grove" transform="translate(290 130) scale(-.56 .56)"/>
</g>
<g id="front">
<use href="#gate"/><use href="#gate" transform="translate(420 0) scale(-1 1)"/>
<use href="#grove" transform="translate(-7 149) scale(1.12)"/><use href="#grove" transform="translate(427 149) scale(-1.12 1.12)"/>
<path fill="var(--b)" d="M0 151H420V174H0Z"/><path fill="var(--c)" d="M0 156H420V166H0Z"/>
<path d="M0 168H420" stroke="white" opacity=".7"/>
<rect x="114" y="134" width="192" height="24" rx="1" fill="url(#wall)" stroke="var(--b)"/>
<g id="gate-name" role="img" aria-label="宜春职业技术学院" transform="translate(121 138) scale(.285 .34)"><defs><path id="letters" fill="#80571a" stroke="#80571a" stroke-width=".3" stroke-linejoin="round" d="M106 4h3v1H106ZM275 4h1v1H275ZM513 4h2v1H513ZM105 5h5v1H105ZM195 5h4v1H195ZM274 5h3v1H274ZM353 5h2v1H353ZM512 5h5v1H512ZM519 5h5v1H519ZM595 5h3v1H595ZM20 6h7v1H20ZM104 6h6v1H104ZM195 6h4v1H195ZM274 6h4v1H274ZM280 6h3v1H280ZM352 6h5v1H352ZM507 6h3v1H507ZM512 6h6v1H512ZM519 6h6v1H519ZM593 6h6v1H593ZM20 7h10v1H20ZM104 7h14v1H104ZM195 7h5v1H195ZM267 7h1v1H267ZM274 7h10v1H274ZM352 7h5v1H352ZM429 7h1v1H429ZM506 7h5v1H506ZM512 7h6v1H512ZM520 7h6v1H520ZM593 7h7v1H593ZM20 8h10v1H20ZM104 8h14v1H104ZM195 8h5v1H195ZM265 8h5v1H265ZM274 8h11v1H274ZM353 8h5v1H353ZM425 8h6v1H425ZM507 8h11v1H507ZM520 8h6v1H520ZM593 8h8v1H593ZM21 9h11v1H21ZM104 9h15v1H104ZM191 9h1v1H191ZM196 9h4v1H196ZM265 9h5v1H265ZM273 9h5v1H273ZM279 9h6v1H279ZM353 9h5v1H353ZM425 9h7v1H425ZM507 9h11v1H507ZM520 9h6v1H520ZM581 9h8v1H581ZM594 9h7v1H594ZM23 10h17v1H23ZM102 10h16v1H102ZM184 10h5v1H184ZM190 10h3v1H190ZM196 10h4v1H196ZM265 10h5v1H265ZM273 10h12v1H273ZM342 10h2v1H342ZM353 10h5v1H353ZM424 10h4v1H424ZM429 10h3v1H429ZM436 10h8v1H436ZM507 10h19v1H507ZM578 10h11v1H578ZM594 10h7v1H594ZM23 11h19v1H23ZM97 11h19v1H97ZM181 11h12v1H181ZM196 11h4v1H196ZM266 11h5v1H266ZM273 11h12v1H273ZM287 11h1v1H287ZM341 11h3v1H341ZM353 11h5v1H353ZM423 11h5v1H423ZM429 11h4v1H429ZM435 11h10v1H435ZM508 11h17v1H508ZM577 11h12v1H577ZM594 11h15v1H594ZM12 12h2v1H12ZM24 12h18v1H24ZM95 12h15v1H95ZM113 12h1v1H113ZM178 12h17v1H178ZM196 12h4v1H196ZM267 12h4v1H267ZM273 12h15v1H273ZM340 12h5v1H340ZM352 12h6v1H352ZM421 12h7v1H421ZM429 12h5v1H429ZM436 12h9v1H436ZM501 12h5v1H501ZM508 12h4v1H508ZM513 12h2v1H513ZM516 12h9v1H516ZM577 12h12v1H577ZM592 12h3v1H592ZM597 12h13v1H597ZM10 13h5v1H10ZM20 13h23v1H20ZM94 13h20v1H94ZM172 13h14v1H172ZM188 13h12v1H188ZM204 13h2v1H204ZM263 13h8v1H263ZM272 13h17v1H272ZM339 13h6v1H339ZM352 13h9v1H352ZM420 13h7v1H420ZM429 13h5v1H429ZM437 13h8v1H437ZM500 13h6v1H500ZM508 13h3v1H508ZM513 13h11v1H513ZM579 13h4v1H579ZM584 13h26v1H584ZM9 14h23v1H9ZM34 14h9v1H34ZM95 14h6v1H95ZM102 14h12v1H102ZM170 14h15v1H170ZM188 14h7v1H188ZM196 14h4v1H196ZM203 14h4v1H203ZM262 14h27v1H262ZM339 14h6v1H339ZM352 14h4v1H352ZM357 14h5v1H357ZM419 14h8v1H419ZM429 14h5v1H429ZM439 14h5v1H439ZM501 14h6v1H501ZM508 14h3v1H508ZM513 14h11v1H513ZM579 14h4v1H579ZM584 14h15v1H584ZM600 14h9v1H600ZM9 15h15v1H9ZM30 15h3v1H30ZM34 15h8v1H34ZM102 15h13v1H102ZM169 15h16v1H169ZM188 15h6v1H188ZM196 15h5v1H196ZM204 15h4v1H204ZM263 15h25v1H263ZM339 15h6v1H339ZM352 15h4v1H352ZM357 15h6v1H357ZM418 15h8v1H418ZM429 15h6v1H429ZM501 15h23v1H501ZM579 15h18v1H579ZM599 15h10v1H599ZM8 16h10v1H8ZM24 16h15v1H24ZM98 16h11v1H98ZM110 16h6v1H110ZM173 16h5v1H173ZM179 16h7v1H179ZM188 16h13v1H188ZM204 16h5v1H204ZM259 16h2v1H259ZM263 16h4v1H263ZM268 16h11v1H268ZM339 16h6v1H339ZM352 16h4v1H352ZM357 16h6v1H357ZM416 16h9v1H416ZM429 16h7v1H429ZM502 16h23v1H502ZM579 16h28v1H579ZM8 17h7v1H8ZM21 17h12v1H21ZM99 17h9v1H99ZM110 17h7v1H110ZM175 17h4v1H175ZM180 17h5v1H180ZM188 17h12v1H188ZM204 17h6v1H204ZM254 17h16v1H254ZM272 17h7v1H272ZM339 17h6v1H339ZM351 17h12v1H351ZM414 17h11v1H414ZM428 17h9v1H428ZM443 17h3v1H443ZM502 17h23v1H502ZM578 17h9v1H578ZM588 17h13v1H588ZM7 18h7v1H7ZM20 18h10v1H20ZM101 18h17v1H101ZM175 18h10v1H175ZM188 18h13v1H188ZM205 18h5v1H205ZM252 18h26v1H252ZM339 18h7v1H339ZM349 18h12v1H349ZM413 18h6v1H413ZM421 18h27v1H421ZM503 18h4v1H503ZM508 18h3v1H508ZM513 18h13v1H513ZM578 18h9v1H578ZM588 18h5v1H588ZM594 18h8v1H594ZM7 19h8v1H7ZM19 19h12v1H19ZM102 19h16v1H102ZM174 19h11v1H174ZM188 19h7v1H188ZM197 19h4v1H197ZM204 19h6v1H204ZM250 19h12v1H250ZM265 19h13v1H265ZM332 19h5v1H332ZM338 19h21v1H338ZM412 19h6v1H412ZM420 19h13v1H420ZM435 19h13v1H435ZM503 19h4v1H503ZM508 19h3v1H508ZM513 19h10v1H513ZM526 19h3v1H526ZM578 19h9v1H578ZM588 19h5v1H588ZM595 19h9v1H595ZM7 20h8v1H7ZM18 20h5v1H18ZM25 20h6v1H25ZM98 20h14v1H98ZM174 20h11v1H174ZM187 20h8v1H187ZM197 20h13v1H197ZM250 20h8v1H250ZM266 20h12v1H266ZM330 20h16v1H330ZM349 20h8v1H349ZM411 20h6v1H411ZM419 20h14v1H419ZM438 20h9v1H438ZM503 20h4v1H503ZM508 20h3v1H508ZM512 20h3v1H512ZM518 20h4v1H518ZM525 20h6v1H525ZM578 20h4v1H578ZM583 20h5v1H583ZM589 20h4v1H589ZM595 20h10v1H595ZM8 21h7v1H8ZM18 21h4v1H18ZM25 21h6v1H25ZM95 21h18v1H95ZM174 21h4v1H174ZM180 21h29v1H180ZM267 21h11v1H267ZM330 21h16v1H330ZM350 21h6v1H350ZM410 21h6v1H410ZM417 21h18v1H417ZM439 21h6v1H439ZM504 21h7v1H504ZM512 21h19v1H512ZM578 21h4v1H578ZM584 21h4v1H584ZM590 21h3v1H590ZM596 21h9v1H596ZM8 22h6v1H8ZM18 22h13v1H18ZM95 22h10v1H95ZM109 22h4v1H109ZM174 22h33v1H174ZM264 22h14v1H264ZM331 22h11v1H331ZM343 22h2v1H343ZM351 22h8v1H351ZM409 22h6v1H409ZM416 22h5v1H416ZM427 22h9v1H427ZM439 22h5v1H439ZM504 22h27v1H504ZM577 22h5v1H577ZM585 22h4v1H585ZM591 22h2v1H591ZM595 22h11v1H595ZM9 23h5v1H9ZM17 23h14v1H17ZM94 23h11v1H94ZM110 23h4v1H110ZM174 23h31v1H174ZM264 23h14v1H264ZM333 23h11v1H333ZM351 23h10v1H351ZM412 23h9v1H412ZM427 23h10v1H427ZM440 23h3v1H440ZM504 23h13v1H504ZM520 23h11v1H520ZM577 23h5v1H577ZM586 23h20v1H586ZM10 24h3v1H10ZM17 24h14v1H17ZM95 24h3v1H95ZM100 24h5v1H100ZM110 24h6v1H110ZM174 24h21v1H174ZM199 24h5v1H199ZM264 24h14v1H264ZM338 24h5v1H338ZM351 24h10v1H351ZM413 24h10v1H413ZM426 24h11v1H426ZM440 24h4v1H440ZM504 24h11v1H504ZM519 24h10v1H519ZM577 24h5v1H577ZM587 24h18v1H587ZM17 25h5v1H17ZM25 25h6v1H25ZM99 25h7v1H99ZM110 25h8v1H110ZM174 25h4v1H174ZM180 25h15v1H180ZM199 25h5v1H199ZM264 25h15v1H264ZM338 25h5v1H338ZM351 25h10v1H351ZM412 25h5v1H412ZM418 25h5v1H418ZM426 25h11v1H426ZM440 25h4v1H440ZM493 25h4v1H493ZM499 25h1v1H499ZM504 25h6v1H504ZM512 25h11v1H512ZM577 25h5v1H577ZM589 25h14v1H589ZM17 26h6v1H17ZM24 26h7v1H24ZM98 26h25v1H98ZM174 26h4v1H174ZM179 26h17v1H179ZM199 26h5v1H199ZM265 26h14v1H265ZM338 26h5v1H338ZM351 26h2v1H351ZM356 26h5v1H356ZM412 26h4v1H412ZM418 26h4v1H418ZM426 26h3v1H426ZM430 26h7v1H430ZM440 26h4v1H440ZM492 26h14v1H492ZM510 26h11v1H510ZM577 26h5v1H577ZM593 26h9v1H593ZM17 27h14v1H17ZM97 27h29v1H97ZM174 27h22v1H174ZM199 27h5v1H199ZM268 27h11v1H268ZM337 27h6v1H337ZM344 27h3v1H344ZM351 27h1v1H351ZM353 27h1v1H353ZM356 27h5v1H356ZM412 27h4v1H412ZM418 27h4v1H418ZM426 27h3v1H426ZM430 27h3v1H430ZM434 27h3v1H434ZM440 27h5v1H440ZM492 27h12v1H492ZM506 27h14v1H506ZM577 27h5v1H577ZM592 27h10v1H592ZM614 27h2v1H614ZM17 28h14v1H17ZM96 28h33v1H96ZM174 28h10v1H174ZM186 28h10v1H186ZM199 28h5v1H199ZM269 28h10v1H269ZM334 28h28v1H334ZM412 28h4v1H412ZM418 28h4v1H418ZM426 28h3v1H426ZM430 28h3v1H430ZM440 28h5v1H440ZM492 28h9v1H492ZM505 28h14v1H505ZM520 28h2v1H520ZM577 28h6v1H577ZM592 28h4v1H592ZM597 28h4v1H597ZM613 28h3v1H613ZM17 29h5v1H17ZM25 29h6v1H25ZM96 29h9v1H96ZM109 29h6v1H109ZM117 29h13v1H117ZM174 29h10v1H174ZM186 29h10v1H186ZM199 29h5v1H199ZM268 29h11v1H268ZM333 29h31v1H333ZM412 29h4v1H412ZM418 29h4v1H418ZM425 29h4v1H425ZM430 29h4v1H430ZM440 29h5v1H440ZM492 29h7v1H492ZM508 29h9v1H508ZM520 29h6v1H520ZM577 29h6v1H577ZM591 29h4v1H591ZM597 29h4v1H597ZM614 29h2v1H614ZM17 30h6v1H17ZM25 30h6v1H25ZM95 30h11v1H95ZM109 30h6v1H109ZM119 30h11v1H119ZM174 30h10v1H174ZM186 30h10v1H186ZM200 30h4v1H200ZM266 30h8v1H266ZM275 30h3v1H275ZM332 30h12v1H332ZM345 30h3v1H345ZM354 30h12v1H354ZM412 30h4v1H412ZM418 30h4v1H418ZM425 30h3v1H425ZM429 30h5v1H429ZM440 30h6v1H440ZM492 30h5v1H492ZM512 30h15v1H512ZM577 30h6v1H577ZM590 30h5v1H590ZM597 30h4v1H597ZM613 30h4v1H613ZM17 31h15v1H17ZM94 31h4v1H94ZM100 31h7v1H100ZM108 31h7v1H108ZM126 31h3v1H126ZM174 31h10v1H174ZM186 31h10v1H186ZM200 31h4v1H200ZM266 31h13v1H266ZM332 31h4v1H332ZM339 31h4v1H339ZM346 31h5v1H346ZM354 31h14v1H354ZM413 31h2v1H413ZM418 31h4v1H418ZM425 31h9v1H425ZM440 31h6v1H440ZM493 31h4v1H493ZM512 31h15v1H512ZM578 31h5v1H578ZM590 31h5v1H590ZM597 31h3v1H597ZM613 31h4v1H613ZM17 32h18v1H17ZM93 32h4v1H93ZM100 32h15v1H100ZM172 32h6v1H172ZM180 32h4v1H180ZM186 32h3v1H186ZM191 32h5v1H191ZM201 32h4v1H201ZM268 32h14v1H268ZM332 32h4v1H332ZM339 32h4v1H339ZM346 32h13v1H346ZM361 32h10v1H361ZM418 32h4v1H418ZM427 32h6v1H427ZM440 32h6v1H440ZM495 32h1v1H495ZM512 32h15v1H512ZM578 32h5v1H578ZM589 32h5v1H589ZM597 32h4v1H597ZM613 32h4v1H613ZM17 33h20v1H17ZM92 33h5v1H92ZM100 33h15v1H100ZM170 33h6v1H170ZM180 33h4v1H180ZM186 33h5v1H186ZM192 33h5v1H192ZM201 33h4v1H201ZM269 33h15v1H269ZM331 33h5v1H331ZM339 33h4v1H339ZM346 33h12v1H346ZM362 33h9v1H362ZM418 33h4v1H418ZM430 33h3v1H430ZM439 33h7v1H439ZM511 33h16v1H511ZM579 33h4v1H579ZM588 33h6v1H588ZM597 33h4v1H597ZM610 33h7v1H610ZM17 34h5v1H17ZM25 34h6v1H25ZM32 34h6v1H32ZM91 34h6v1H91ZM100 34h6v1H100ZM109 34h6v1H109ZM170 34h5v1H170ZM179 34h5v1H179ZM186 34h5v1H186ZM192 34h5v1H192ZM202 34h3v1H202ZM262 34h5v1H262ZM269 34h4v1H269ZM276 34h8v1H276ZM331 34h6v1H331ZM339 34h4v1H339ZM347 34h10v1H347ZM364 34h7v1H364ZM420 34h1v1H420ZM438 34h7v1H438ZM510 34h12v1H510ZM580 34h4v1H580ZM587 34h6v1H587ZM597 34h20v1H597ZM17 35h23v1H17ZM90 35h6v1H90ZM100 35h6v1H100ZM109 35h6v1H109ZM170 35h3v1H170ZM179 35h5v1H179ZM186 35h11v1H186ZM202 35h4v1H202ZM260 35h7v1H260ZM269 35h4v1H269ZM278 35h7v1H278ZM331 35h7v1H331ZM339 35h4v1H339ZM348 35h8v1H348ZM366 35h3v1H366ZM436 35h8v1H436ZM509 35h4v1H509ZM517 35h5v1H517ZM581 35h2v1H581ZM588 35h4v1H588ZM598 35h18v1H598ZM17 36h24v1H17ZM90 36h6v1H90ZM100 36h15v1H100ZM179 36h5v1H179ZM186 36h11v1H186ZM202 36h4v1H202ZM259 36h8v1H259ZM269 36h5v1H269ZM280 36h5v1H280ZM331 36h12v1H331ZM350 36h4v1H350ZM435 36h7v1H435ZM506 36h16v1H506ZM599 36h13v1H599ZM614 36h2v1H614ZM5 37h36v1H5ZM88 37h6v1H88ZM100 37h15v1H100ZM179 37h5v1H179ZM186 37h4v1H186ZM203 37h5v1H203ZM259 37h5v1H259ZM265 37h2v1H265ZM269 37h5v1H269ZM281 37h4v1H281ZM332 37h10v1H332ZM436 37h3v1H436ZM506 37h15v1H506ZM602 37h3v1H602ZM4 38h37v1H4ZM87 38h6v1H87ZM100 38h15v1H100ZM179 38h5v1H179ZM203 38h5v1H203ZM259 38h5v1H259ZM267 38h7v1H267ZM335 38h7v1H335ZM507 38h14v1H507ZM5 39h19v1H5ZM30 39h11v1H30ZM87 39h5v1H87ZM109 39h5v1H109ZM180 39h3v1H180ZM204 39h4v1H204ZM260 39h3v1H260ZM268 39h6v1H268ZM337 39h5v1H337ZM509 39h10v1H509ZM6 40h3v1H6ZM110 40h3v1H110ZM205 40h2v1H205ZM261 40h2v1H261ZM270 40h4v1H270ZM338 40h3v1H338ZM512 40h5v1H512Z"/></defs><use href="#letters"/><use href="#letters" transform="translate(0 -0.85)" color="#c38a27"/></g>
<rect x="105" y="157" width="210" height="6" rx="3" fill="var(--e)"/><path d="M110 157H310" stroke="var(--a)" stroke-width="3" stroke-linecap="round"/>
</g><g id="weather"></g></svg></div><span id="message" role="status"></span>`;

export function nextScene(previous,random=Math.random){
  return previous<0?Math.floor(random()*8):(previous+1+Math.floor(random()*7))%8;
}

export function createCampusRefresh(host){
  const root=host.attachShadow({mode:'open'});
  root.innerHTML=artwork;
  const $=id=>root.getElementById(id),tr=(id,s)=>$(id).setAttribute('transform',s);
  const colors=[
  '漫波晨曦 65b8aa a2d6c7 d6f2ec 388478 215c56 419e9e 87cdbe ffeabb',
  '晴空白昼 538bcb 8bc4e8 c4e5fe 305f99 244f81 2776cd 63b9f1 cbeafa',
  '樱花春日 d97999 f9b5c9 ffe2ea 99436c 873958 b85e96 f19bb8 ffd8b9',
  '银杏金秋 ce8332 edb357 ffe7b4 875025 743911 508e99 f2af43 ffdf82',
  '橙紫黄昏 a85773 e08576 ffc5aa 5c345f 592851 59419a ef755e ffc368',
  '月色星夜 445790 647ab1 b8c6eb 1b2b55 26335d 0c1637 273875 8574b6',
  '烟雨青灰 68818c 9bb3b8 ccdbe0 354d57 304950 425469 81939d bbd0cd',
  '冰蓝冬雪 7b9fd3 bcd8f6 e7f5ff 465e8c 344879 546596 91b9d9 e9f6ff'
  ];
  let mode=0,particles=[];
  function season(i){
   mode=i;host.dataset.mode=i;
   $('moon').style.display=i===5?'':'none';
   $('sun').querySelectorAll('circle').forEach(n=>n.style.display=i===5?'none':'');
   $('atmos').innerHTML=i===0?'<path fill="white" opacity=".27" d="M0 94Q90 51 209 89T420 82V112H0Z"/>':i===4?'<path fill="#ffb682" opacity=".56" d="M0 70L180 57L90 70Z M230 81L420 64V72Z"/>':'';
   const snow=i===7?'<path d="M21 68H95M325 68H399M143 66Q210 59 277 66M116 133H304" fill="none" stroke="white" stroke-width="4" stroke-linecap="round"/>':'';
   const shapes=['','','<ellipse rx="3.4" ry="1.8" fill="#ffe8f0" stroke="#ef88a7" stroke-width=".5"/>','<path d="M0 4Q-11-4 0-4Q10-4 0 4" fill="#ffe268" stroke="#b47121" stroke-width=".5"/>','','<path d="M0 -3L.7 -.7L3 0L.7 .7L0 3L-.7 .7L-3 0L-.7 -.7Z" fill="white"/>','<path d="M0 0l-3 9" stroke="#e5f2ff" stroke-width="1"/>','<circle r="1.65" fill="white"/>'];
   $('weather').innerHTML=snow;
   const layer=i===5?$('atmos'):$('weather');
   layer.innerHTML+=Array.from({length:[0,0,24,19,0,42,68,63][i]},()=>'<g>'+shapes[i]+'</g>').join('');
   particles=[...layer.children].filter(n=>n.tagName==='g');
  }
  function flutter(t){
   particles.forEach((el,k)=>{
   let x=(k*137.23+13)%420,h=(k*73.7+17)%180,z=.55+(k%6)*.1;
   if(mode===5){h=h%90;z*=.8+.35*Math.sin(t*.004+k)}
   else if(mode===6){h=(h+t*.25)%180;x=(x+420-h/3)%420;el.style.opacity=.55}
   else{h=(h+t*z*.038)%180;x+=Math.sin(h*.05+k)*11}
   if(h>128&&x>107&&x<311)el.style.opacity=0;else if(mode!==6)el.style.opacity=1;
   el.setAttribute('transform','translate('+x+' '+h+') scale('+z+') rotate('+([2,3].includes(mode)?h*3:0)+')')
   })
  }
  $('rays').innerHTML=Array.from({length:12},(_,i)=>'<path d="M0 -24v-5" transform="rotate('+i*30+')"/>').join('');

  function draw(height,t=0){
   const y=height;const p=Math.min(1,y/150),r=1-p;
   flutter(t+600*p);tr('sun','translate('+(307-54*r)+' '+((mode===4?67+Math.min(22,t*.012):54)+107*r*r+2*Math.sin(t/350))+') scale('+(1-.36*r)+')');tr('rays','rotate('+(p*110+t*.085)+')');
   tr('far','translate(0 '+r*32+')');tr('school','translate(0 '+r*50+')');tr('front','translate(0 '+r*99+')');tr('cloud','translate('+(r*-50+Math.min(80,t*.007))+' '+r*50+')');tr('birds','translate('+(88-r*104+Math.min(200,t*.022))+' '+(56+42*r-6*Math.sin(t/390))+')');
   $('flag').setAttribute('d','M210 86q5 '+(-5+3*Math.sin(t/125+p*7))+' 11 0v6q-6-3-11 0Z')
  }
  let previous=-1,frame=0,content,height=0,maxHeight=0;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  function begin(){
    previous=nextScene(previous);
    season(previous);
    const [, ...palette]=colors[previous].split(' ');
    ['a','b','c','e','accent','top','mid','low'].forEach((key,j)=>host.style.setProperty('--'+key,'#'+palette[j]));
    content=document.getElementById('content');
    const top=Math.max(0,document.querySelector('.topbar')?.getBoundingClientRect().bottom||0);
    host.style.top=top+'px';
    maxHeight=Math.min(186,innerWidth*.45,innerHeight*.36);
    $('scene').style.height=maxHeight+'px';
    host.hidden=false;
  }
  function paint(h,t=0){
    if(height!==h){
      height=h;
      host.style.height=h+'px';
      if(content)content.style.marginTop=h+'px';
    }
    draw(160*h/maxHeight,reduced.matches?0:t);
  }
  function show(distance,message){
    if(host.hidden)begin();
    if($('message').textContent!==message)$('message').textContent=message;
    paint(maxHeight*Math.min(1,distance/72));
  }
  function spin(){
    const start=performance.now();
    const tick=now=>{
      const elapsed=now-start;
      paint(maxHeight,elapsed);
      if(!reduced.matches)frame=requestAnimationFrame(tick);
    };
    tick(start);
  }
  function hide(){
    cancelAnimationFrame(frame);
    if(content)content.style.removeProperty('margin-top');
    content=null;
    height=0;
    host.hidden=true;
    $('message').textContent='';
  }
  function settle(){
    cancelAnimationFrame(frame);
    if(reduced.matches||host.hidden){hide();return}
    const start=performance.now(),from=height;
    const tick=now=>{
      const u=Math.min(1,(now-start)/320);
      if(u===1){hide();return}
      paint(from*(1-u*u*(3-2*u)));
      frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
  }
  return {show,spin,hide,settle};
}
