/**
 * ============================================================================
 * INFORMA - Vercel Serverless API Gateway (Terhubung ke Supabase PostgreSQL & Storage)
 * ============================================================================
 * Environment Variables yang wajib diatur di Vercel Project Settings:
 * - SUPABASE_URL              : https://xxxx.supabase.co
 * - SUPABASE_SERVICE_ROLE_KEY : Service Role Key dari Supabase (Project Settings -> API)
 * - SESSION_SECRET            : (Opsional) Kunci acak penanda sesi HMAC
 */

const crypto = require('crypto');

function getEnvConfig() {
  var rawUrl = String(process.env.SUPABASE_URL || '').trim();
  var key = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!rawUrl || !key) {
    throw new Error('Konfigurasi SUPABASE_URL atau SUPABASE_SERVICE_ROLE_KEY belum diisi di Environment Variables Vercel.');
  }

  if (rawUrl.indexOf('supabase.com/dashboard') !== -1) {
    throw new Error('SUPABASE_URL salah: jangan pakai URL dashboard browser, gunakan Project URL berakhiran .supabase.co');
  }

  var url = rawUrl.replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
  try {
    url = new URL(url).origin;
  } catch (e) {
    throw new Error('Format SUPABASE_URL tidak valid. Harus berupa https://<id-project>.supabase.co');
  }

  if (key.indexOf('sb_publishable_') === 0) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY salah: Anda menempelkan Publishable key. Gunakan Secret key (sb_secret_...) atau Legacy service_role.');
  }
  if (key.split('.').length === 3) {
    try {
      var claims = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8'));
      if (claims && claims.role === 'anon') {
        throw new Error('SUPABASE_SERVICE_ROLE_KEY salah: Anda menempelkan kunci anon public. Ganti dengan kunci service_role.');
      }
    } catch (e) {
      if (e && e.message && e.message.indexOf('SUPABASE_SERVICE_ROLE_KEY salah') === 0) throw e;
    }
  }

  var secret = String(process.env.SESSION_SECRET || '').trim();
  if (!secret) {
    secret = crypto.createHmac('sha256', key).update('informa-session-key-v1').digest('hex');
  }
  return { url: url, key: key, secret: secret };
}

function buildSupabaseAuthHeaders(key, extraHeaders) {
  var base = { 'apikey': key };
  if (String(key).indexOf('sb_secret_') !== 0) {
    base['Authorization'] = 'Bearer ' + key;
  }
  return Object.assign(base, extraHeaders || {});
}

// ============================================================================
// WAKTU ASIA/JAKARTA (UTC+7) & UTILITAS DASAR
// ============================================================================
function getJakartaDateParts(dateObj) {
  var d = dateObj || new Date();
  var jkt = new Date(d.getTime() + 7 * 3600 * 1000);
  var yyyy = jkt.getUTCFullYear();
  var MM = String(jkt.getUTCMonth() + 1).padStart(2, '0');
  var dd = String(jkt.getUTCDate()).padStart(2, '0');
  var HH = String(jkt.getUTCHours()).padStart(2, '0');
  var mm = String(jkt.getUTCMinutes()).padStart(2, '0');
  var ss = String(jkt.getUTCSeconds()).padStart(2, '0');
  return { yyyy: String(yyyy), MM: MM, dd: dd, HH: HH, mm: mm, ss: ss };
}

function formatNowJakarta(pattern) {
  var p = getJakartaDateParts(new Date());
  if (pattern === 'yyyy-MM-dd') return p.yyyy + '-' + p.MM + '-' + p.dd;
  if (pattern === 'yyyy-MM') return p.yyyy + '-' + p.MM;
  if (pattern === 'yyyyMM') return p.yyyy + p.MM;
  if (pattern === 'HH:mm') return p.HH + ':' + p.mm;
  if (pattern === 'dd/MM/yyyy HH:mm') return p.dd + '/' + p.MM + '/' + p.yyyy + ' ' + p.HH + ':' + p.mm;
  return p.yyyy + '-' + p.MM + '-' + p.dd + ' ' + p.HH + ':' + p.mm + ':' + p.ss;
}

function parseJakartaMs(str) {
  if (!str) return Date.now();
  var ms = Date.parse(String(str).replace(' ', 'T') + '+07:00');
  return isNaN(ms) ? Date.now() : ms;
}

function hashPasswordSha256(plainText) {
  return crypto.createHash('sha256').update(String(plainText || ''), 'utf8').digest('hex');
}

function parseNumeric(val) {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  var cleaned = String(val).replace(/[^0-9.-]/g, '');
  var num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
}

function safeParseJsonArray(str) {
  if (Array.isArray(str)) return str;
  try {
    var arr = JSON.parse(str || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function haversineMeters(lat1, lon1, lat2, lon2) {
  var R = 6371000;
  var dLat = (lat2 - lat1) * Math.PI / 180;
  var dLon = (lon2 - lon1) * Math.PI / 180;
  var a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

// ============================================================================
// SUPABASE REST & STORAGE CLIENT (Tanpa Dependensi Eksternal)
// ============================================================================
async function sbFetch(path, options) {
  var env = getEnvConfig();
  var opts = options || {};
  var headers = buildSupabaseAuthHeaders(env.key, opts.headers);

  var res = await fetch(env.url + path, {
    method: opts.method || 'GET',
    headers: headers,
    body: opts.body
  });

  if (!res.ok) {
    var errText = await res.text();
    var msg = errText;
    try {
      var parsed = JSON.parse(errText);
      msg = parsed.message || parsed.error_description || parsed.error || errText;
    } catch (e) {}
    throw new Error('Database error (' + res.status + '): ' + msg);
  }

  var text = await res.text();
  var data = null;
  if (text) {
    try { data = JSON.parse(text); } catch (e) { data = text; }
  }
  return {
    data: data,
    contentRange: res.headers.get('content-range') || ''
  };
}

function buildQuery(params) {
  var parts = [];
  for (var k in params) {
    if (params.hasOwnProperty(k) && params[k] !== undefined && params[k] !== null && params[k] !== '') {
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(params[k])));
    }
  }
  return parts.length ? ('?' + parts.join('&')) : '';
}

async function sbSelect(table, params, withCount) {
  var qs = buildQuery(params || {});
  var headers = withCount ? { 'Prefer': 'count=exact' } : {};
  var res = await sbFetch('/rest/v1/' + table + qs, { method: 'GET', headers: headers });
  var total = Array.isArray(res.data) ? res.data.length : 0;
  if (withCount && res.contentRange && res.contentRange.indexOf('/') !== -1) {
    var totalPart = parseInt(res.contentRange.split('/')[1], 10);
    if (!isNaN(totalPart)) total = totalPart;
  }
  return { rows: Array.isArray(res.data) ? res.data : [], total: total };
}

async function sbInsert(table, payload) {
  var res = await sbFetch('/rest/v1/' + table, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Prefer': 'return=representation'
    },
    body: JSON.stringify(payload)
  });
  return Array.isArray(res.data) ? res.data[0] : res.data;
}

async function sbDelete(table, matchParams) {
  var qs = buildQuery(matchParams);
  await sbFetch('/rest/v1/' + table + qs, {
    method: 'DELETE',
    headers: { 'Prefer': 'return=representation' }
  });
  return true;
}

async function sbUpdate(table, matchParams, payload) {
  var qs = buildQuery(matchParams);
  var res = await sbFetch('/rest/v1/' + table + qs, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'Prefer': 'return=representation'
    },
    body: JSON.stringify(payload)
  });
  return Array.isArray(res.data) ? res.data : [];
}

async function sbUpsert(table, onConflictCol, payload) {
  var res = await sbFetch('/rest/v1/' + table + '?on_conflict=' + encodeURIComponent(onConflictCol), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Prefer': 'resolution=merge-duplicates,return=representation'
    },
    body: JSON.stringify(payload)
  });
  return Array.isArray(res.data) ? res.data[0] : res.data;
}

async function sbDelete(table, matchParams) {
  var qs = buildQuery(matchParams);
  await sbFetch('/rest/v1/' + table + qs, {
    method: 'DELETE',
    headers: { 'Prefer': 'return=representation' }
  });
  return true;
}

async function uploadBase64ToStorage(base64Data, defaultMime, objectPath, bucketName) {
  if (!base64Data) throw new Error('File tidak boleh kosong.');
  var env = getEnvConfig();
  var bucket = bucketName || 'informa-media';
  var mimeType = defaultMime || 'image/jpeg';
  var cleanBase64 = String(base64Data);

  var commaIdx = cleanBase64.indexOf(',');
  if (commaIdx !== -1) {
    var meta = cleanBase64.substring(0, commaIdx);
    var mimeMatch = meta.match(/data:([^;]+);base64/);
    if (mimeMatch && mimeMatch[1]) mimeType = mimeMatch[1];
    cleanBase64 = cleanBase64.substring(commaIdx + 1);
  }

  var buffer = Buffer.from(cleanBase64, 'base64');
  var safePath = String(objectPath || ('file_' + Date.now())).replace(/^\/+/, '');

  var res = await fetch(env.url + '/storage/v1/object/' + encodeURIComponent(bucket) + '/' + safePath, {
    method: 'POST',
    headers: buildSupabaseAuthHeaders(env.key, {
      'Content-Type': mimeType,
      'x-upsert': 'true'
    }),
    body: buffer
  });

  if (!res.ok) {
    var txt = await res.text();
    throw new Error('Gagal upload file ke Storage (' + res.status + '): ' + txt);
  }

  var publicUrl = env.url + '/storage/v1/object/public/' + encodeURIComponent(bucket) + '/' + safePath;
  return {
    publicUrl: publicUrl,
    lh3Url: publicUrl,
    driveUrl: publicUrl
  };
}

