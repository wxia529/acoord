<img src="../../branding/ACoord-icon.svg" width="72" alt="ACoord" />

# ACoord Core

本包拥有结构、晶胞、键、数据格式、显示数据生成、编辑服务、轨迹索引、撤销管理和建模算法。核心源码不引用应用目录、VS Code、Tauri 或 Node 内置模块。两个客户端的窗口、存储和命令处理各自维护。扩展旧导入路径保留转发模块，打包时将依赖编入 `out/extension.js`。桌面 React 仍独立维护文档历史，扩展宿主使用核心的 UndoManager。项目是工作区内的私有 TypeScript 包。

## 文件支持范围

按实现类计数，33 个解析器包括 15 个已有实现和 18 个新增实现。别名和同一解析器下的多个扩展名只统计一次。桌面版只接受单帧。打开多帧请使用 VS Code。所有输入均按文本读取，未执行外部命令、预处理指令或引用的计算文件。

| 新增实现 | 常用文件名 | 支持范围 |
| --- | --- | --- |
| CP2K、ABINIT、NWChem | .cp2k、.abi、.nw | 显式几何读写，部分 .inp 和 .in 由文件内容识别 |
| GROMACS、LAMMPS data 和 dump | .gro、.data、.dump、.lammpstrj | 几何读写，GRO 和 dump 支持轨迹，需核对单位、边界条件与元素 |
| DFTB+ GEN | .gen | C、S、F，周期原点需为零，不支持螺旋轴 |
| FHI-aims | geometry.in、.aims | 分子或三维晶体，支持混合坐标、部分位置约束 |
| Wannier90 | .win | unit_cell_cart、atoms_frac 或 atoms_cart |
| xTB / Turbomole coord | coord、.coord、.tmol | 默认 Bohr，可指定 angs，三维周期使用 $lattice 和 $periodic 3 |
| Q-Chem | .qchem | 单个显式 Cartesian 分子、总电荷和多重度 |
| XSF、Cube | .xsf、.cube、.cub | XSF 单帧几何读写，Cube 只读几何与网格盒，无密度数据 |
| MOL/SDF、MOL2 | .mol、.sdf、.mol2 | 只读连接表和显式键，支持多条记录，MOL/SDF 限 V2000 |
| QCSchema、pymatgen、Chemical JSON | .qcjson、.pmgjson、.cjson | 只读，普通 .json 需有明确的格式标记 |

几何导出可能舍弃输入中的计算参数、拓扑、荷电、基组、速度和力场设置。新接入的计算输入及 MD 输出应使用另存为，保留源文件。未确认的 LAMMPS 类型和 GRO 名称保留为带原始标记的 X 占位点。普通 .json、.in、.inp 的识别只覆盖已知特征，遇到歧义请使用专用后缀。

## 对照依据

- [量子化学输入与 JSON](quantum-formats.md)记录 CP2K、ABINIT、NWChem 与 JSON 的源码和已知差异。
- [分子动力学与网格文件](md-formats.md)记录 LAMMPS、GROMACS 和 ASE 参考实现。另见 [LAMMPS read_data.cpp](https://github.com/lammps/lammps/blob/develop/src/read_data.cpp)。
- [连接表](connection-formats.md)记录 RDKit 和 Open Babel 的读取规则与不支持的属性。
- GEN、aims、coord、Q-Chem 和 JSON 对照 [mctc-lib](https://github.com/grimme-lab/mctc-lib) 0.5.1。本机 DFTD4 4.2.0 源码树下的 `subprojects/mctc-lib/src/mctc/io/read` 包含 genformat.f90 第 68–203 行、aims.f90 第 72–152 行、turbomole.f90 第 78–355 行及 qchem.f90 第 35–244 行。这些属于第三方读写参考实现。它们没有验证原始计算引擎支持的全部语法。
- Wannier90 3.1.0 的 `src/parameters.F90` 第 2059、2203–2206 和 4595–4655 行规定晶胞与原子块、单位及互斥条件。
- OpenMX 4.0 的 `source/Input_std.c` 第 1482–1500、1621–1636 行分别声明坐标和晶格单位。已修复原子坐标 AU 被当成 Å 以及导出单位不一致的问题。
- [原有格式核对表](../../apps/acoord-desktop/PARSER_ALIGNMENT.md)记录 VASP、QE、ABACUS、SIESTA 的源码依据。

## 验证

在仓库根目录运行 `npm --workspace acoord-core run build` 和 `npm --workspace acoord-core test`。常规测试不依赖外部计算软件。稳健性样例包含空输入、缺行、非法数值、超大声明、斜晶胞、1 万个原子和 1 千帧索引，测试数据没有覆盖全部工业规模体系。

[差分测试](test/sourceChecks.mts)使用临时目录内的合成样例。执行 `npm --workspace acoord-core run test:sources` 前将 mctc-convert 与 wannier90.x 加入 PATH，或设置 MCTC_CONVERT、WANNIER90 指向可执行文件。其余工具根据环境变量选择。外部库需使用本机相应 MPI、编译器运行时和数学库。

| 本机已运行的程序 | 环境变量 | 实际核对项 |
| --- | --- | --- |
| mctc-convert 0.5.1 | MCTC_CONVERT | GEN、geometry.in、coord、Q-Chem、XYZ、VASP 的原始与导出几何转为 QCSchema，比对元素、坐标、可用晶胞 |
| Wannier90 3.1.0 | WANNIER90 | -pp 预处理，比较 .nnkp 晶格和 .wout 原子坐标 |
| LAMMPS 22 Jul 2025 Update 1 | LAMMPS | read_data 读取导出文件，write_dump 回传三斜盒和原子坐标 |
| GROMACS 2025.4 | GMX | editconf 读写 GRO，比较位置与晶胞 |
| Quantum ESPRESSO 7.6 | PW、SG15_DIR | pw.x 以 nstep=0 读取原始和导出输入，比对 data-file-schema.xml。使用 O 和 H 的 ONCV_PBE-1.0.upf |

上述结果只验证选定几何样例。它们不证明能量、力或动力学一致，也不代表所有软件已运行验证。
