# 等值面、切片与格点运算

先核对物理量、单位和通道。需要图形界面时，参阅[格点与电子结构可视化](/volumes)。

[安装与第一张图](/python) · 示例中的 `examples/` 位于[仓库的 Python 目录](https://github.com/wxia529/acoord/tree/main/packages/acoord-python)。

## 等值面

`python -m pip install "acoord[grids,iso]"` 可安装格点适配器和 VTK。

VASP 等值面默认以 e/Bohr³ 输入密度阈值，使用 `--unit angstrom` 可改用 e/Å³。LOCPOT 使用 eV，ELFCAR 使用无量纲值，Cube 采用原始标量。

| 预设 | 正值 / 负值 | 材质 | 默认 opacity | 混合 |
|---|---|---|---|---|
| ACoord | `#9766E8` / `#22C99A` | 均衡玻璃 | 0.40 | P2，每层直接使用输入值 |
| VESTA、Jmol | 黄 / 青 | VESTA | 0.49 | P1，按前面或背面模式进行指数换算 |

`acoord density.cube --iso 0.02 -o density.png` 使用默认方案。可通过 `--opacity` 或 Python 的 `opacity` 覆盖预设。手动指定的颜色和按势能映射的颜色在切换预设时保留。旧 JSON 中已保存的颜色和不透明度优先。默认背面模式从远到近逐层绘制，到没有可见片元时停止。前面模式仅保留最近的可见面。

## 独立设置多个等值面

```python
from acoord import Style, load, render

s = Style("acoord")
s.isosurface.colors = "violet-mint"
s.isosurface.material = "balanced-glass"
s.isosurface.blend = "p2"
s.layer(sign="negative", material="vesta", blend="p1", opacity=0.22)
s.layer(index=0, color="#A47BFF", opacity=0.58)
scene = load("difference.cube", iso=[0.002, 0.005])
print(scene.mesh_signs)
render(scene, "layers.png", appearance=s, mode="back")
```

层索引对应实际生成的 `scene.surfaces`，按阈值、重复单元、正负号排列，未生成的曲面不占编号。索引规则优先于符号规则。显式颜色或势能映射会保留，指定层的 `color` 可以覆盖它们。`opacity=` 渲染参数统一覆盖所有层。背面模式在同一深度序列中混合所有材质。

```bash
acoord examples/1527821.cif --config examples/paper.acoord-style.json -o paper.png
acoord difference.cube --iso 0.002 --config examples/paper.acoord-style.json -o density.png
```

## 选择通道、计算差分与转换格式

先用 `read_grids(path)` 查看通道字典。下面的差分命令先减去参考场，再把结果降采样到 80 × 80 × 80。相加或相减前请检查两个文件的单位、网格和原点。

```bash
acoord CHGCAR --channel spin --convert spin.xsf
acoord CHGCAR --subtract CHGCAR.ref --resample 80 80 80 --convert diff.cube
acoord CHGCAR --add CHGCAR.ref --convert sum.h5
```

| Grid 接口 | 含义 |
|---|---|
| `values`、`origin`、`steps` | 数组按三个晶格方向索引，原点和步进向量以 Å 计 |
| `sample` | 在笛卡尔坐标处插值，开放边界外返回 NaN |
| `combine` | 要求单位和网格一致 |
| `resample` | 逐层插值，减少中间内存占用 |

## 切片与平面平均

```bash
acoord LOCPOT --miller 1 1 0 --offset 1 --levels -1 0 1 -o plane.png
acoord LOCPOT --average c --window 5 --csv profile.csv
```

- `--miller` 在分数坐标中取平面 `h·x + k·y + l·z = offset`。另外两维覆盖单位正方形，周期轴自动回绕。`--levels` 在这里指定等高线。
- `--average c` 输出沿 ab 面法向的相对距离（Å）、平面平均和滑动平均。`--window` 的单位是采样点。周期边界循环取样，开放边界按有效样本计数。

## 势能着色与体渲染

```bash
acoord CHGCAR --iso .001 --potential LOCPOT --limit 5 --sign positive -o surface.png
acoord CHGCAR --levels 0.001 0.002 --repeat 2 1 1 -o signed.png
acoord charge.dx --volume --opacity 0.15 --limit 1 --size 800 800 -o ray.png
```

- `--potential` 将电势映射到等值面，负值为蓝、零为白、正值为红。`--limit` 指定对称截断值。`--potential` 与 `--colors` 二选一。
- 三维模式的 `--levels` 指定多个等值面幅度，`--repeat` 按三个晶格方向扩展结构和曲面。
- `--volume` 使用带 EGL 的 VTK 9.4+ 离屏 CPU 光线投射，显示单个网格的标量场。阈值范围默认取最大绝对值。切片和体渲染有各自的视图参数，不接受结构渲染的相机、旋转或超采样选项。

无原子的网格也可绘图。处理大文件时应为通道数组与曲面预留内存，可在导出前降采样。

## 文件与单位参考

| 来源 | 读取范围 |
|---|---|
| VASP | 单结构 CHG、CHGCAR、PARCHG、AECCAR、DELTA_CHG 支持 1、2、4 块。首块 `total`，后续 `spin` 或 `mx/my/mz`。跳过 PAW 增广记录。ELFCAR 支持一或两个通道 |
| Cube、DX、XSF | 多轨道 Cube、规则 ASCII DX、XSF DATAGRID_3D。导出保留采样点和值，并在注释里记录单位和周期标志。三种输出中仅 Cube 写出原子 |
| HDF5、MRC/CCP4 | ACoord HDF5 三维数据集保存 `steps`、`origin`、`periodic`、`unit`。MRC/CCP4 按轴映射读取，使用 mrcfile 内存映射 |
| [CASTEP](https://castep-docs.github.io/castep-docs/file-formats/fmt/)、[ABINIT](https://discourse.abinit.org/t/partial-charge-density/3320) | `.den_fmt` 和 `.pot_fmt` 采用 1 起始索引。NC 实数密度布局为 `(component,z,y,x,1)`，可省略尾维。两者保留原值，通道从 0 编号 |
| GPAW | 通过 ASE ULM 读取 `.gpw` 的 `density.density` 伪密度 |
| QE、SIESTA | 用 `--format qe` 或 `pp`、`rho` 或 `siesta` 指定读取器，密度转换为 e/Å³ |

**VASP HDF5** 需要匹配特定布局。`--format vasp_h5` 读取 `vaspwave.h5` 的 `charge/charge`，假定密度已按体积放大。晶格来自同目录 `vaspout.h5` 的 `intermediate/ion_dynamics` 或 `results/positions` 下的 `lattice_vectors` 和 `scale`。通道和轴顺序参照 py4vasp 0.11.3 的 `_raw/definition.py` 和 `_calculation/density.py`。单独打开 `vaspout.h5` 时默认读取 `results/potential/total`（eV）。`--dataset` 为 NC 或 VASP HDF5 选择数据集，为通用 HDF5 选择组。