// ============================================================================
// TOKEN SESI STATELESS (HMAC-SHA256)
// ============================================================================
function signSessionToken(sessObj) {
  var env = getEnvConfig();
  var payload = Object.assign({}, sessObj, { exp: Date.now() + 12 * 3600 * 1000 });
  var encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  var sig = crypto.createHmac('sha256', env.secret).update(encoded).digest('base64url');
  return encoded + '.' + sig;
}

function verifySessionToken(token) {
  if (!token || String(token).indexOf('.') === -1) {
    throw new Error('Sesi berakhir. Silakan login kembali.');
  }
  var env = getEnvConfig();
  var parts = String(token).split('.');
  var encoded = parts[0];
  var sig = parts[1];
  var expected = crypto.createHmac('sha256', env.secret).update(encoded).digest('base64url');

  var a = Buffer.from(sig);
  var b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('Sesi tidak valid. Silakan login ulang.');
  }

  var decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  if (!decoded || !decoded.idKaryawan || (decoded.exp && Date.now() > decoded.exp)) {
    throw new Error('Sesi sudah kedaluwarsa. Silakan login kembali.');
  }
  return decoded;
}

async function getSessionUser(token) {
  var sess = verifySessionToken(token);
  var res = await sbSelect('data_karyawan', {
    select: '*',
    order: 'id_karyawan.asc'
  });
  var allRows = res.rows || [];
  var r = null;
  for (var i = 0; i < allRows.length; i++) {
    if (allRows[i].id_karyawan === sess.idKaryawan) {
      r = allRows[i];
      break;
    }
  }
  if (!r) throw new Error('Data pengguna tidak ditemukan.');
  if (r.status_akun !== 'Aktif') throw new Error('Akun Anda dinonaktifkan oleh Admin.');
  var user = mapEmployeeUser(r);
  var empLookup = buildEmployeeLookup(allRows);
  user.hasSubordinates = computeHasSubordinates(user, allRows, empLookup);
  return user;
}

function normalizeAccessLevel(rawLevel, fallbackPeran) {
  var lvl = String(rawLevel || '').trim().toLowerCase();
  if (lvl === 'admin') return 'Admin';
  if (lvl === 'atasan') return 'Atasan';
  if (lvl === 'karyawan') return 'Karyawan';

  var p = String(fallbackPeran || '').trim().toLowerCase();
  if (p.indexOf('[admin]') !== -1 || p === 'admin') return 'Admin';
  if (p.indexOf('[atasan]') !== -1 || p === 'atasan') return 'Atasan';
  if (p.indexOf('[karyawan]') !== -1 || p === 'karyawan') return 'Karyawan';
  return 'Karyawan';
}

function parseRoleAndAccess(peranRaw, aksesLevelCol) {
  var raw = String(peranRaw || 'Karyawan').trim() || 'Karyawan';
  var match = raw.match(/^(.*)\s+\[(Admin|Atasan|Karyawan)\]$/i);
  var cleanLabel = match ? match[1].trim() : raw;
  var encodedLevel = match ? match[2] : '';
  var colLow = String(aksesLevelCol || '').trim().toLowerCase();
  var cleanLow = (cleanLabel || '').toLowerCase();
  var aksesLevel = normalizeAccessLevel(aksesLevelCol || encodedLevel, raw);

  // Proteksi anti-downgrade jika kolom DB terisi DEFAULT 'Karyawan' saat migrasi SQL
  if ((cleanLow === 'admin' || cleanLow === 'admin hr') && (!colLow || colLow === 'karyawan')) {
    aksesLevel = 'Admin';
  } else if ((cleanLow === 'atasan' || cleanLow === 'atasan / supervisor') && (!colLow || colLow === 'karyawan')) {
    aksesLevel = 'Atasan';
  }

  return {
    peran: cleanLabel || 'Karyawan',
    aksesLevel: aksesLevel
  };
}

function buildEmployeeLookup(empRows) {
  var byKey = {};
  for (var i = 0; i < (empRows || []).length; i++) {
    var row = empRows[i];
    var idKey = String(row.id_karyawan || '').trim().toLowerCase();
    var userKey = String(row.username || '').trim().toLowerCase();
    var nameKey = String(row.nama_lengkap || '').trim().toLowerCase();
    if (idKey) byKey[idKey] = row;
    if (userKey && !byKey[userKey]) byKey[userKey] = row;
    if (nameKey && !byKey[nameKey]) byKey[nameKey] = row;
  }
  return {
    byKey: byKey,
    resolveEmp: function(ref) {
      var k = String(ref || '').trim().toLowerCase();
      if (!k) return null;
      if (byKey[k]) return byKey[k];
      var parenIdx = k.lastIndexOf('(');
      if (parenIdx > 0 && k.charAt(k.length - 1) === ')') {
        var inner = k.slice(parenIdx + 1, -1).trim();
        if (byKey[inner]) return byKey[inner];
        var prefix = k.slice(0, parenIdx).trim();
        if (byKey[prefix]) return byKey[prefix];
      }
      return null;
    },
    resolveDisplayName: function(ref) {
      var clean = String(ref || '').trim();
      if (!clean) return '-';
      var found = this.resolveEmp(clean);
      return found ? found.nama_lengkap : clean;
    }
  };
}

function getEffectiveSupervisorRef(requesterEmpRow, storedAtasanRef) {
  var liveRef = requesterEmpRow ? String(requesterEmpRow.id_atasan || '').trim() : '';
  if (liveRef) return liveRef;
  return String(storedAtasanRef || '').trim();
}

function isSupervisorMatch(approver, requesterEmpRow, storedAtasanRef, empLookup) {
  if (!approver) return false;
  if (requesterEmpRow && requesterEmpRow.id_karyawan === approver.idKaryawan) return false;
  var effectiveRef = getEffectiveSupervisorRef(requesterEmpRow, storedAtasanRef);
  if (!effectiveRef) {
    return approver.aksesLevel === 'Admin';
  }
  var resolvedSup = empLookup ? empLookup.resolveEmp(effectiveRef) : null;
  if (resolvedSup && resolvedSup.id_karyawan === approver.idKaryawan) return true;

  var lowRef = effectiveRef.toLowerCase();
  if (approver.idKaryawan && approver.idKaryawan.toLowerCase() === lowRef) return true;
  if (approver.username && approver.username.toLowerCase() === lowRef) return true;
  if (approver.namaLengkap && approver.namaLengkap.toLowerCase() === lowRef) return true;
  return false;
}

function computeHasSubordinates(user, allEmpRows, empLookup) {
  if (!user) return false;
  for (var i = 0; i < (allEmpRows || []).length; i++) {
    var row = allEmpRows[i];
    if (row.id_karyawan === user.idKaryawan) continue;
    var ref = String(row.id_atasan || '').trim();
    if (!ref) continue;
    if (isSupervisorMatch(user, row, ref, empLookup)) return true;
  }
  return false;
}

function canActAsSupervisor(user) {
  return !!(user && (user.aksesLevel === 'Admin' || user.aksesLevel === 'Atasan' || user.hasSubordinates));
}

// ============================================================================
// MAPPER KOLOM SNAKE_CASE -> CAMELCASE (Kompatibel Penuh dengan Frontend)
// ============================================================================
function mapEmployeeUser(r) {
  var roleInfo = parseRoleAndAccess(r.peran, r.akses_level);
  return {
    idKaryawan: r.id_karyawan,
    username: r.username,
    namaLengkap: r.nama_lengkap,
    peran: roleInfo.peran,
    aksesLevel: roleInfo.aksesLevel,
    jabatan: r.jabatan || '',
    departemen: r.departemen || '',
    idAtasan: r.id_atasan || '',
    idShift: r.id_shift || '',
    gajiTetap: parseNumeric(r.gaji_bulanan_tetap),
    fotoProfilUrl: r.foto_profil_url || '',
    statusAkun: r.status_akun,
    tanggalDibuat: r.tanggal_dibuat
  };
}

function mapShift(r) {
  return {
    idShift: r.id_shift,
    namaShift: r.nama_shift,
    jamMasuk: r.jam_masuk,
    jamPulang: r.jam_pulang,
    toleransiMenit: parseNumeric(r.toleransi_telat_menit),
    statusShift: r.status_shift
  };
}

function mapOffice(r, fallbackSlipPrefix) {
  if (!r) {
    return {
      namaPerusahaan: 'PT INFORMA SEJAHTERA INDONESIA',
      alamatKop: 'Jakarta',
      kontakKop: '-',
      logoKopUrl: '',
      latitude: -6.2246,
      longitude: 106.8096,
      radiusMeter: 150,
      storageBucket: 'informa-media',
      formatNoSlip: fallbackSlipPrefix || 'SLIP/HRD-INF/'
    };
  }
  return {
    namaPerusahaan: r.nama_perusahaan,
    alamatKop: r.alamat_kop,
    kontakKop: r.kontak_kop,
    logoKopUrl: r.logo_kop_url || '',
    latitude: parseFloat(r.latitude) || -6.2246,
    longitude: parseFloat(r.longitude) || 106.8096,
    radiusMeter: parseNumeric(r.radius_meter) || 150,
    storageBucket: r.storage_bucket || 'informa-media',
    formatNoSlip: (r.format_no_slip || fallbackSlipPrefix || 'SLIP/HRD-INF/').trim()
  };
}

function mapAttendance(r) {
  return {
    idAbsensi: r.id_absensi,
    tanggal: r.tanggal,
    idKaryawan: r.id_karyawan,
    namaKaryawan: r.nama_karyawan,
    namaShift: r.nama_shift,
    waktuMasuk: r.waktu_masuk,
    fotoMasukUrl: r.foto_masuk_url || '',
    latMasuk: r.lat_masuk || '',
    lngMasuk: r.lng_masuk || '',
    jarakMasukMeter: parseNumeric(r.jarak_masuk_meter),
    statusLokasiMasuk: r.status_lokasi_masuk || '',
    alasanMasukLuar: r.alasan_masuk_luar || '-',
    statusKehadiran: r.status_kehadiran || '',
    waktuPulang: r.waktu_pulang || '',
    fotoPulangUrl: r.foto_pulang_url || '',
    latPulang: r.lat_pulang || '',
    lngPulang: r.lng_pulang || '',
    jarakPulangMeter: parseNumeric(r.jarak_pulang_meter),
    statusLokasiPulang: r.status_lokasi_pulang || '',
    alasanPulangLuar: r.alasan_pulang_luar || '-',
    durasiMenit: parseNumeric(r.durasi_menit)
  };
}

