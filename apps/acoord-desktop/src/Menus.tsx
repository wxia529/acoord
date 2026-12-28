import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { Check, Search } from 'lucide-react';
import { addTranslations } from './i18n.js';

addTranslations({
  File:'文件', Edit:'编辑', View:'视图', Build:'构建', Select:'选择', Analyze:'分析', Tools:'工具',
  'New tab':'新建标签页', 'Next tab':'下一个标签页', 'Previous tab':'上一个标签页', 'Open folder':'打开文件夹',
  'Close tab':'关闭标签页','Show explorer':'显示资源管理器','Show inspector':'显示检查器',
  'Coordinates':'坐标表','Structure information':'结构信息','Command palette':'命令面板',
  'Search commands':'搜索命令','No commands found':'没有匹配的命令','Reset layout':'重置布局',
  'First atom':'第一个原子','Next atom':'下一个原子','Previous atom':'上一个原子',
  'Copy coordinates':'复制坐标','Filter atoms':'筛选原子','Undo':'撤销','Redo':'重做',
  'Open documents':'打开的文档','Resize explorer':'调整资源管理器宽度','Resize inspector':'调整检查器宽度',
  'Light theme':'浅色主题','Close structure':'关闭结构','Fit structure':'适应视口',
  'Close window':'关闭窗口','New structure':'新建结构','Clear selection':'取消选择',
  'Export PNG':'导出 PNG','Project':'项目','Open':'打开','Save as':'另存为',
  'View along a':'沿 a 轴查看','View along b':'沿 b 轴查看','View along c':'沿 c 轴查看',
  'Undo (Ctrl+Z)':'撤销 (Ctrl+Z)','Redo (Ctrl+Shift+Z)':'重做 (Ctrl+Shift+Z)',
  'Open structure (Ctrl+O)':'打开结构 (Ctrl+O)','Save as (Ctrl+S)':'另存为 (Ctrl+S)',
});

export interface Command {
  name: string;
  run(): void;
  key?: string;
  disabled?: boolean;
  checked?: boolean;
}

export interface Popup {
  group?: string;
  selection?: boolean;
  x: number;
  y: number;
  items: Command[];
}

/** A single keyboard-accessible list for top-level menus and context actions. */
export function CommandList({ popup, dismiss, t }: {
  popup: Popup; dismiss(): void; t(s: string): string;
}): JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    menu.style.left = Math.max(4, Math.min(innerWidth - menu.offsetWidth - 5, popup.x)) + 'px';
    menu.style.top = Math.max(4, Math.min(innerHeight - menu.offsetHeight - 5, popup.y)) + 'px';
    menu.querySelector<HTMLButtonElement>('button:enabled')?.focus({preventScroll:true});
  }, [popup]);
  useEffect(() => {
    const outside = (event: PointerEvent): void => {
      if (event.target instanceof Element && !ref.current?.contains(event.target) && !event.target.closest('.menubar')) dismiss();
    };
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
    };
  }, [dismiss]);
  return <div role="menu" className="command-list" ref={ref} onKeyDown={e => {
    if (e.key === 'Escape' || e.key === 'Tab') { dismiss(); e.stopPropagation(); return; }
    if (!['ArrowUp','ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const buttons = Array.from(e.currentTarget.querySelectorAll('button:enabled'));
    const index = buttons.indexOf(document.activeElement as Element);
    (buttons[(index + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length] as HTMLElement)?.focus();
  }}>
    {popup.items.map(cmd => <button key={cmd.name} role="menuitem" disabled={cmd.disabled}
      onClick={() => { dismiss(); cmd.run(); }}>
      <span>{cmd.checked && <Check />}</span>{t(cmd.name)}{cmd.key && <kbd>{cmd.key}</kbd>}
    </button>)}
  </div>;
}

/** Search the same operations as the menus, in either language. */
export function Palette({ commands, t, dismiss }: {
  commands: Command[]; t(s: string): string; dismiss(): void;
}): JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const results = commands.filter(c => !c.disabled && (c.name + t(c.name)).toLowerCase().includes(query.toLowerCase()));
  useEffect(() => {
    dialog.current?.querySelector('[data-current=true]')?.scrollIntoView({block:'nearest'});
  }, [index, query]);
  const execute = (command: Command): void => {
    dialog.current?.close();
    dismiss();
    command.run();
  };
  return <dialog ref={dialog} className="palette" aria-label={t('Command palette')} onCancel={dismiss}>
    <label><Search /><input autoFocus placeholder={t('Search commands')} value={query}
      onChange={e => { setQuery(e.target.value); setIndex(0); }}
      onKeyDown={e => {
        if (e.key === 'Enter' && results[index]) execute(results[index]);
        if (results.length && ['ArrowDown','ArrowUp'].includes(e.key)) {
          e.preventDefault();
          setIndex((index + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
        }
      }} /></label>
    <div>{results.map((c, i) => <button data-current={index === i} key={c.name} onClick={() => execute(c)}>
      {t(c.name)}<kbd>{c.key}</kbd></button>)}
    {!results.length && <p>{t('No commands found')}</p>}</div>
  </dialog>;
}
