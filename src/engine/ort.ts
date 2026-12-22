/**
 * Stands in for "onnxruntime-web/webgpu", which the speech library imports. That build's engine file
 * is over the 25 MiB a Cloudflare Pages file may be. These two are 14 and 17 MB, and each worker
 * loads only the one it needs, going by its own name.
 */
import cpuWasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm?url';
import cpuLoader from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs?url';
import gpuWasm from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jspi.wasm?url';
import gpuLoader from '../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jspi.mjs?url';

export const onGpu = self.name === 'listen-gpu';

const ort: typeof import('onnxruntime-web') = onGpu
  ? await import('../../node_modules/onnxruntime-web/dist/ort.jspi.min.mjs')
  : await import('../../node_modules/onnxruntime-web/dist/ort.wasm.min.mjs');

const full = (u: string) => new URL(u, self.location.origin).href;
export const enginePaths = onGpu ? { wasm: full(gpuWasm), mjs: full(gpuLoader) } : { wasm: full(cpuWasm), mjs: full(cpuLoader) };

export const env = ort.env;
export const InferenceSession = ort.InferenceSession;
export const Tensor = ort.Tensor;
export default ort;
