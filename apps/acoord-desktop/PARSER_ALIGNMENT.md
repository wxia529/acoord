# ACoord 文件兼容性与验证记录

桌面版 0.2.0 和同批构建的扩展共用 `FileManager` 的格式选择和读写实现。桌面版经 `packages/acoord-core` 调用，扩展由宿主调用。核心包已经独立，扩展旧目录只转发共享模块。桌面版只编辑单帧，检测到多帧会拒绝载入。轨迹应在扩展中打开。

## 对照过的程序源码

下表列出早期的四项源码核对。新增解析器及五个外部程序的实测范围见[核心包的兼容性清单](../../packages/acoord-core/README.md)。每行只覆盖所列规则。

| 程序 | 源文件和行号 | 已核对的行为 | 回归测试 |
| --- | --- | --- | --- |
| VASP 6.6.1 本地 vtst-sol-cp-pro 构建 | `src/poscar.F` 403–455、622–624、716–718、749–824 | 单比例、负值目标体积、按笛卡尔分量缩放、空白速度模式行。POSCAR 和 XDATCAR 共享缩放算法 | `formatContracts.test.mts` 和核心包 `core.test.mts` |
| Quantum ESPRESSO 7.6 | `Modules/read_cards.f90` 409–476、1110–1128，`Modules/cell_base.f90` 191–241 | 区分省略单位和显式 alat，核对 A 与 celldm(1)，拒绝冲突尺度。对需要对称展开的 crystal_sg 给出明确提示 | `qeCards.test.mts` |
| ABACUS 3.11.0-beta15 | `source/source_cell/read_atoms_helper.cpp` 212–236、261–279、580–590 | 先求完整晶胞中点再选 xy、xz、yz 或 xyz 分量，单独读取并保留 f、force、forces 三分量 | `struAbacus.test.mts` |
| SIESTA 5.4.2 | `Src/coor.F` 73–145，`Src/redcel.F` 45–89、114 | 缺省坐标以 Bohr 表示，晶胞参数和矢量块互斥，读写时应用一次晶格常数 | `siesta54.test.mts` |

VASP 的晶格速度和 predictor-corrector 重启段暂未支持，未识别的尾部会报错。离子速度随原子 ID 排列，添加原子的速度默认为零。扩胞生成新位点时会重算键并移除原速度映射。ABACUS 文件中的力来自原计算，编辑后不会自动更新。SIESTA 的外部包含文件、自动分子晶胞和自定义物种标签仍需专门验证。

## 其他格式与数据保留

- CASTEP、Gaussian、ORCA 依靠项目中的文件样例、损坏输入和读写回归验证。未核对相应程序源码。Materials Studio 离线帮助用于调查建模功能。
- CIF、PDB、XYZ 采用格式测试。CIF 导出显式 P1 位点，分数坐标必须有晶胞，笛卡尔分子坐标允许没有晶胞。转换到只存边长和夹角的格式可能改变晶体在屏幕上的朝向。
- 使用本批两个客户端交换手工样式时选 `.acoord`。1.1 文件的可选 `unitCell.vectors` 记录晶格矢量方向，旧客户端可能忽略该字段。原子 ID、标签、方向约束、颜色、半径、手工键可随文件传递。源程序专属设置、计算历史、速度、撤销记录和相机状态没有完整写入项目文件，请保留原始计算文件。
- 只读输出文件可另存几何结构。格式转换提示覆盖部分已知损失。生成计算输入后，仍需核对赝势、基组、磁性、单位及运行参数。

## 如何验证

在仓库根目录执行以下命令。浏览器测试需要 Playwright 和 Chromium。

```sh
npm --workspace acoord run lint
npm run build
npm run test
cd apps/acoord-desktop
node test/desktop.mjs
node test/recovery.mjs
```

`packages/acoord-core/test/interop.test.mts` 用 14 种 water 样例和手工构造的 ACoord 项目检查两端读写。坐标误差阈值为 1e-6 Å，仅适用于这些样例的有效精度。扩展单元测试位于 `apps/vscode-acoord/src/test/unit/parsers`。浏览器流程覆盖空启动、取消关闭、打开失败保留工作、另存重开、建模、撤销及图像导出。

## 当前验证边界

1. 在临时目录用合成样例执行了 mctc-convert、Wannier90、LAMMPS、GROMACS 和 pw.x。其余程序仍需更多原生样例和版本矩阵。
2. 常规测试包含空文件、非法数值、超大计数、一万原子结构和一千帧轨迹。桌面端在输入达到 262144 个 UTF-16 代码单元时启用可取消的解析线程。尚未测量百万原子峰值内存。
3. 桌面端依靠本机存储恢复未保存结构，不能保证超出配额的文档完整恢复。浏览器测试包含重载、取消、恢复、丢弃和存储失败。原生文件对话框在覆盖前检查外部修改，拖放文件没有原路径。Windows 真机仍需验证。
4. 两端共享结构模型、读写、渲染消息和部分编辑服务。桌面 React 文档历史与扩展宿主的撤销操作仍分别实现。
