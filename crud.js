(function () {
  const JAB = { anggota: 'Anggota', ketum: 'Ketua Umum', sekretaris: 'Sekretaris', bendahara: 'Bendahara', pembina: 'Pembina' };
  document.body.insertAdjacentHTML('beforeend', `
<dialog id="dlg">
  <form id="ef" class="dlg-in" autocomplete="off">
    <h2 id="dTitle">Edit data anggota</h2>
    <div class="fgrid">
      <div class="full"><label>Nama lengkap</label><input id="eNama" required maxlength="60"></div>
      <div><label>Username</label><input id="eUser" required maxlength="20" autocapitalize="none" spellcheck="false" autocomplete="off"></div>
      <div><label id="ePwLabel">Password</label><input id="ePw" type="password" maxlength="72" autocomplete="new-password"></div>
      <div><label>Nama rimba</label><input id="eRimba" maxlength="40"></div>
      <div><label>Jabatan</label><select id="eJab"></select></div>
      <div><label>Kelas</label><input id="eKelas" maxlength="20" placeholder="contoh: XI RPL 1"></div>
      <div><label>Angkatan</label><input id="eAng" inputmode="numeric" maxlength="2" placeholder="contoh: 21"></div>
      <div><label>NIS</label><input id="eNis" maxlength="20" placeholder="contoh: 1803/063/187"></div>
      <div><label>NISN</label><input id="eNisn" inputmode="numeric" maxlength="20"></div>
    </div>
    <div class="err" id="eErr"></div>
    <div class="dlg-actions"><button type="button" class="ghost" id="cancel">Batal</button><button type="submit">Simpan</button></div>
  </form>
</dialog>
<dialog id="del">
  <div class="dlg-in">
    <h2>Hapus anggota</h2>
    <p>Hapus <b id="delName"></b> dari PALASENA? Akun beserta datanya dihapus permanen dan tidak bisa dikembalikan.</p>
    <div class="err" id="dErr"></div>
    <div class="dlg-actions"><button type="button" class="ghost" id="dCancel">Batal</button><button type="button" class="danger-fill" id="dOk">Hapus</button></div>
  </div>
</dialog>`);

  const $ = (i) => document.getElementById(i);
  const send = (url, method, body) => fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  let editing = null, delTarget = null, done = () => {};

  function openForm(a, me, cb) {            // a = null berarti tambah anggota
    editing = a; done = cb || (() => {});
    $('dTitle').textContent = a ? 'Edit data anggota' : 'Tambah anggota';
    $('eNama').value = a?.nama || ''; $('eUser').value = a?.username || ''; $('ePw').value = '';
    $('ePwLabel').textContent = a ? 'Password baru' : 'Password';
    $('ePw').required = !a; $('ePw').placeholder = a ? 'Kosongkan jika tidak diubah' : 'Minimal 6 karakter';
    $('eRimba').value = a?.nama_rimba || ''; $('eKelas').value = a?.kelas || '';
    $('eAng').value = a?.angkatan ?? ''; $('eNis').value = a?.nis || ''; $('eNisn').value = a?.nisn || '';
    const j = $('eJab'); j.textContent = '';
    Object.entries(JAB).forEach(([v, l]) => { const o = document.createElement('option'); o.value = v; o.textContent = l; if (v === (a ? a.role : 'anggota')) o.selected = true; j.append(o); });
    j.disabled = !!a && a.id === me;
    $('eErr').textContent = '';
    $('dlg').showModal();
  }
  function openDel(a, cb) {
    delTarget = a; done = cb || (() => {});
    $('delName').textContent = a.nama; $('dErr').textContent = '';
    $('del').showModal();
  }

  $('cancel').onclick = () => $('dlg').close();
  $('dCancel').onclick = () => $('del').close();
  $('dlg').addEventListener('click', (e) => { if (e.target === $('dlg')) $('dlg').close(); });
  $('del').addEventListener('click', (e) => { if (e.target === $('del')) $('del').close(); });

  $('ef').onsubmit = async (e) => {
    e.preventDefault();
    const body = { nama: $('eNama').value, username: $('eUser').value, nama_rimba: $('eRimba').value, kelas: $('eKelas').value, nis: $('eNis').value, nisn: $('eNisn').value, angkatan: $('eAng').value };
    if ($('ePw').value) body.password = $('ePw').value;
    if (!$('eJab').disabled) body.role = $('eJab').value;
    const r = editing ? await send('/api/anggota/' + editing.id, 'PATCH', body) : await send('/api/anggota', 'POST', body);
    const d = await r.json();
    if (r.ok) { $('dlg').close(); done(); } else $('eErr').textContent = d.error || 'Gagal menyimpan';
  };
  $('dOk').onclick = async () => {
    const r = await send('/api/anggota/' + delTarget.id, 'DELETE');
    const d = await r.json();
    if (r.ok) { $('del').close(); done(); } else $('dErr').textContent = d.error || 'Gagal menghapus';
  };

  window.Crud = { add: (cb) => openForm(null, 0, cb), edit: (a, me, cb) => openForm(a, me, cb), remove: (a, cb) => openDel(a, cb) };
})();
