import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { Structure } from 'acoord-core';
import type { MoyoDataset } from '@spglib/moyo-wasm';
import type { Result } from './symmetryWorker.js';
import { expression, symmetryInput } from './symmetry.js';
import { useLanguage, addTranslations } from './i18n.js';

addTranslations({
  'Crystal symmetry':'晶体对称性', 'Tolerance (Å)':'容差 (Å)', 'Analyzing…':'正在识别…',
  'Space group':'空间群', 'Operations':'对称操作', 'Conventional cell':'标准惯用晶胞',
  'Primitive cell':'标准原胞', 'Apply operation':'应用对称操作', 'Result':'转换结果',
  'Equivalent sites':'等价位点', 'Site symmetry':'位点对称性',
  'Standardization regenerates sites. Per-atom metadata will be lost.':'标准化会重新生成位点，原子附加属性将丢失。',
  'Symmetry analysis timed out.':'对称性识别超时。', 'Cannot load symmetry engine.':'无法加载对称性引擎。',
});

/** Re-run space-group analysis in an isolated worker after each tolerance change. */
export function SymmetryFields({structure, data, update}: {
  structure:Structure; data:MoyoDataset | null; update(value:MoyoDataset | null):void;
}): JSX.Element {
  const {t} = useLanguage();
  const [tolerance, setTolerance] = useState('0.001');
  const [error, setError] = useState('');
  const [mode,setMode] = useState('primitive');
  useEffect(() => {
    const value = Number(tolerance);
    setError('');
    if (!(value >= 1e-7 && value <= 1)) return;
    let worker: Worker | undefined;
    let timeout: number | undefined;
    const timer = window.setTimeout(() => {
      try {
        const cell = symmetryInput(structure);
        worker = new Worker(new URL('./symmetryWorker.ts', import.meta.url), {type:'module'});
        const finish = (): void => { worker?.terminate(); clearTimeout(timeout); };
        worker.onmessage = ({data:result}: MessageEvent<Result>) => {
          finish();
          if ('error' in result) setError(result.error);
          else update(result.data);
        };
        worker.onerror = () => { finish(); setError('Cannot load symmetry engine.'); };
        timeout = window.setTimeout(() => { finish(); setError('Symmetry analysis timed out.'); }, 30000);
        worker.postMessage({cell, tolerance:value});
      } catch (reason) { setError(String(reason)); }
    }, 150);
    return () => { clearTimeout(timer); clearTimeout(timeout); worker?.terminate(); };
  }, [structure,tolerance,update]);
  return <>
    <label>{t('Tolerance (Å)')}<input type="number" min="0.0000001" max="1" step="any" required
      value={tolerance} onChange={e => { update(null); setTolerance(e.target.value); }} /></label>
    {error ? <p role="alert">{t(error)}</p> : !data ? <p>{t('Analyzing…')}</p> : <>
      <div className="symmetry-data"><strong>{t('Space group')} · {data.hm_symbol} (#{data.number})</strong>
        <p>Hall {data.hall_number} · {data.pearson_symbol} · {data.operations.length} {t('Operations')}</p>
        <details><summary>Wyckoff · {t('Site symmetry')}</summary>
          <div>{data.wyckoffs.map((letter,i) => <p key={i}>#{i+1} {structure.atoms[i].element} · {letter} · {data.site_symmetry_symbols[i]} → #{data.orbits[i]+1}</p>)}</div>
        </details>
      </div>
      <label>{t('Result')}<select name="conversion" value={mode} onChange={e=>setMode(e.target.value)}>
        <option value="primitive">{t('Primitive cell')} · {data.prim_std_cell.positions.length}</option>
        <option value="conventional">{t('Conventional cell')} · {data.std_cell.positions.length}</option>
        <option value="operation">{t('Apply operation')}</option>
      </select></label>
      {mode==='operation' ? <label>{t('Operations')}<select name="operation">
        {data.operations.map((op,i)=><option key={i} value={i}>{i+1} · {expression(op)}</option>)}
      </select></label> : <p>{t('Standardization regenerates sites. Per-atom metadata will be lost.')}</p>}
    </>}
  </>;
}
