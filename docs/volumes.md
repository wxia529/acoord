# 格点与电子结构可视化

## 从哪里打开

- Desktop 用「打开」或拖放即可。结构、格点和轨迹可以一起打开，各自占用一个标签。也可从「分析 → 格点与等值面」打开临时计算窗口。
- VS Code 中，CHGCAR、LOCPOT、ELFCAR、Cube、DX、MRC 等文件默认打开格点视图。XSF 可能只含结构，通用 HDF5 文件也可能包含其他数据，这类文件可以从资源管理器选择 `ACoord: Open Structure Editor` 自动识别，或用 `ACoord: Volume Explorer` 明确按格点读取。若系统已指定其他编辑器，可用「重新打开方式」选择 ACoord Field Viewer（限已关联的格式）。
- Python 的安装与命令行示例见[等值面、切片与格点运算](/python/fields)。

直接打开的文件就是格点 A。空白分析窗口用 Open grid A 选择主文件。要比较两个场，点击 Grid B 或把第二个文件拖到这个按钮上。一起选择 vaspwave.h5 和 vaspout.h5 时，两者作为一份输入。关闭格点标签会终止计算并释放绘图资源。

初始等值由当前通道的数据分布估算，定量比较时请手动统一阈值和单位。用 a、b、c 沿晶轴观察，Fit 恢复取景。Controls 收起或展开侧栏。格点中的键根据视图内原子距离估算，超过 20,000 个显示原子时跳过成键。

调整控件会实时预览。Apply 在当前标签记住参数，Revert 回到上次应用的参数。两者都不会写入原文件。关闭前可导出 PNG、单通道格点或平面平均 CSV。XYZ 只导出原子坐标（Å），不保留晶胞和场值。

## 常用操作

1. 选择通道。密度在内部以 e/Å³ 存储时，可以切换到 e/Bohr³，显示阈值会随单位换算。普通 Cube 文件的坐标单位无法确定场值的物理含义，未知单位的场保留原值。
2. 在 Isosurfaces 里输入逗号分隔的正幅值，最多六个。勾选正负分支，选择颜色，调节不透明度。滑条以 A 通道绝对峰值为基准。Repeat 只允许在周期方向扩展，最多每轴四次。Fit 回到正交视图。
3. 用 Map B onto A 将 B 在 A 的等值面顶点处插值。蓝色为负，白色为零，红色为正。B 的开放轴必须覆盖所需位置。保存格点时保留 A 的物理量。
4. 用 A + B、A − B 或 A on B grid 计算新场。桌面和扩展在笛卡尔坐标中进行三线性插值，加减时使用 A 的网格。Python 的 Grid.combine 要求相同的几何和单位。单位未知时需要自行确认两个文件的数值可比。
5. Resize A 接受三个采样点数。选择 Cube、XSF 或 DX 保存当前单通道结果。文件注释保留单位和周期标记，第三方工具可能忽略这些扩展信息。
6. Miller slice 使用分数坐标平面 h·x + k·y + l·z = offset，黑色线条对应选中的正负等值。Planar average 选择沿某个分数轴的晶面，横坐标为沿法向的相对距离（Å），窗口宽度以样点计。导出 CSV 可得到距离、平面平均和宏观平均。
7. Volume 使用一组阈值进行体渲染。WebGL 为交互显示生成 8 位标量纹理，原始计算和导出仍使用浮点数。Python 使用 VTK 的离屏光线投射，需要带 EGL 的 VTK 9.4 或更新版本。

## 格式与验证范围