function mapLeave(r) {
  return {
    idPengajuan: r.id_pengajuan,
    idKaryawan: r.id_karyawan,
    namaKaryawan: r.nama_karyawan,
    idAtasan: r.id_atasan || '',
    jenis: r.jenis,
    tanggalMulai: r.tanggal_mulai,
    tanggalSelesai: r.tanggal_selesai,
    keterangan: r.keterangan,
    lampiranUrl: r.lampiran_url || '',
    lampiranDriveUrl: r.lampiran_drive_url || r.lampiran_url || '',
    statusApproval: r.status_approval,
    catatanAtasan: r.catatan_atasan || '',
    tanggalPengajuan: r.tanggal_pengajuan,
    diprosesOleh: r.diproses_oleh || ''
  };
}

function mapOvertime(r) {
  return {
    idLembur: r.id_lembur,
    idKaryawan: r.id_karyawan,
    namaKaryawan: r.nama_karyawan,
    tanggalLembur: r.tanggal_lembur,
    jamMulai: r.jam_mulai,
    jamSelesai: r.jam_selesai,
    durasiMenit: parseNumeric(r.durasi_menit),
    alasan: r.alasan,
    statusApproval: r.status_approval,
    catatanAtasan: r.catatan_atasan || '',
    tanggalPengajuan: r.tanggal_pengajuan
  };
}

