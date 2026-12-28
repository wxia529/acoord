import init, { analyze_cell } from '@spglib/moyo-wasm';
import type { MoyoCell, MoyoDataset } from '@spglib/moyo-wasm';
import wasm from '@spglib/moyo-wasm/moyo_wasm_bg.wasm?url';

export type Result = { data: MoyoDataset } | { error: string };
self.onmessage = async ({data}: MessageEvent<{cell:MoyoCell; tolerance:number}>): Promise<void> => {
  try {
    await init({module_or_path:wasm});
    const dataset = analyze_cell(JSON.stringify(data.cell), data.tolerance, 'Standard');
    self.postMessage({data:dataset} satisfies Result);
  } catch (error) {
    self.postMessage({error:String(error)} satisfies Result);
  }
};
