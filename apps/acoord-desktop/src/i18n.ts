import { useSyncExternalStore } from 'react';

type Language = 'en' | 'zh';
interface LanguageState {
  t: (s: string) => string;
  language: Language;
  toggleLanguage: () => void;
}

const STORAGE_KEY = 'acoord.language';
const listeners = new Set<() => void>();
const chinese: Record<string, string> = {
  Project: '项目',
  'Recent files': '最近文件',
  'Clear recent files': '清空最近文件',
  'Close folder': '关闭文件夹',
  'Empty folder': '空文件夹',
  'ACoord Desktop': 'ACoord 桌面版',
  'Open structure (Ctrl+O)': '打开结构 (Ctrl+O)',
  'Open structure': '打开结构',
  Open: '打开',
  'Save as (Ctrl+S)': '另存为 (Ctrl+S)',
  'Save as': '另存为',
  'Undo (Ctrl+Z)': '撤销 (Ctrl+Z)',
  'Redo (Ctrl+Shift+Z)': '重做 (Ctrl+Shift+Z)',
  'Unsaved changes': '有未保存的更改',
  'Close structure': '关闭结构',
  'Switch theme': '切换主题',
  'Switch language': '切换语言',
  'Export PNG': '导出 PNG',
  'Window controls': '窗口控制',
  Minimize: '最小化',
  'Restore down': '还原窗口',
  Maximize: '最大化',
  'Close window': '关闭窗口',
  'Unsaved · ': '未保存 · ',
  Unsaved: '未保存',
  Recover: '恢复',
  Discard: '丢弃',
  'Discard unsaved changes?': '要放弃未保存的更改吗？',
  'Drop a structure here or open a file to get started.': '将结构文件拖到此处，或打开文件开始操作。',
  'ACoord · CIF · XYZ · POSCAR / CONTCAR · STRU · PDB · more': 'ACoord · CIF · XYZ · POSCAR / CONTCAR · STRU · PDB · 更多',
  more: '更多',
  'Create a structure': '新建结构',
  Structure: '结构',
  Elements: '元素',
  Atoms: '原子',
  'Filter atoms': '筛选原子',
  'Clear filter': '清除筛选',
  'No matching atoms': '没有匹配的原子',
  'Previous page': '上一页',
  'Next page': '下一页',
  'Clear selection': '清除选择',
  Select: '选择',
  'View along ': '沿此方向观察：',
  'View along a': '沿 a 轴观察',
  'View along b': '沿 b 轴观察',
  'View along c': '沿 c 轴观察',
  'Fit structure': '让结构适应视窗',
  Fit: '适应视窗',
  Inspector: '结构属性',
  'Selected atom': '选中的原子',
  Deselect: '取消选择',
  Edit: '编辑',
  'Delete atom': '删除原子',
  'Unit cell': '晶胞',
  'Edit lattice': '编辑晶格',
  Volume: '体积',
  Display: '显示',
  Bonds: '化学键',
  'Boundary bonds': '跨周期边界的键',
  Periodic: '周期结构',
  Molecule: '分子',
  atoms: '个原子',
  bonds: '条键',
  'Alt+left pans · Shift+right rotates · Shift+Alt+right moves atoms': 'Alt+左键平移视图 · Shift+右键旋转 · Shift+Alt+右键移动原子',
  Dismiss: '关闭提示',
  'Opening structure…': '正在打开结构…',
  'Build crystal': '构建晶体',
  'Add atom': '添加原子',
  'Edit atom': '编辑原子',
  'Lattice parameters': '晶格参数',
  Supercell: '超胞',
  'Surface slab': '表面薄层',
  Nanocluster: '纳米团簇',
  'Carbon nanotube': '碳纳米管',
  'Crystal template': '晶体模板',
  'Zinc blende': '闪锌矿',
  Diamond: '金刚石',
  'Rock salt': '岩盐',
  'Face-centered cubic': '面心立方',
  'Body-centered cubic': '体心立方',
  'Simple cubic': '简单立方',
  Element: '元素',
  'Second element': '第二种元素',
  'Creates a cubic cell in a new tab.': '在新标签页中创建立方晶胞。',
  Coordinates: '坐标系',
  'Cartesian (Å)': '笛卡尔坐标 (Å)',
  Fractional: '分数坐标',
  'Lengths (Å)': '晶格常数 (Å)',
  'Angles (°)': '晶轴夹角 (°)',
  'Scale positions with the cell': '随晶胞缩放原子坐标',
  Shape: '形状',
  Sphere: '球体',
  Cube: '立方体',
  Octahedron: '正八面体',
  'Radius or cube half-edge (Å)': '半径或立方体边长的一半 (Å)',
  'Carve a finite cluster around the center of the repeated lattice. Boundaries follow Cartesian axes.': '以重复晶格的中心为原点，截取有限团簇。边界沿笛卡尔坐标轴对齐。',
  'Single wall · chiral indices n ≥ m ≥ 0': '单壁 · 手性指数 n ≥ m ≥ 0',
  'Axial repeats': '轴向重复次数',
  'Sheet bond (Å)': '片层碳碳键长 (Å)',
  'Periodic along Z · 15 Å lateral gap': '沿 Z 轴周期重复 · 横向间距 15 Å',
  'Repeats along each lattice vector': '沿各晶格矢量的重复次数',
  'Remove periodicity after replication': '复制后移除周期性',
  '{count} atoms after replication': '复制后共 {count} 个原子',
  'Surface plane': '表面晶面',
  'Cell repeats': '晶胞重复次数',
  'Added vacuum (Å)': '新增真空层厚度 (Å)',
  'Cut at fractional zero. Stack complete cells, align the surface normal with Z and center the slab in the new cell.': '从分数坐标零点切割，堆叠完整晶胞。表面法向沿 Z 轴，薄层在新晶胞中居中。',
  'File name': '文件名',
  'File format': '文件格式',
  'This format may omit {items}.': '此格式可能无法保留以下信息：{items}。',
  'Simulation settings and auxiliary data (geometry export only)': '模拟设置和辅助数据（仅导出几何结构）',
  'Bond orders and types': '键级和键类型',
  'Original calculation settings': '原始计算设置',
  'Periodic unit cell': '周期晶胞',
  'VASP ionic velocities': 'VASP 离子速度',
  'Explicit bonds and bond styles': '显式化学键及其样式',
  'ABACUS species, pseudopotentials, orbitals and per-atom settings': 'ABACUS 原子种类、赝势、轨道及各原子设置',
  'Extra XYZ columns': 'XYZ 附加列',
  'Original frame energies': '原始帧能量',
  'Calculation input sections': '计算输入段',
  'Ghost or dummy atom identity': '幽灵原子或虚拟原子标记',
  'Fixed atoms or directional constraints': '固定原子或方向约束',
  'Gaussian input (.gjf)': 'Gaussian 输入文件 (.gjf)',
  'ORCA input (.inp)': 'ORCA 输入文件 (.inp)',
  'QE input (.in)': 'QE 输入文件 (.in)',
  'CASTEP cell (.cell)': 'CASTEP 晶胞文件 (.cell)',
  'OpenMX input (.dat)': 'OpenMX 输入文件 (.dat)',
  'LAMMPS data (.data)': 'LAMMPS 数据文件 (.data)',
  'LAMMPS dump (.dump)': 'LAMMPS 轨迹文件 (.dump)',
  Cancel: '取消',
  Close: '关闭',
  Save: '保存',
  Apply: '应用',
  Add: '添加',
  Build: '构建',
  'Recovery storage is unavailable.': '无法使用恢复存储。',
  'Latest changes could not be backed up. ': '无法备份最新更改。',
  'Could not remove the recovery copy. ': '无法删除恢复副本。',
  'Invalid recovery data': '恢复数据无效',
  'The recovery copy changed in another window. Reload to review it.': '另一窗口已修改恢复副本。请重新加载后查看。',
  'Invalid atom in recovery data': '恢复数据中含有无效原子',
  'Expected PNG data': '需要 PNG 数据',
  'A structure needs at least one atom': '结构至少需要一个原子',
  'Invalid unit cell': '晶胞无效',
  'Empty structure file': '结构文件为空',
  'Multiple STRU position blocks are unsupported': '暂不支持多个 STRU 原子位置块',
  'Expected a single structure frame. Open trajectories in the VS Code extension.': '仅支持单帧结构。请在 VS Code 扩展中打开轨迹。',
  'Read-only format. Save as .acoord instead.': '该格式只读，请另存为 .acoord。',
  'This format requires a unit cell': '该格式需要晶胞',
  'Chiral indices must be integers with n ≥ 1 and 0 ≤ m ≤ n.': '手性指数须为整数，且 n ≥ 1、0 ≤ m ≤ n。',
  'Enter a positive integer number of axial repeats.': '轴向重复次数须为正整数。',
  'Enter a positive carbon bond length in Å.': '请输入正的碳碳键长，单位为 Å。',
  'Choose a smaller nanotube (up to 100,000 atoms).': '请缩小纳米管，原子数上限为 100,000。',
  'Invalid nanotube dimensions.': '纳米管尺寸无效。',
  'A populated unit cell is required': '需要含有原子的晶胞',
  'Use a positive integer repeat count with at most 100000 output atoms': '重复次数须为正整数，生成的原子数不能超过 100,000',
  'Invalid vacuum thickness': '真空层厚度无效',
  'Invalid slab height': '薄层高度无效',
  'Enter positive lengths and angles.': '长度和角度都须为正数。',
  'The lattice must have a positive volume.': '晶胞体积必须为正。',
  'Each repeat count must be an integer between 1 and 100.': '各方向的重复次数须为 1 至 100 的整数。',
  'Choose a smaller supercell (up to 100,000 atoms).': '请缩小超胞，原子数上限为 100,000。',
  'This site is already occupied.': '该位点已被占用。',
  'A populated, nonsingular unit cell is required': '需要含有原子且体积非零的晶胞',
  'Radius must be positive and finite': '半径须为有限正数',
  'Cluster translation range is too large': '团簇平移范围过大',
  'Too many candidate sites for this cluster': '团簇候选位点过多',
  'Cluster exceeds 100000 atoms': '团簇原子数超过 100,000',
  'Cluster contains no atoms at this radius': '该半径内没有原子',
};

