/** Most credits one request may use: marking a whole paper. */
export const MAX_REQUEST_CREDITS = 3;

/**
 * How many credits a request uses, from its `x-learnmates-credits` header. Every request
 * costs at least one, whatever the browser sends.
 *
 * @param {string | string[] | undefined} header
 */
export function parseRequestCredits(header) {
  const credits = typeof header === 'string' && /^\d+$/.test(header) ? Number(header) : 1;
  return Math.min(MAX_REQUEST_CREDITS, Math.max(1, credits));
}

/**
 * Takes `credits` from the user's daily allowance: all of them, or none.
 *
 * @returns {Promise<{ allowed: boolean, limit: number, available: number, usageDates: string[] }>}
 *   `usageDates` has one entry per credit, for `releaseCredits`. `available` is how many
 *   credits were left when the request was refused.
 */
export async function reserveCredits(supabase, userId, credits) {
  const usageDates = [];
  let reserved = 0;
  try {
    for (; reserved < credits; reserved += 1) {
      const { data, error } = await supabase.rpc('reserve_nibras_usage', { p_user_id: userId });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      if (!row || row.allowed !== true) {
        await releaseCredits(supabase, userId, usageDates);
        return { allowed: false, limit: row?.limit_value ?? 15, available: reserved, usageDates: [] };
      }
      if (typeof row.reservation_date === 'string') usageDates.push(row.reservation_date);
    }
  } catch (error) {
    await releaseCredits(supabase, userId, usageDates);
    throw error;
  }
  return { allowed: true, limit: 15, available: 0, usageDates };
}

/** Gives back credits that were reserved for a request that produced no answer. */
export async function releaseCredits(supabase, userId, usageDates) {
  for (const usageDate of usageDates) {
    const { error } = await supabase.rpc('release_nibras_usage', {
      p_user_id: userId,
      p_usage_date: usageDate,
    });
    if (error) console.error('Could not refund an unused Nibras credit:', error.message);
  }
}
