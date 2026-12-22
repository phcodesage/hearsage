import app from './build/index.js';

/** The real functions, with the listener swapped for the stand-in that run.mjs serves. */
export default {
  fetch(request, env, ctx) {
    const AI = {
      async run(model, input) {
        const r = await fetch(`${env.FAKE}/ai`, { method: 'POST', body: JSON.stringify({ model, ...input }) });
        if (!r.ok) throw new Error('listener down');
        return r.json();
      },
    };
    return app.fetch(request, { ...env, AI, ...(request.headers.get('X-Test-Closed') && { FAST_PASS: undefined }) }, ctx);
  },
};