/** Register labels from desktop features during module initialization. */
export function addTranslations(entries: Record<string, string>): void {
  Object.assign(chinese, entries);
}

function readLanguage(): Language {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'zh' ? 'zh' : 'en';
  } catch {
    return 'en';
  }
}

let language = readLanguage();

function updateLanguage(next: Language): void {
  language = next;
  document.documentElement.lang = next === 'zh' ? 'zh-CN' : 'en';
  listeners.forEach(listener => listener());
}

function toggleLanguage(): void {
  updateLanguage(language === 'zh' ? 'en' : 'zh');
  try {
    window.localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // Storage may be disabled. Keep the selection for this session.
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

if (typeof window !== 'undefined') {
  updateLanguage(language);
  window.addEventListener('storage', event => {
    if (event.key === STORAGE_KEY || event.key === null) { updateLanguage(readLanguage()); }
  });
}

function translate(source: string): string {
  if (Object.hasOwn(chinese, source)) { return chinese[source]; }
  for (const prefix of ['Latest changes could not be backed up. ', 'Could not remove the recovery copy. ']) {
    if (source.startsWith(prefix)) {
      const reason = source.slice(prefix.length);
      return chinese[prefix] + (Object.hasOwn(chinese, reason) ? chinese[reason] : reason);
    }
  }
  return source.replace(/^Unknown element: /, '未知元素：')
    .replace(/^Unknown atom: /, '未知原子：')
    .replace(/^Unsupported structure format for /, '不支持此结构文件格式：')
    .replace(/^Invalid coordinates for /, '以下元素的坐标无效：');
}

function english(source: string): string {
  return source;
}

/** Share the desktop language preference across components and windows. */
export function useLanguage(): LanguageState {
  const current = useSyncExternalStore(subscribe, () => language);
  return { language: current, toggleLanguage, t: current === 'zh' ? translate : english };
}
