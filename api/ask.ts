import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authenticateAiChatRequest, authenticateTopicalExplanationRequest } from './_lib/ai-chat-auth.js';
import { askStreamError, relayAskStream } from './_lib/ask-stream.js';

const MAX_REQUEST_BYTES = 4.4 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 115_000;

export const config = {
  api: {
    bodyParser: false,
  },
  maxDuration: 120,
};

class RequestBodyTooLargeError extends Error {
  constructor(readonly receivedBytes: number) {
    super('Request body exceeds the configured limit.');
    this.name = 'RequestBodyTooLargeError';
  }
}

async function readRequestBody(req: VercelRequest): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let receivedBytes = 0;
  let tooLarge = false;

  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    receivedBytes += buffer.length;

    if (receivedBytes > MAX_REQUEST_BYTES) {
      tooLarge = true;
      continue;
    }

    chunks.push(buffer);
  }

  if (tooLarge) {
    throw new RequestBodyTooLargeError(receivedBytes);
  }

  return Buffer.concat(chunks, receivedBytes);
}

function getVisitorIp(req: VercelRequest): string | undefined {
  const cfConnectingIp = req.headers['cf-connecting-ip'];
  const forwardedFor = req.headers['x-forwarded-for'];
  const cfIp = Array.isArray(cfConnectingIp) ? cfConnectingIp[0] : cfConnectingIp;
  const forwardedIp = Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor;

  return cfIp?.trim() || forwardedIp?.split(',')[0]?.trim() || req.socket.remoteAddress;
}

function isTopicalExplanationRequest(req: VercelRequest): boolean {
  return req.headers['x-learnmates-feature'] === 'topical-explanation';
}

