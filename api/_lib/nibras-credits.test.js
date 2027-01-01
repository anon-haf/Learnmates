import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseRequestCredits, releaseCredits, reserveCredits } from './nibras-credits.js';

function fakeDatabase({ used = 0, limit = 15, failOnReserve = 0 } = {}) {
  const state = { used, reserves: 0 };
  return {
    state,
    async rpc(name) {
      if (name === 'release_nibras_usage') {
        state.used -= 1;
        return { error: null };
      }
      state.reserves += 1;
      if (state.reserves === failOnReserve) return { data: null, error: new Error('database down') };
      if (state.used >= limit) return { data: [{ allowed: false, limit_value: limit }], error: null };
      state.used += 1;
      return { data: [{ allowed: true, limit_value: limit, reservation_date: '2027-01-01' }], error: null };
    },
  };
}

describe('parseRequestCredits', () => {
  it('reads 1 to 3, and never less than 1', () => {
    assert.equal(parseRequestCredits('3'), 3);
    assert.equal(parseRequestCredits('2'), 2);
    for (const header of [undefined, '', '0', '-3', '0.5', 'abc', ['3']]) {
      assert.equal(parseRequestCredits(header), 1);
    }
    assert.equal(parseRequestCredits('99'), 3);
  });
});

describe('reserveCredits', () => {
  it('takes every credit, and refunds them all', async () => {
    const db = fakeDatabase();
    const reservation = await reserveCredits(db, 'u', 3);
    assert.equal(reservation.allowed, true);
    assert.equal(db.state.used, 3);
    await releaseCredits(db, 'u', reservation.usageDates);
    assert.equal(db.state.used, 0);
  });

  it('takes nothing when there are not enough left', async () => {
    const db = fakeDatabase({ used: 13 });
    const reservation = await reserveCredits(db, 'u', 3);
    assert.equal(reservation.allowed, false);
    assert.equal(reservation.available, 2);
    assert.equal(db.state.used, 13);
  });

  it('gives back what it took when the database fails part way', async () => {
    const db = fakeDatabase({ failOnReserve: 3 });
    await assert.rejects(reserveCredits(db, 'u', 3), /database down/);
    assert.equal(db.state.used, 0);
  });
});
