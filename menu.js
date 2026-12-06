(function () {
  var $ = function (i) { return document.getElementById(i); };
  var mount = $('akunmount');
  if (!mount) return;
  var LABEL = { anggota: 'Anggota', ketum: 'Ketua Umum', sekretaris: 'Sekretaris', bendahara: 'Bendahara', pembina: 'Pembina', admin: 'Admin' };
  mount.innerHTML =
    '<button type="button" class="sm ghost akun" id="akun" aria-haspopup="true">' +
    '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z"/></svg>' +
    '<span class="txt">Akun</span><svg class="ico" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg></button>' +
    '<div class="menu" id="menu"><div class="menu-head"><b id="mnName">…</b><span class="mut" id="mnRole"></span></div>' +
    '<a class="mi" href="/profil.html">Profil Saya</a><a class="mi" href="/dashboard.html">Dashboard</a>' +
    '<button type="button" class="mi" id="out">Keluar</button></div>';
  $('akun').onclick = function (e) { e.stopPropagation(); $('menu').classList.toggle('open'); };
  document.addEventListener('click', function () { $('menu').classList.remove('open'); });
  $('out').onclick = async function () { await fetch('/api/logout', { method: 'POST' }); location.href = '/'; };
  fetch('/api/me').then(function (r) { if (r.status === 401) { location.href = '/'; return null; } return r.json(); })
    .then(function (u) { if (!u) return; $('mnName').textContent = u.nama; $('mnRole').textContent = LABEL[u.role] || ''; });
})();