| 文件 | 读取范围 |
| --- | --- |
| VASP CHG、CHGCAR、PARCHG、DELTA_CHG、AECCAR0/1/2 | 单结构电荷及磁化通道，跳过 PAW 增广记录，按晶胞体积归一化。多步轨迹不在范围内 |
| LOCPOT、ELFCAR | 势和 ELF 分别按 eV、无量纲处理，不除以晶胞体积 |
| Cube / CUB | 原点、倾斜轴、多轨道和多值。未知标量保持原值 |
| XSF、OpenDX | 三维 DATAGRID 和规则 ASCII 标量数组。桌面及扩展对多个 XSF 通道要求相同网格 |
| QE .pp / .filplot / .qe | pp.x 格式化中间文件，支持 ibrav 0、1、2、3、4、6、8，去除 FFT 行列填充 |
| SIESTA .RHO | 四字节记录标记、双精度晶胞、单精度标量，支持两种字节序 |
| CASTEP .den_fmt / .pot_fmt | 显式 1 起始索引的格式化网格 |
| GPAW .gpw | ASE ULM 中的 atoms 和 density.density 实空间数组，不重启计算 |
| ABINIT .nc | 桌面及扩展支持经典 NetCDF CDF-1/2 实数 ETSF 布局，Python 用 netCDF4，可指定数据集 |
| MRC / CCP4 / MAP | 实数三维图，支持轴重排、扩展头和原点。桌面及扩展支持 mode 0、1、2、6 |
| ACoord HDF5 | 三维数据集带 steps、origin、periodic、unit 属性。Python 还支持写出 |
| vaspwave.h5 / vaspout.h5 | charge/charge 和 results/potential/total。读电荷时在文件选择器同时选择两个文件，Python 自动查找同目录的 vaspout.h5。使用最后一组晶格，电荷按晶胞体积缩放 |

格式支持按文件布局判断。软件导出的其他类型、旧版变体、复杂压缩和多帧文件需要分别验证。原生适配器测试使用小型合成文件、库生成文件和源码对照，尚无各软件全部生产版本的实测样本。桌面和扩展的三维预览使用格点中的原子和网格边框，未复用完整结构编辑器的补键规则。

## 数据与性能

- 物理坐标为 Å，原点加各步进向量与索引的线性组合给出格点位置。TypeScript 以 x 最快的 Float32Array 存储，Python 以 values[x,y,z] 访问。
- 周期轴的长度等于采样点数乘步进，开放轴使用采样点数减一。ACoord 导出时保留原始点数。普通 Cube、XSF 和 DX 缺少周期标记时按开放边界处理。
- 三端共用 vesta.json 和 isosurface.glsl，前表面模式选择最近片元。背面模式下，Desktop 和 VS Code 最多合成 12 层，Python 逐层合成到没有可见片元为止。Python 使用 VTK Flying Edges，桌面与扩展使用分四面体提取，三角划分、抗锯齿和原子着色可能不同。
- 两个图形客户端限制单文件 512 MiB，文本主解析器分 1 MiB 解码，原始字节仍驻留内存。HDF5 限制 256 MiB 和 16,777,216 样点。单个等值面最多 50 万顶点，重复后最多 6400 万体素。Python MRC 使用内存映射，重采样逐层执行。导出、三维提取和格式解压仍需内存。

## 对照实现和回归测试

- [ASE VaspChargeDensity](https://gitlab.com/ase/ase/-/blob/master/ase/calculators/vasp/vasp_auxiliary.py)、[py4vasp 原始布局](https://github.com/vasp-dev/py4vasp/blob/main/src/py4vasp/_raw/definition.py)
- [QE plot_io.f90](https://github.com/QEF/q-e/blob/develop/Modules/plot_io.f90)、[SIESTA m_iorho.F](https://gitlab.com/siesta-project/siesta/-/blob/5.4.2/Src/m_iorho.F)、[sisl 网格读取](https://github.com/zerothi/sisl/blob/main/src/sisl/io/siesta/_src/grid_read.f90)
- [ASE ULM](https://gitlab.com/ase/ase/-/blob/master/ase/io/ulm.py)、[mrcfile](https://github.com/ccpem/mrcfile)、[jsfive](https://github.com/usnistgov/jsfive)
- [Cube 规范](https://h5cube-spec.readthedocs.io/en/latest/cubeformat.html)、[XSF 规范](https://www.xcrysden.org/doc/XSF.html)、[CASTEP 格式](https://castep-docs.github.io/castep-docs/file-formats/fmt/)

在仓库根目录运行以下检查。跨语言脚本需要安装本地 Python 包和 grids 依赖。界面脚本需要已编译的两端和可用的 Playwright Chromium，通过模拟 VS Code 消息桥测试真实的 Webview 和计算线程。

```bash
npm --workspace acoord-core test
npm --workspace acoord run test:unit
python -m unittest discover -s packages/acoord-python/tests
node --import tsx tests/volumeInterop.mjs
npm --workspace acoord-desktop run build
npm --workspace acoord run compile
node tests/volumePanel.mjs
```
