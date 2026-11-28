import { config } from './env.js';
import { AppError } from './errors.js';
import {
  downloadVideo,
  extractVideo,
  generateDemoClip,
  startVideoGeneration,
  waitForVideo
} from './veo.js';

/**
 * Runs one generation job in the background. The client polls
 * GET /api/generations/:id for status changes.
 */
export function startGenerationJob(store, generation, { prompt, duration }) {
  const run = async () => {
    try {
      await store.updateGeneration(generation.id, { status: 'rendering' });

      if (config.demoMode && !config.geminiApiKey) {
        await new Promise((resolve) => setTimeout(resolve, 4000));
        const buffer = await generateDemoClip({ duration, prompt });
        const saved = await store.saveVideo(generation.id, buffer, { userId: generation.userId });
        await store.updateGeneration(generation.id, {
          status: 'ready',
          model: 'demo-mode',
          videoPath: saved.path,
          error: null,
          completedAt: new Date().toISOString()
        });
        return;
      }

      const started = await startVideoGeneration({ prompt, duration });
      await store.updateGeneration(generation.id, { model: started.model, operation: started.operation });

      const operation = await waitForVideo(started.operation);
      const media = extractVideo(operation);

      await store.updateGeneration(generation.id, { status: 'downloading' });
      const buffer = media.buffer || (await downloadVideo(media.uri));
      const saved = await store.saveVideo(generation.id, buffer, { userId: generation.userId });

      await store.updateGeneration(generation.id, {
        status: 'ready',
        videoPath: saved.path,
        remoteUri: media.uri || null,
        error: null,
        completedAt: new Date().toISOString()
      });
    } catch (error) {
      const message =
        error instanceof AppError
          ? error.message
          : 'The video could not be generated right now. Please try again.';
      console.error('[generation] failed:', error.code || '', error.message);
      await store.updateGeneration(generation.id, {
        status: 'failed',
        error: message,
        completedAt: new Date().toISOString()
      });
    }
  };

  run().catch((error) => console.error('[generation] unhandled:', error.message));
}
