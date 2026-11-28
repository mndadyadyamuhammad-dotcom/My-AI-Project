import fs from 'node:fs';
import path from 'node:path';
import { config } from './env.js';
import { AppError, friendlyProviderMessage } from './errors.js';

const API_ROOT = 'https://generativelanguage.googleapis.com/v1beta';

/**
 * Veo 3.1 ships in two tiers. "Lite" (the fast tier) is the default here and the
 * model name can be overridden with VEO_MODEL. Candidates are tried in order so a
 * renamed preview model does not break the whole studio.
 */
const BUILT_IN_MODELS = [
  'veo-3.1-fast-generate-preview',
  'veo-3.1-generate-preview',
  'veo-3.1-lite-generate-preview',
  'veo-3.0-fast-generate-001'
];

let workingModel = null;

export function modelCandidates() {
  const configured = (process.env.VEO_MODEL || config.veoModel || '').trim();
  const list = configured ? [configured, ...BUILT_IN_MODELS] : [...BUILT_IN_MODELS];
  return [...new Set(list.filter(Boolean))];
}

export function activeModel() {
  return workingModel || modelCandidates()[0];
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function geminiFetch(url, { method = 'GET', body } = {}) {
  if (!config.geminiApiKey) {
    throw new AppError('missing_api_key', 'Video generation is not configured yet. Add GEMINI_API_KEY on the server.', {
      status: 503
    });
  }
  const response = await fetch(url, {
    method,
    headers: {
      'x-goog-api-key': config.geminiApiKey,
      'Content-Type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const raw = await response.text();
  let data = null;
  try {
    data = raw ? JSON.parse(raw) : null;
  } catch {
    data = { raw };
  }
  return { ok: response.ok, status: response.status, data };
}

function providerMessage(data) {
  if (!data) return '';
  return data?.error?.message || data?.error || data?.message || '';
}

export async function startVideoGeneration({ prompt, duration, aspectRatio = config.veoAspectRatio }) {
  const errors = [];
  const models = workingModel
    ? [workingModel, ...modelCandidates().filter((model) => model !== workingModel)]
    : modelCandidates();

  for (const model of models) {
    const { ok, status, data } = await geminiFetch(`${API_ROOT}/models/${model}:predictLongRunning`, {
      method: 'POST',
      body: {
        instances: [{ prompt }],
        parameters: {
          aspectRatio,
          durationSeconds: Number(duration)
        }
      }
    });

    if (ok && data?.name) {
      workingModel = model;
      return { model, operation: data.name };
    }

    const message = providerMessage(data) || `HTTP ${status}`;
    errors.push(`${model}: ${message}`);
    const modelMissing = status === 404 || /not found|not supported|does not exist|unsupported model/i.test(message);
    if (!modelMissing) {
      throw new AppError('veo_request_failed', friendlyProviderMessage(message), {
        status: 502,
        details: { provider: message },
        retryable: status >= 500 || status === 429
      });
    }
  }

  throw new AppError(
    'veo_model_unavailable',
    'No Veo 3.1 model is available for this API key. Enable Veo access in Google AI Studio or set VEO_MODEL.',
    { status: 502, details: { attempts: errors } }
  );
}

export async function pollOperation(operationName) {
  const { ok, status, data } = await geminiFetch(`${API_ROOT}/${operationName}`);
  if (!ok) {
    throw new AppError('veo_poll_failed', friendlyProviderMessage(providerMessage(data)), {
      status: 502,
      retryable: true,
      details: { provider: providerMessage(data) || `HTTP ${status}` }
    });
  }
  return data;
}

export function extractVideo(operation) {
  const response = operation?.response || {};
  const videoResponse = response.generateVideoResponse || response.generatevideoResponse || response;
  const samples =
    videoResponse?.generatedSamples ||
    videoResponse?.generatedVideos ||
    response?.generatedVideos ||
    response?.predictions ||
    [];

  const filteredReasons =
    videoResponse?.raiMediaFilteredReasons || response?.raiMediaFilteredReasons || null;
  if ((!samples || samples.length === 0) && filteredReasons?.length) {
    throw new AppError(
      'veo_filtered',
      'Google safety filters blocked this video. Try a different description without real people or brands.',
      { status: 422, details: { reasons: filteredReasons } }
    );
  }

  const first = samples?.[0] || {};
  const video = first.video || first;
  if (video?.bytesBase64Encoded) {
    return { buffer: Buffer.from(video.bytesBase64Encoded, 'base64'), uri: null, mimeType: video.mimeType };
  }
  const uri = video?.uri || video?.gcsUri || first?.videoUri || null;
  if (!uri) {
    throw new AppError('veo_empty_result', 'The video service finished without returning a video. Please try again.', {
      status: 502,
      retryable: true
    });
  }
  return { buffer: null, uri, mimeType: video?.mimeType || 'video/mp4' };
}

export async function downloadVideo(uri) {
  const separator = uri.includes('?') ? '&' : '?';
  const url = uri.includes('key=') ? uri : `${uri}${separator}key=${encodeURIComponent(config.geminiApiKey)}`;
  const response = await fetch(url, {
    headers: { 'x-goog-api-key': config.geminiApiKey }
  });
  if (!response.ok) {
    throw new AppError('veo_download_failed', 'The generated video could not be downloaded. Please try again.', {
      status: 502,
      retryable: true
    });
  }
  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

/** Demo mode is explicit opt-in (VEO_DEMO_MODE=true) and always labelled in the UI. */
export async function generateDemoClip({ duration, prompt }) {
  const asset = path.join(process.cwd(), 'server', 'assets', 'demo-clip.mp4');
  if (fs.existsSync(asset)) {
    return fs.readFileSync(asset);
  }
  throw new AppError(
    'demo_asset_missing',
    'Demo mode is on but the sample clip is missing from the server bundle.',
    { status: 500 }
  );
}

export async function waitForVideo(operationName, { onTick } = {}) {
  const deadline = Date.now() + config.generationTimeoutMs;
  let polls = 0;
  while (Date.now() < deadline) {
    await sleep(config.pollIntervalMs);
    polls += 1;
    const operation = await pollOperation(operationName);
    if (onTick) onTick(polls);
    if (operation?.error) {
      const message = operation.error.message || JSON.stringify(operation.error);
      throw new AppError('veo_render_failed', friendlyProviderMessage(message), {
        status: 502,
        details: { provider: message }
      });
    }
    if (operation?.done) return operation;
  }
  throw new AppError('veo_timeout', 'The video took longer than expected to render. Please try a shorter clip.', {
    status: 504,
    retryable: true
  });
}