/**
 * Buffers the multipart request before forwarding it to the RAG API.
 */
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method === 'GET') {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const auth = await authenticateAiChatRequest(req);
      if (auth.error) return res.status(auth.error.status).json({ detail: auth.error.detail });
      if (!auth.user || !auth.supabase) {
        return res.status(401).json({ detail: 'Please sign in to view your AI usage.' });
      }

      if (auth.role === 'tester') {
        return res.status(200).json({ exempt: true });
      }

      const usageDate = new Date().toISOString().slice(0, 10);
      const { data: usage, error: usageError } = await auth.supabase
        .from('nibras_daily_usage')
        .select('usage_count')
        .eq('user_id', auth.user.id)
        .eq('usage_date', usageDate)
        .maybeSingle();
      if (usageError) throw usageError;

      const limit = 15;
      const used = usage?.usage_count ?? 0;
      return res.status(200).json({ exempt: false, used, limit, remaining: Math.max(0, limit - used) });
    } catch (err: unknown) {
      console.error('Could not load Nibras usage:', err);
      return res.status(500).json({ detail: 'Could not load your AI usage. Please try again.' });
    }
  }

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ detail: 'Method not allowed' });
  }

  const apiBaseUrl = (process.env.API_BASE_URL || 'https://api.learnmates.org').replace(/\/+$/, '');
  const apiKey = process.env.API_SHARED_SECRET;

  if (!apiKey) {
    console.error('API_SHARED_SECRET is not configured');
    return res.status(500).json({ detail: 'Tutor service is not configured.' });
  }

  const contentType = req.headers['content-type'];
  if (typeof contentType !== 'string' || !contentType.toLowerCase().startsWith('multipart/form-data;')) {
    return res.status(400).json({ detail: 'Expected a multipart form upload.' });
  }

  let failureStage: 'authorization' | 'proxy' | 'upstream' = 'authorization';

  try {
    const isTopicalExplanation = isTopicalExplanationRequest(req);
    const auth = isTopicalExplanation
      ? await authenticateTopicalExplanationRequest(req)
      : await authenticateAiChatRequest(req);
    if (auth.error) return res.status(auth.error.status).json({ detail: auth.error.detail });
    if (isTopicalExplanation && (!auth.user || !auth.supabase)) {
      return res.status(401).json({ detail: 'Sign in to use topical AI explanations.' });
    }

    failureStage = 'proxy';
    const requestBody = await readRequestBody(req);
    console.info('Ask proxy received request body', { bytes: requestBody.length });

    let topicalCacheKey: string | null = null;
    let topicalQuestionUrl: string | null = null;
    let topicalAction: 'generate' | 'followup' | null = null;
    if (isTopicalExplanation) {
      if (!auth.user || !auth.supabase) {
        return res.status(401).json({ detail: 'Sign in to use topical AI explanations.' });
      }
      const requestedAction = req.headers['x-learnmates-topical-action'];
      if (requestedAction !== 'generate' && requestedAction !== 'followup') {
        return res.status(400).json({ detail: 'A valid topical explanation action is required.' });
      }
      topicalAction = requestedAction;
      if (topicalAction === 'generate') {
        const suppliedCacheKey = req.headers['x-learnmates-topical-cache-key'];
        if (typeof suppliedCacheKey !== 'string' || !/^[0-9a-f]{64}$/.test(suppliedCacheKey)) {
          return res.status(400).json({ detail: 'A valid topical explanation cache key is required.' });
        }
        const suppliedQuestionUrl = req.headers['x-learnmates-topical-question-url'];
        if (typeof suppliedQuestionUrl !== 'string' || !suppliedQuestionUrl.trim() || suppliedQuestionUrl.length > 2048) {
          return res.status(400).json({ detail: 'A valid topical explanation question URL is required.' });
        }
        topicalCacheKey = suppliedCacheKey;
        topicalQuestionUrl = suppliedQuestionUrl;
      }
    }

    // Reserve one unit from the shared daily quota before doing any work. Testers are
    // exempt, and cached explanations never reach this handler so they are never counted.
    let reservedUsageDate: string | null = null;
    if (auth.user && auth.supabase && auth.role !== 'tester') {
      const { data: reservation, error: reserveError } = await auth.supabase.rpc('reserve_nibras_usage', {
        p_user_id: auth.user.id,
      });
      if (reserveError) throw reserveError;

      const reservationRow = Array.isArray(reservation) ? reservation[0] : reservation;
      if (!reservationRow || reservationRow.allowed !== true) {
        const limitValue = reservationRow?.limit_value ?? 15;
        return res.status(429).json({
          detail: `You have reached your daily Nibras limit of ${limitValue} requests. Your allowance resets at midnight UTC.`,
        });
      }
      if (typeof reservationRow.reservation_date === 'string') {
        reservedUsageDate = reservationRow.reservation_date;
      }
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    let reservationConsumed = false;
    try {
      const visitorIp = getVisitorIp(req);
      const headers: Record<string, string> = {
        'Content-Type': contentType,
        'Content-Length': String(requestBody.length),
        'X-API-Key': apiKey,
      };
      if (visitorIp) headers['X-Real-IP'] = visitorIp;
      // Only chat answers are streamed; marking and explanations stay as one response.
      if (!isTopicalExplanation && req.headers.accept?.includes('text/event-stream')) {
        headers.Accept = 'text/event-stream';
      }
      const requestBodyBuffer = new ArrayBuffer(requestBody.length);
      new Uint8Array(requestBodyBuffer).set(requestBody);

      failureStage = 'upstream';
      const upstreamPath = isTopicalExplanation ? '/ask/topical-explanation' : '/ask';
      const upstream = await fetch(`${apiBaseUrl}${upstreamPath}`, {
        method: 'POST',
        headers,
        body: requestBodyBuffer,
        signal: controller.signal,
      });
      console.info('Ask proxy upstream response', { status: upstream.status });

      const responseContentType = upstream.headers.get('content-type');
      if (upstream.ok && upstream.body && responseContentType?.includes('text/event-stream')) {
        // Once the headers are sent, problems can only be reported inside the stream.
        res.writeHead(200, {
          'Content-Type': responseContentType,
          'Cache-Control': 'no-cache, no-transform',
          'X-Accel-Buffering': 'no',
        });
        const progress = { sawText: false, finished: false };
        let browserLeft = false;
        const handleClose = () => {
          browserLeft = true;
          controller.abort();
        };
        res.on('close', handleClose);
        try {
          await relayAskStream(upstream.body, chunk => { res.write(chunk); }, progress);
        } catch (streamError: unknown) {
          if (!browserLeft) {
            console.error('Ask proxy stream was interrupted:', streamError);
            res.write(askStreamError(controller.signal.aborted
              ? 'Tutor service timed out. Please try again.'
              : 'Tutor temporarily unavailable. Please try again.'));
          }
        } finally {
          res.off('close', handleClose);
        }
        // A student who leaves part way has still used an answer; a failed answer is refunded.
        reservationConsumed = progress.finished || (browserLeft && progress.sawText);
        res.end();
        return;
      }

      const body = await upstream.text();
      let responseAnswer: string | null = null;
      if (upstream.ok) {
        try {
          const responseBody: unknown = JSON.parse(body);
          const hasAnswer = typeof responseBody === 'object'
            && responseBody !== null
            && !Array.isArray(responseBody)
            && typeof (responseBody as { answer?: unknown }).answer === 'string';
          if (hasAnswer) responseAnswer = (responseBody as { answer: string }).answer;
        } catch {
          responseAnswer = null;
        }
      }
      if (upstream.ok && !responseAnswer) {
        return res.status(502).json({ detail: 'The tutor returned an unexpected response. Please try again.' });
      }
      if (upstream.ok) reservationConsumed = true;
      if (
        upstream.ok
        && topicalAction === 'generate'
        && topicalCacheKey
        && topicalQuestionUrl
        && responseAnswer
        && auth.supabase
        && auth.user
      ) {
        try {
          const { error: cacheError } = await auth.supabase
            .from('topical_explanations')
            .upsert(
              {
                cache_key: topicalCacheKey,
                question_url: topicalQuestionUrl,
                answer: responseAnswer,
                user_id: auth.user.id,
              },
              { onConflict: 'cache_key', ignoreDuplicates: true },
            );
          if (cacheError) {
            console.error('Could not save generated topical explanation to the shared cache:', cacheError.message);
          }
        } catch (cacheError: unknown) {
          console.error('Could not save generated topical explanation to the shared cache:', cacheError);
        }
      }
      if (responseContentType) res.setHeader('Content-Type', responseContentType);
      return res.status(upstream.status).send(body);
    } finally {
      clearTimeout(timeoutId);
      // Refund the reservation if the request never produced a usable answer, so a
      // failed attempt does not consume part of the daily allowance.
      if (reservedUsageDate && !reservationConsumed && auth.user && auth.supabase) {
        const { error: releaseError } = await auth.supabase.rpc('release_nibras_usage', {
          p_user_id: auth.user.id,
          p_usage_date: reservedUsageDate,
        });
        if (releaseError) {
          console.error('Could not refund the unused Nibras quota reservation:', releaseError.message);
        }
      }
    }
  } catch (err: unknown) {
    if (err instanceof RequestBodyTooLargeError) {
      console.warn('Ask proxy rejected oversized request body', {
        bytes: err.receivedBytes,
        limit: MAX_REQUEST_BYTES,
      });
      return res.status(413).json({ detail: 'The upload is too large. Please reduce the attachment size and try again.' });
    }

    if (err instanceof Error && err.name === 'AbortError') {
      console.error(`Ask upstream request timed out after ${UPSTREAM_TIMEOUT_MS}ms`, err);
      return res.status(504).json({ detail: 'Tutor service timed out. Please try again.' });
    }

    console.error(`Ask proxy ${failureStage} error:`, err);
    if (failureStage === 'authorization') {
      return res.status(500).json({ detail: 'Could not verify access to the tutor service. Please try again later.' });
    }
    return res.status(502).json({ detail: 'Tutor temporarily unavailable. Please try again.' });
  }
}