// ============================================================================
// HELPER BISNIS & GENERATOR ID SEKUENSIAL
// ============================================================================
async function generateNextId(table, idCol, prefix) {
  var ym = formatNowJakarta('yyyyMM');
  var fullPrefix = prefix + '-' + ym + '-';
  var query = { select: idCol };
  query[idCol] = 'like.' + fullPrefix + '*';

  var res = await sbSelect(table, query);
  var maxSeq = 0;
  for (var i = 0; i < res.rows.length; i++) {
    var idStr = String(res.rows[i][idCol] || '').trim();
    if (idStr.indexOf(fullPrefix) === 0) {
      var seq = parseInt(idStr.substring(fullPrefix.length), 10);
      if (!isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  var nextNum = maxSeq + 1;
  var padded = ('000' + nextNum).slice(-3);
  if (nextNum > 999) padded = String(nextNum);
  return fullPrefix + padded;
}

async function getOfficeConfig() {
  var results = await Promise.all([
    sbSelect('pengaturan_kantor', { kunci: 'eq.KANTOR_UTAMA', select: '*' }),
    sbSelect('pengumuman', { id_info: 'eq.INF-CFG-SLIP', select: 'isi_singkat' })
  ]);
  var row = results[0].rows[0];
  var fallbackPrefix = (results[1].rows[0] && results[1].rows[0].isi_singkat) || 'SLIP/HRD-INF/';
  return mapOffice(row, fallbackPrefix);
}

async function getShiftMap() {
  var res = await sbSelect('master_shift', { select: '*', order: 'id_shift.asc' });
  var map = {};
  var list = [];
  for (var i = 0; i < res.rows.length; i++) {
    var s = mapShift(res.rows[i]);
    map[s.idShift] = s;
    list.push(s);
  }
  return { map: map, list: list };
}

async function countPendingApprovals(user) {
  var empty = { cuti: 0, lembur: 0, total: 0, items: [] };
  if (!canActAsSupervisor(user)) return empty;

  var results = await Promise.all([
    sbSelect('data_karyawan', { select: 'id_karyawan,username,nama_lengkap,id_atasan' }),
    sbSelect('pengajuan_cuti', { status_approval: 'eq.Menunggu', select: 'id_pengajuan,id_karyawan,nama_karyawan,id_atasan,jenis,tanggal_mulai,tanggal_pengajuan', order: 'tanggal_pengajuan.desc' }),
    sbSelect('pengajuan_lembur', { status_approval: 'eq.Menunggu', select: 'id_lembur,id_karyawan,nama_karyawan,id_atasan,tanggal_lembur,jam_mulai,jam_selesai,tanggal_pengajuan', order: 'tanggal_pengajuan.desc' })
  ]);

  var empLookup = buildEmployeeLookup(results[0].rows);
  var cutiRows = results[1].rows;
  var lemburRows = results[2].rows;

  var cutiCount = 0;
  var lemburCount = 0;
  var items = [];

  for (var i = 0; i < cutiRows.length; i++) {
    var cr = cutiRows[i];
    var reqEmp = empLookup.resolveEmp(cr.id_karyawan);
    if (isSupervisorMatch(user, reqEmp, cr.id_atasan, empLookup)) {
      cutiCount++;
      if (items.length < 15) {
        items.push({
          type: 'leave',
          id: cr.id_pengajuan,
          namaKaryawan: cr.nama_karyawan,
          label: cr.jenis + ' (' + cr.tanggal_mulai + ')',
          tanggalPengajuan: cr.tanggal_pengajuan || ''
        });
      }
    }
  }

  for (var j = 0; j < lemburRows.length; j++) {
    var lr = lemburRows[j];
    var reqEmpL = empLookup.resolveEmp(lr.id_karyawan);
    if (isSupervisorMatch(user, reqEmpL, lr.id_atasan, empLookup)) {
      lemburCount++;
      if (items.length < 20) {
        items.push({
          type: 'overtime',
          id: lr.id_lembur,
          namaKaryawan: lr.nama_karyawan,
          label: 'Lembur (' + lr.tanggal_lembur + ' ' + lr.jam_mulai + '-' + lr.jam_selesai + ')',
          tanggalPengajuan: lr.tanggal_pengajuan || ''
        });
      }
    }
  }

  return {
    cuti: cutiCount,
    lembur: lemburCount,
    total: cutiCount + lemburCount,
    items: items
  };
}

async function buildTeamStatusList(currentUser) {
  var todayStr = formatNowJakarta('yyyy-MM-dd');
  var results = await Promise.all([
    sbSelect('data_karyawan', { status_akun: 'eq.Aktif', select: '*', order: 'id_karyawan.asc' }),
    sbSelect('log_absensi', { or: '(tanggal.eq.' + todayStr + ',waktu_pulang.eq.)', select: '*', order: 'waktu_masuk.asc' }),
    sbSelect('pengajuan_cuti', { status_approval: 'eq.Disetujui', tanggal_mulai: 'lte.' + todayStr, tanggal_selesai: 'gte.' + todayStr, select: '*' })
  ]);

  var empRows = results[0].rows;
  var absRows = results[1].rows;
  var cutiRows = results[2].rows;

  var absTodayMap = {};
  for (var i = 0; i < absRows.length; i++) {
    absTodayMap[absRows[i].id_karyawan] = mapAttendance(absRows[i]);
  }

  var leaveTodayMap = {};
  for (var j = 0; j < cutiRows.length; j++) {
    leaveTodayMap[cutiRows[j].id_karyawan] = cutiRows[j].jenis;
  }

  var empLookup = buildEmployeeLookup(empRows);

  var list = [];
  var counts = { hadir: 0, bekerja: 0, cuti: 0, belumMasuk: 0, total: 0 };

  for (var k = 0; k < empRows.length; k++) {
    var er = empRows[k];
    var absObj = absTodayMap[er.id_karyawan] || null;
    var leaveJenis = leaveTodayMap[er.id_karyawan] || '';
    var roleInfo = parseRoleAndAccess(er.peran, er.akses_level);

    var statusHarian = 'Belum Masuk';
    var statusBadge = 'absent';
    if (absObj) {
      if (!absObj.waktuPulang) {
        statusHarian = 'Sedang Bekerja';
        statusBadge = 'working';
        counts.hadir++;
        counts.bekerja++;
      } else {
        statusHarian = 'Hadir (Pulang)';
        statusBadge = 'present';
        counts.hadir++;
      }
    } else if (leaveJenis) {
      statusHarian = leaveJenis;
      statusBadge = 'leave';
      counts.cuti++;
    } else {
      counts.belumMasuk++;
    }
    counts.total++;

    list.push({
      idKaryawan: er.id_karyawan,
      namaLengkap: er.nama_lengkap,
      peran: roleInfo.peran,
      aksesLevel: roleInfo.aksesLevel,
      jabatan: er.jabatan || '',
      departemen: er.departemen || '',
      idAtasan: er.id_atasan || '',
      namaAtasan: empLookup.resolveDisplayName(er.id_atasan),
      fotoUrl: er.foto_profil_url || (absObj ? absObj.fotoMasukUrl : ''),
      statusHarian: statusHarian,
      statusBadge: statusBadge,
      waktuMasuk: absObj ? absObj.waktuMasuk : '',
      waktuPulang: absObj ? absObj.waktuPulang : '',
      statusKehadiran: absObj ? absObj.statusKehadiran : '',
      statusLokasiMasuk: absObj ? absObj.statusLokasiMasuk : '',
      fotoMasukUrl: absObj ? absObj.fotoMasukUrl : ''
    });
  }

  if (currentUser && currentUser.aksesLevel === 'Atasan') {
    list.sort(function(a, b) {
      var aSup = empLookup.resolveEmp(a.idAtasan);
      var bSup = empLookup.resolveEmp(b.idAtasan);
      var aDirect = (a.idAtasan === currentUser.idKaryawan || (aSup && aSup.id_karyawan === currentUser.idKaryawan)) ? 0 : 1;
      var bDirect = (b.idAtasan === currentUser.idKaryawan || (bSup && bSup.id_karyawan === currentUser.idKaryawan)) ? 0 : 1;
      return aDirect - bDirect;
    });
  }

  return { list: list, counts: counts };
}

async function buildHomePayload(user) {
  var todayStr = formatNowJakarta('yyyy-MM-dd');
  var results = await Promise.all([
    getOfficeConfig(),
    getShiftMap(),
    sbSelect('log_absensi', { id_karyawan: 'eq.' + user.idKaryawan, or: '(waktu_pulang.eq.,tanggal.eq.' + todayStr + ')', select: '*', order: 'waktu_masuk.desc' }),
    sbSelect('pengumuman', { status_aktif: 'eq.Aktif', select: '*', order: 'id_info.asc' }),
    buildTeamStatusList(user),
    countPendingApprovals(user)
  ]);

  var office = results[0];
  var shifts = results[1];
  var userShift = shifts.map[user.idShift] || (shifts.list[0] || {
    idShift: '', namaShift: 'Office Shift', jamMasuk: '09:00', jamPulang: '18:00', toleransiMenit: 15
  });

  var absRows = results[2].rows;
  var activeAttendance = null;
  var todayAttendance = null;
  for (var i = 0; i < absRows.length; i++) {
    if (!absRows[i].waktu_pulang && !activeAttendance) {
      activeAttendance = mapAttendance(absRows[i]);
    } else if (!todayAttendance && absRows[i].tanggal === todayStr) {
      todayAttendance = mapAttendance(absRows[i]);
    }
  }

  var announcements = results[3].rows.map(function(ir) {
    return {
      idInfo: ir.id_info,
      judul: ir.judul,
      isiSingkat: ir.isi_singkat,
      labelTombol: ir.label_tombol
    };
  });

  return {
    user: user,
    office: office,
    shift: userShift,
    activeAttendance: activeAttendance,
    todayAttendance: todayAttendance,
    announcements: announcements,
    teamList: results[4].list,
    teamCounts: results[4].counts,
    pendingApprovals: results[5],
    pendingApprovalsCount: results[5].total,
    serverNow: formatNowJakarta('yyyy-MM-dd HH:mm:ss'),
    serverDate: todayStr
  };
}

// ============================================================================
// 24 ENDPOINT API UTAMA (Paritas 100% dengan code.gs)
// ============================================================================
async function getPublicBranding() {
  var office = await getOfficeConfig();
  return {
    namaPerusahaan: office.namaPerusahaan,
    logoKopUrl: office.logoKopUrl
  };
}

async function loginUser(payload) {
  var username = String((payload && payload.username) || '').trim().toLowerCase();
  var password = String((payload && payload.password) || '');
  if (!username || !password) throw new Error('Username/ID dan Password wajib diisi.');

  var res = await sbSelect('data_karyawan', {
    or: '(username.ilike.' + username + ',id_karyawan.ilike.' + username + ')',
    select: '*'
  });
  if (res.rows.length === 0) throw new Error('ID atau Username tidak ditemukan.');

  var matched = null;
  for (var i = 0; i < res.rows.length; i++) {
    var r = res.rows[i];
    if (String(r.username || '').toLowerCase() === username || String(r.id_karyawan || '').toLowerCase() === username) {
      matched = r;
      break;
    }
  }
  if (!matched) throw new Error('ID atau Username tidak ditemukan.');

  var inputHash = hashPasswordSha256(password);
  if (matched.password_hash !== inputHash) {
    throw new Error('Password salah. Periksa kembali kata sandi Anda.');
  }
  if (matched.status_akun !== 'Aktif') {
    throw new Error('Akun Anda sedang dinonaktifkan. Hubungi Admin HR.');
  }

  var user = mapEmployeeUser(matched);
  var allRes = await sbSelect('data_karyawan', { select: 'id_karyawan,username,nama_lengkap,id_atasan' });
  user.hasSubordinates = computeHasSubordinates(user, allRes.rows, buildEmployeeLookup(allRes.rows));
  var token = signSessionToken({
    idKaryawan: user.idKaryawan,
    username: user.username,
    peran: user.peran,
    aksesLevel: user.aksesLevel
  });

  var homeData = await buildHomePayload(user);
  homeData.token = token;
  return homeData;
}

async function logoutUser() {
  return { ok: true };
}

async function getBootstrapData(token) {
  var user = await getSessionUser(token);
  var data = await buildHomePayload(user);
  data.token = token;
  return data;
}

async function submitClockIn(token, payload) {
  var user = await getSessionUser(token);
  var lat = parseFloat(payload.lat);
  var lng = parseFloat(payload.lng);
  var reason = String(payload.reason || '').trim();
  var photoBase64 = String(payload.photoBase64 || '');

  if (isNaN(lat) || isNaN(lng)) throw new Error('Lokasi GPS wajib aktif saat melakukan Clock In.');
  if (!photoBase64) throw new Error('Foto selfie dari kamera wajib diambil.');

  var office = await getOfficeConfig();
  var distance = haversineMeters(lat, lng, office.latitude, office.longitude);
  var isOutside = distance > office.radiusMeter;
  var statusLokasi = isOutside ? 'Luar Radius' : 'Dalam Radius';

  var shifts = await getShiftMap();
  var userShift = shifts.map[user.idShift] || { namaShift: 'Shift Normal', jamMasuk: '09:00', toleransiMenit: 15 };

  var nowStr = formatNowJakarta('yyyy-MM-dd HH:mm:ss');
  var nowTimeParts = formatNowJakarta('HH:mm').split(':');
  var nowMinutes = parseInt(nowTimeParts[0], 10) * 60 + parseInt(nowTimeParts[1], 10);

  var shiftParts = String(userShift.jamMasuk || '09:00').split(':');
  var shiftMinutes = parseInt(shiftParts[0], 10) * 60 + parseInt(shiftParts[1], 10);
  var tol = parseNumeric(userShift.toleransiMenit);
  var statusKehadiran = nowMinutes > (shiftMinutes + tol) ? 'Terlambat' : 'Tepat Waktu';
  var isLate = (statusKehadiran === 'Terlambat');

  if ((isOutside || isLate) && reason.length < 5) {
    if (isOutside && isLate) {
      throw new Error('Anda terlambat dan berada di luar radius kantor (' + distance + ' m). Wajib isi alasan minimal 5 karakter.');
    } else if (isOutside) {
      throw new Error('Anda berada di luar radius kantor (' + distance + ' m). Wajib isi alasan minimal 5 karakter.');
    } else {
      throw new Error('Anda tercatat terlambat (jadwal ' + userShift.jamMasuk + '). Wajib isi alasan keterlambatan minimal 5 karakter.');
    }
  }

  var todayStr = formatNowJakarta('yyyy-MM-dd');
  var existing = await sbSelect('log_absensi', {
    id_karyawan: 'eq.' + user.idKaryawan,
    or: '(waktu_pulang.eq.,tanggal.eq.' + todayStr + ')',
    select: 'id_absensi,waktu_masuk,waktu_pulang,tanggal'
  });

  for (var i = 0; i < existing.rows.length; i++) {
    if (!existing.rows[i].waktu_pulang) {
      throw new Error('Anda masih memiliki sesi kerja aktif sejak ' + existing.rows[i].waktu_masuk + '. Silakan Clock Out terlebih dahulu.');
    }
    if (existing.rows[i].tanggal === todayStr) {
      throw new Error('Anda sudah menyelesaikan absensi masuk & pulang hari ini.');
    }
  }

  var objectPath = 'selfies/' + todayStr + '/IN_' + user.username + '_' + Date.now() + '.jpg';
  var uploadRes = await uploadBase64ToStorage(photoBase64, 'image/jpeg', objectPath, office.storageBucket);
  var newId = await generateNextId('log_absensi', 'id_absensi', 'ABS');

  await sbInsert('log_absensi', {
    id_absensi: newId,
    tanggal: todayStr,
    id_karyawan: user.idKaryawan,
    nama_karyawan: user.namaLengkap,
    nama_shift: userShift.namaShift,
    waktu_masuk: nowStr,
    foto_masuk_url: uploadRes.publicUrl,
    lat_masuk: lat.toFixed(6),
    lng_masuk: lng.toFixed(6),
    jarak_masuk_meter: distance,
    status_lokasi_masuk: statusLokasi,
    alasan_masuk_luar: (isOutside || isLate) ? reason : '-',
    status_kehadiran: statusKehadiran,
    waktu_pulang: '',
    foto_pulang_url: '',
    lat_pulang: '',
    lng_pulang: '',
    jarak_pulang_meter: 0,
    status_lokasi_pulang: '',
    alasan_pulang_luar: '',
    durasi_menit: 0
  });

  return buildHomePayload(user);
}

async function submitClockOut(token, payload) {
  var user = await getSessionUser(token);
  var lat = parseFloat(payload.lat);
  var lng = parseFloat(payload.lng);
  var reason = String(payload.reason || '').trim();
  var photoBase64 = String(payload.photoBase64 || '');

  if (isNaN(lat) || isNaN(lng)) throw new Error('Lokasi GPS wajib aktif saat melakukan Clock Out.');
  if (!photoBase64) throw new Error('Foto selfie pulang wajib diambil.');

  var office = await getOfficeConfig();
  var distance = haversineMeters(lat, lng, office.latitude, office.longitude);
  var isOutside = distance > office.radiusMeter;
  var statusLokasi = isOutside ? 'Luar Radius' : 'Dalam Radius';

  if (isOutside && reason.length < 5) {
    throw new Error('Anda berada di luar radius kantor (' + distance + ' m). Wajib isi alasan minimal 5 karakter.');
  }

  var openRes = await sbSelect('log_absensi', {
    id_karyawan: 'eq.' + user.idKaryawan,
    waktu_pulang: 'eq.',
    order: 'waktu_masuk.desc',
    limit: 1,
    select: '*'
  });
  if (openRes.rows.length === 0) {
    throw new Error('Tidak ditemukan sesi Clock In yang aktif.');
  }

  var openRow = openRes.rows[0];
  var nowStr = formatNowJakarta('yyyy-MM-dd HH:mm:ss');
  var startMs = parseJakartaMs(openRow.waktu_masuk);
  var durasiMenit = Math.max(1, Math.round((Date.now() - startMs) / 60000));

  var todayStr = formatNowJakarta('yyyy-MM-dd');
  var objectPath = 'selfies/' + todayStr + '/OUT_' + user.username + '_' + Date.now() + '.jpg';
  var uploadRes = await uploadBase64ToStorage(photoBase64, 'image/jpeg', objectPath, office.storageBucket);

  await sbUpdate('log_absensi', { id_absensi: 'eq.' + openRow.id_absensi }, {
    waktu_pulang: nowStr,
    foto_pulang_url: uploadRes.publicUrl,
    lat_pulang: lat.toFixed(6),
    lng_pulang: lng.toFixed(6),
    jarak_pulang_meter: distance,
    status_lokasi_pulang: statusLokasi,
    alasan_pulang_luar: isOutside ? reason : '-',
    durasi_menit: durasiMenit
  });

  return buildHomePayload(user);
}

async function getTeamStatusToday(token, params) {
  var user = await getSessionUser(token);
  var result = await buildTeamStatusList(user);
  var search = String((params && params.search) || '').trim().toLowerCase();
  var statusFilter = String((params && params.statusFilter) || '').trim();

  var filtered = result.list.filter(function(item) {
    if (search) {
      var hay = (item.namaLengkap + ' ' + item.jabatan + ' ' + item.departemen).toLowerCase();
      if (hay.indexOf(search) === -1) return false;
    }
    if (statusFilter && statusFilter !== 'ALL' && item.statusBadge !== statusFilter) return false;
    return true;
  });

  return { list: filtered, counts: result.counts };
}

async function getAttendanceLogs(token, params) {
  var user = await getSessionUser(token);
  var p = params || {};
  var search = String(p.search || '').trim();
  var startDate = String(p.startDate || '').trim();
  var endDate = String(p.endDate || '').trim();
  var idKaryawan = String(p.idKaryawan || '').trim();
  var status = String(p.status || '').trim();
  var limit = parseInt(p.limit, 10) || 15;
  var offset = parseInt(p.offset, 10) || 0;

  var isPrivileged = (user.aksesLevel === 'Admin' || user.aksesLevel === 'Atasan');
  var query = {
    select: '*',
    order: 'waktu_masuk.desc',
    limit: limit,
    offset: offset
  };

  if (!isPrivileged) {
    query.id_karyawan = 'eq.' + user.idKaryawan;
  } else if (idKaryawan && idKaryawan !== 'ALL') {
    query.id_karyawan = 'eq.' + idKaryawan;
  }

  var andConditions = [];
  if (startDate) andConditions.push('tanggal.gte.' + startDate);
  if (endDate) andConditions.push('tanggal.lte.' + endDate);
  if (status && status !== 'ALL') {
    if (status === 'Luar Radius') {
      andConditions.push('or(status_lokasi_masuk.eq.Luar Radius,status_lokasi_pulang.eq.Luar Radius)');
    } else {
      andConditions.push('status_kehadiran.eq.' + status);
    }
  }
  if (search) {
    var sClean = search.replace(/[(),]/g, ' ');
    andConditions.push('or(nama_karyawan.ilike.*' + sClean + '*,id_absensi.ilike.*' + sClean + '*,nama_shift.ilike.*' + sClean + '*,alasan_masuk_luar.ilike.*' + sClean + '*)');
  }
  if (andConditions.length > 0) {
    query.and = '(' + andConditions.join(',') + ')';
  }

  var res = await sbSelect('log_absensi', query, true);
  return {
    items: res.rows.map(mapAttendance),
    total: res.total,
    limit: limit,
    offset: offset
  };
}

async function getAttendanceReportPdfData(token, params) {
  var user = await getSessionUser(token);
  var office = await getOfficeConfig();
  var res = await getAttendanceLogs(token, {
    search: params && params.search,
    startDate: params && params.startDate,
    endDate: params && params.endDate,
    idKaryawan: params && params.idKaryawan,
    status: params && params.status,
    limit: 500,
    offset: 0
  });

  return {
    office: office,
    generatedBy: user.namaLengkap,
    generatedAt: formatNowJakarta('dd/MM/yyyy HH:mm'),
    startDate: (params && params.startDate) || 'Semua',
    endDate: (params && params.endDate) || 'Semua',
    items: res.items
  };
}

async function getEmployees(token, params) {
  var user = await getSessionUser(token);
  var p = params || {};
  var search = String(p.search || '').trim();
  var peranFilter = String(p.peran || '').trim();
  var statusFilter = String(p.status || '').trim();
  var limit = parseInt(p.limit, 10) || 25;
  var offset = parseInt(p.offset, 10) || 0;

  var results = await Promise.all([
    sbSelect('data_karyawan', { select: '*', order: 'id_karyawan.asc' }),
    getShiftMap()
  ]);
  var allRows = results[0].rows;
  var shiftInfo = results[1];

  var empLookup = buildEmployeeLookup(allRows);
  var supervisorOptions = [];
  for (var n = 0; n < allRows.length; n++) {
    if (allRows[n].status_akun === 'Aktif') {
      var rInfo = parseRoleAndAccess(allRows[n].peran, allRows[n].akses_level);
      supervisorOptions.push({
        idKaryawan: allRows[n].id_karyawan,
        username: allRows[n].username,
        namaLengkap: allRows[n].nama_lengkap,
        peran: rInfo.peran,
        aksesLevel: rInfo.aksesLevel
      });
    }
  }
  supervisorOptions.sort(function(a, b) {
    var rank = function(lvl) { return lvl === 'Atasan' ? 0 : (lvl === 'Admin' ? 1 : 2); };
    return rank(a.aksesLevel) - rank(b.aksesLevel);
  });

  var searchLow = search.toLowerCase();
  var matched = [];
  for (var i = 0; i < allRows.length; i++) {
    var r = allRows[i];
    var roleInfo = parseRoleAndAccess(r.peran, r.akses_level);
    if (peranFilter && peranFilter !== 'ALL' && roleInfo.aksesLevel !== peranFilter && roleInfo.peran !== peranFilter) continue;
    if (statusFilter && statusFilter !== 'ALL' && r.status_akun !== statusFilter) continue;
    if (searchLow) {
      var hay = (r.nama_lengkap + ' ' + r.username + ' ' + roleInfo.peran + ' ' + (r.jabatan || '') + ' ' + (r.departemen || '')).toLowerCase();
      if (hay.indexOf(searchLow) === -1) continue;
    }
    var sh = shiftInfo.map[r.id_shift];
    matched.push({
      idKaryawan: r.id_karyawan,
      username: r.username,
      namaLengkap: r.nama_lengkap,
      peran: roleInfo.peran,
      aksesLevel: roleInfo.aksesLevel,
      jabatan: r.jabatan || '',
      departemen: r.departemen || '',
      idAtasan: r.id_atasan || '',
      namaAtasan: empLookup.resolveDisplayName(r.id_atasan),
      idShift: r.id_shift || '',
      namaShift: sh ? sh.namaShift : '-',
      gajiTetap: user.aksesLevel === 'Admin' ? parseNumeric(r.gaji_bulanan_tetap) : 0,
      fotoProfilUrl: r.foto_profil_url || '',
      statusAkun: r.status_akun,
      tanggalDibuat: r.tanggal_dibuat
    });
  }

  return {
    items: matched.slice(offset, offset + limit),
    total: matched.length,
    shifts: shiftInfo.list,
    supervisors: supervisorOptions
  };
}

async function saveEmployee(token, payload) {
  var admin = await getSessionUser(token);
  if (admin.aksesLevel !== 'Admin') throw new Error('Hanya Admin HR yang dapat mengelola akun karyawan.');

  var idKaryawan = String(payload.idKaryawan || '').trim();
  var username = String(payload.username || '').trim().toLowerCase();
  var password = String(payload.password || '');
  var namaLengkap = String(payload.namaLengkap || '').trim();
  var peranInput = String(payload.peran || 'Karyawan').trim() || 'Karyawan';
  var aksesLevel = normalizeAccessLevel(payload.aksesLevel, peranInput);
  var cleanPeran = parseRoleAndAccess(peranInput, aksesLevel).peran;
  var jabatan = String(payload.jabatan || '').trim();
  var departemen = String(payload.departemen || '').trim();
  var rawAtasan = String(payload.idAtasan || '').trim();
  var idShift = String(payload.idShift || '').trim();
  var gajiTetap = parseNumeric(payload.gajiTetap);
  var statusAkun = String(payload.statusAkun || 'Aktif').trim();

  if (!username || !namaLengkap) throw new Error('Username dan Nama Lengkap wajib diisi.');
  if (!idKaryawan && password.length < 4) throw new Error('Password minimal 4 karakter untuk akun baru.');

  var results = await Promise.all([
    getOfficeConfig(),
    sbSelect('data_karyawan', { select: '*', order: 'id_karyawan.asc' })
  ]);
  var office = results[0];
  var allEmpRows = results[1].rows || [];
  var empLookup = buildEmployeeLookup(allEmpRows);
  var hasAksesCol = allEmpRows.length > 0 && Object.prototype.hasOwnProperty.call(allEmpRows[0], 'akses_level');

  for (var i = 0; i < allEmpRows.length; i++) {
    if (allEmpRows[i].id_karyawan !== idKaryawan && String(allEmpRows[i].username).toLowerCase() === username) {
      throw new Error('Username "' + username + '" sudah dipakai oleh akun lain.');
    }
  }

  var resolvedSup = empLookup.resolveEmp(rawAtasan);
  var idAtasan = resolvedSup ? resolvedSup.id_karyawan : rawAtasan;
  if (idKaryawan && idAtasan === idKaryawan) idAtasan = '';

  var dbPeran = (!hasAksesCol && cleanPeran !== aksesLevel) ? (cleanPeran + ' [' + aksesLevel + ']') : cleanPeran;

  // Poin 6: Foto profil diatur masing-masing akun melalui updateMyProfilePhoto (bukan oleh Admin)
  var fotoUrl = '';

  if (!idKaryawan) {
    var newId = await generateNextId('data_karyawan', 'id_karyawan', 'EMP');
    var insertBody = {
      id_karyawan: newId,
      username: username,
      password_hash: hashPasswordSha256(password),
      nama_lengkap: namaLengkap,
      peran: dbPeran,
      jabatan: jabatan,
      departemen: departemen,
      id_atasan: idAtasan,
      id_shift: idShift,
      gaji_bulanan_tetap: gajiTetap,
      foto_profil_url: fotoUrl,
      status_akun: statusAkun,
      tanggal_dibuat: formatNowJakarta('yyyy-MM-dd HH:mm:ss')
    };
    if (hasAksesCol) insertBody.akses_level = aksesLevel;
    await sbInsert('data_karyawan', insertBody);
    idKaryawan = newId;
  } else {
    var updateBody = {
      username: username,
      nama_lengkap: namaLengkap,
      peran: dbPeran,
      jabatan: jabatan,
      departemen: departemen,
      id_atasan: idAtasan,
      id_shift: idShift,
      gaji_bulanan_tetap: gajiTetap,
      status_akun: statusAkun
    };
    if (hasAksesCol) updateBody.akses_level = aksesLevel;
    if (password) updateBody.password_hash = hashPasswordSha256(password);
    await sbUpdate('data_karyawan', { id_karyawan: 'eq.' + idKaryawan }, updateBody);
  }

  return { ok: true, idKaryawan: idKaryawan, message: 'Data karyawan berhasil disimpan.' };
}

async function updateMyProfilePhoto(token, payload) {
  var user = await getSessionUser(token);
  var fotoBase64 = String((payload && payload.fotoBase64) || '');
  if (!fotoBase64) throw new Error('Foto profil belum dipilih.');

  var office = await getOfficeConfig();
  var up = await uploadBase64ToStorage(
    fotoBase64,
    'image/jpeg',
    'avatars/PROFILE_' + user.username + '_' + Date.now() + '.jpg',
    office.storageBucket
  );
  await sbUpdate('data_karyawan', { id_karyawan: 'eq.' + user.idKaryawan }, { foto_profil_url: up.publicUrl });
  return { ok: true, fotoProfilUrl: up.publicUrl, message: 'Foto profil berhasil diperbarui.' };
}

async function getShifts(token) {
  await getSessionUser(token);
  var info = await getShiftMap();
  return info.list;
}

async function saveShift(token, payload) {
  var admin = await getSessionUser(token);
  if (admin.aksesLevel !== 'Admin') throw new Error('Hanya Admin HR yang dapat mengatur shift.');

  var idShift = String(payload.idShift || '').trim();
  var namaShift = String(payload.namaShift || '').trim();
  var jamMasuk = String(payload.jamMasuk || '').trim();
  var jamPulang = String(payload.jamPulang || '').trim();
  var toleransi = parseNumeric(payload.toleransiMenit);
  var statusShift = String(payload.statusShift || 'Aktif').trim();

  if (!namaShift || !jamMasuk || !jamPulang) {
    throw new Error('Nama Shift, Jam Masuk, dan Jam Pulang wajib diisi.');
  }

  if (!idShift) {
    var newId = await generateNextId('master_shift', 'id_shift', 'SHF');
    await sbInsert('master_shift', {
      id_shift: newId,
      nama_shift: namaShift,
      jam_masuk: jamMasuk,
      jam_pulang: jamPulang,
      toleransi_telat_menit: toleransi,
      status_shift: statusShift
    });
  } else {
    await sbUpdate('master_shift', { id_shift: 'eq.' + idShift }, {
      nama_shift: namaShift,
      jam_masuk: jamMasuk,
      jam_pulang: jamPulang,
      toleransi_telat_menit: toleransi,
      status_shift: statusShift
    });
  }

  var info = await getShiftMap();
  return { ok: true, shifts: info.list };
}

async function deleteShift(token, payload) {
  var admin = await getSessionUser(token);
  if (admin.aksesLevel !== 'Admin') throw new Error('Hanya Admin HR yang dapat menghapus shift.');

  var idShift = typeof payload === 'string' ? payload.trim() : String((payload && payload.idShift) || '').trim();
  if (!idShift) throw new Error('ID Shift wajib diisi.');

  var allShifts = await getShiftMap();
  if (allShifts.list.length <= 1) {
    throw new Error('Minimal harus tersisa 1 jadwal shift di sistem.');
  }

  var usedBy = await sbSelect('data_karyawan', { id_shift: 'eq.' + idShift, select: 'id_karyawan,nama_lengkap' });
  if (usedBy.rows.length > 0) {
    throw new Error('Shift ini masih dipakai oleh ' + usedBy.rows.length + ' karyawan (misal: ' + usedBy.rows[0].nama_lengkap + '). Pindahkan shift karyawan terlebih dahulu.');
  }

  await sbDelete('master_shift', { id_shift: 'eq.' + idShift });
  var updated = await getShiftMap();
  return { ok: true, shifts: updated.list, message: 'Shift berhasil dihapus.' };
}

async function saveOfficeSettings(token, payload) {
  var admin = await getSessionUser(token);
  if (admin.aksesLevel !== 'Admin') throw new Error('Hanya Admin HR yang dapat mengubah pengaturan kantor.');

  var current = await getOfficeConfig();
  var logoUrl = payload.resetLogo ? '' : String(payload.logoKopUrl || current.logoKopUrl || '').trim();

  if (payload.logoBase64) {
    var up = await uploadBase64ToStorage(payload.logoBase64, 'image/png', 'branding/LOGO_KOP_' + Date.now() + '.png', current.storageBucket);
    logoUrl = up.publicUrl;
  }

  var lat = parseFloat(payload.latitude);
  var lng = parseFloat(payload.longitude);
  var rad = parseNumeric(payload.radiusMeter);
  if (isNaN(lat) || isNaN(lng) || rad < 10) {
    throw new Error('Koordinat dan Radius minimal 10 meter wajib valid.');
  }

  var formatNoSlip = String(payload.formatNoSlip || current.formatNoSlip || 'SLIP/HRD-INF/').trim() || 'SLIP/HRD-INF/';
  var kantorRes = await sbSelect('pengaturan_kantor', { limit: 1, select: '*' });
  var hasFormatCol = kantorRes.rows.length > 0 && Object.prototype.hasOwnProperty.call(kantorRes.rows[0], 'format_no_slip');

  var officeBody = {
    kunci: 'KANTOR_UTAMA',
    nama_perusahaan: String(payload.namaPerusahaan || current.namaPerusahaan).trim(),
    alamat_kop: String(payload.alamatKop || current.alamatKop).trim(),
    kontak_kop: String(payload.kontakKop || current.kontakKop).trim(),
    logo_kop_url: logoUrl,
    latitude: parseFloat(lat.toFixed(6)),
    longitude: parseFloat(lng.toFixed(6)),
    radius_meter: rad,
    storage_bucket: current.storageBucket || 'informa-media'
  };
  if (hasFormatCol) {
    officeBody.format_no_slip = formatNoSlip;
  } else {
    await sbUpsert('pengumuman', 'id_info', {
      id_info: 'INF-CFG-SLIP',
      judul: 'Format Nomor Slip Gaji',
      isi_singkat: formatNoSlip,
      label_tombol: 'System',
      status_aktif: 'Config'
    });
  }
  await sbUpsert('pengaturan_kantor', 'kunci', officeBody);

  return { ok: true, office: await getOfficeConfig() };
}

async function getLeaves(token, params) {
  var user = await getSessionUser(token);
  var p = params || {};
  var scope = String(p.scope || 'mine');
  var statusFilter = String(p.status || 'ALL');
  var search = String(p.search || '').trim();
  var limit = parseInt(p.limit, 10) || 20;
  var offset = parseInt(p.offset, 10) || 0;

  var query = {
    select: '*',
    order: 'tanggal_pengajuan.desc',
    limit: (scope === 'approval' && user.aksesLevel !== 'Admin') ? 200 : limit,
    offset: (scope === 'approval' && user.aksesLevel !== 'Admin') ? 0 : offset
  };

  if (scope === 'mine') {
    query.id_karyawan = 'eq.' + user.idKaryawan;
  } else if (scope === 'approval') {
    if (!canActAsSupervisor(user)) return { items: [], total: 0 };
  }

  if (statusFilter !== 'ALL') query.status_approval = 'eq.' + statusFilter;
  if (search) {
    var sClean = search.replace(/[(),]/g, ' ');
    query.and = '(or(nama_karyawan.ilike.*' + sClean + '*,jenis.ilike.*' + sClean + '*,keterangan.ilike.*' + sClean + '*))';
  }

  var results = await Promise.all([
    sbSelect('pengajuan_cuti', query, true),
    sbSelect('data_karyawan', { select: 'id_karyawan,username,nama_lengkap,id_atasan' })
  ]);
  var res = results[0];
  var empLookup = buildEmployeeLookup(results[1].rows);

  var mapped = res.rows.map(function(r) {
    var obj = mapLeave(r);
    var reqEmp = empLookup.resolveEmp(obj.idKaryawan);
    var effectiveAtasanRef = getEffectiveSupervisorRef(reqEmp, r.id_atasan);
    obj.idAtasan = effectiveAtasanRef;
    obj.namaAtasan = effectiveAtasanRef ? empLookup.resolveDisplayName(effectiveAtasanRef) : 'Belum ditentukan (Admin)';
    obj.canApprove = isSupervisorMatch(user, reqEmp, r.id_atasan, empLookup);
    return obj;
  });

  if (scope === 'approval' && user.aksesLevel !== 'Admin') {
    var directOnly = mapped.filter(function(item) { return item.canApprove; });
    return { items: directOnly.slice(offset, offset + limit), total: directOnly.length };
  }
  return { items: mapped, total: res.total };
}

async function submitLeave(token, payload) {
  var user = await getSessionUser(token);
  if (user.aksesLevel === 'Admin') {
    throw new Error('Admin HR tidak perlu mengajukan cuti/izin/sakit pribadi.');
  }
  var jenis = String(payload.jenis || 'Cuti').trim();
  var tglMulai = String(payload.tanggalMulai || '').trim();
  var tglSelesai = String(payload.tanggalSelesai || '').trim();
  var keterangan = String(payload.keterangan || '').trim();

  if (!tglMulai || !tglSelesai || !keterangan) {
    throw new Error('Tanggal mulai, tanggal selesai, dan keterangan wajib diisi.');
  }
  if (tglSelesai < tglMulai) {
    throw new Error('Tanggal selesai tidak boleh lebih awal dari tanggal mulai.');
  }

  var office = await getOfficeConfig();
  var lampiranUrl = '';
  if (payload.fileBase64) {
    var safeFile = String(payload.fileName || 'lampiran').replace(/[^a-zA-Z0-9._-]/g, '_');
    var up = await uploadBase64ToStorage(
      payload.fileBase64,
      payload.fileMime || 'image/jpeg',
      'leaves/LAMPIRAN_' + user.username + '_' + Date.now() + '_' + safeFile,
      office.storageBucket
    );
    lampiranUrl = up.publicUrl;
  }

  var newId = await generateNextId('pengajuan_cuti', 'id_pengajuan', 'CUT');
  await sbInsert('pengajuan_cuti', {
    id_pengajuan: newId,
    id_karyawan: user.idKaryawan,
    nama_karyawan: user.namaLengkap,
    id_atasan: user.idAtasan || '',
    jenis: jenis,
    tanggal_mulai: tglMulai,
    tanggal_selesai: tglSelesai,
    keterangan: keterangan,
    lampiran_url: lampiranUrl,
    lampiran_drive_url: lampiranUrl,
    status_approval: 'Menunggu',
    catatan_atasan: '',
    tanggal_pengajuan: formatNowJakarta('yyyy-MM-dd HH:mm:ss'),
    diproses_oleh: ''
  });

  return { ok: true, idPengajuan: newId, message: 'Pengajuan ' + jenis + ' berhasil dikirim ke Atasan.' };
}

async function processLeaveApproval(token, payload) {
  var approver = await getSessionUser(token);
  if (!canActAsSupervisor(approver)) throw new Error('Hanya Atasan atau Admin yang dapat menyetujui pengajuan.');

  var idPengajuan = String(payload.idPengajuan || '').trim();
  var statusBaru = String(payload.statusApproval || '').trim();
  var catatan = String(payload.catatanAtasan || '').trim();
  if (statusBaru !== 'Disetujui' && statusBaru !== 'Ditolak') throw new Error('Status persetujuan tidak valid.');

  var results = await Promise.all([
    sbSelect('pengajuan_cuti', { id_pengajuan: 'eq.' + idPengajuan, select: '*' }),
    sbSelect('data_karyawan', { select: 'id_karyawan,username,nama_lengkap,id_atasan' })
  ]);
  var existing = results[0];
  if (existing.rows.length === 0) throw new Error('Data pengajuan cuti tidak ditemukan.');
  var target = existing.rows[0];
  var empLookup = buildEmployeeLookup(results[1].rows);
  var reqEmp = empLookup.resolveEmp(target.id_karyawan);

  if (!isSupervisorMatch(approver, reqEmp, target.id_atasan, empLookup)) {
    throw new Error('Pengajuan ini wajib disetujui oleh atasan langsungnya terlebih dahulu.');
  }

  await sbUpdate('pengajuan_cuti', { id_pengajuan: 'eq.' + idPengajuan }, {
    status_approval: statusBaru,
    catatan_atasan: catatan || '-',
    diproses_oleh: approver.namaLengkap
  });

  var counts = await countPendingApprovals(approver);
  return { ok: true, pendingApprovals: counts, pendingApprovalsCount: counts.total };
}

async function getOvertimes(token, params) {
  var user = await getSessionUser(token);
  var p = params || {};
  var scope = String(p.scope || 'mine');
  var statusFilter = String(p.status || 'ALL');
  var limit = parseInt(p.limit, 10) || 20;
  var offset = parseInt(p.offset, 10) || 0;

  var query = {
    select: '*',
    order: 'tanggal_pengajuan.desc',
    limit: (scope === 'approval' && user.aksesLevel !== 'Admin') ? 200 : limit,
    offset: (scope === 'approval' && user.aksesLevel !== 'Admin') ? 0 : offset
  };

  if (scope === 'mine') {
    query.id_karyawan = 'eq.' + user.idKaryawan;
  } else if (scope === 'approval') {
    if (!canActAsSupervisor(user)) return { items: [], total: 0 };
  }
  if (statusFilter !== 'ALL') query.status_approval = 'eq.' + statusFilter;

  var results = await Promise.all([
    sbSelect('pengajuan_lembur', query, true),
    sbSelect('data_karyawan', { select: 'id_karyawan,username,nama_lengkap,id_atasan' })
  ]);
  var res = results[0];
  var empLookup = buildEmployeeLookup(results[1].rows);

  var mapped = res.rows.map(function(r) {
    var obj = mapOvertime(r);
    var reqEmp = empLookup.resolveEmp(obj.idKaryawan);
    var effectiveAtasanRef = getEffectiveSupervisorRef(reqEmp, r.id_atasan);
    obj.idAtasan = effectiveAtasanRef;
    obj.namaAtasan = effectiveAtasanRef ? empLookup.resolveDisplayName(effectiveAtasanRef) : 'Belum ditentukan (Admin)';
    obj.canApprove = isSupervisorMatch(user, reqEmp, r.id_atasan, empLookup);
    return obj;
  });

  if (scope === 'approval' && user.aksesLevel !== 'Admin') {
    var directOnly = mapped.filter(function(item) { return item.canApprove; });
    return { items: directOnly.slice(offset, offset + limit), total: directOnly.length };
  }
  return { items: mapped, total: res.total };
}

async function submitOvertime(token, payload) {
  var user = await getSessionUser(token);
  if (user.aksesLevel === 'Admin') {
    throw new Error('Admin HR tidak perlu mengajukan lembur pribadi.');
  }
  var tanggal = String(payload.tanggalLembur || '').trim();
  var jamMulai = String(payload.jamMulai || '').trim();
  var jamSelesai = String(payload.jamSelesai || '').trim();
  var alasan = String(payload.alasan || '').trim();

  if (!tanggal || !jamMulai || !jamSelesai || !alasan) {
    throw new Error('Tanggal, jam mulai/selesai, dan alasan lembur wajib diisi.');
  }

  var p1 = jamMulai.split(':');
  var p2 = jamSelesai.split(':');
  var durasi = (parseInt(p2[0], 10) * 60 + parseInt(p2[1], 10)) - (parseInt(p1[0], 10) * 60 + parseInt(p1[1], 10));
  if (durasi < 0) durasi += 1440;

  var newId = await generateNextId('pengajuan_lembur', 'id_lembur', 'LMB');
  await sbInsert('pengajuan_lembur', {
    id_lembur: newId,
    id_karyawan: user.idKaryawan,
    nama_karyawan: user.namaLengkap,
    id_atasan: user.idAtasan || '',
    tanggal_lembur: tanggal,
    jam_mulai: jamMulai,
    jam_selesai: jamSelesai,
    durasi_menit: durasi,
    alasan: alasan,
    status_approval: 'Menunggu',
    catatan_atasan: '',
    tanggal_pengajuan: formatNowJakarta('yyyy-MM-dd HH:mm:ss')
  });

  return { ok: true, idLembur: newId };
}

async function processOvertimeApproval(token, payload) {
  var approver = await getSessionUser(token);
  if (!canActAsSupervisor(approver)) throw new Error('Akses ditolak.');

  var idLembur = String(payload.idLembur || '').trim();
  var statusBaru = String(payload.statusApproval || '').trim();
  var catatan = String(payload.catatanAtasan || '').trim();

  var results = await Promise.all([
    sbSelect('pengajuan_lembur', { id_lembur: 'eq.' + idLembur, select: '*' }),
    sbSelect('data_karyawan', { select: 'id_karyawan,username,nama_lengkap,id_atasan' })
  ]);
  var existing = results[0];
  if (existing.rows.length === 0) throw new Error('Pengajuan lembur tidak ditemukan.');
  var target = existing.rows[0];
  var empLookup = buildEmployeeLookup(results[1].rows);
  var reqEmp = empLookup.resolveEmp(target.id_karyawan);

  if (!isSupervisorMatch(approver, reqEmp, target.id_atasan, empLookup)) {
    throw new Error('Pengajuan lembur ini wajib disetujui oleh atasan langsungnya terlebih dahulu.');
  }

  await sbUpdate('pengajuan_lembur', { id_lembur: 'eq.' + idLembur }, {
    status_approval: statusBaru,
    catatan_atasan: catatan || '-'
  });

  var counts = await countPendingApprovals(approver);
  return { ok: true, pendingApprovals: counts, pendingApprovalsCount: counts.total };
}

async function getPayrollList(token, params) {
  var user = await getSessionUser(token);
  var p = params || {};
  var periode = String(p.periodeBulan || formatNowJakarta('yyyy-MM')).trim();
  var search = String(p.search || '').trim().toLowerCase();

  var empQuery = { select: '*', order: 'id_karyawan.asc' };
  if (user.aksesLevel !== 'Admin') empQuery.id_karyawan = 'eq.' + user.idKaryawan;

  var gajiQuery = { periode_bulan: 'eq.' + periode, select: '*' };
  if (user.aksesLevel !== 'Admin') gajiQuery.id_karyawan = 'eq.' + user.idKaryawan;

  var results = await Promise.all([
    getOfficeConfig(),
    sbSelect('data_gaji', gajiQuery),
    sbSelect('data_karyawan', empQuery)
  ]);

  var office = results[0];
  var gajiRows = results[1].rows;
  var empRows = results[2].rows;

  var slipByEmp = {};
  for (var i = 0; i < gajiRows.length; i++) {
    var gr = gajiRows[i];
    slipByEmp[gr.id_karyawan] = {
      idSlip: gr.id_slip,
      periodeBulan: gr.periode_bulan,
      idKaryawan: gr.id_karyawan,
      namaKaryawan: gr.nama_karyawan,
      jabatan: gr.jabatan || '',
      gajiPokok: parseNumeric(gr.gaji_pokok),
      rincianTambahan: safeParseJsonArray(gr.rincian_tambahan_json),
      totalTambahan: parseNumeric(gr.total_tambahan),
      rincianPotongan: safeParseJsonArray(gr.rincian_potongan_json),
      totalPotongan: parseNumeric(gr.total_potongan),
      gajiBersih: parseNumeric(gr.gaji_bersih),
      catatanAdmin: gr.catatan_admin || '',
      diperbaruiPada: gr.diperbarui_pada || '',
      sudahTerbit: true
    };
  }

  var items = [];
  for (var j = 0; j < empRows.length; j++) {
    var er = empRows[j];
    if (search) {
      var hay = (er.nama_lengkap + ' ' + (er.jabatan || '') + ' ' + er.id_karyawan).toLowerCase();
      if (hay.indexOf(search) === -1) continue;
    }
    if (slipByEmp[er.id_karyawan]) {
      items.push(slipByEmp[er.id_karyawan]);
    } else {
      var baseSalary = parseNumeric(er.gaji_bulanan_tetap);
      items.push({
        idSlip: 'DRAFT-' + periode + '-' + er.id_karyawan,
        periodeBulan: periode,
        idKaryawan: er.id_karyawan,
        namaKaryawan: er.nama_lengkap,
        jabatan: er.jabatan || '',
        gajiPokok: baseSalary,
        rincianTambahan: [],
        totalTambahan: 0,
        rincianPotongan: [],
        totalPotongan: 0,
        gajiBersih: baseSalary,
        catatanAdmin: '',
        diperbaruiPada: '',
        sudahTerbit: false
      });
    }
  }

  return { periodeBulan: periode, office: office, items: items };
}

async function saveSalarySlip(token, payload) {
  var admin = await getSessionUser(token);
  if (admin.aksesLevel !== 'Admin') throw new Error('Hanya Admin HR yang dapat mengatur gaji karyawan.');

  var periode = String(payload.periodeBulan || '').trim();
  var idKaryawan = String(payload.idKaryawan || '').trim();
  var gajiPokok = parseNumeric(payload.gajiPokok);
  var tambahanArr = Array.isArray(payload.rincianTambahan) ? payload.rincianTambahan : [];
  var potonganArr = Array.isArray(payload.rincianPotongan) ? payload.rincianPotongan : [];
  var catatan = String(payload.catatanAdmin || '').trim();

  if (!periode || !idKaryawan) throw new Error('Periode dan Karyawan wajib dipilih.');

  var totalTambahan = 0;
  for (var i = 0; i < tambahanArr.length; i++) totalTambahan += parseNumeric(tambahanArr[i].nominal);
  var totalPotongan = 0;
  for (var j = 0; j < potonganArr.length; j++) totalPotongan += parseNumeric(potonganArr[j].nominal);
  var gajiBersih = gajiPokok + totalTambahan - totalPotongan;

  var empRes = await sbSelect('data_karyawan', { id_karyawan: 'eq.' + idKaryawan, select: 'id_karyawan,nama_lengkap,jabatan' });
  if (empRes.rows.length === 0) throw new Error('Karyawan tidak ditemukan.');
  var emp = empRes.rows[0];

  await sbUpdate('data_karyawan', { id_karyawan: 'eq.' + idKaryawan }, { gaji_bulanan_tetap: gajiPokok });

  var existingSlipRes = await sbSelect('data_gaji', {
    periode_bulan: 'eq.' + periode,
    id_karyawan: 'eq.' + idKaryawan,
    select: 'id_slip'
  });

  var slipId = existingSlipRes.rows.length > 0
    ? existingSlipRes.rows[0].id_slip
    : await generateNextId('data_gaji', 'id_slip', 'SLP');

  var rowVals = {
    id_slip: slipId,
    periode_bulan: periode,
    id_karyawan: idKaryawan,
    nama_karyawan: emp.nama_lengkap,
    jabatan: emp.jabatan || '',
    gaji_pokok: gajiPokok,
    rincian_tambahan_json: JSON.stringify(tambahanArr),
    total_tambahan: totalTambahan,
    rincian_potongan_json: JSON.stringify(potonganArr),
    total_potongan: totalPotongan,
    gaji_bersih: gajiBersih,
    catatan_admin: catatan,
    diperbarui_pada: formatNowJakarta('yyyy-MM-dd HH:mm:ss')
  };

  if (existingSlipRes.rows.length > 0) {
    await sbUpdate('data_gaji', { id_slip: 'eq.' + slipId }, rowVals);
  } else {
    await sbInsert('data_gaji', rowVals);
  }

  return { ok: true, idSlip: slipId, gajiBersih: gajiBersih };
}

async function getAnnouncements(token) {
  await getSessionUser(token);
  var res = await sbSelect('pengumuman', { select: '*', order: 'id_info.asc' });
  return res.rows.map(function(r) {
    return {
      idInfo: r.id_info,
      judul: r.judul,
      isiSingkat: r.isi_singkat,
      labelTombol: r.label_tombol,
      statusAktif: r.status_aktif
    };
  });
}

async function saveAnnouncement(token, payload) {
  var admin = await getSessionUser(token);
  if (admin.aksesLevel !== 'Admin') throw new Error('Hanya Admin HR yang dapat mengelola pengumuman.');

  var idInfo = String(payload.idInfo || '').trim();
  var judul = String(payload.judul || '').trim();
  var isi = String(payload.isiSingkat || '').trim();
  var tombol = String(payload.labelTombol || 'Lihat Detail').trim();
  var status = String(payload.statusAktif || 'Aktif').trim();

  if (!judul || !isi) throw new Error('Judul dan isi pengumuman wajib diisi.');

  if (!idInfo) {
    var newId = await generateNextId('pengumuman', 'id_info', 'INF');
    await sbInsert('pengumuman', {
      id_info: newId,
      judul: judul,
      isi_singkat: isi,
      label_tombol: tombol,
      status_aktif: status
    });
  } else {
    await sbUpdate('pengumuman', { id_info: 'eq.' + idInfo }, {
      judul: judul,
      isi_singkat: isi,
      label_tombol: tombol,
      status_aktif: status
    });
  }

  return { ok: true, list: await getAnnouncements(token) };
}

// ============================================================================
// HANDLER VERCEL SERVERLESS
// ============================================================================
async function readRequestJson(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) return JSON.parse(req.body);

  return new Promise(function(resolve, reject) {
    var chunks = [];
    req.on('data', function(chunk) { chunks.push(chunk); });
    req.on('end', function() {
      var raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('Body JSON tidak valid.')); }
    });
    req.on('error', reject);
  });
}

