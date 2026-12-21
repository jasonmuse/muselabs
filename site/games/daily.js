// Shared by every daily game: one puzzle per local calendar day, same for everyone.
window.Daily = {
  dayNumber() {
    const d = new Date();
    return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
  },
  pick(list) { return list[this.dayNumber() % list.length]; },
  saved(key) { try { return JSON.parse(localStorage.getItem(key + ':' + this.dayNumber())); } catch (e) { return null; } },
  save(key, v) { try { localStorage.setItem(key + ':' + this.dayNumber(), JSON.stringify(v)); } catch (e) {} },
  norm(s) { return String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, ''); }
};
