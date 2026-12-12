// Règles de programmation partagées entre le lecteur et l'interface de gestion.
(function (root) {
  function pad(n) { return String(n).padStart(2, '0'); }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function hm(d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); }

  // Un élément est diffusé si : activé, dans la période (dates incluses),
  // le jour de la semaine est coché (aucun coché = tous les jours),
  // et l'heure est dans le créneau (un créneau 22:00 → 02:00 passe minuit).
  function isActive(item, now) {
    now = now || new Date();
    if (!item || item.enabled === false) return false;
    var s = item.schedule || {};
    var today = ymd(now), t = hm(now);
    if (s.startDate && today < s.startDate) return false;
    if (s.endDate && today > s.endDate) return false;
    if (s.days && s.days.length && s.days.indexOf(now.getDay()) < 0) return false;
    if (s.startTime || s.endTime) {
      var a = s.startTime || '00:00', b = s.endTime || '24:00';
      if (a <= b) { if (t < a || t >= b) return false; }
      else if (t < a && t >= b) return false;
    }
    return true;
  }

  var DAYS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];
  function fmtDate(v) { var p = v.split('-'); return p[2] + '/' + p[1] + '/' + p[0]; }
  function describe(item) {
    var s = item.schedule || {}, parts = [];
    if (s.startDate && s.endDate) parts.push('du ' + fmtDate(s.startDate) + ' au ' + fmtDate(s.endDate));
    else if (s.startDate) parts.push('à partir du ' + fmtDate(s.startDate));
    else if (s.endDate) parts.push("jusqu'au " + fmtDate(s.endDate));
    if (s.days && s.days.length && s.days.length < 7) parts.push(s.days.map(function (d) { return DAYS[d]; }).join(', '));
    if (s.startTime || s.endTime) parts.push((s.startTime || '00:00') + '–' + (s.endTime || '24:00'));
    return parts.length ? parts.join(' · ') : 'Toujours';
  }

  root.ODSchedule = { isActive: isActive, describe: describe, DAYS: DAYS };
})(typeof window !== 'undefined' ? window : globalThis);