var API_ROUTES = {
  getPublicBranding: getPublicBranding,
  loginUser: loginUser,
  logoutUser: logoutUser,
  getBootstrapData: getBootstrapData,
  submitClockIn: submitClockIn,
  submitClockOut: submitClockOut,
  getTeamStatusToday: getTeamStatusToday,
  getAttendanceLogs: getAttendanceLogs,
  getAttendanceReportPdfData: getAttendanceReportPdfData,
  getEmployees: getEmployees,
  saveEmployee: saveEmployee,
  updateMyProfilePhoto: updateMyProfilePhoto,
  getShifts: getShifts,
  saveShift: saveShift,
  deleteShift: deleteShift,
  saveOfficeSettings: saveOfficeSettings,
  getLeaves: getLeaves,
  submitLeave: submitLeave,
  processLeaveApproval: processLeaveApproval,
  getOvertimes: getOvertimes,
  submitOvertime: submitOvertime,
  processOvertimeApproval: processOvertimeApproval,
  getPayrollList: getPayrollList,
  saveSalarySlip: saveSalarySlip,
  getAnnouncements: getAnnouncements,
  saveAnnouncement: saveAnnouncement
};

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  if (req.method === 'GET') {
    var configured = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
    res.statusCode = 200;
    return res.end(JSON.stringify({
      ok: true,
      backend: 'Informa Vercel + Supabase API',
      configured: configured
    }));
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ ok: false, error: 'Method tidak diizinkan.' }));
  }

  try {
    var body = await readRequestJson(req);
    var action = String(body.action || '').trim();
    var args = Array.isArray(body.args) ? body.args : [];

    if (!action || !Object.prototype.hasOwnProperty.call(API_ROUTES, action)) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ ok: false, error: 'Aksi API "' + action + '" tidak dikenali.' }));
    }

    var result = await API_ROUTES[action].apply(null, args);
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, data: result }));
  } catch (err) {
    var msg = (err && err.message) ? err.message : String(err || 'Terjadi kesalahan server.');
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: false, error: msg }));
  }
};
