'use strict';
// إغلاق اليوم: مستند واحد لكل يوم عمل، وأقفال تمنع أي تعديل بعده.

const { ApiError } = require('../lib/router');
const closing = require('../lib/closing');
const { localDay, num } = require('../lib/util');

function register(r) {
  // الشاشة بتقرا منه: إجماليات اليوم لحظة بلحظة، وإغلاق اليوم لو موجود
  r.get('/api/day/current', (ctx) => {
    const day = ctx.query.get('day') || localDay();
    return {
      day,
      today: localDay(),
      close: closing.dayCloseFor(ctx.db, day),
      totals: closing.dayTotals(ctx.db, day),
      locked: closing.isDayLocked(ctx.db, day + 'T12:00:00'),
    };
  });

  r.get('/api/day/closes', (ctx) => {
    const list = closing.dayCloseList(ctx.db, num(ctx.query.get('limit'), 90));
    return { dayCloses: list, count: list.length };
  });

  r.post('/api/day/close', (ctx) => {
    const doc = closing.closeDay(ctx.db, ctx.user, ctx.body || {});
    ctx.store.save();
    return { dayClose: doc };
  });

  r.post('/api/day/:id/reopen', (ctx) => {
    const doc = closing.reopenDay(ctx.db, ctx.user, ctx.params.id, ctx.body || {});
    ctx.store.save();
    return { dayClose: doc };
  });

  r.get('/api/day/:id', (ctx) => {
    const doc = (ctx.db.dayCloses || []).find((d) => d.id === ctx.params.id);
    if (!doc) throw new ApiError(404, 'إغلاق اليوم غير موجود');
    return { dayClose: doc, totals: doc.totals || closing.dayTotals(ctx.db, doc.day) };
  });
}

module.exports = { register };
