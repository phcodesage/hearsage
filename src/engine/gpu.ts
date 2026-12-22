/** What this browser's graphics chip offers, or null when it can't run the speech model. */
export async function findGpu(): Promise<{ half: boolean } | null> {
  try {
    if (!('gpu' in navigator) || !('Suspending' in WebAssembly)) return null;
    const adapter = await (navigator as unknown as { gpu: { requestAdapter(): Promise<{ features: Set<string>; info?: { isFallbackAdapter?: boolean } } | null> } }).gpu.requestAdapter();
    // A stand-in that runs on the processor would only be slower. The tests ask for it on purpose.
    if (!adapter || (adapter.info?.isFallbackAdapter && !localStorage.getItem('hearsage:any-gpu'))) return null;
    return { half: adapter.features.has('shader-f16') };
  } catch {
    return null;
  }
}
