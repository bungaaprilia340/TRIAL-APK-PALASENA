(function () {
  var top = document.querySelector('.top');
  if (!top) return;
  top.insertAdjacentHTML('afterbegin', `<svg class="ahero-bg" viewBox="0 100 1600 400" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
<defs><pattern id="pine" width="30" height="50" patternUnits="userSpaceOnUse"><path class="pine-shape" d="M15 3L24 22H19L26 38H4L11 22H6Z"/></pattern></defs>
<g class="stars"><circle cx="520" cy="125" r="1.6"/><circle cx="700" cy="112" r="1.4"/><circle cx="860" cy="150" r="1.6"/><circle cx="1000" cy="118" r="1.4"/><circle cx="600" cy="190" r="1.3"/><circle cx="760" cy="215" r="1.2"/><circle cx="940" cy="180" r="1.4"/><circle cx="1150" cy="140" r="1.6"/><circle cx="1400" cy="125" r="1.4"/><circle cx="60" cy="140" r="1.3"/><circle cx="360" cy="120" r="1.4"/><circle cx="1500" cy="170" r="1.3"/></g>
<circle class="sun" cx="150" cy="175" r="20"/>
<g class="cloud-w w1"><ellipse cx="0" cy="140" rx="60" ry="11"/><ellipse cx="38" cy="130" rx="36" ry="11"/></g>
<g class="cloud-w w2"><ellipse cx="0" cy="200" rx="48" ry="9"/><ellipse cx="30" cy="192" rx="28" ry="9"/></g>
<polygon class="pm-a" points="0,500 0,300 80,250 170,200 250,235 330,165 420,240 500,270 580,300 680,330 780,345 900,335 1000,300 1100,265 1180,220 1280,150 1370,225 1450,200 1530,250 1600,230 1600,500"/>
<polyline class="rim" points="250,235 330,165"/><polyline class="rim" points="1180,220 1280,150"/>
<polygon class="pm-b" points="0,500 0,370 120,320 240,365 360,335 470,380 580,400 700,430 820,440 940,430 1060,410 1180,380 1300,330 1420,370 1540,335 1600,350 1600,500"/>
<rect class="trees" x="0" y="420" width="560" height="80" fill="url(#pine)"/><rect class="trees" x="1040" y="420" width="560" height="80" fill="url(#pine)"/>
</svg>`);
})();
