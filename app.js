// =========================================================================
  // GLOBAL STATE & IN-MEMORY CACHING
  // =========================================================================
  var APP = {
    token: '',
    user: null,
    office: null,
    shift: null,
    activeAttendance: null,
    todayAttendance: null,
    announcements: [],
    promoIdx: 0,
    promoTimer: null,
    workTimer: null,
    teamList: [],
    teamCounts: { hadir: 0, bekerja: 0, cuti: 0, belumMasuk: 0, total: 0 },
    pendingApprovals: { cuti: 0, lembur: 0, total: 0, items: [] },
    pendingApprovalsCount: 0,
    currentView: 'home',
    currentGps: null,
    attMode: 'in',
    pendingSelfieBase64: '',
    pendingLogoBase64: '',
    pendingEmpPhotoBase64: '',
    pendingMyProfileBase64: '',
    confirmCallback: null,
    leaveScope: 'mine',
    overtimeScope: 'mine',
    logsOffset: 0,
    logsLimit: 15,
    logsTotal: 0,
    logsItems: [],
    payrollItems: [],
    employeesMeta: { items: [], shifts: [], supervisors: [] },
    shiftsList: [],
    announcementsAdmin: [],
    map: null,
    mapMarker: null,
    mapCircle: null,
    currentPdfFilename: 'Informa_Dokumen.pdf',
    cache: {
      team: null,
      logs: null,
      leaves: {},
      overtimes: {},
      payroll: {},
      office: null
    }
  };

  // =========================================================================
  // SAFE SERVER CALLER & UTILITIES
  // =========================================================================
  function getApiEndpoint() {
    var cfg = window.INFORMA_CONFIG || {};
    var apiUrl = cfg.API_URL ? String(cfg.API_URL).trim() : '';
    if (apiUrl) return apiUrl;

    var gasUrl = cfg.GAS_API_URL ? String(cfg.GAS_API_URL).trim() : '';
    if (gasUrl && gasUrl.indexOf('PASTE_URL') === -1 && gasUrl.indexOf('http') === 0) {
      return gasUrl;
    }
    return '/api/gateway';
  }

  function saveVercelGasUrl() {
    var inp = document.getElementById('vercelGasUrlInput');
    var url = inp ? inp.value.trim() : '';
    if (!url) return;
    window.INFORMA_CONFIG = { API_URL: url };
    var box = document.getElementById('vercelConfigBox');
    if (box) box.classList.add('hidden');
  }

  function callServer(fnName) {
    var args = Array.prototype.slice.call(arguments, 1);
    return new Promise(function(resolve, reject) {
      if (typeof google !== 'undefined' && google.script && google.script.run) {
        var runner = google.script.run
          .withSuccessHandler(resolve)
          .withFailureHandler(function(err) {
            var msg = (err && err.message) ? err.message : String(err || 'Terjadi kesalahan server.');
            reject(new Error(msg));
          });
        runner[fnName].apply(runner, args);
        return;
      }

      var apiUrl = getApiEndpoint();
      var isExternalGas = (apiUrl.indexOf('https://script.google.com/') === 0);

      fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': isExternalGas ? 'text/plain;charset=utf-8' : 'application/json;charset=utf-8'
        },
        body: JSON.stringify({ action: fnName, args: args })
      })
        .then(function(res) {
          return res.json();
        })
        .then(function(json) {
          if (json && json.ok) {
            resolve(json.data);
          } else {
            reject(new Error((json && json.error) ? json.error : 'Respon server tidak valid.'));
          }
        })
        .catch(function(err) {
          reject(new Error('Gagal terhubung ke server API: ' + (err && err.message ? err.message : String(err))));
        });
    });
  }

  function escHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(message, type) {
    var container = document.getElementById('toastContainer');
    var el = document.createElement('div');
    el.className = 'toast-item ' + (type || 'info');
    el.textContent = message;
    container.appendChild(el);
    setTimeout(function() {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, 3600);
  }

  function setBtnLoading(btnId, isLoading, loadingText, defaultHtml) {
    var btn = document.getElementById(btnId);
    if (!btn) return;
    if (isLoading) {
      if (!btn.getAttribute('data-orig')) btn.setAttribute('data-orig', btn.innerHTML);
      btn.disabled = true;
      btn.textContent = loadingText || 'Memproses...';
    } else {
      btn.disabled = false;
      btn.innerHTML = defaultHtml || btn.getAttribute('data-orig') || 'Simpan';
    }
  }

  function formatRupiah(num) {
    var n = Math.round(Number(num) || 0);
    var sign = n < 0 ? '-' : '';
    var absStr = Math.abs(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return sign + 'Rp ' + absStr;
  }

  function formatDurationMinutes(mins) {
    var m = parseInt(mins, 10) || 0;
    var h = Math.floor(m / 60);
    var rem = m % 60;
    return h + 'j ' + rem + 'm';
  }

  function getInitials(name) {
    var parts = String(name || 'IN').trim().split(/\s+/);
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
  }

  function renderAvatarHtml(url, name, sizeClass) {
    var cls = 'avatar-circle ' + (sizeClass || 'md');
    if (url) {
      return '<div class="' + cls + '"><img src="' + escHtml(url) + '" alt="' + escHtml(name) + '" onerror="this.style.display=\'none\';this.parentNode.textContent=\'' + escHtml(getInitials(name)) + '\'"></div>';
    }
    return '<div class="' + cls + '">' + escHtml(getInitials(name)) + '</div>';
  }

  function haversineMeters(lat1, lon1, lat2, lon2) {
    var R = 6371000;
    var dLat = (lat2 - lat1) * Math.PI / 180;
    var dLon = (lon2 - lon1) * Math.PI / 180;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  }

  function formatIndoDateHeader() {
    var days = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    var d = new Date();
    return days[d.getDay()] + ', ' + d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear();
  }

  function getGreetingByHour() {
    var h = new Date().getHours();
    if (h < 11) return 'Selamat pagi,';
    if (h < 15) return 'Selamat siang,';
    if (h < 18) return 'Selamat sore,';
    return 'Selamat malam,';
  }

  function formatDdMmYyyy(dateStr) {
    var s = String(dateStr || '').trim();
    if (!s || s === 'Semua') return s || 'Semua';
    var mIso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (mIso) return mIso[3] + '/' + mIso[2] + '/' + mIso[1];
    var mSlash = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (mSlash) return mSlash[0];
    return s;
  }

  function formatMonthRangeDdMmYyyy(ymStr) {
    var s = String(ymStr || '').trim();
    var m = s.match(/^(\d{4})-(\d{2})/);
    if (!m) return formatDdMmYyyy(s);
    var y = parseInt(m[1], 10);
    var mon = parseInt(m[2], 10);
    var lastDay = new Date(y, mon, 0).getDate();
    var mm = ('0' + mon).slice(-2);
    var ddEnd = ('0' + lastDay).slice(-2);
    return '01/' + mm + '/' + y + ' s/d ' + ddEnd + '/' + mm + '/' + y;
  }

  function formatTodayDdMmYyyy() {
    var d = new Date();
    return ('0' + d.getDate()).slice(-2) + '/' + ('0' + (d.getMonth() + 1)).slice(-2) + '/' + d.getFullYear();
  }

  function buildFormattedSlipNumber(slip, office) {
    var rawPrefix = (office && office.formatNoSlip) ? String(office.formatNoSlip).trim() : 'SLIP/HRD-INF/';
    if (rawPrefix && rawPrefix.slice(-1) !== '/' && rawPrefix.slice(-1) !== '-') {
      rawPrefix += '/';
    }
    var ddmmyyyy = (slip && slip.diperbaruiPada) ? formatDdMmYyyy(slip.diperbaruiPada) : formatTodayDdMmYyyy();
    var hyphenDate = ddmmyyyy.replace(/\//g, '-');
    var core = rawPrefix + hyphenDate + '/' + (slip ? slip.idKaryawan : 'EMP');
    return (slip && slip.sudahTerbit) ? core : ('DRAFT-' + core);
  }

  function saveSessionToken(token) {
    try { sessionStorage.setItem('INFORMA_TOKEN', token); } catch (e) {}
    try { localStorage.setItem('INFORMA_TOKEN', token); } catch (e) {}
    try { document.documentElement.classList.add('has-saved-session'); } catch (e) {}
  }

  function getSavedSessionToken() {
    try {
      return sessionStorage.getItem('INFORMA_TOKEN') || localStorage.getItem('INFORMA_TOKEN') || '';
    } catch (e) { return ''; }
  }

  function saveBootstrapSnapshot(data) {
    try {
      if (data && data.user) localStorage.setItem('INFORMA_BOOT_SNAP', JSON.stringify(data));
    } catch (e) {}
  }

  function getBootstrapSnapshot() {
    try {
      var raw = localStorage.getItem('INFORMA_BOOT_SNAP') || '';
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function saveLastViewName(viewName) {
    try { sessionStorage.setItem('INFORMA_LAST_VIEW', viewName); } catch (e) {}
    try { localStorage.setItem('INFORMA_LAST_VIEW', viewName); } catch (e) {}
  }

  function getLastViewName() {
    try {
      return sessionStorage.getItem('INFORMA_LAST_VIEW') || localStorage.getItem('INFORMA_LAST_VIEW') || 'home';
    } catch (e) { return 'home'; }
  }

  function clearSavedSession() {
    try { sessionStorage.removeItem('INFORMA_TOKEN'); } catch (e) {}
    try { localStorage.removeItem('INFORMA_TOKEN'); } catch (e) {}
    try { localStorage.removeItem('INFORMA_BOOT_SNAP'); } catch (e) {}
    try { sessionStorage.removeItem('INFORMA_LAST_VIEW'); } catch (e) {}
    try { localStorage.removeItem('INFORMA_LAST_VIEW'); } catch (e) {}
    try { document.documentElement.classList.remove('has-saved-session'); } catch (e) {}
  }

  function setRefreshButtonsSpinning(spinning) {
    var btns = document.querySelectorAll('[onclick*="forceRefreshCurrentView"]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('is-spinning', !!spinning);
    }
  }

  function setSkeletonLoading(active) {
    try {
      document.documentElement.classList.toggle('is-boot-skeleton', !!active);
    } catch (e) {}
    setRefreshButtonsSpinning(!!active);
  }

  function renderTableSkeletonHtml(colCount, rowCount, withAvatar) {
    var html = '';
    var rows = rowCount || 4;
    for (var r = 0; r < rows; r++) {
      html += '<tr class="sk-tr">';
      for (var c = 0; c < colCount; c++) {
        if (c === 0 && withAvatar) {
          html += '<td><div style="display:flex;align-items:center;gap:10px;">' +
            '<div class="sk-circle" style="width:34px;height:34px;"></div>' +
            '<div class="sk-stack" style="gap:6px;flex:1;">' +
              '<div class="sk-box" style="width:72%;height:13px;"></div>' +
              '<div class="sk-box" style="width:48%;height:10px;"></div>' +
            '</div>' +
          '</div></td>';
        } else {
          html += '<td><div class="sk-stack" style="gap:6px;">' +
            '<div class="sk-box" style="width:' + (c % 2 === 0 ? '78%' : '62%') + ';height:12px;"></div>' +
            '<div class="sk-box" style="width:' + (c % 2 === 0 ? '48%' : '40%') + ';height:10px;"></div>' +
          '</div></td>';
        }
      }
      html += '</tr>';
    }
    return html;
  }

  function renderCardsSkeletonHtml(cardCount) {
    var html = '';
    var count = cardCount || 3;
    for (var i = 0; i < count; i++) {
      html += '<div class="sk-list-card">' +
        '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;">' +
          '<div style="display:flex;align-items:center;gap:10px;flex:1;">' +
            '<div class="sk-circle" style="width:36px;height:36px;"></div>' +
            '<div class="sk-stack" style="gap:7px;flex:1;">' +
              '<div class="sk-box" style="width:55%;height:14px;"></div>' +
              '<div class="sk-box" style="width:38%;height:11px;"></div>' +
            '</div>' +
          '</div>' +
          '<div class="sk-box" style="width:72px;height:22px;border-radius:999px;"></div>' +
        '</div>' +
        '<div class="sk-box" style="width:88%;height:12px;margin-top:12px;"></div>' +
        '<div class="sk-box" style="width:54%;height:12px;margin-top:6px;"></div>' +
      '</div>';
    }
    return html;
  }

  function invalidateAllCaches() {
    APP.cache = { team: null, logs: null, leaves: {}, overtimes: {}, payroll: {}, office: null };
  }

  // =========================================================================
  // INITIALIZATION & AUTHENTICATION
  // =========================================================================
  window.addEventListener('DOMContentLoaded', function() {
    var today = new Date();
    var yyyy = today.getFullYear();
    var mm = ('0' + (today.getMonth() + 1)).slice(-2);
    var dd = ('0' + today.getDate()).slice(-2);
    var todayStr = yyyy + '-' + mm + '-' + dd;

    var monthInput = document.getElementById('payrollPeriod');
    if (monthInput) monthInput.value = yyyy + '-' + mm;
    var otDateInput = document.getElementById('otDate');
    if (otDateInput) otDateInput.value = todayStr;
    var leaveStartInput = document.getElementById('leaveStart');
    if (leaveStartInput) leaveStartInput.value = todayStr;
    var leaveEndInput = document.getElementById('leaveEnd');
    if (leaveEndInput) leaveEndInput.value = todayStr;

    callServer('getPublicBranding')
      .then(function(b) {
        if (b && b.logoKopUrl) applyBrandLogo(b.logoKopUrl);
      })
      .catch(function() {});

    var savedToken = getSavedSessionToken();
    if (savedToken) {
      APP.token = savedToken;
      var snap = getBootstrapSnapshot();
      var initialView = getLastViewName();
      var skStart = Date.now();
      setSkeletonLoading(true);
      if (snap && snap.user) {
        APP.user = snap.user;
        APP.office = snap.office;
        applyBrandLogo(snap.office ? snap.office.logoKopUrl : '');
        renderRoleVisibility();
      }
      callServer('getBootstrapData', savedToken)
        .then(function(data) {
          var wait = Math.max(0, 260 - (Date.now() - skStart));
          setTimeout(function() {
            saveBootstrapSnapshot(data);
            applyBootstrapData(data);
            setSkeletonLoading(false);
            showAppShell(initialView);
          }, wait);
        })
        .catch(function() {
          setSkeletonLoading(false);
          clearSavedSession();
          APP.token = '';
          APP.user = null;
          document.getElementById('appShell').classList.add('hidden');
          document.getElementById('loginScreen').classList.remove('hidden');
        });
    } else {
      setSkeletonLoading(false);
    }
  });

  function toggleLoginPassword() {
    var inp = document.getElementById('loginPassword');
    inp.type = (inp.type === 'password') ? 'text' : 'password';
  }

  function handleLogin() {
    var username = document.getElementById('loginUsername').value.trim();
    var password = document.getElementById('loginPassword').value;
    if (!username || !password) {
      showToast('Username dan Password wajib diisi.', 'error');
      return;
    }

    setBtnLoading('btnLoginSubmit', true, 'Memverifikasi...');
    callServer('loginUser', { username: username, password: password })
      .then(function(data) {
        APP.token = data.token;
        saveSessionToken(data.token);
        saveBootstrapSnapshot(data);
        saveLastViewName('home');
        invalidateAllCaches();
        applyBootstrapData(data);
        showAppShell('home');
        showToast('Selamat datang, ' + data.user.namaLengkap + '!', 'success');
      })
      .catch(function(err) {
        showToast(err.message, 'error');
      })
      .finally(function() {
        setBtnLoading('btnLoginSubmit', false, '', '<span>Masuk</span>');
      });
  }

  function handleLogout() {
    var tok = APP.token;
    APP.token = '';
    APP.user = null;
    if (APP.workTimer) clearInterval(APP.workTimer);
    if (APP.promoTimer) clearInterval(APP.promoTimer);
    clearSavedSession();
    invalidateAllCaches();

    document.getElementById('appShell').classList.add('hidden');
    document.getElementById('loginScreen').classList.remove('hidden');
    document.getElementById('loginPassword').value = '';

    if (tok) {
      callServer('logoutUser', tok).catch(function() {});
    }
  }

  function showAppShell(initialView) {
    document.documentElement.classList.add('has-saved-session');
    document.getElementById('loginScreen').classList.add('hidden');
    document.getElementById('appShell').classList.remove('hidden');
    navigateTo(initialView || 'home');
    detectPassiveGps();
  }

  function applyBootstrapData(data) {
    APP.user = data.user;
    APP.office = data.office;
    APP.shift = data.shift;
    APP.activeAttendance = data.activeAttendance;
    APP.todayAttendance = data.todayAttendance;
    APP.announcements = data.announcements || [];
    APP.teamList = data.teamList || [];
    APP.teamCounts = data.teamCounts || { hadir: 0, bekerja: 0, cuti: 0, belumMasuk: 0, total: 0 };
    setPendingApprovalsState(data.pendingApprovals || data.pendingApprovalsCount || 0);

    applyBrandLogo(data.office ? data.office.logoKopUrl : '');
    renderRoleVisibility();
    renderHomeView();
  }

  function getEffectiveLogoUrl(rawUrl) {
    var clean = String(rawUrl || '').trim();
    if (!clean) return '';
    if (APP.trimmedLogoCache && APP.trimmedLogoCache[clean]) return APP.trimmedLogoCache[clean];
    return clean;
  }

  function autoTrimLogoUrl(logoUrl, onDone) {
    if (!logoUrl) return;
    APP.trimmedLogoCache = APP.trimmedLogoCache || {};
    if (APP.trimmedLogoCache[logoUrl]) {
      if (typeof onDone === 'function') onDone(APP.trimmedLogoCache[logoUrl]);
      return;
    }
    var processImageObj = function(imgEl) {
      var maxSide = 800;
      var scale = Math.min(1, maxSide / Math.max(imgEl.width || 1, imgEl.height || 1));
      var cw = Math.max(1, Math.round((imgEl.width || 1) * scale));
      var ch = Math.max(1, Math.round((imgEl.height || 1) * scale));
      var c = document.createElement('canvas');
      c.width = cw;
      c.height = ch;
      c.getContext('2d').drawImage(imgEl, 0, 0, cw, ch);
      var trimmed = trimLogoCanvas(c);
      var outUrl = (trimmed.width === cw && trimmed.height === ch && logoUrl.indexOf('data:') !== 0)
        ? logoUrl
        : trimmed.toDataURL('image/png');
      APP.trimmedLogoCache[logoUrl] = outUrl;
      if (typeof onDone === 'function') onDone(outUrl);
    };
    var probe = new Image();
    if (logoUrl.indexOf('data:') !== 0) probe.crossOrigin = 'anonymous';
    probe.onload = function() {
      try {
        processImageObj(probe);
      } catch (e) {
        APP.trimmedLogoCache[logoUrl] = logoUrl;
      }
    };
    probe.onerror = function() {
      if (logoUrl.indexOf('http') === 0 && typeof fetch === 'function') {
        fetch(logoUrl, { mode: 'cors', cache: 'no-store' })
          .then(function(r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.blob(); })
          .then(function(blob) {
            var objUrl = URL.createObjectURL(blob);
            var img2 = new Image();
            img2.onload = function() {
              try { processImageObj(img2); } catch (e2) { APP.trimmedLogoCache[logoUrl] = logoUrl; }
              try { URL.revokeObjectURL(objUrl); } catch (e3) {}
            };
            img2.onerror = function() {
              APP.trimmedLogoCache[logoUrl] = logoUrl;
              try { URL.revokeObjectURL(objUrl); } catch (e4) {}
            };
            img2.src = objUrl;
          })
          .catch(function() { APP.trimmedLogoCache[logoUrl] = logoUrl; });
      } else {
        APP.trimmedLogoCache[logoUrl] = logoUrl;
      }
    };
    probe.src = logoUrl;
  }

  function syncBrandMarkShape(markEl, imgEl) {
    if (!markEl || !imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) return;
    var ratio = imgEl.naturalWidth / imgEl.naturalHeight;
    markEl.classList.remove('shape-wide', 'shape-square', 'shape-tall');
    if (ratio >= 1.45) markEl.classList.add('shape-wide');
    else if (ratio <= 0.78) markEl.classList.add('shape-tall');
    else markEl.classList.add('shape-square');
  }

  function applyBrandLogo(logoUrl) {
    var defaultSvgLg = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>';
    var defaultSvgSm = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>';

    APP.activeRawLogoUrl = logoUrl || '';
    var loginMark = document.getElementById('loginBrandMark');
    var sideMark = document.getElementById('sidebarBrandMark');
    var prevWrap = document.getElementById('kopLogoPreviewWrap');
    var prevImg = document.getElementById('kopLogoPreviewImg');
    var effUrl = getEffectiveLogoUrl(logoUrl);

    var bindMarkImg = function(markEl, fallbackSvg, srcUrl) {
      if (!markEl) return;
      markEl.classList.add('has-logo');
      markEl.innerHTML = '<img src="' + escHtml(srcUrl) + '" alt="Logo">';
      var imgEl = markEl.querySelector('img');
      if (!imgEl) return;
      imgEl.onload = function() { syncBrandMarkShape(markEl, imgEl); };
      imgEl.onerror = function() {
        markEl.classList.remove('has-logo', 'shape-wide', 'shape-square', 'shape-tall');
        markEl.innerHTML = fallbackSvg;
      };
      if (imgEl.complete && imgEl.naturalWidth > 0) syncBrandMarkShape(markEl, imgEl);
    };

    if (effUrl) {
      bindMarkImg(loginMark, defaultSvgLg, effUrl);
      bindMarkImg(sideMark, defaultSvgSm, effUrl);
      if (prevWrap && prevImg) {
        prevImg.src = effUrl;
        prevWrap.classList.remove('hidden');
      }
      if (!APP.trimmedLogoCache || !APP.trimmedLogoCache[logoUrl]) {
        autoTrimLogoUrl(logoUrl, function(trimmedUrl) {
          if (APP.activeRawLogoUrl !== logoUrl || !trimmedUrl || trimmedUrl === effUrl) return;
          var lgImg = loginMark ? loginMark.querySelector('img') : null;
          var smImg = sideMark ? sideMark.querySelector('img') : null;
          if (lgImg) lgImg.src = trimmedUrl;
          if (smImg) smImg.src = trimmedUrl;
          if (prevImg) prevImg.src = trimmedUrl;
        });
      }
    } else {
      if (loginMark) {
        loginMark.classList.remove('has-logo', 'shape-wide', 'shape-square', 'shape-tall');
        loginMark.innerHTML = defaultSvgLg;
      }
      if (sideMark) {
        sideMark.classList.remove('has-logo', 'shape-wide', 'shape-square', 'shape-tall');
        sideMark.innerHTML = defaultSvgSm;
      }
      if (prevWrap) prevWrap.classList.add('hidden');
    }
  }

  function inferAccessLevelFromRoleText(roleText) {
    var p = String(roleText || '').trim().toLowerCase();
    if (!p) return 'Karyawan';
    if (p.indexOf('admin') !== -1) return 'Admin';
    if (p.indexOf('atasan') !== -1 || p.indexOf('supervisor') !== -1 || p.indexOf('boss') !== -1 || p.indexOf('kepala') !== -1 || p.indexOf('manager') !== -1) {
      return 'Atasan';
    }
    return 'Karyawan';
  }

  function getUserAccessLevel(u) {
    var target = u || APP.user;
    if (!target) return 'Karyawan';
    var cleanLow = String(target.peran || '').trim().toLowerCase();
    if (cleanLow === 'admin' || cleanLow === 'admin hr') return 'Admin';
    if (target.aksesLevel === 'Admin' || target.aksesLevel === 'Atasan') return target.aksesLevel;
    if (cleanLow === 'atasan' || cleanLow === 'atasan / supervisor') return 'Atasan';
    if (target.aksesLevel === 'Karyawan') return 'Karyawan';
    return inferAccessLevelFromRoleText(target.peran);
  }

  function isCurrentAdmin() {
    return getUserAccessLevel(APP.user) === 'Admin';
  }

  function isCurrentManager() {
    var lvl = getUserAccessLevel(APP.user);
    return lvl === 'Admin' || lvl === 'Atasan' || !!(APP.user && APP.user.hasSubordinates);
  }

  function setPendingApprovalsState(raw) {
    if (raw && typeof raw === 'object') {
      var c = parseInt(raw.cuti, 10) || 0;
      var l = parseInt(raw.lembur, 10) || 0;
      var t = (typeof raw.total === 'number') ? raw.total : (c + l);
      APP.pendingApprovals = {
        cuti: c,
        lembur: l,
        total: t,
        items: Array.isArray(raw.items) ? raw.items : []
      };
      APP.pendingApprovalsCount = t;
    } else {
      var n = parseInt(raw, 10) || 0;
      APP.pendingApprovals = { cuti: n, lembur: 0, total: n, items: [] };
      APP.pendingApprovalsCount = n;
    }
  }

  function toggleBadgeCount(elId, show, countVal) {
    var el = document.getElementById(elId);
    if (!el) return;
    if (show && countVal > 0) {
      el.textContent = countVal;
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  }

  function renderRoleVisibility() {
    var role = APP.user ? APP.user.peran : 'Karyawan';
    var isAdmin = isCurrentAdmin();
    var isManager = isCurrentManager();

    var adminEls = document.querySelectorAll('.admin-only');
    for (var i = 0; i < adminEls.length; i++) {
      adminEls[i].classList.toggle('hidden', !isAdmin);
    }

    var mgrEls = document.querySelectorAll('.manager-only');
    for (var j = 0; j < mgrEls.length; j++) {
      mgrEls[j].classList.toggle('hidden', !isManager);
    }

    var nonAdminEls = document.querySelectorAll('.non-admin-only');
    for (var k = 0; k < nonAdminEls.length; k++) {
      nonAdminEls[k].classList.toggle('hidden', isAdmin);
    }
    var leavesGrid = document.getElementById('leavesLayoutGrid');
    if (leavesGrid) leavesGrid.classList.toggle('single-col', isAdmin);
    var otGrid = document.getElementById('overtimesLayoutGrid');
    if (otGrid) otGrid.classList.toggle('single-col', isAdmin);

    var roleSub = document.getElementById('sidebarRoleLabel');
    if (roleSub) roleSub.textContent = role + ' Panel';

    var sbAvatar = document.getElementById('sidebarUserAvatar');
    if (sbAvatar) sbAvatar.outerHTML = renderAvatarHtml(APP.user.fotoProfilUrl, APP.user.namaLengkap, 'sm').replace('class="', 'id="sidebarUserAvatar" class="');

    document.getElementById('sidebarUserName').textContent = APP.user.namaLengkap;
    document.getElementById('sidebarUserJob').textContent = APP.user.jabatan || role;

    // Notif lonceng atas (total) + badge terpisah untuk Cuti dan Lembur di sidebar
    var pa = APP.pendingApprovals || { cuti: 0, lembur: 0, total: 0 };
    toggleBadgeCount('sidebarTopNotifBadge', isManager, pa.total);
    toggleBadgeCount('subTopNotifBadge', isManager, pa.total);
    toggleBadgeCount('homeTopNotifBadge', isManager, pa.total);
    toggleBadgeCount('sidebarLeaveBadge', isManager, pa.cuti);
    toggleBadgeCount('sidebarOvertimeBadge', isManager, pa.lembur);
    toggleBadgeCount('leaveApprovalTabBadge', isManager, pa.cuti);
    toggleBadgeCount('overtimeApprovalTabBadge', isManager, pa.lembur);
    toggleBadgeCount('homePendingBadge', isManager, pa.total);

    // Tile ke-7: Approval untuk Atasan/Admin, Lokasi Kantor info untuk Karyawan
    document.getElementById('tileSevenLabel').textContent = isManager ? 'Approval' : 'Rekap PDF';
  }

  function openNotifModal() {
    var pa = APP.pendingApprovals || { cuti: 0, lembur: 0, total: 0, items: [] };
    var body = document.getElementById('notifModalBody');
    var html = '' +
      '<div class="notif-summary-row">' +
        '<div><div class="cell-title">Cuti / Izin / Sakit</div><div class="cell-sub">Menunggu ACC Anda</div></div>' +
        '<div style="display:flex;align-items:center;gap:8px;">' +
          '<span class="badge-pill ' + (pa.cuti > 0 ? 'amber' : 'neutral') + '">' + pa.cuti + '</span>' +
          '<button type="button" class="btn-secondary btn-sm" onclick="jumpFromNotif(\'leave\')">Buka</button>' +
        '</div>' +
      '</div>' +
      '<div class="notif-summary-row">' +
        '<div><div class="cell-title">Lembur (Overtime)</div><div class="cell-sub">Menunggu ACC Anda</div></div>' +
        '<div style="display:flex;align-items:center;gap:8px;">' +
          '<span class="badge-pill ' + (pa.lembur > 0 ? 'amber' : 'neutral') + '">' + pa.lembur + '</span>' +
          '<button type="button" class="btn-secondary btn-sm" onclick="jumpFromNotif(\'overtime\')">Buka</button>' +
        '</div>' +
      '</div>';

    if (pa.items && pa.items.length > 0) {
      html += '<div class="cell-sub" style="margin-top:6px;font-weight:700;">Antrean Pengajuan Terbaru:</div>';
      for (var i = 0; i < pa.items.length; i++) {
        var it = pa.items[i];
        var tLabel = (it.type === 'overtime') ? 'overtime' : 'leave';
        html += '<button type="button" class="notif-item-btn" data-type="' + tLabel + '" onclick="jumpFromNotif(this.getAttribute(\'data-type\'))">' +
          '<div><div class="cell-title">' + escHtml(it.namaKaryawan) + '</div>' +
          '<div class="cell-sub">' + escHtml(it.label) + '</div></div>' +
          '<span class="badge-pill amber">ACC &rsaquo;</span>' +
        '</button>';
      }
    } else if (pa.total === 0) {
      html += '<div class="muted-text text-center" style="padding:12px;">Semua pengajuan bawahan sudah diproses.</div>';
    }

    body.innerHTML = html;
    document.getElementById('notifModal').classList.remove('hidden');
  }

  function jumpFromNotif(type) {
    closeModal('notifModal');
    if (type === 'overtime') {
      APP.overtimeScope = 'approval';
      navigateTo('overtimes');
    } else {
      APP.leaveScope = 'approval';
      navigateTo('leaves');
    }
  }

  function handleTileSevenClick() {
    if (isCurrentManager()) {
      var pa = APP.pendingApprovals || { cuti: 0, lembur: 0, total: 0 };
      if (pa.lembur > 0 && pa.cuti === 0) {
        APP.overtimeScope = 'approval';
        navigateTo('overtimes');
      } else if (pa.cuti > 0 && pa.lembur > 0) {
        openNotifModal();
      } else {
        APP.leaveScope = 'approval';
        navigateTo('leaves');
      }
    } else {
      navigateTo('logs');
    }
  }

  // =========================================================================
  // HOME VIEW RENDERING + LIVE WORK TIMER + PROMO CAROUSEL
  // =========================================================================
  function renderHomeView() {
    var u = APP.user;
    if (!u) return;

    document.getElementById('homeGreetingText').textContent = getGreetingByHour();
    document.getElementById('homeUserName').textContent = u.namaLengkap;
    document.getElementById('homeRolePill').textContent = u.peran;

    var homeAv = document.getElementById('homeUserAvatar');
    if (homeAv) {
      homeAv.outerHTML = renderAvatarHtml(u.fotoProfilUrl, u.namaLengkap, 'md').replace('class="', 'id="homeUserAvatar" class="');
    }

    document.getElementById('heroShiftDateLabel').textContent = 'Jadwal shift • ' + formatIndoDateHeader();
    var sh = APP.shift || { namaShift: 'Office', jamMasuk: '09:00', jamPulang: '18:00' };
    var companyLabel = (APP.office && APP.office.namaPerusahaan) ? APP.office.namaPerusahaan : 'Office';
    document.getElementById('heroShiftTitle').textContent = companyLabel + ' • ' + sh.namaShift;
    document.getElementById('heroShiftHours').textContent = sh.jamMasuk + ' - ' + sh.jamPulang;

    var btnIn = document.getElementById('btnTriggerClockIn');
    var btnOut = document.getElementById('btnTriggerClockOut');
    if (APP.activeAttendance) {
      btnIn.disabled = true;
      btnOut.disabled = false;
    } else if (APP.todayAttendance) {
      btnIn.disabled = true;
      btnOut.disabled = true;
    } else {
      btnIn.disabled = false;
      btnOut.disabled = true;
    }

    // Ringkasan cepat untuk Atasan & Admin
    var metricsEl = document.getElementById('homeManagerMetrics');
    if (isCurrentManager()) {
      metricsEl.classList.remove('hidden');
      document.getElementById('metricHadirCount').textContent = APP.teamCounts.hadir;
      document.getElementById('metricCutiCount').textContent = APP.teamCounts.cuti;
      document.getElementById('metricAbsentCount').textContent = APP.teamCounts.belumMasuk;
    } else {
      metricsEl.classList.add('hidden');
    }

    startWorkTimer();
    renderPromoCarousel();
    renderHomeAvatarStrip();
  }

  function startWorkTimer() {
    if (APP.workTimer) clearInterval(APP.workTimer);
    var timerEl = document.getElementById('heroTimerBadge');

    function tick() {
      if (APP.activeAttendance && APP.activeAttendance.waktuMasuk) {
        var isoStr = APP.activeAttendance.waktuMasuk.replace(' ', 'T') + '+07:00';
        var startMs = Date.parse(isoStr);
        if (isNaN(startMs)) startMs = Date.now();
        var diffSec = Math.max(0, Math.floor((Date.now() - startMs) / 1000));
        var h = ('0' + Math.floor(diffSec / 3600)).slice(-2);
        var m = ('0' + Math.floor((diffSec % 3600) / 60)).slice(-2);
        var s = ('0' + (diffSec % 60)).slice(-2);
        timerEl.className = 'timer-pill running';
        timerEl.textContent = 'Jam Kerja: ' + h + ':' + m + ':' + s;
      } else if (APP.todayAttendance) {
        timerEl.className = 'timer-pill done';
        timerEl.textContent = 'Selesai • ' + formatDurationMinutes(APP.todayAttendance.durasiMenit);
      } else {
        timerEl.className = 'timer-pill idle';
        timerEl.textContent = 'Belum Clock In';
      }
    }

    tick();
    if (APP.activeAttendance) {
      APP.workTimer = setInterval(tick, 1000);
    }
  }

  function renderPromoCarousel() {
    if (APP.promoTimer) clearInterval(APP.promoTimer);
    var list = APP.announcements;
    if (!list || list.length === 0) {
      list = [{
        judul: 'Selamat Datang di Informa',
        isiSingkat: 'Gunakan absensi selfie GPS dan pantau rekap kehadiran serta slip gaji langsung dari HP.',
        labelTombol: 'Lihat Riwayat'
      }];
    }

    function showSlide(idx) {
      APP.promoIdx = idx % list.length;
      var item = list[APP.promoIdx];
      document.getElementById('promoTitle').textContent = item.judul;
      document.getElementById('promoDesc').textContent = item.isiSingkat;
      document.getElementById('promoBtn').textContent = item.labelTombol || 'Lihat Detail';

      var dotsHtml = '';
      for (var i = 0; i < list.length; i++) {
        dotsHtml += '<button type="button" class="promo-dot ' + (i === APP.promoIdx ? 'active' : '') + '" onclick="setPromoSlide(' + i + ')" aria-label="Slide ' + (i + 1) + '"></button>';
      }
      document.getElementById('promoDots').innerHTML = dotsHtml;
    }

    window.setPromoSlide = showSlide;
    showSlide(0);
    if (list.length > 1) {
      APP.promoTimer = setInterval(function() {
        showSlide(APP.promoIdx + 1);
      }, 6000);
    }
  }

  function handlePromoAction() {
    var idx = APP.promoIdx % 3;
    if (idx === 1) navigateTo('leaves');
    else if (idx === 2) navigateTo('payroll');
    else navigateTo('logs');
  }

  function renderHomeAvatarStrip() {
    var container = document.getElementById('homeAvatarStrip');
    var list = APP.teamList || [];
    var isManager = isCurrentManager();
    document.getElementById('homeReportsTitle').textContent = isManager ? 'Tim & Bawahan Hari Ini' : 'Status Rekan Kerja Hari Ini';

    if (list.length === 0) {
      container.innerHTML = '<span class="muted-text">Belum ada data karyawan aktif.</span>';
      return;
    }

    var maxShow = 5;
    var html = '';
    var showCount = Math.min(list.length, maxShow);
    for (var i = 0; i < showCount; i++) {
      var m = list[i];
      var firstName = m.namaLengkap.split(' ')[0];
      html += '<div class="strip-member" onclick="navigateTo(\'team\')" title="' + escHtml(m.namaLengkap + ' - ' + m.statusHarian) + '">' +
        '<div class="strip-avatar-wrap">' +
          renderAvatarHtml(m.fotoUrl, m.namaLengkap, 'lg') +
          '<span class="strip-status-dot ' + escHtml(m.statusBadge) + '"></span>' +
        '</div>' +
        '<div class="strip-name">' + escHtml(firstName) + '</div>' +
      '</div>';
    }

    if (list.length > maxShow) {
      html += '<div class="strip-more-badge" onclick="navigateTo(\'team\')">+' + (list.length - maxShow) + '</div>';
    }
    container.innerHTML = html;
  }

  function detectPassiveGps() {
    var gpsBadge = document.getElementById('heroGpsBadge');
    if (!navigator.geolocation) {
      gpsBadge.textContent = 'GPS tidak didukung';
      return;
    }
    navigator.geolocation.getCurrentPosition(
      function(pos) {
        APP.currentGps = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        if (APP.office) {
          var dist = haversineMeters(pos.coords.latitude, pos.coords.longitude, APP.office.latitude, APP.office.longitude);
          if (dist <= APP.office.radiusMeter) {
            gpsBadge.className = 'gps-pill in-range';
            gpsBadge.textContent = 'Dalam Radius (' + dist + 'm)';
          } else {
            gpsBadge.className = 'gps-pill out-range';
            gpsBadge.textContent = 'Luar Radius (' + dist + 'm)';
          }
        }
      },
      function() {
        gpsBadge.className = 'gps-pill';
        gpsBadge.textContent = 'Nyalakan GPS saat absen';
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  }

  // =========================================================================
  // NAVIGATION & CLIENT CACHE ORCHESTRATION
  // =========================================================================
  function navigateTo(viewName) {
    APP.currentView = viewName;
    saveLastViewName(viewName);

    var sections = document.querySelectorAll('.view-section');
    for (var i = 0; i < sections.length; i++) {
      sections[i].classList.remove('active');
    }

    var navItems = document.querySelectorAll('.sidebar-nav .nav-item');
    for (var j = 0; j < navItems.length; j++) {
      navItems[j].classList.toggle('active', navItems[j].getAttribute('data-view') === viewName);
    }

    var mapTitles = {
      home: ['Beranda', 'Informa'],
      team: ['Daftar Karyawan & Status', 'Pantau masuk, cuti & belum hadir'],
      logs: ['Rekap & Riwayat Kehadiran', 'Filter & download PDF Kop Surat'],
      leaves: ['Cuti, Izin & Sakit', 'Pengajuan berkas & persetujuan Atasan'],
      overtimes: ['Lembur (Overtime)', 'Ajukan & setujui jam lembur'],
      payroll: ['Penggajian & Slip Gaji', 'Slip gaji PDF berkop surat siap print'],
      office: ['Pengaturan Lokasi & Kop Surat', 'Peta Leaflet.js, Shift & Pengumuman']
    };

    var subHeader = document.getElementById('subViewHeader');
    if (viewName === 'home') {
      subHeader.classList.add('hidden');
      document.getElementById('viewHome').classList.add('active');
    } else {
      subHeader.classList.remove('hidden');
      var meta = mapTitles[viewName] || ['Menu', 'Informa'];
      document.getElementById('subViewTitle').textContent = meta[0];
      document.getElementById('subViewSubtitle').textContent = meta[1];
      var targetSec = document.getElementById('view' + viewName.charAt(0).toUpperCase() + viewName.slice(1));
      if (targetSec) targetSec.classList.add('active');
    }

    // Load data menggunakan Client In-Memory Cache jika tersedia
    if (viewName === 'team') loadTeamView(false);
    else if (viewName === 'logs') loadAttendanceLogs(false);
    else if (viewName === 'leaves') {
      var defLScope = (isCurrentAdmin() || (isCurrentManager() && APP.pendingApprovals && APP.pendingApprovals.cuti > 0 && !APP.leaveScopeManual)) ? 'approval' : (APP.leaveScope || 'mine');
      switchLeaveScope(defLScope);
    } else if (viewName === 'overtimes') {
      var defOScope = (isCurrentAdmin() || (isCurrentManager() && APP.pendingApprovals && APP.pendingApprovals.lembur > 0 && !APP.overtimeScopeManual)) ? 'approval' : (APP.overtimeScope || 'mine');
      switchOvertimeScope(defOScope);
    } else if (viewName === 'payroll') loadPayroll(false);
    else if (viewName === 'office') loadOfficeAdminView(false);
  }

  function forceRefreshCurrentView() {
    if (APP.currentView === 'home') {
      var skStart = Date.now();
      setSkeletonLoading(true);
      callServer('getBootstrapData', APP.token)
        .then(function(data) {
          var wait = Math.max(0, 260 - (Date.now() - skStart));
          setTimeout(function() {
            invalidateAllCaches();
            saveBootstrapSnapshot(data);
            applyBootstrapData(data);
            setSkeletonLoading(false);
            detectPassiveGps();
            showToast('Data beranda diperbarui.', 'success');
          }, wait);
        })
        .catch(function(err) {
          setSkeletonLoading(false);
          showToast(err.message, 'error');
        });
    } else if (APP.currentView === 'team') loadTeamView(true);
    else if (APP.currentView === 'logs') loadAttendanceLogs(true);
    else if (APP.currentView === 'leaves') loadLeaves(true);
    else if (APP.currentView === 'overtimes') loadOvertimes(true);
    else if (APP.currentView === 'payroll') loadPayroll(true);
    else if (APP.currentView === 'office') loadOfficeAdminView(true);
  }

  function openMoreDrawer() {
    var isAdmin = isCurrentAdmin();
    var isManager = isCurrentManager();
    var pa = APP.pendingApprovals || { cuti: 0, lembur: 0, total: 0 };
    var items = [
      { label: 'Foto Profil Saya', action: 'profile' },
      { label: 'Daftar Karyawan & Status Masuk/Cuti', view: 'team' },
      { label: 'Rekap Kehadiran & Download PDF', view: 'logs' }
    ];
    if (!isAdmin) {
      items.push({ label: 'Ajukan Cuti / Izin / Sakit', view: 'leaves' });
      items.push({ label: 'Ajukan Lembur (Overtime)', view: 'overtimes' });
    }
    items.push({ label: 'Slip Gaji PDF Berkop Surat', view: 'payroll' });
    if (isManager) {
      items.push({ label: (isAdmin ? 'Monitoring & ACC Cuti/Izin/Sakit (' : 'Persetujuan Cuti Bawahan (') + pa.cuti + ')', action: 'approvalLeaves' });
      items.push({ label: (isAdmin ? 'Monitoring & ACC Lembur (' : 'Persetujuan Lembur Bawahan (') + pa.lembur + ')', action: 'approvalOvertimes' });
    }
    if (isAdmin) {
      items.push({ label: 'Atur Lokasi Kantor (Leaflet.js), Shift & Kop', view: 'office' });
    }

    var html = '';
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (it.action === 'profile') {
        html += '<button type="button" class="drawer-menu-btn" onclick="closeModal(\'moreDrawerModal\');openProfilePhotoModal();">' +
          '<span>' + escHtml(it.label) + '</span><span>&rsaquo;</span></button>';
      } else if (it.action === 'approvalLeaves') {
        html += '<button type="button" class="drawer-menu-btn" onclick="closeModal(\'moreDrawerModal\');APP.leaveScope=\'approval\';navigateTo(\'leaves\');">' +
          '<span>' + escHtml(it.label) + '</span><span>&rsaquo;</span></button>';
      } else if (it.action === 'approvalOvertimes') {
        html += '<button type="button" class="drawer-menu-btn" onclick="closeModal(\'moreDrawerModal\');APP.overtimeScope=\'approval\';navigateTo(\'overtimes\');">' +
          '<span>' + escHtml(it.label) + '</span><span>&rsaquo;</span></button>';
      } else {
        html += '<button type="button" class="drawer-menu-btn" onclick="closeModal(\'moreDrawerModal\');navigateTo(\'' + it.view + '\');">' +
          '<span>' + escHtml(it.label) + '</span><span>&rsaquo;</span></button>';
      }
    }
    html += '<button type="button" class="btn-outline-danger btn-block mt-12" onclick="closeModal(\'moreDrawerModal\');handleLogout();">Keluar dari Akun</button>';

    document.getElementById('moreDrawerList').innerHTML = html;
    document.getElementById('moreDrawerModal').classList.remove('hidden');
  }

  function closeModal(modalId) {
    document.getElementById(modalId).classList.add('hidden');
  }

  function openPhotoModal(url, title) {
    if (!url) return;
    document.getElementById('photoModalTitle').textContent = title || 'Bukti Foto';
    document.getElementById('photoModalImg').src = url;
    document.getElementById('photoModalLink').href = url;
    document.getElementById('photoModal').classList.remove('hidden');
  }

  // =========================================================================
  // ATTENDANCE MODAL (NATIVE PHONE CAMERA + MANDATORY GPS + DRIVE LH3)
  // =========================================================================
  function openAttendanceModal(mode) {
    if (mode === 'auto') {
      if (APP.activeAttendance) mode = 'out';
      else if (APP.todayAttendance) {
        showToast('Anda sudah selesai absen masuk & pulang hari ini.', 'info');
        return;
      } else mode = 'in';
    }
    if (mode === 'in' && APP.activeAttendance) {
      showToast('Anda sudah Clock In hari ini. Silakan Clock Out saat pulang.', 'info');
      return;
    }
    if (mode === 'out' && !APP.activeAttendance) {
      showToast('Anda belum melakukan Clock In.', 'error');
      return;
    }

    APP.attMode = mode;
    APP.pendingSelfieBase64 = '';
    document.getElementById('attCameraInput').value = '';
    document.getElementById('attPreviewWrap').classList.add('hidden');
    document.getElementById('attSelfiePreview').src = '';
    document.getElementById('attCameraBtnText').textContent = 'Ambil Foto Selfie (Kamera HP)';
    document.getElementById('attOutsideReason').value = '';
    updateAttendanceReasonVisibility(false);

    document.getElementById('attModalTitle').textContent = (mode === 'in') ? 'Absen Masuk (Clock In)' : 'Absen Pulang (Clock Out)';
    document.getElementById('attendanceModal').classList.remove('hidden');
    refreshAttendanceGps();
  }

  function isClockInLateNow() {
    if (APP.attMode !== 'in' || !APP.shift || !APP.shift.jamMasuk) return false;
    var jkt = new Date(Date.now() + 7 * 3600 * 1000);
    var nowMinutes = jkt.getUTCHours() * 60 + jkt.getUTCMinutes();
    var parts = String(APP.shift.jamMasuk).split(':');
    var shiftMinutes = (parseInt(parts[0], 10) || 0) * 60 + (parseInt(parts[1], 10) || 0);
    var tol = parseInt(APP.shift.toleransiMenit, 10) || 0;
    return nowMinutes > (shiftMinutes + tol);
  }

  function updateAttendanceReasonVisibility(isOutside) {
    var reasonBox = document.getElementById('attReasonBox');
    var reasonLabel = document.getElementById('attReasonLabel');
    var reasonInput = document.getElementById('attOutsideReason');
    var isLate = isClockInLateNow();

    if (isOutside || isLate) {
      reasonBox.classList.remove('hidden');
      reasonInput.required = true;
      if (isOutside && isLate) {
        reasonLabel.innerHTML = 'Alasan Terlambat &amp; Absen di Luar Radius <span class="req">*</span>';
        reasonInput.placeholder = 'Contoh: Macet di perjalanan / tugas luar di lokasi klien...';
      } else if (isOutside) {
        reasonLabel.innerHTML = 'Alasan Absen di Luar Radius Kantor <span class="req">*</span>';
        reasonInput.placeholder = 'Contoh: Kunjungan klien / tugas lapangan / WFH disetujui...';
      } else {
        reasonLabel.innerHTML = 'Alasan Keterlambatan <span class="req">*</span>';
        reasonInput.placeholder = 'Contoh: Kendala transportasi / urusan keluarga mendesak...';
      }
    } else {
      reasonBox.classList.add('hidden');
      reasonInput.required = false;
    }
  }

  function refreshAttendanceGps() {
    var badge = document.getElementById('attGpsStatusBadge');
    var detail = document.getElementById('attGpsDetail');

    badge.className = 'badge-pill neutral';
    badge.textContent = 'Mengambil titik GPS...';
    detail.textContent = 'Mohon tunggu dan pastikan GPS HP aktif.';

    if (!navigator.geolocation) {
      badge.className = 'badge-pill red';
      badge.textContent = 'GPS Tidak Tersedia';
      detail.textContent = 'Perangkat/browser tidak mendukung geolokasi.';
      return;
    }

    navigator.geolocation.getCurrentPosition(
      function(pos) {
        var lat = pos.coords.latitude;
        var lng = pos.coords.longitude;
        APP.currentGps = { lat: lat, lng: lng };

        var office = APP.office || { latitude: -6.2246, longitude: 106.8096, radiusMeter: 150 };
        var dist = haversineMeters(lat, lng, office.latitude, office.longitude);
        var isOutside = dist > office.radiusMeter;
        var isLate = isClockInLateNow();

        if (isOutside) {
          badge.className = 'badge-pill red';
          badge.textContent = 'Di Luar Radius (' + dist + ' m)';
          detail.textContent = 'Batas kantor ' + office.radiusMeter + ' m. Alasan absen di luar lokasi wajib diisi.';
        } else {
          badge.className = 'badge-pill green';
          badge.textContent = 'Dalam Radius (' + dist + ' m)';
          detail.textContent = isLate
            ? 'Anda melewati jam masuk (' + APP.shift.jamMasuk + '). Wajib isi alasan keterlambatan.'
            : 'Koordinat terdeteksi: ' + lat.toFixed(5) + ', ' + lng.toFixed(5);
        }
        updateAttendanceReasonVisibility(isOutside);
      },
      function(err) {
        APP.currentGps = null;
        badge.className = 'badge-pill red';
        badge.textContent = 'GPS Ditolak / Mati';
        detail.textContent = 'Gagal membaca lokasi (' + err.message + '). Aktifkan izin lokasi lalu klik Perbarui GPS.';
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  }

  function handleSelfieSelected(event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;

    compressImageFile(file, 720, 0.76, function(base64Str) {
      APP.pendingSelfieBase64 = base64Str;
      document.getElementById('attSelfiePreview').src = base64Str;
      document.getElementById('attPreviewWrap').classList.remove('hidden');
      document.getElementById('attCameraBtnText').textContent = 'Ulangi Foto Selfie';
    });
  }

  function compressImageFile(file, maxWidth, quality, callback, outputMime) {
    var reader = new FileReader();
    reader.onload = function(e) {
      var img = new Image();
      img.onload = function() {
        var w = img.width;
        var h = img.height;
        if (w > maxWidth) {
          h = Math.round(h * (maxWidth / w));
          w = maxWidth;
        }
        var canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        var ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        var targetMime = outputMime || 'image/jpeg';
        callback(canvas.toDataURL(targetMime, quality));
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  function submitAttendanceForm() {
    if (!APP.currentGps) {
      showToast('Lokasi GPS wajib aktif terlebih dahulu.', 'error');
      refreshAttendanceGps();
      return;
    }
    if (!APP.pendingSelfieBase64) {
      showToast('Silakan ambil foto selfie dengan kamera HP.', 'error');
      return;
    }

    var office = APP.office || { latitude: -6.2246, longitude: 106.8096, radiusMeter: 150 };
    var dist = haversineMeters(APP.currentGps.lat, APP.currentGps.lng, office.latitude, office.longitude);
    var isOutside = dist > office.radiusMeter;
    var isLate = isClockInLateNow();
    var reason = document.getElementById('attOutsideReason').value.trim();

    if ((isOutside || isLate) && reason.length < 5) {
      updateAttendanceReasonVisibility(isOutside);
      var msgWarn = (isOutside && isLate)
        ? 'Anda terlambat & di luar radius kantor. Wajib isi alasan minimal 5 karakter.'
        : (isOutside ? 'Anda berada di luar radius kantor. Wajib isi alasan minimal 5 karakter.' : 'Anda tercatat terlambat. Wajib isi alasan keterlambatan minimal 5 karakter.');
      showToast(msgWarn, 'error');
      document.getElementById('attOutsideReason').focus();
      return;
    }

    var fnName = (APP.attMode === 'in') ? 'submitClockIn' : 'submitClockOut';
    setBtnLoading('btnSubmitAttendance', true, 'Mengunggah foto ke Drive...');

    callServer(fnName, APP.token, {
      lat: APP.currentGps.lat,
      lng: APP.currentGps.lng,
      reason: reason,
      photoBase64: APP.pendingSelfieBase64
    })
      .then(function(updatedHome) {
        invalidateAllCaches();
        applyBootstrapData(updatedHome);
        closeModal('attendanceModal');
        showToast((APP.attMode === 'in') ? 'Clock In berhasil! Timer kerja dimulai.' : 'Clock Out berhasil! Terima kasih atas kerja hari ini.', 'success');
      })
      .catch(function(err) {
        showToast(err.message, 'error');
      })
      .finally(function() {
        setBtnLoading('btnSubmitAttendance', false, '', 'Kirim Absensi');
      });
  }

  // =========================================================================
  // VIEW 2: DAFTAR KARYAWAN & MANAJEMEN AKUN ADMIN
  // =========================================================================
  function loadTeamView(forceRefresh) {
    if (!forceRefresh && APP.cache.team) {
      renderTeamTable(APP.cache.team.list, APP.cache.team.counts);
      return;
    }

    var isAdmin = isCurrentAdmin();
    var teamBody = document.getElementById('teamTableBody');
    if (teamBody) teamBody.innerHTML = renderTableSkeletonHtml(isAdmin ? 5 : 4, 4, true);
    setRefreshButtonsSpinning(true);

    var promises = [callServer('getTeamStatusToday', APP.token, {})];
    if (isAdmin) {
      promises.push(callServer('getEmployees', APP.token, { limit: 200, offset: 0 }));
    }

    Promise.all(promises)
      .then(function(results) {
        var teamRes = results[0];
        if (results[1]) {
          APP.employeesMeta = results[1];
        }
        APP.teamList = teamRes.list;
        APP.teamCounts = teamRes.counts;
        APP.cache.team = teamRes;
        renderTeamTable(teamRes.list, teamRes.counts);
      })
      .catch(function(err) {
        showToast(err.message, 'error');
      })
      .finally(function() {
        setRefreshButtonsSpinning(false);
      });
  }

  function filterTeamView() {
    var list = APP.cache.team ? APP.cache.team.list : APP.teamList;
    var counts = APP.cache.team ? APP.cache.team.counts : APP.teamCounts;
    renderTeamTable(list, counts);
  }

  function renderTeamTable(list, counts) {
    document.getElementById('legendHadir').textContent = (counts && counts.hadir) || 0;
    document.getElementById('legendCuti').textContent = (counts && counts.cuti) || 0;
    document.getElementById('legendAbsent').textContent = (counts && counts.belumMasuk) || 0;

    var search = (document.getElementById('teamSearchInput').value || '').trim().toLowerCase();
    var statusF = document.getElementById('teamStatusFilter').value;
    var isAdmin = isCurrentAdmin();

    // Buat peta detail karyawan untuk tombol edit admin
    var empById = {};
    if (APP.employeesMeta && APP.employeesMeta.items) {
      for (var m = 0; m < APP.employeesMeta.items.length; m++) {
        empById[APP.employeesMeta.items[m].idKaryawan] = APP.employeesMeta.items[m];
      }
    }

    var filtered = [];
    for (var i = 0; i < (list || []).length; i++) {
      var item = list[i];
      if (statusF !== 'ALL' && item.statusBadge !== statusF) continue;
      if (search) {
        var hay = (item.namaLengkap + ' ' + item.jabatan + ' ' + item.departemen).toLowerCase();
        if (hay.indexOf(search) === -1) continue;
      }
      filtered.push(item);
    }

    var tbody = document.getElementById('teamTableBody');
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="text-center muted-text">Tidak ada karyawan yang sesuai filter.</td></tr>';
      return;
    }

    var html = '';
    for (var j = 0; j < filtered.length; j++) {
      var r = filtered[j];
      var badgeCls = 'neutral';
      if (r.statusBadge === 'working' || r.statusBadge === 'present') badgeCls = 'green';
      else if (r.statusBadge === 'leave') badgeCls = 'amber';

      var jamInfo = '-';
      if (r.waktuMasuk) {
        jamInfo = 'In: ' + r.waktuMasuk.slice(11, 16);
        if (r.waktuPulang) jamInfo += ' • Out: ' + r.waktuPulang.slice(11, 16);
      }

      var thumbHtml = r.fotoMasukUrl
        ? '<img src="' + escHtml(r.fotoMasukUrl) + '" class="thumb-selfie" data-url="' + escHtml(r.fotoMasukUrl) + '" data-title="Selfie ' + escHtml(r.namaLengkap) + '" onclick="openPhotoModal(this.getAttribute(\'data-url\'), this.getAttribute(\'data-title\'))">'
        : '';

      html += '<tr>' +
        '<td class="td-primary-card" data-label="Karyawan"><div style="display:flex;align-items:center;gap:10px;">' +
          renderAvatarHtml(r.fotoUrl, r.namaLengkap, 'sm') +
          '<div><div class="cell-title">' + escHtml(r.namaLengkap) + '</div><div class="cell-sub">' + escHtml(r.peran) + ' • ' + escHtml(r.idKaryawan) + '</div></div>' +
        '</div></td>' +
        '<td data-label="Jabatan &amp; Divisi"><div><div class="cell-title">' + escHtml(r.jabatan || '-') + '</div><div class="cell-sub">' + escHtml(r.departemen || '-') + ' • Atasan: ' + escHtml(r.namaAtasan || '-') + '</div></div></td>' +
        '<td data-label="Status Hari Ini"><div><span class="badge-pill ' + badgeCls + '">' + escHtml(r.statusHarian) + '</span>' +
          (r.statusKehadiran ? '<div class="cell-sub">' + escHtml(r.statusKehadiran) + '</div>' : '') +
        '</div></td>' +
        '<td data-label="Jam &amp; Lokasi"><div>' + thumbHtml + '<span>' + escHtml(jamInfo) + '</span>' +
          (r.statusLokasiMasuk ? '<div class="cell-sub">' + escHtml(r.statusLokasiMasuk) + '</div>' : '') +
        '</div></td>';

      if (isAdmin) {
        html += '<td data-label="Kelola Akun"><button type="button" class="btn-secondary btn-sm" data-id="' + escHtml(r.idKaryawan) + '" onclick="openEmployeeModal(this.getAttribute(\'data-id\'))">Edit Akun</button></td>';
      }
      html += '</tr>';
    }
    tbody.innerHTML = html;
  }

  var empAccessEditedManually = false;

  function syncSuggestedAccessLevel() {
    if (empAccessEditedManually) return;
    var val = document.getElementById('empPeran').value;
    var el = document.getElementById('empAksesLevel');
    if (el) el.value = inferAccessLevelFromRoleText(val);
  }

  function openEmployeeModal(empId) {
    var shifts = APP.employeesMeta.shifts || [];
    var sups = APP.employeesMeta.supervisors || [];

    var supHtml = '';
    for (var s = 0; s < sups.length; s++) {
      if (empId && sups[s].idKaryawan === empId) continue;
      supHtml += '<option value="' + escHtml(sups[s].namaLengkap) + '" label="' + escHtml(sups[s].peran + ' • ' + sups[s].idKaryawan) + '"></option>';
    }
    var supListEl = document.getElementById('empAtasanList');
    if (supListEl) supListEl.innerHTML = supHtml;

    var shHtml = '';
    for (var k = 0; k < shifts.length; k++) {
      shHtml += '<option value="' + escHtml(shifts[k].idShift) + '">' + escHtml(shifts[k].namaShift + ' (' + shifts[k].jamMasuk + '-' + shifts[k].jamPulang + ')') + '</option>';
    }
    document.getElementById('empShift').innerHTML = shHtml;

    APP.pendingEmpPhotoBase64 = '';

    var found = null;
    if (empId && APP.employeesMeta.items) {
      for (var i = 0; i < APP.employeesMeta.items.length; i++) {
        if (APP.employeesMeta.items[i].idKaryawan === empId) {
          found = APP.employeesMeta.items[i];
          break;
        }
      }
    }

    var aksesSel = document.getElementById('empAksesLevel');
    if (aksesSel) {
      aksesSel.onchange = function() { empAccessEditedManually = true; };
    }

    var previewEl = document.getElementById('empPhotoPreview');
    if (found) {
      empAccessEditedManually = true;
      document.getElementById('empModalTitle').textContent = 'Edit Akun: ' + found.namaLengkap;
      document.getElementById('empId').value = found.idKaryawan;
      document.getElementById('empUsername').value = found.username;
      document.getElementById('empPassword').value = '';
      document.getElementById('empNama').value = found.namaLengkap;
      document.getElementById('empPeran').value = found.peran || 'Karyawan';
      if (aksesSel) aksesSel.value = found.aksesLevel || inferAccessLevelFromRoleText(found.peran);
      document.getElementById('empStatus').value = found.statusAkun;
      document.getElementById('empJabatan').value = found.jabatan;
      document.getElementById('empDepartemen').value = found.departemen;
      var atasanDisplay = (found.namaAtasan && found.namaAtasan !== '-') ? found.namaAtasan : (found.idAtasan || '');
      document.getElementById('empAtasan').value = atasanDisplay;
      document.getElementById('empShift').value = found.idShift || '';
      document.getElementById('empGaji').value = found.gajiTetap || 0;
      if (previewEl) previewEl.outerHTML = renderAvatarHtml(found.fotoProfilUrl, found.namaLengkap, 'lg').replace('class="', 'id="empPhotoPreview" class="');
    } else {
      empAccessEditedManually = false;
      document.getElementById('empModalTitle').textContent = 'Tambah Akun Karyawan Baru';
      document.getElementById('employeeForm').reset();
      document.getElementById('empId').value = '';
      document.getElementById('empPeran').value = 'Karyawan';
      if (aksesSel) aksesSel.value = 'Karyawan';
      document.getElementById('empGaji').value = 5000000;
      if (previewEl) previewEl.outerHTML = renderAvatarHtml('', 'Baru', 'lg').replace('class="', 'id="empPhotoPreview" class="');
    }

    document.getElementById('employeeModal').classList.remove('hidden');
  }

  function submitEmployeeForm() {
    var payload = {
      idKaryawan: document.getElementById('empId').value,
      username: document.getElementById('empUsername').value.trim(),
      password: document.getElementById('empPassword').value,
      namaLengkap: document.getElementById('empNama').value.trim(),
      peran: document.getElementById('empPeran').value.trim() || 'Karyawan',
      aksesLevel: document.getElementById('empAksesLevel') ? document.getElementById('empAksesLevel').value : 'Karyawan',
      statusAkun: document.getElementById('empStatus').value,
      jabatan: document.getElementById('empJabatan').value.trim(),
      departemen: document.getElementById('empDepartemen').value.trim(),
      idAtasan: document.getElementById('empAtasan').value.trim(),
      idShift: document.getElementById('empShift').value,
      gajiTetap: document.getElementById('empGaji').value
    };

    setBtnLoading('btnSaveEmployee', true, 'Menyimpan...');
    callServer('saveEmployee', APP.token, payload)
      .then(function(res) {
        invalidateAllCaches();
        closeModal('employeeModal');
        showToast(res.message || 'Akun karyawan berhasil disimpan.', 'success');
        loadTeamView(true);
      })
      .catch(function(err) {
        showToast(err.message, 'error');
      })
      .finally(function() {
        setBtnLoading('btnSaveEmployee', false, '', 'Simpan Akun Karyawan');
      });
  }

  // =========================================================================
  // VIEW 3: REKAP KEHADIRAN & DOWNLOAD PDF KOP SURAT
  // =========================================================================
  function loadAttendanceLogs(resetOffset) {
    if (!resetOffset && APP.cache.logs) {
      renderLogsTable(APP.cache.logs.items, APP.cache.logs.total);
      return;
    }
    if (resetOffset) APP.logsOffset = 0;

    var params = {
      search: document.getElementById('logSearchInput').value.trim(),
      startDate: document.getElementById('logStartDate').value,
      endDate: document.getElementById('logEndDate').value,
      status: document.getElementById('logStatusFilter').value,
      limit: APP.logsLimit,
      offset: APP.logsOffset
    };

    var logsBody = document.getElementById('logsTableBody');
    if (logsBody && (APP.logsOffset === 0 || resetOffset)) {
      logsBody.innerHTML = renderTableSkeletonHtml(5, 4, true);
    }
    setRefreshButtonsSpinning(true);

    callServer('getAttendanceLogs', APP.token, params)
      .then(function(res) {
        if (APP.logsOffset === 0) {
          APP.logsItems = res.items;
        } else {
          APP.logsItems = APP.logsItems.concat(res.items);
        }
        APP.logsTotal = res.total;
        APP.cache.logs = { items: APP.logsItems, total: res.total };
        renderLogsTable(APP.logsItems, res.total);
      })
      .catch(function(err) {
        showToast(err.message, 'error');
      })
      .finally(function() {
        setRefreshButtonsSpinning(false);
      });
  }

  function loadMoreLogs() {
    APP.logsOffset += APP.logsLimit;
    loadAttendanceLogs(false);
  }

  function renderLogsTable(items, total) {
    var tbody = document.getElementById('logsTableBody');
    document.getElementById('logsCountInfo').textContent = 'Menampilkan ' + items.length + ' dari ' + total + ' riwayat';

    var btnMore = document.getElementById('btnLoadMoreLogs');
    btnMore.classList.toggle('hidden', items.length >= total);

    if (items.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="text-center muted-text">Belum ada data kehadiran pada filter ini.</td></tr>';
      return;
    }

    var html = '';
    for (var i = 0; i < items.length; i++) {
      var r = items[i];
      var inPhoto = r.fotoMasukUrl
        ? '<img src="' + escHtml(r.fotoMasukUrl) + '" class="thumb-selfie" data-url="' + escHtml(r.fotoMasukUrl) + '" data-title="Selfie Masuk • ' + escHtml(r.namaKaryawan) + '" onclick="openPhotoModal(this.getAttribute(\'data-url\'), this.getAttribute(\'data-title\'))">'
        : '';
      var outPhoto = r.fotoPulangUrl
        ? '<img src="' + escHtml(r.fotoPulangUrl) + '" class="thumb-selfie" data-url="' + escHtml(r.fotoPulangUrl) + '" data-title="Selfie Pulang • ' + escHtml(r.namaKaryawan) + '" onclick="openPhotoModal(this.getAttribute(\'data-url\'), this.getAttribute(\'data-title\'))">'
        : '';

      var statCls = (r.statusKehadiran === 'Terlambat') ? 'amber' : 'green';
      var lokInCls = (r.statusLokasiMasuk === 'Luar Radius') ? 'red' : 'neutral';

      html += '<tr>' +
        '<td class="td-primary-card" data-label="Tanggal &amp; ID"><div class="cell-title">' + escHtml(r.tanggal) + '</div><div class="cell-sub">' + escHtml(r.idAbsensi) + '</div></td>' +
        '<td data-label="Karyawan &amp; Shift"><div><div class="cell-title">' + escHtml(r.namaKaryawan) + '</div><div class="cell-sub">' + escHtml(r.namaShift) + '</div></div></td>' +
        '<td data-label="Absen Masuk"><div>' + inPhoto + '<b>' + escHtml(r.waktuMasuk ? r.waktuMasuk.slice(11, 16) : '-') + '</b>' +
          '<div class="cell-sub"><span class="badge-pill ' + lokInCls + '">' + escHtml(r.statusLokasiMasuk + ' (' + r.jarakMasukMeter + 'm)') + '</span></div>' +
          (r.alasanMasukLuar && r.alasanMasukLuar !== '-' ? '<div class="cell-sub">Alasan: ' + escHtml(r.alasanMasukLuar) + '</div>' : '') +
        '</div></td>' +
        '<td data-label="Absen Pulang"><div>' + (r.waktuPulang
          ? (outPhoto + '<b>' + escHtml(r.waktuPulang.slice(11, 16)) + '</b><div class="cell-sub">' + escHtml(r.statusLokasiPulang + ' (' + r.jarakPulangMeter + 'm)') + '</div>' +
            (r.alasanPulangLuar && r.alasanPulangLuar !== '-' ? '<div class="cell-sub">Alasan: ' + escHtml(r.alasanPulangLuar) + '</div>' : ''))
          : '<span class="badge-pill blue">Aktif Bekerja</span>') +
        '</div></td>' +
        '<td data-label="Durasi &amp; Status"><div><span class="badge-pill ' + statCls + '">' + escHtml(r.statusKehadiran) + '</span>' +
          '<div class="cell-sub">' + (r.durasiMenit ? formatDurationMinutes(r.durasiMenit) : '-') + '</div>' +
        '</div></td>' +
      '</tr>';
    }
    tbody.innerHTML = html;
  }

  function generateAttendancePdfPreview() {
    var params = {
      search: document.getElementById('logSearchInput').value.trim(),
      startDate: document.getElementById('logStartDate').value,
      endDate: document.getElementById('logEndDate').value,
      status: document.getElementById('logStatusFilter').value
    };

    showToast('Menyiapkan dokumen PDF Kop Surat...', 'info');
    callServer('getAttendanceReportPdfData', APP.token, params)
      .then(function(res) {
        APP.currentPdfFilename = 'Rekap_Kehadiran_Informa_' + formatNowStrFile() + '.pdf';
        document.getElementById('printModalTitle').textContent = 'Rekap Kehadiran PDF';

        var rowsHtml = '';
        for (var i = 0; i < res.items.length; i++) {
          var r = res.items[i];
          rowsHtml += '<tr>' +
            '<td>' + (i + 1) + '</td>' +
            '<td>' + escHtml(formatDdMmYyyy(r.tanggal)) + '</td>' +
            '<td>' + escHtml(r.namaKaryawan) + '<br><small>' + escHtml(r.namaShift) + '</small></td>' +
            '<td>' + escHtml(r.waktuMasuk ? r.waktuMasuk.slice(11, 16) : '-') + '<br><small>' + escHtml(r.statusLokasiMasuk) + '</small></td>' +
            '<td>' + escHtml(r.waktuPulang ? r.waktuPulang.slice(11, 16) : '-') + '<br><small>' + escHtml(r.statusLokasiPulang || '-') + '</small></td>' +
            '<td>' + (r.durasiMenit ? formatDurationMinutes(r.durasiMenit) : '-') + '</td>' +
            '<td>' + escHtml(r.statusKehadiran) + (r.alasanMasukLuar && r.alasanMasukLuar !== '-' ? '<br><small>Ket: ' + escHtml(r.alasanMasukLuar) + '</small>' : '') + '</td>' +
          '</tr>';
        }
        if (!rowsHtml) {
          rowsHtml = '<tr><td colspan="7" class="text-center">Tidak ada data kehadiran pada periode ini.</td></tr>';
        }

        var html = renderKopSuratHtml(res.office) +
          '<div class="doc-title-block">' +
            '<h4>LAPORAN REKAPITULASI KEHADIRAN KARYAWAN</h4>' +
            '<p>Periode: ' + escHtml(formatDdMmYyyy(res.startDate)) + ' s/d ' + escHtml(formatDdMmYyyy(res.endDate)) + ' • Dicetak: ' + escHtml(res.generatedAt) + '</p>' +
          '</div>' +
          '<table class="pdf-table">' +
            '<thead><tr><th>No</th><th>Tanggal</th><th>Nama Karyawan</th><th>Masuk</th><th>Pulang</th><th>Durasi</th><th>Status</th></tr></thead>' +
            '<tbody>' + rowsHtml + '</tbody>' +
          '</table>' +
          '<div class="pdf-sign-row"><div class="pdf-sign-box">' +
            '<div>Mengetahui, HR / Admin</div>' +
            '<div class="pdf-sign-space"></div>' +
            '<div><b>' + escHtml(res.generatedBy) + '</b></div>' +
          '</div></div>';

        document.getElementById('printSheetArea').innerHTML = html;
        document.getElementById('printPreviewModal').classList.remove('hidden');
      })
      .catch(function(err) {
        showToast(err.message, 'error');
      });
  }

  // =========================================================================
  // VIEW 4: CUTI / IZIN / SAKIT + LAMPIRAN + APPROVAL ATASAN
  // =========================================================================
  function switchLeaveScope(scope, isManual) {
    if (isManual) APP.leaveScopeManual = true;
    if (isCurrentAdmin()) scope = 'approval';
    APP.leaveScope = scope;
    var btns = document.querySelectorAll('#leaveScopeTabs .tab-pill');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-scope') === scope);
    }
    var isAdmin = isCurrentAdmin();
    document.getElementById('leaveFormCard').classList.toggle('hidden', isAdmin || scope === 'approval');
    document.getElementById('leaveListHeading').textContent = (scope === 'approval')
      ? (isAdmin ? 'Monitoring Semua Pengajuan & ACC Bawahan' : 'Daftar Persetujuan Tim Bawahan')
      : 'Riwayat Pengajuan Saya';
    loadLeaves(false);
  }

  function loadLeaves(forceRefresh) {
    var statusF = document.getElementById('leaveStatusFilter').value;
    var cacheKey = APP.leaveScope + '_' + statusF;
    if (!forceRefresh && APP.cache.leaves[cacheKey]) {
      renderLeavesList(APP.cache.leaves[cacheKey]);
      return;
    }

    var leavesEl = document.getElementById('leavesListContainer');
    if (leavesEl) leavesEl.innerHTML = renderCardsSkeletonHtml(3);
    setRefreshButtonsSpinning(true);

    callServer('getLeaves', APP.token, { scope: APP.leaveScope, status: statusF, limit: 30, offset: 0 })
      .then(function(res) {
        APP.cache.leaves[cacheKey] = res.items;
        renderLeavesList(res.items);
      })
      .catch(function(err) {
        showToast(err.message, 'error');
      })
      .finally(function() {
        setRefreshButtonsSpinning(false);
      });
  }

  function renderLeavesList(items) {
    var container = document.getElementById('leavesListContainer');
    if (!items || items.length === 0) {
      container.innerHTML = '<div class="muted-text text-center" style="padding:18px;">Belum ada data pengajuan.</div>';
      return;
    }

    var isApproverView = (APP.leaveScope === 'approval') && isCurrentManager();
    var html = '';
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var cls = 'amber';
      if (item.statusApproval === 'Disetujui') cls = 'green';
      else if (item.statusApproval === 'Ditolak') cls = 'red';

      var attachHtml = '';
      if (item.lampiranDriveUrl || item.lampiranUrl) {
        attachHtml = '<div class="mt-12"><a href="' + escHtml(item.lampiranDriveUrl || item.lampiranUrl) + '" target="_blank" rel="noopener" class="btn-link">Lihat Lampiran Berkas &rarr;</a></div>';
      }

      var actionHtml = '';
      if (isApproverView && item.statusApproval === 'Menunggu') {
        if (item.canApprove) {
          actionHtml = '<div class="list-card-actions">' +
            '<button type="button" class="btn-primary-red btn-sm" data-id="' + escHtml(item.idPengajuan) + '" onclick="openApprovalModal(\'leave\', this.getAttribute(\'data-id\'), \'Disetujui\')">Setujui</button>' +
            '<button type="button" class="btn-outline-danger btn-sm" data-id="' + escHtml(item.idPengajuan) + '" onclick="openApprovalModal(\'leave\', this.getAttribute(\'data-id\'), \'Ditolak\')">Tolak</button>' +
          '</div>';
        } else {
          actionHtml = '<div class="cell-sub mt-12">Menunggu ACC Atasan Langsung: <b>' + escHtml(item.namaAtasan || '-') + '</b></div>';
        }
      }

      html += '<div class="list-card-item">' +
        '<div class="list-card-top">' +
          '<div>' +
            '<div class="cell-title">' + escHtml(item.namaKaryawan) + ' • ' + escHtml(item.jenis) + '</div>' +
            '<div class="cell-sub">' + escHtml(item.tanggalMulai) + ' s/d ' + escHtml(item.tanggalSelesai) + ' (' + escHtml(item.idPengajuan) + ')</div>' +
            (isApproverView && item.namaAtasan ? '<div class="cell-sub">Atasan Langsung: <b>' + escHtml(item.namaAtasan) + '</b></div>' : '') +
          '</div>' +
          '<span class="badge-pill ' + cls + '">' + escHtml(item.statusApproval) + '</span>' +
        '</div>' +
        '<div class="mt-12" style="font-size:13px;">' + escHtml(item.keterangan) + '</div>' +
        (item.catatanAtasan ? '<div class="cell-sub mt-12">Catatan Atasan: <b>' + escHtml(item.catatanAtasan) + '</b> (' + escHtml(item.diprosesOleh || '-') + ')</div>' : '') +
        attachHtml +
        actionHtml +
      '</div>';
    }
    container.innerHTML = html;
  }

  function submitLeaveForm() {
    var jenis = document.getElementById('leaveJenis').value;
    var tglMulai = document.getElementById('leaveStart').value;
    var tglSelesai = document.getElementById('leaveEnd').value;
    var keterangan = document.getElementById('leaveReason').value.trim();
    var fileInp = document.getElementById('leaveFile');
    var file = fileInp.files && fileInp.files[0];

    setBtnLoading('btnSubmitLeave', true, 'Mengirim pengajuan...');

    function sendPayload(fileBase64, fileMime, fileName) {
      callServer('submitLeave', APP.token, {
        jenis: jenis,
        tanggalMulai: tglMulai,
        tanggalSelesai: tglSelesai,
        keterangan: keterangan,
        fileBase64: fileBase64 || '',
        fileMime: fileMime || '',
        fileName: fileName || ''
      })
        .then(function(res) {
          APP.cache.leaves = {};
          document.getElementById('leaveReason').value = '';
          fileInp.value = '';
          showToast(res.message, 'success');
          loadLeaves(true);
        })
        .catch(function(err) {
          showToast(err.message, 'error');
        })
        .finally(function() {
          setBtnLoading('btnSubmitLeave', false, '', 'Kirim Pengajuan');
        });
    }

    if (file) {
      var reader = new FileReader();
      reader.onload = function(e) {
        sendPayload(e.target.result, file.type, file.name);
      };
      reader.readAsDataURL(file);
    } else {
      sendPayload('', '', '');
    }
  }

  // =========================================================================
  // VIEW 5: LEMBUR (OVERTIME)
  // =========================================================================
  function switchOvertimeScope(scope, isManual) {
    if (isManual) APP.overtimeScopeManual = true;
    if (isCurrentAdmin()) scope = 'approval';
    APP.overtimeScope = scope;
    var btns = document.querySelectorAll('#overtimeScopeTabs .tab-pill');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-scope') === scope);
    }
    var isAdmin = isCurrentAdmin();
    var otCard = document.getElementById('overtimeFormCard');
    if (otCard) otCard.classList.toggle('hidden', isAdmin || scope === 'approval');
    var otHeading = document.getElementById('overtimeListHeading');
    if (otHeading) {
      otHeading.textContent = (scope === 'approval')
        ? (isAdmin ? 'Monitoring Semua Lembur & ACC Bawahan' : 'Persetujuan Lembur Bawahan')
        : 'Daftar Lembur Saya';
    }
    loadOvertimes(false);
  }

  function loadOvertimes(forceRefresh) {
    var statusFEl = document.getElementById('overtimeStatusFilter');
    var statusF = statusFEl ? statusFEl.value : 'ALL';
    var key = APP.overtimeScope + '_' + statusF;
    if (!forceRefresh && APP.cache.overtimes[key]) {
      renderOvertimesList(APP.cache.overtimes[key]);
      return;
    }

    var otEl = document.getElementById('overtimesListContainer');
    if (otEl) otEl.innerHTML = renderCardsSkeletonHtml(3);
    setRefreshButtonsSpinning(true);

    callServer('getOvertimes', APP.token, { scope: APP.overtimeScope, status: statusF, limit: 30, offset: 0 })
      .then(function(res) {
        APP.cache.overtimes[key] = res.items;
        renderOvertimesList(res.items);
      })
      .catch(function(err) { showToast(err.message, 'error'); })
      .finally(function() { setRefreshButtonsSpinning(false); });
  }

  function renderOvertimesList(items) {
    var container = document.getElementById('overtimesListContainer');
    if (!items || items.length === 0) {
      container.innerHTML = '<div class="muted-text text-center" style="padding:18px;">Belum ada pengajuan lembur.</div>';
      return;
    }

    var isApprover = (APP.overtimeScope === 'approval') && isCurrentManager();
    var html = '';
    for (var i = 0; i < items.length; i++) {
      var r = items[i];
      var cls = (r.statusApproval === 'Disetujui') ? 'green' : (r.statusApproval === 'Ditolak' ? 'red' : 'amber');
      var actHtml = '';
      if (isApprover && r.statusApproval === 'Menunggu') {
        if (r.canApprove) {
          actHtml = '<div class="list-card-actions">' +
            '<button type="button" class="btn-primary-red btn-sm" data-id="' + escHtml(r.idLembur) + '" onclick="openApprovalModal(\'overtime\', this.getAttribute(\'data-id\'), \'Disetujui\')">Setujui</button>' +
            '<button type="button" class="btn-outline-danger btn-sm" data-id="' + escHtml(r.idLembur) + '" onclick="openApprovalModal(\'overtime\', this.getAttribute(\'data-id\'), \'Ditolak\')">Tolak</button>' +
          '</div>';
        } else {
          actHtml = '<div class="cell-sub mt-12">Menunggu ACC Atasan Langsung: <b>' + escHtml(r.namaAtasan || '-') + '</b></div>';
        }
      }

      html += '<div class="list-card-item">' +
        '<div class="list-card-top">' +
          '<div><div class="cell-title">' + escHtml(r.namaKaryawan) + '</div>' +
          '<div class="cell-sub">' + escHtml(r.tanggalLembur + ' (' + r.jamMulai + ' - ' + r.jamSelesai + ') • ' + formatDurationMinutes(r.durasiMenit)) + '</div>' +
          (isApprover && r.namaAtasan ? '<div class="cell-sub">Atasan Langsung: <b>' + escHtml(r.namaAtasan) + '</b></div>' : '') +
          '</div>' +
          '<span class="badge-pill ' + cls + '">' + escHtml(r.statusApproval) + '</span>' +
        '</div>' +
        '<div class="mt-12" style="font-size:13px;">' + escHtml(r.alasan) + '</div>' +
        (r.catatanAtasan ? '<div class="cell-sub mt-12">Catatan: ' + escHtml(r.catatanAtasan) + '</div>' : '') +
        actHtml +
      '</div>';
    }
    container.innerHTML = html;
  }

  function submitOvertimeForm() {
    var payload = {
      tanggalLembur: document.getElementById('otDate').value,
      jamMulai: document.getElementById('otStart').value,
      jamSelesai: document.getElementById('otEnd').value,
      alasan: document.getElementById('otReason').value.trim()
    };

    setBtnLoading('btnSubmitOvertime', true, 'Mengirim...');
    callServer('submitOvertime', APP.token, payload)
      .then(function() {
        APP.cache.overtimes = {};
        document.getElementById('otReason').value = '';
        showToast('Pengajuan lembur berhasil dikirim.', 'success');
        loadOvertimes(true);
      })
      .catch(function(err) { showToast(err.message, 'error'); })
      .finally(function() { setBtnLoading('btnSubmitOvertime', false, '', 'Ajukan Lembur'); });
  }

  function openApprovalModal(type, id, decision) {
    document.getElementById('appTargetType').value = type;
    document.getElementById('appTargetId').value = id;
    document.getElementById('appDecision').value = decision;
    document.getElementById('appNote').value = '';
    document.getElementById('appModalTitle').textContent = (decision === 'Disetujui' ? 'Setujui Pengajuan ' : 'Tolak Pengajuan ') + id;
    document.getElementById('approvalModal').classList.remove('hidden');
  }

  function submitApprovalDecision() {
    var type = document.getElementById('appTargetType').value;
    var id = document.getElementById('appTargetId').value;
    var decision = document.getElementById('appDecision').value;
    var note = document.getElementById('appNote').value.trim();

    setBtnLoading('btnConfirmApproval', true, 'Memproses...');
    var fn = (type === 'leave') ? 'processLeaveApproval' : 'processOvertimeApproval';
    var payload = (type === 'leave')
      ? { idPengajuan: id, statusApproval: decision, catatanAtasan: note }
      : { idLembur: id, statusApproval: decision, catatanAtasan: note };

    callServer(fn, APP.token, payload)
      .then(function(res) {
        setPendingApprovalsState(res.pendingApprovals || res.pendingApprovalsCount || 0);
        invalidateAllCaches();
        renderRoleVisibility();
        closeModal('approvalModal');
        showToast('Pengajuan berhasil ' + decision.toLowerCase() + '.', 'success');
        if (type === 'leave') loadLeaves(true);
        else loadOvertimes(true);
      })
      .catch(function(err) { showToast(err.message, 'error'); })
      .finally(function() { setBtnLoading('btnConfirmApproval', false, '', 'Konfirmasi'); });
  }

  // =========================================================================
  // VIEW 6: PENGGAJIAN & SLIP GAJI PDF KOP SURAT
  // =========================================================================
  function loadPayroll(forceRefresh) {
    var periode = document.getElementById('payrollPeriod').value;
    if (!forceRefresh && APP.cache.payroll[periode]) {
      APP.payrollItems = APP.cache.payroll[periode].items;
      renderPayrollTable();
      return;
    }

    var payBody = document.getElementById('payrollTableBody');
    if (payBody) payBody.innerHTML = renderTableSkeletonHtml(5, 4, true);
    setRefreshButtonsSpinning(true);

    callServer('getPayrollList', APP.token, { periodeBulan: periode })
      .then(function(res) {
        APP.office = res.office || APP.office;
        APP.payrollItems = res.items;
        APP.cache.payroll[periode] = res;
        renderPayrollTable();
      })
      .catch(function(err) { showToast(err.message, 'error'); })
      .finally(function() { setRefreshButtonsSpinning(false); });
  }

  function filterPayrollLocal() {
    renderPayrollTable();
  }

  function renderPayrollTable() {
    var tbody = document.getElementById('payrollTableBody');
    var search = (document.getElementById('payrollSearch').value || '').trim().toLowerCase();
    var isAdmin = isCurrentAdmin();

    var list = [];
    for (var i = 0; i < APP.payrollItems.length; i++) {
      var p = APP.payrollItems[i];
      if (search && (p.namaKaryawan + ' ' + p.jabatan).toLowerCase().indexOf(search) === -1) continue;
      list.push(p);
    }

    if (list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="text-center muted-text">Data penggajian belum tersedia.</td></tr>';
      return;
    }

    var html = '';
    for (var j = 0; j < list.length; j++) {
      var r = list[j];
      var badge = r.sudahTerbit
        ? '<span class="badge-pill green">Terbit</span>'
        : '<span class="badge-pill neutral">Draft Pokok</span>';

      html += '<tr>' +
        '<td class="td-primary-card" data-label="Karyawan"><div class="cell-title">' + escHtml(r.namaKaryawan) + '</div><div class="cell-sub">' + escHtml(r.jabatan || '-') + ' • ' + badge + '</div></td>' +
        '<td data-label="Gaji Pokok"><b class="money-nowrap">' + escHtml(formatRupiah(r.gajiPokok)) + '</b></td>' +
        '<td data-label="Tambahan / Potongan"><div><div class="text-emerald money-nowrap">+ ' + escHtml(formatRupiah(r.totalTambahan)) + '</div><br><div class="text-amber money-nowrap">- ' + escHtml(formatRupiah(r.totalPotongan)) + '</div></div></td>' +
        '<td data-label="Gaji Bersih (THP)"><strong class="money-nowrap" style="color:var(--red-dark);">' + escHtml(formatRupiah(r.gajiBersih)) + '</strong></td>' +
        '<td data-label="Aksi"><div class="toolbar-inline">' +
          '<button type="button" class="btn-primary-red btn-sm" data-id="' + escHtml(r.idKaryawan) + '" onclick="openPayslipPdfById(this.getAttribute(\'data-id\'))">Slip PDF</button>' +
          (isAdmin ? '<button type="button" class="btn-secondary btn-sm" data-id="' + escHtml(r.idKaryawan) + '" onclick="openSalaryModal(this.getAttribute(\'data-id\'))">Atur Gaji</button>' : '') +
        '</div></td>' +
      '</tr>';
    }
    tbody.innerHTML = html;
  }

  function openSalaryModal(empId) {
    var found = null;
    for (var i = 0; i < APP.payrollItems.length; i++) {
      if (APP.payrollItems[i].idKaryawan === empId) {
        found = APP.payrollItems[i];
        break;
      }
    }
    if (!found) return;

    document.getElementById('salModalTitle').textContent = 'Atur Gaji: ' + found.namaKaryawan;
    document.getElementById('salModalSub').textContent = 'Periode ' + found.periodeBulan + ' • ' + (found.jabatan || '');
    document.getElementById('salEmpId').value = found.idKaryawan;
    document.getElementById('salPeriode').value = found.periodeBulan;
    document.getElementById('salPokok').value = found.gajiPokok || 0;
    document.getElementById('salNote').value = found.catatanAdmin || '';

    document.getElementById('salAddRows').innerHTML = '';
    document.getElementById('salDedRows').innerHTML = '';

    var adds = found.rincianTambahan || [];
    for (var a = 0; a < adds.length; a++) addSalaryComponentRow('add', adds[a].label, adds[a].nominal);
    var deds = found.rincianPotongan || [];
    for (var d = 0; d < deds.length; d++) addSalaryComponentRow('ded', deds[d].label, deds[d].nominal);

    recalcSalaryPreview();
    document.getElementById('salaryModal').classList.remove('hidden');
  }

  function addSalaryComponentRow(kind, labelVal, nomVal) {
    var container = document.getElementById(kind === 'add' ? 'salAddRows' : 'salDedRows');
    var row = document.createElement('div');
    row.className = 'comp-row';
    row.innerHTML = '<input type="text" class="comp-label" placeholder="' + (kind === 'add' ? 'Tunjangan / Bonus' : 'Potongan / Kasbon') + '" value="' + escHtml(labelVal || '') + '">' +
      '<input type="number" class="comp-nom" min="0" placeholder="Nominal" value="' + escHtml(nomVal || 0) + '" oninput="recalcSalaryPreview()">' +
      '<button type="button" class="btn-icon-ghost" onclick="this.parentNode.remove();recalcSalaryPreview();">✕</button>';
    container.appendChild(row);
  }

  function collectSalaryComponents(containerId) {
    var rows = document.querySelectorAll('#' + containerId + ' .comp-row');
    var arr = [];
    for (var i = 0; i < rows.length; i++) {
      var lbl = rows[i].querySelector('.comp-label').value.trim();
      var nom = parseFloat(rows[i].querySelector('.comp-nom').value) || 0;
      if (lbl || nom > 0) arr.push({ label: lbl || 'Komponen', nominal: nom });
    }
    return arr;
  }

  function recalcSalaryPreview() {
    var pokok = parseFloat(document.getElementById('salPokok').value) || 0;
    var adds = collectSalaryComponents('salAddRows');
    var deds = collectSalaryComponents('salDedRows');
    var totAdd = 0;
    for (var i = 0; i < adds.length; i++) totAdd += adds[i].nominal;
    var totDed = 0;
    for (var j = 0; j < deds.length; j++) totDed += deds[j].nominal;
    document.getElementById('salNetPreview').textContent = formatRupiah(pokok + totAdd - totDed);
  }

  function submitSalaryForm() {
    var payload = {
      idKaryawan: document.getElementById('salEmpId').value,
      periodeBulan: document.getElementById('salPeriode').value,
      gajiPokok: parseFloat(document.getElementById('salPokok').value) || 0,
      rincianTambahan: collectSalaryComponents('salAddRows'),
      rincianPotongan: collectSalaryComponents('salDedRows'),
      catatanAdmin: document.getElementById('salNote').value.trim()
    };

    setBtnLoading('btnSaveSalary', true, 'Menyimpan slip...');
    callServer('saveSalarySlip', APP.token, payload)
      .then(function() {
        APP.cache.payroll = {};
        APP.cache.team = null;
        closeModal('salaryModal');
        showToast('Slip gaji berhasil disimpan & diterbitkan.', 'success');
        loadPayroll(true);
      })
      .catch(function(err) { showToast(err.message, 'error'); })
      .finally(function() { setBtnLoading('btnSaveSalary', false, '', 'Simpan & Terbitkan Slip'); });
  }

  function openPayslipPdfById(empId) {
    var slip = null;
    for (var i = 0; i < APP.payrollItems.length; i++) {
      if (APP.payrollItems[i].idKaryawan === empId) {
        slip = APP.payrollItems[i];
        break;
      }
    }
    if (!slip) return;

    APP.currentPdfFilename = 'Slip_Gaji_' + slip.namaKaryawan.replace(/\s+/g, '_') + '_' + slip.periodeBulan + '.pdf';
    document.getElementById('printModalTitle').textContent = 'Slip Gaji PDF • ' + slip.namaKaryawan;

    var addRows = '<tr><td>Gaji Pokok Bulanan</td><td style="text-align:right;">' + escHtml(formatRupiah(slip.gajiPokok)) + '</td></tr>';
    var adds = slip.rincianTambahan || [];
    for (var a = 0; a < adds.length; a++) {
      addRows += '<tr><td>' + escHtml(adds[a].label) + '</td><td style="text-align:right;">' + escHtml(formatRupiah(adds[a].nominal)) + '</td></tr>';
    }

    var dedRows = '';
    var deds = slip.rincianPotongan || [];
    for (var d = 0; d < deds.length; d++) {
      dedRows += '<tr><td>' + escHtml(deds[d].label) + '</td><td style="text-align:right;">' + escHtml(formatRupiah(deds[d].nominal)) + '</td></tr>';
    }
    if (!dedRows) dedRows = '<tr><td>Tidak ada potongan</td><td style="text-align:right;">Rp 0</td></tr>';

    var formattedNoSlip = buildFormattedSlipNumber(slip, APP.office);

    var html = renderKopSuratHtml(APP.office) +
      '<div class="doc-title-block">' +
        '<h4>SLIP GAJI KARYAWAN</h4>' +
        '<p>No. Slip: ' + escHtml(formattedNoSlip) + '</p>' +
      '</div>' +
      '<table class="pdf-table" style="margin-bottom:12px;">' +
        '<tr><th style="width:24%;">ID Karyawan</th><td style="width:26%;">' + escHtml(slip.idKaryawan) + '</td><th style="width:22%;">Nama</th><td><b>' + escHtml(slip.namaKaryawan) + '</b></td></tr>' +
        '<tr><th>Jabatan</th><td>' + escHtml(slip.jabatan || '-') + '</td><th>Status Slip</th><td>' + (slip.sudahTerbit ? 'Resmi Terbit' : 'Estimasi Pokok') + '</td></tr>' +
      '</table>' +
      '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">' +
        '<table class="pdf-table"><thead><tr><th>Penerimaan</th><th style="text-align:right;">Jumlah</th></tr></thead><tbody>' + addRows + '</tbody>' +
        '<tfoot><tr><th>Total Penerimaan</th><th style="text-align:right;">' + escHtml(formatRupiah(slip.gajiPokok + slip.totalTambahan)) + '</th></tr></tfoot></table>' +
        '<table class="pdf-table"><thead><tr><th>Potongan</th><th style="text-align:right;">Jumlah</th></tr></thead><tbody>' + dedRows + '</tbody>' +
        '<tfoot><tr><th>Total Potongan</th><th style="text-align:right;">' + escHtml(formatRupiah(slip.totalPotongan)) + '</th></tr></tfoot></table>' +
      '</div>' +
      '<div style="margin-top:14px;padding:12px;border:1.5px solid #111827;background:#F9FAFB;display:flex;justify-content:space-between;align-items:center;">' +
        '<strong>TOTAL GAJI BERSIH (TAKE HOME PAY)</strong>' +
        '<strong style="font-size:15px;">' + escHtml(formatRupiah(slip.gajiBersih)) + '</strong>' +
      '</div>' +
      (slip.catatanAdmin ? '<p style="margin-top:10px;font-size:11px;">Catatan: ' + escHtml(slip.catatanAdmin) + '</p>' : '') +
      '<div class="pdf-sign-row"><div class="pdf-sign-box">' +
        '<div>Bagian Keuangan / HRD</div>' +
        '<div class="pdf-sign-space"></div>' +
        '<div><b>' + escHtml(APP.office ? APP.office.namaPerusahaan : 'Informa HR') + '</b></div>' +
      '</div></div>';

    document.getElementById('printSheetArea').innerHTML = html;
    document.getElementById('printPreviewModal').classList.remove('hidden');
  }

  function renderKopSuratHtml(office) {
    var o = office || {
      namaPerusahaan: 'PT INFORMA SEJAHTERA INDONESIA',
      alamatKop: 'Jakarta',
      kontakKop: '-',
      logoKopUrl: ''
    };
    var kopLogoSrc = getEffectiveLogoUrl(o.logoKopUrl);
    var logoHtml = kopLogoSrc
      ? '<img src="' + escHtml(kopLogoSrc) + '" class="kop-logo" crossorigin="anonymous" onerror="this.style.display=\'none\'">'
      : '<div class="kop-logo-placeholder">IN</div>';

    return '<div class="kop-surat">' +
      logoHtml +
      '<div class="kop-text">' +
        '<div class="kop-company">' + escHtml(o.namaPerusahaan) + '</div>' +
        '<div class="kop-address">' + escHtml(o.alamatKop) + '</div>' +
        '<div class="kop-contact">' + escHtml(o.kontakKop) + '</div>' +
      '</div>' +
    '</div>';
  }

  function triggerBrowserPrint() {
    window.print();
  }

  function downloadActualPdf() {
    var element = document.getElementById('printSheetArea');
    if (typeof html2pdf === 'undefined') {
      window.print();
      return;
    }
    setBtnLoading('btnDownloadPdfFile', true, 'Membuat PDF...');
    var opt = {
      margin: 8,
      filename: APP.currentPdfFilename,
      image: { type: 'jpeg', quality: 0.96 },
      html2canvas: { scale: 2, useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
    };
    html2pdf().set(opt).from(element).save()
      .then(function() {
        showToast('File PDF berhasil diunduh.', 'success');
      })
      .catch(function() {
        showToast('Membuka dialog Cetak / Simpan sebagai PDF...', 'info');
        window.print();
      })
      .finally(function() {
        setBtnLoading('btnDownloadPdfFile', false, '', 'Download PDF');
      });
  }

  function formatNowStrFile() {
    var d = new Date();
    return d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2);
  }

  // =========================================================================
  // VIEW 7: ADMIN LOKASI KANTOR (LEAFLET.JS), KOP SURAT, SHIFT & PENGUMUMAN
  // =========================================================================
  function loadOfficeAdminView(forceRefresh) {
    var o = APP.office || {};
    document.getElementById('officeLat').value = o.latitude || -6.2246;
    document.getElementById('officeLng').value = o.longitude || 106.8096;
    document.getElementById('officeRadius').value = o.radiusMeter || 150;
    document.getElementById('kopCompany').value = o.namaPerusahaan || '';
    document.getElementById('kopAddress').value = o.alamatKop || '';
    document.getElementById('kopContact').value = o.kontakKop || '';
    var slipPrefInp = document.getElementById('kopSlipPrefix');
    if (slipPrefInp) {
      slipPrefInp.value = o.formatNoSlip || 'SLIP/HRD-INF/';
      updateSlipPrefixPreview();
    }

    initOrUpdateOfficeMap(
      parseFloat(document.getElementById('officeLat').value),
      parseFloat(document.getElementById('officeLng').value),
      parseInt(document.getElementById('officeRadius').value, 10) || 150
    );

    if (!forceRefresh && APP.cache.office) {
      renderShiftsList(APP.cache.office.shifts);
      renderAnnouncementsAdmin(APP.cache.office.announcements);
      return;
    }

    var shEl = document.getElementById('shiftsListContainer');
    var anEl = document.getElementById('announcementsAdminList');
    if (shEl) shEl.innerHTML = renderCardsSkeletonHtml(2);
    if (anEl) anEl.innerHTML = renderCardsSkeletonHtml(2);
    setRefreshButtonsSpinning(true);

    Promise.all([
      callServer('getShifts', APP.token),
      callServer('getAnnouncements', APP.token)
    ])
      .then(function(res) {
        APP.shiftsList = res[0];
        APP.announcementsAdmin = res[1];
        APP.cache.office = { shifts: res[0], announcements: res[1] };
        renderShiftsList(res[0]);
        renderAnnouncementsAdmin(res[1]);
      })
      .catch(function(err) { showToast(err.message, 'error'); })
      .finally(function() { setRefreshButtonsSpinning(false); });
  }

  function initOrUpdateOfficeMap(lat, lng, radius) {
    if (typeof L === 'undefined') return;
    if (!APP.map) {
      APP.map = L.map('officeMap').setView([lat, lng], 16);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap'
      }).addTo(APP.map);

      APP.mapMarker = L.marker([lat, lng], { draggable: true }).addTo(APP.map);
      APP.mapCircle = L.circle([lat, lng], {
        color: '#D92D20',
        fillColor: '#D92D20',
        fillOpacity: 0.16,
        radius: radius
      }).addTo(APP.map);

      APP.mapMarker.on('dragend', function(e) {
        var pos = e.target.getLatLng();
        document.getElementById('officeLat').value = pos.lat.toFixed(6);
        document.getElementById('officeLng').value = pos.lng.toFixed(6);
        APP.mapCircle.setLatLng(pos);
      });

      APP.map.on('click', function(e) {
        APP.mapMarker.setLatLng(e.latlng);
        APP.mapCircle.setLatLng(e.latlng);
        document.getElementById('officeLat').value = e.latlng.lat.toFixed(6);
        document.getElementById('officeLng').value = e.latlng.lng.toFixed(6);
      });
    } else {
      APP.map.setView([lat, lng], 16);
      APP.mapMarker.setLatLng([lat, lng]);
      APP.mapCircle.setLatLng([lat, lng]);
      APP.mapCircle.setRadius(radius);
    }
    setTimeout(function() {
      if (APP.map) APP.map.invalidateSize();
    }, 240);
  }

  function syncMapFromInputs() {
    var lat = parseFloat(document.getElementById('officeLat').value);
    var lng = parseFloat(document.getElementById('officeLng').value);
    var rad = parseInt(document.getElementById('officeRadius').value, 10) || 100;
    if (APP.map && !isNaN(lat) && !isNaN(lng)) {
      APP.mapMarker.setLatLng([lat, lng]);
      APP.mapCircle.setLatLng([lat, lng]);
      APP.mapCircle.setRadius(rad);
      APP.map.panTo([lat, lng]);
    }
  }

  function useCurrentGpsForOffice() {
    if (!navigator.geolocation) {
      showToast('GPS tidak didukung di browser ini.', 'error');
      return;
    }
    showToast('Mengambil lokasi perangkat saat ini...', 'info');
    navigator.geolocation.getCurrentPosition(
      function(pos) {
        var lat = pos.coords.latitude;
        var lng = pos.coords.longitude;
        var rad = parseInt(document.getElementById('officeRadius').value, 10) || 150;
        document.getElementById('officeLat').value = lat.toFixed(6);
        document.getElementById('officeLng').value = lng.toFixed(6);
        initOrUpdateOfficeMap(lat, lng, rad);
        showToast('Titik peta diperbarui ke lokasi Anda saat ini.', 'success');
      },
      function(err) {
        showToast('Gagal mengambil GPS: ' + err.message, 'error');
      },
      { enableHighAccuracy: true, timeout: 12000 }
    );
  }

  function previewSelectedBrandLogo(event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;
    openImageCropper('logo', file, function(croppedDataUrl) {
      APP.pendingLogoBase64 = croppedDataUrl;
      var prevWrap = document.getElementById('kopLogoPreviewWrap');
      var prevImg = document.getElementById('kopLogoPreviewImg');
      if (prevWrap && prevImg) {
        prevImg.src = croppedDataUrl;
        prevWrap.classList.remove('hidden');
      }
    }, function() {
      var inp = document.getElementById('kopLogoFile');
      if (inp) inp.value = '';
    });
  }

  function resetCompanyLogo() {
    setBtnLoading('btnSaveOffice', true, 'Mereset logo...');
    callServer('saveOfficeSettings', APP.token, {
      latitude: document.getElementById('officeLat').value,
      longitude: document.getElementById('officeLng').value,
      radiusMeter: document.getElementById('officeRadius').value,
      namaPerusahaan: document.getElementById('kopCompany').value.trim(),
      alamatKop: document.getElementById('kopAddress').value.trim(),
      kontakKop: document.getElementById('kopContact').value.trim(),
      formatNoSlip: (document.getElementById('kopSlipPrefix') ? document.getElementById('kopSlipPrefix').value.trim() : '') || 'SLIP/HRD-INF/',
      resetLogo: true
    })
      .then(function(res) {
        APP.office = res.office;
        saveBootstrapSnapshot({ user: APP.user, office: APP.office, shift: APP.shift, activeAttendance: APP.activeAttendance, todayAttendance: APP.todayAttendance, announcements: APP.announcements, teamList: APP.teamList, teamCounts: APP.teamCounts, pendingApprovals: APP.pendingApprovals });
        APP.pendingLogoBase64 = '';
        document.getElementById('kopLogoFile').value = '';
        applyBrandLogo('');
        invalidateAllCaches();
        renderHomeView();
        showToast('Logo dikembalikan ke ikon bawaan.', 'success');
      })
      .catch(function(err) { showToast(err.message, 'error'); })
      .finally(function() { setBtnLoading('btnSaveOffice', false, '', 'Simpan Lokasi & Kop Surat'); });
  }

  function saveOfficeForm() {
    var fileInp = document.getElementById('kopLogoFile');
    setBtnLoading('btnSaveOffice', true, 'Menyimpan pengaturan...');

    callServer('saveOfficeSettings', APP.token, {
      latitude: document.getElementById('officeLat').value,
      longitude: document.getElementById('officeLng').value,
      radiusMeter: document.getElementById('officeRadius').value,
      namaPerusahaan: document.getElementById('kopCompany').value.trim(),
      alamatKop: document.getElementById('kopAddress').value.trim(),
      kontakKop: document.getElementById('kopContact').value.trim(),
      formatNoSlip: (document.getElementById('kopSlipPrefix') ? document.getElementById('kopSlipPrefix').value.trim() : '') || 'SLIP/HRD-INF/',
      logoBase64: APP.pendingLogoBase64 || ''
    })
      .then(function(res) {
        APP.office = res.office;
        saveBootstrapSnapshot({ user: APP.user, office: APP.office, shift: APP.shift, activeAttendance: APP.activeAttendance, todayAttendance: APP.todayAttendance, announcements: APP.announcements, teamList: APP.teamList, teamCounts: APP.teamCounts, pendingApprovals: APP.pendingApprovals });
        APP.pendingLogoBase64 = '';
        fileInp.value = '';
        applyBrandLogo(res.office.logoKopUrl);
        invalidateAllCaches();
        renderHomeView();
        showToast('Lokasi kantor & kop surat berhasil disimpan.', 'success');
      })
      .catch(function(err) { showToast(err.message, 'error'); })
      .finally(function() { setBtnLoading('btnSaveOffice', false, '', 'Simpan Lokasi & Kop Surat'); });
  }

  function renderShiftsList(list) {
    var c = document.getElementById('shiftsListContainer');
    if (!list || list.length === 0) {
      c.innerHTML = '<div class="muted-text">Belum ada shift.</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      html += '<div class="list-card-item">' +
        '<div class="list-card-top">' +
          '<div><div class="cell-title">' + escHtml(s.namaShift) + '</div>' +
          '<div class="cell-sub">' + escHtml(s.jamMasuk + ' - ' + s.jamPulang) + ' • Toleransi ' + s.toleransiMenit + ' mnt</div></div>' +
          '<div class="toolbar-inline">' +
            '<button type="button" class="btn-secondary btn-sm" data-id="' + escHtml(s.idShift) + '" onclick="openShiftModal(this.getAttribute(\'data-id\'))">Edit</button>' +
            (list.length > 1 ? '<button type="button" class="btn-outline-danger btn-sm" data-id="' + escHtml(s.idShift) + '" data-name="' + escHtml(s.namaShift) + '" onclick="confirmDeleteShift(this.getAttribute(\'data-id\'), this.getAttribute(\'data-name\'))">Hapus</button>' : '') +
          '</div>' +
        '</div>' +
      '</div>';
    }
    c.innerHTML = html;
  }

  function confirmDeleteShift(shiftId, shiftName) {
    openConfirmModal(
      'Hapus Shift?',
      'Yakin ingin menghapus "' + (shiftName || shiftId) + '"? Pastikan tidak ada karyawan yang sedang memakai shift ini.',
      function() {
        callServer('deleteShift', APP.token, { idShift: shiftId })
          .then(function(res) {
            APP.shiftsList = res.shifts;
            if (APP.cache.office) APP.cache.office.shifts = res.shifts;
            APP.cache.team = null;
            renderShiftsList(res.shifts);
            closeModal('confirmModal');
            showToast(res.message || 'Shift berhasil dihapus.', 'success');
          })
          .catch(function(err) {
            closeModal('confirmModal');
            showToast(err.message, 'error');
          });
      }
    );
  }

  // =========================================================================
  // PROFIL FOTO SENDIRI, KONFIRMASI KUSTOM & CROPPER ALA WHATSAPP
  // =========================================================================
  function openProfilePhotoModal() {
    if (!APP.user) return;
    APP.pendingMyProfileBase64 = '';
    var fileInp = document.getElementById('myProfileFile');
    if (fileInp) fileInp.value = '';
    var btn = document.getElementById('btnSaveMyProfile');
    if (btn) btn.classList.add('hidden');
    var prev = document.getElementById('myProfilePreview');
    if (prev) prev.outerHTML = renderAvatarHtml(APP.user.fotoProfilUrl, APP.user.namaLengkap, 'lg').replace('class="', 'id="myProfilePreview" style="width:84px;height:84px;font-size:24px;" class="');
    document.getElementById('profilePhotoModal').classList.remove('hidden');
  }

  function handleMyProfilePhotoSelected(event) {
    var file = event.target.files && event.target.files[0];
    if (!file) return;
    openImageCropper('avatar', file, function(croppedDataUrl) {
      APP.pendingMyProfileBase64 = croppedDataUrl;
      var prev = document.getElementById('myProfilePreview');
      if (prev) prev.outerHTML = renderAvatarHtml(croppedDataUrl, APP.user.namaLengkap, 'lg').replace('class="', 'id="myProfilePreview" style="width:84px;height:84px;font-size:24px;" class="');
      document.getElementById('btnSaveMyProfile').classList.remove('hidden');
    }, function() {
      var fileInp = document.getElementById('myProfileFile');
      if (fileInp) fileInp.value = '';
    });
  }

  function saveMyProfilePhoto() {
    if (!APP.pendingMyProfileBase64) return;
    setBtnLoading('btnSaveMyProfile', true, 'Mengunggah foto...');
    callServer('updateMyProfilePhoto', APP.token, { fotoBase64: APP.pendingMyProfileBase64 })
      .then(function(res) {
        APP.user.fotoProfilUrl = res.fotoProfilUrl;
        saveBootstrapSnapshot({ user: APP.user, office: APP.office, shift: APP.shift, activeAttendance: APP.activeAttendance, todayAttendance: APP.todayAttendance, announcements: APP.announcements, teamList: APP.teamList, teamCounts: APP.teamCounts, pendingApprovals: APP.pendingApprovals });
        APP.pendingMyProfileBase64 = '';
        APP.cache.team = null;
        renderRoleVisibility();
        renderHomeView();
        closeModal('profilePhotoModal');
        showToast(res.message || 'Foto profil berhasil diperbarui.', 'success');
      })
      .catch(function(err) { showToast(err.message, 'error'); })
      .finally(function() { setBtnLoading('btnSaveMyProfile', false, '', 'Simpan Foto Profil'); });
  }

  function openConfirmModal(title, message, onConfirm) {
    APP.confirmCallback = onConfirm;
    document.getElementById('confirmModalTitle').textContent = title || 'Konfirmasi';
    document.getElementById('confirmModalMessage').textContent = message || '';
    document.getElementById('confirmModal').classList.remove('hidden');
  }

  function executeConfirmedAction() {
    if (typeof APP.confirmCallback === 'function') {
      APP.confirmCallback();
    } else {
      closeModal('confirmModal');
    }
  }

  var CROP = {
    mode: 'avatar',
    img: null,
    baseScale: 1,
    zoom: 1,
    offsetX: 0,
    offsetY: 0,
    dragging: false,
    startX: 0,
    startY: 0,
    onDone: null,
    onCancel: null,
    eventsBound: false
  };

  function openImageCropper(mode, file, onDone, onCancel) {
    CROP.mode = mode || 'avatar';
    CROP.onDone = onDone;
    CROP.onCancel = onCancel;
    CROP.offsetX = 0;
    CROP.offsetY = 0;
    CROP.zoom = 1;

    var guide = document.getElementById('cropGuideShape');
    var titleEl = document.getElementById('cropModalTitle');
    if (CROP.mode === 'logo') {
      guide.className = 'crop-guide-rect';
      titleEl.textContent = 'Atur Posisi & Zoom Logo';
    } else {
      guide.className = 'crop-guide-circle';
      titleEl.textContent = 'Atur Posisi Foto Profil';
    }

    var reader = new FileReader();
    reader.onload = function(e) {
      var img = new Image();
      img.onload = function() {
        CROP.img = img;
        var targetW = (CROP.mode === 'logo') ? 260 : 196;
        var targetH = (CROP.mode === 'logo') ? 130 : 196;
        CROP.baseScale = (CROP.mode === 'logo')
          ? Math.min(targetW / img.width, targetH / img.height)
          : Math.max(targetW / img.width, targetH / img.height);
        document.getElementById('cropZoomRange').value = 1;
        bindCropStageEvents();
        drawCropCanvas();
        document.getElementById('imageCropModal').classList.remove('hidden');
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  function bindCropStageEvents() {
    if (CROP.eventsBound) return;
    CROP.eventsBound = true;
    var stage = document.getElementById('cropStage');

    stage.addEventListener('pointerdown', function(e) {
      CROP.dragging = true;
      CROP.startX = e.clientX - CROP.offsetX;
      CROP.startY = e.clientY - CROP.offsetY;
      if (stage.setPointerCapture) stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', function(e) {
      if (!CROP.dragging) return;
      CROP.offsetX = e.clientX - CROP.startX;
      CROP.offsetY = e.clientY - CROP.startY;
      drawCropCanvas();
    });
    var endDrag = function() { CROP.dragging = false; };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);
  }

  function updateCropZoom(val) {
    CROP.zoom = parseFloat(val) || 1;
    drawCropCanvas();
  }

  function resetCropPosition() {
    CROP.offsetX = 0;
    CROP.offsetY = 0;
    CROP.zoom = 1;
    document.getElementById('cropZoomRange').value = 1;
    drawCropCanvas();
  }

  function drawCropCanvas() {
    var canvas = document.getElementById('cropCanvas');
    if (!canvas || !CROP.img) return;
    var ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    var scale = CROP.baseScale * CROP.zoom;
    var drawW = CROP.img.width * scale;
    var drawH = CROP.img.height * scale;
    var dx = (canvas.width / 2) + CROP.offsetX - (drawW / 2);
    var dy = (canvas.height / 2) + CROP.offsetY - (drawH / 2);
    ctx.drawImage(CROP.img, dx, dy, drawW, drawH);
  }

  function cancelImageCrop() {
    closeModal('imageCropModal');
    if (typeof CROP.onCancel === 'function') CROP.onCancel();
  }

  function updateSlipPrefixPreview() {
    var inp = document.getElementById('kopSlipPrefix');
    var prev = document.getElementById('kopSlipPrefixPreview');
    if (!inp || !prev) return;
    var val = String(inp.value || 'SLIP/HRD-INF/').trim() || 'SLIP/HRD-INF/';
    if (val.slice(-1) !== '/' && val.slice(-1) !== '-') val += '/';
    prev.textContent = val + formatTodayDdMmYyyy().replace(/\//g, '-') + '/EMP-202612-001';
  }

  function trimLogoCanvas(canvas) {
    try {
      var w = canvas.width;
      var h = canvas.height;
      var ctx = canvas.getContext('2d');
      var data = ctx.getImageData(0, 0, w, h).data;
      var cornerCoords = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]];
      var bgSamples = [];
      for (var ci = 0; ci < cornerCoords.length; ci++) {
        var cIdx = (cornerCoords[ci][1] * w + cornerCoords[ci][0]) * 4;
        if (data[cIdx + 3] >= 20) {
          var cMin = Math.min(data[cIdx], data[cIdx + 1], data[cIdx + 2]);
          var cMax = Math.max(data[cIdx], data[cIdx + 1], data[cIdx + 2]);
          if (cMin > 210 && (cMax - cMin) <= 20) {
            bgSamples.push([data[cIdx], data[cIdx + 1], data[cIdx + 2]]);
          }
        }
      }
      var isEmptyPx = function(idx) {
        var r = data[idx], g = data[idx + 1], b = data[idx + 2], a = data[idx + 3];
        if (a < 20) return true;
        var maxC = Math.max(r, g, b);
        var minC = Math.min(r, g, b);
        if (minC > 232 && (maxC - minC) <= 18) return true;
        for (var bi = 0; bi < bgSamples.length; bi++) {
          if (Math.abs(r - bgSamples[bi][0]) <= 16 && Math.abs(g - bgSamples[bi][1]) <= 16 && Math.abs(b - bgSamples[bi][2]) <= 16) {
            return true;
          }
        }
        return false;
      };
      var minX = w, minY = h, maxX = -1, maxY = -1;
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          if (!isEmptyPx((y * w + x) * 4)) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX - minX < 6 || maxY - minY < 6) return canvas;
      var pad = 0;
      minX = Math.max(0, minX - pad);
      minY = Math.max(0, minY - pad);
      maxX = Math.min(w - 1, maxX + pad);
      maxY = Math.min(h - 1, maxY + pad);
      var tw = maxX - minX + 1;
      var th = maxY - minY + 1;
      var trimmed = document.createElement('canvas');
      trimmed.width = tw;
      trimmed.height = th;
      trimmed.getContext('2d').drawImage(canvas, minX, minY, tw, th, 0, 0, tw, th);
      return trimmed;
    } catch (e) {
      return canvas;
    }
  }

  function applyImageCrop() {
    if (!CROP.img) return;
    var stageW = 320;
    var stageH = 240;
    var guideW = (CROP.mode === 'logo') ? 260 : 196;
    var guideH = (CROP.mode === 'logo') ? 130 : 196;
    var outW = (CROP.mode === 'logo') ? 400 : 300;
    var outH = (CROP.mode === 'logo') ? 200 : 300;

    var ratio = outW / guideW;
    var outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    var ctx = outCanvas.getContext('2d');

    var scale = CROP.baseScale * CROP.zoom;
    var drawW = CROP.img.width * scale;
    var drawH = CROP.img.height * scale;
    var stageImgX = (stageW / 2) + CROP.offsetX - (drawW / 2);
    var stageImgY = (stageH / 2) + CROP.offsetY - (drawH / 2);

    var guideLeft = (stageW - guideW) / 2;
    var guideTop = (stageH - guideH) / 2;

    var outX = (stageImgX - guideLeft) * ratio;
    var outY = (stageImgY - guideTop) * ratio;
    ctx.drawImage(CROP.img, outX, outY, drawW * ratio, drawH * ratio);

    var finalCanvas = (CROP.mode === 'logo') ? trimLogoCanvas(outCanvas) : outCanvas;
    var dataUrl = (CROP.mode === 'logo')
      ? finalCanvas.toDataURL('image/png')
      : finalCanvas.toDataURL('image/jpeg', 0.86);

    closeModal('imageCropModal');
    if (typeof CROP.onDone === 'function') CROP.onDone(dataUrl);
  }

  function openShiftModal(shiftId) {
    var found = null;
    for (var i = 0; i < APP.shiftsList.length; i++) {
      if (APP.shiftsList[i].idShift === shiftId) { found = APP.shiftsList[i]; break; }
    }
    if (found) {
      document.getElementById('shiftId').value = found.idShift;
      document.getElementById('shiftName').value = found.namaShift;
      document.getElementById('shiftIn').value = found.jamMasuk;
      document.getElementById('shiftOut').value = found.jamPulang;
      document.getElementById('shiftTol').value = found.toleransiMenit;
      document.getElementById('shiftStatus').value = found.statusShift;
    } else {
      document.getElementById('shiftForm').reset();
      document.getElementById('shiftId').value = '';
      document.getElementById('shiftTol').value = 15;
    }
    document.getElementById('shiftModal').classList.remove('hidden');
  }

  function submitShiftForm() {
    var payload = {
      idShift: document.getElementById('shiftId').value,
      namaShift: document.getElementById('shiftName').value.trim(),
      jamMasuk: document.getElementById('shiftIn').value,
      jamPulang: document.getElementById('shiftOut').value,
      toleransiMenit: document.getElementById('shiftTol').value,
      statusShift: document.getElementById('shiftStatus').value
    };
    setBtnLoading('btnSaveShift', true, 'Menyimpan...');
    callServer('saveShift', APP.token, payload)
      .then(function(res) {
        APP.shiftsList = res.shifts;
        if (APP.cache.office) APP.cache.office.shifts = res.shifts;
        APP.cache.team = null;
        renderShiftsList(res.shifts);
        closeModal('shiftModal');
        showToast('Jadwal shift berhasil disimpan.', 'success');
      })
      .catch(function(err) { showToast(err.message, 'error'); })
      .finally(function() { setBtnLoading('btnSaveShift', false, '', 'Simpan Shift'); });
  }

  function renderAnnouncementsAdmin(list) {
    var c = document.getElementById('announcementsAdminList');
    if (!list || list.length === 0) {
      c.innerHTML = '<div class="muted-text">Belum ada pengumuman.</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      html += '<div class="list-card-item">' +
        '<div class="list-card-top">' +
          '<div><div class="cell-title">' + escHtml(a.judul) + '</div><div class="cell-sub">' + escHtml(a.isiSingkat) + '</div></div>' +
          '<button type="button" class="btn-secondary btn-sm" data-id="' + escHtml(a.idInfo) + '" onclick="openAnnouncementModal(this.getAttribute(\'data-id\'))">Edit</button>' +
        '</div>' +
      '</div>';
    }
    c.innerHTML = html;
  }

  function openAnnouncementModal(idInfo) {
    var found = null;
    for (var i = 0; i < APP.announcementsAdmin.length; i++) {
      if (APP.announcementsAdmin[i].idInfo === idInfo) { found = APP.announcementsAdmin[i]; break; }
    }
    if (found) {
      document.getElementById('annId').value = found.idInfo;
      document.getElementById('annTitle').value = found.judul;
      document.getElementById('annDesc').value = found.isiSingkat;
      document.getElementById('annBtn').value = found.labelTombol;
      document.getElementById('annStatus').value = found.statusAktif;
    } else {
      document.getElementById('announcementForm').reset();
      document.getElementById('annId').value = '';
    }
    document.getElementById('announcementModal').classList.remove('hidden');
  }

  function submitAnnouncementForm() {
    var payload = {
      idInfo: document.getElementById('annId').value,
      judul: document.getElementById('annTitle').value.trim(),
      isiSingkat: document.getElementById('annDesc').value.trim(),
      labelTombol: document.getElementById('annBtn').value.trim(),
      statusAktif: document.getElementById('annStatus').value
    };
    setBtnLoading('btnSaveAnn', true, 'Menyimpan...');
    callServer('saveAnnouncement', APP.token, payload)
      .then(function(res) {
        APP.announcementsAdmin = res.list;
        if (APP.cache.office) APP.cache.office.announcements = res.list;
        APP.announcements = res.list.filter(function(x) { return x.statusAktif === 'Aktif'; });
        renderAnnouncementsAdmin(res.list);
        renderPromoCarousel();
        closeModal('announcementModal');
        showToast('Pengumuman berhasil disimpan.', 'success');
      })
      .catch(function(err) { showToast(err.message, 'error'); })
      .finally(function() { setBtnLoading('btnSaveAnn', false, '', 'Simpan Pengumuman'); });
  }