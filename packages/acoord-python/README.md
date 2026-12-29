# ACoord 0.3.0

ACoord Python 用于渲染周期晶体、非周期分子、原子轨迹和三维标量场。可以从 ASE 创建场景，读取电荷密度和静电势，计算格点差值、晶面切片与平面平均，导出 CSV 或绘制结构和等值面。命令行和 Python API 共用场景构建器，VESTA 风格可与 Desktop 和 VS Code 共享。

[查看 Gallery 的七个渲染示例](https://wxia529.github.io/acoord/gallery/)，包括透视碳纳米管、金红石、苯的模型等值面、金团簇、Cu-MOF、双层 MoS₂ 和石墨烯。要复现本仓库的默认深度雾化效果，请在仓库根目录安装 `python -m pip install "./packages/acoord-python[iso]"`。

## 从 PyPI 安装

需要 Python 3.10 或更高版本。建议在新虚拟环境中安装。只使用 Python 时无需 Node.js、Rust、VS Code 或桌面应用。

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install acoord
python -m acoord --list-presets
```

Windows PowerShell 用 `.\.venv\Scripts\Activate.ps1` 替换 `source` 那一行。预设列表应包含 `acoord`、`vesta` 和 `jmol`。也可[下载仓库 ZIP](https://github.com/wxia529/acoord/archive/refs/heads/main.zip)，解压后在仓库根目录执行 `python -m pip install ./packages/acoord-python`。开发时可改用 `python -m pip install -e ./packages/acoord-python`。


## 第一次出图

把下面的代码保存为 `demo.py`，运行 `python demo.py`。ASE 会在本地创建硅晶体，当前目录会生成 800 × 800 的 `silicon.png`。

```python

from ase.build import bulk
from acoord import load, render

scene = load(bulk("Si", "diamond", a=5.43, cubic=True))
print(scene.counts)

render(scene, "silicon.png", size=(800, 800), ss=2)
```

有计算结果时，可直接在结构文件所在目录执行：

```bash
python -m acoord CONTCAR --boundary complete --size 1200 1200 --ss 2 -o structure.png
```

可以直接打开无晶胞的分子结构。仓库内的示例命令从 `packages/acoord-python` 目录运行。通过 PyPI 安装后可单独下载 [YVO₄ 示例 CIF](https://raw.githubusercontent.com/wxia529/acoord/main/packages/acoord-python/examples/1527821.cif) 和 [共享风格](https://raw.githubusercontent.com/wxia529/acoord/main/packages/acoord-python/examples/yvo4.acoord-style.json)。

### 渲染环境与可选依赖

- 渲染结构和等值面需要 OpenGL 3.3。命令行默认使用 `--backend auto`，Python 默认使用 `render(scene, backend="auto")`。Windows 使用 WGL，macOS 使用系统原生后端，Linux 先尝试 EGL，创建上下文失败时尝试 X11。该选项不控制独立的 VTK 体渲染 `--volume`。
- `acoord doctor` 或 `python -m acoord doctor` 会报告平台、依赖版本、所选后端、驱动和纹理上限，编译结构、等值面和合成着色器，检查离屏像素回读。失败时退出码为 1。
- 可用 `--backend default` 强制使用系统默认后端，或用 `--backend egl` 强制使用 EGL。手动指定时不会自动回退。Linux 无显示器环境应安装 EGL 和 OpenGL 驱动，使用 Mesa 软件渲染时可设置 `LIBGL_ALWAYS_SOFTWARE=1`。X11 需要可用的 DISPLAY。
- 开发者可安装 `.[iso,grids]` 并设置环境变量 `ACOORD_RENDER_TESTS=1` 后运行 `python -m unittest discover -s tests`，将结构和两种等值面渲染结果与 `tests/reference` 中的 Linux Mesa 基准图对比。
- 仅检查解析和配位时可运行 `python -m acoord CONTCAR --save-scene scene.json`，这一步不会创建 OpenGL 上下文。
- 绘制等值面和体渲染需要 VTK。安装包含等值面支持的版本：

```bash
python -m pip install "acoord[iso]"
```

## 内置风格

装好包即可使用。ACoord 不搜索本机绘图软件的配置，也不需要安装 VESTA 或 Jmol。旧的配置目录参数已移除。

用 `preset` 选风格，用 `style` 选球棍或空间填充。两项可以任意组合。

| preset | 默认元素外观 | 球棍球半径倍率 | 键半径 |
|---|---|---|---|
| `acoord`（默认） | Jmol 配色，R4 球棍半径，ASE 共价半径空间填充，E2 光照 | 1.00 | 0.085 Å |
| `vesta` | VESTA 配色、光照及显示半径 | 0.40 | 0.10 Å |
| `jmol` | 仅将 VESTA 的元素配色替换为 Jmol，其他参数与 VESTA 相同 | 0.40 | 0.10 Å |

`acoord` 的球棍直接使用 [118 种元素的 R4 最终显示半径](src/acoord/_radii.py)，默认倍率为 1.00。空间填充使用 ASE 共价半径，部分重元素使用 ASE 占位值。显示半径不参与成键判断。E2 使用可见原子球近似环境光遮蔽，球棍和空间填充的强度分别为 0.30 和 0.45。

跨端的 `acoord.style/1` 文件仍限于 VESTA。

`vesta` 和 `jmol` 的基础配色采用 [pymatgen 的元素配色表](https://github.com/materialsproject/pymatgen/blob/v2025.6.14/src/pymatgen/vis/ElementColorSchemes.yaml)，许可见包内 LICENSE-pymatgen.txt。部分颜色按参考图校准。两套配色未收录的 110–118 号元素用中性灰。未指定显示半径的元素用 ASE 共价半径。各预设均覆盖 118 种元素。显示半径和成键距离分别处理，切换风格不改变结构和连接关系。不同程序或版本的默认参数可能有差异。

```bash
acoord --list-presets
acoord examples/1527821.cif --preset acoord --style ball-stick -o output/r4.png
acoord examples/1527821.cif --preset acoord --style spacefill -o output/ase.png
acoord examples/1527821.cif -o output/default.png
acoord examples/1527821.cif -o output/ball_stick.png
acoord examples/1527821.cif --preset vesta --style spacefill -o output/spacefill.png
acoord examples/1527821.cif --preset jmol --style ball-stick -o output/jmol.png
acoord POSCAR --view side --size 2400 1200 --no-cell -o output/side.png
acoord DELTA_CHG --iso 0.001 --unit bohr --mode back --size 1920 960 --ss 2 -o output/back.png
```

## Python API

```python
from acoord import list_presets, load, render

print(list_presets())
scene = load("structure.cif", preset="vesta")
print(scene.counts, len(scene.bonds), scene.preset)
# 只为这张图切换风格
render(scene, "output/jmol.png", preset="jmol")
# 创建共享结构的另一份视图
other = scene.with_preset("jmol")
# 持续更改当前场景的风格
scene.configure(preset="vesta")
image = render(scene, "output/top.png", style="spacefill")
render(scene, "output/side.png", view="side", cell=False)
# 单次调用也可以直接输入路径或 ASE Atoms
render("structure.cif", "output/ball.png", size=(1600, 1600))
```

### PNG、TIFF、PDF 与打印尺寸

按文件扩展名选择 `.png`、`.tif`、`.tiff` 或 `.pdf`。结构、等值面、分层合成和体渲染默认 **600 DPI**。`size` 指定最终像素数，`ss` 控制超采样，`dpi` 指定打印分辨率。2400 × 1800 像素按 600 DPI 打印为 4 × 3 英寸，改为 300 DPI 则为 8 × 6 英寸，像素和取景保持不变。

```python
from acoord import render, save_image

image = render("examples/cumof.cif", "cu.tiff", size=(2400, 1800),
               ss=2, dpi=600, transparent=True)
save_image(image, "cu.pdf")           # 复用同一张图和 600 DPI
save_image(image, "cu.png", dpi=300)  # 单独指定这一份的打印尺寸
```

```bash
acoord examples/cumof.cif --size 2400 1800 --dpi 600 --transparent -o cu.tif
acoord examples/cumof.cif --size 2400 1800 --dpi 300 -o cu.pdf
```

- 三维画面在单页 PDF 中以无损位图嵌入，透明背景使用独立蒙版。放大查看的细节取决于原图像素数。PNG 按整数像素/米存储分辨率，读回的 DPI 可能有微小舍入误差。
- `scene.configure(dpi=300)` 可设场景默认值，场景 JSON 保存该值。旧场景沿用 600 DPI。`save_image` 可直接保存标注或合成后的 RGB/RGBA Pillow 图像，默认沿用图像的 DPI，也可传入 `overwrite=False` 防止覆盖。
- 二维晶面切片 `Grid.plot_slice(..., dpi=300)` 或 `--miller ... --dpi 300` 沿用 Matplotlib 的物理画布尺寸，DPI 会改变栅格输出像素数。省略时使用 Matplotlib 默认设置。PDF 保留矢量文字和等值线。

### 透明背景与晶向取景

```python
from acoord import load, render

scene = load("examples/cumof.cif")
image = render(scene, "plane.png", normal=(1, 1, 0), up=(0, 0, 1), transparent=True)
print(image.mode)  # RGBA
render(scene, "axis.png", direction=(1, 1, 0), up=(0, 0, 1))
```

```bash
acoord examples/cumof.cif --normal 1 1 0 --up 0 0 1 --transparent -o plane.png
acoord examples/cumof.cif --direction 1 1 0 --up 0 0 1 -o axis.png
```

- `direction=(u,v,w)` 从实空间方向 `u·a + v·b + w·c` 观察。完整晶胞的 `normal=(h,k,l)` 从倒易空间晶面法向 `h·a* + k·b* + l·c*` 观察。斜晶胞里相同的三个数通常给出不同方向。正方向指向观察者。
- `view`、`direction`、`normal` 三选一。`up` 指定投影到画面后指向上方的实空间方向，不能与观察方向平行。分子的 `direction` 和 `up` 使用笛卡尔坐标。指定新的基础视角会清除旧的 `up`，最后再应用 `rotate`。
- `transparent=True` 可用于单图、批量和轨迹帧的 PNG、TIFF 和 PDF。结构、晶胞线、等值面和坐标轴保留各自的透明度，返回标准直通 Alpha 的 RGBA 图像，可直接放在深色或浅色背景上。JSON 保留透明开关和原背景色，重放时用 `transparent=False` 或 `--no-transparent` 恢复 RGB。视频、二维切片和 VTK 体渲染沿用原有输出方式。

### 正交与透视相机

默认使用 `view="top"` 和 `projection="orthographic"`。切换投影时，观察方向仍由 `view`、`normal`、`direction` 和 `rotate` 决定。透视相机的垂直视场角 `fov` 默认为 45°，取值大于 0° 且小于 180°。自动取景时，增大视场角通常会让相机靠近结构，使近处和远处的尺寸差异更明显。

```python
from ase.build import nanotube
from acoord import render

tube = nanotube(8, 8, length=13)
tube.wrap()         # 先统一周期边界上的原子位置
tube.pbc = False    # 截取两端开口的有限管段
render(tube, "tube.png", projection="perspective", fov=38,
       rotate=(0, -45, 22), size=(1200, 800), ss=2)
```

```bash
acoord structure.xyz --projection perspective --fov 38 --rotate 0 -45 22 -o view.png
python examples/nanotube.py
```

[碳纳米管示例](examples/nanotube.py) 生成斜视图、管口视图和可重放的场景 JSON。橙色标出两端仅有两根显示键的碳原子。相机 JSON 保存投影和视场角，缺少这些字段的旧文件沿用正交投影。

- 透视图的 `pixels_per_angstrom` 是相机中心平面的比例，`r.radii_px` 按各个球心所在深度换算。需要全图统一的比例尺时请使用正交投影。
- 拾取、深度图、`project` 和 `unproject` 使用同一投影。深度仍以 Å 表示，相对中心平面向远处为正。位于透视相机视点或其后方的点投影为 NaN。
- 使用 `render_many` 或轨迹导出时，`camera="locked"` 保持相机不动，`camera="shared"` 共享中心平面比例。跨格点原点合成透视图时，先用 `base.camera_for_origin(origin)` 固定同一视点。

### 一维链与二维片层

ASE 输入可以保留缺失晶格方向的零向量，无需添加真空层。例如直接渲染二维石墨烯，并标出所有具有三条显示键的碳原子。

```python
from ase.build import graphene
from acoord import load, render

sheet = load(graphene(a=2.46), repeat=(3, 3, 1))
print(sheet.cell_rank, sheet.cell[2])  # 2, [0. 0. 0.]
sheet.style(element="C", coordination=3, color="#347A91")
render(sheet, "graphene.png", normal=(0, 0, 1), size=(900, 720))
```

- `scene.cell_rank` 按实际提供的独立晶格矢量计数。每个周期方向都需要对应的非零矢量。重复、折回、自动补键、手动镜像和轨迹展开只沿周期方向进行，保留片层的起伏和链的横向位移。
- 默认 `top` 让第一条有效矢量水平，平视整张片层。一维链横向显示，`end` 沿链观察。晶胞只画一条线或一个平行四边形，坐标轴保留原来的 a、b、c 名称和颜色，仅绘制存在的方向。
- `direction` 和 `up` 在缺失轴上的分量必须为零。二维结构可用缺失轴对应的 `normal` 表示垂直观察，正向依次按 b×c、c×a、a×b 确定，负号反向。一维结构没有唯一的晶面法向。
- `frac` 只接受实际存在的晶格方向。用 `cart` 选择开放方向上的位置。低维结构的 `--list-atoms` 输出笛卡尔坐标（Å）。

### 分子与原子来源

```python
from ase.build import molecule
from acoord import load, render

water = load(molecule("H2O"))
render(water, "water.png", view="end", size=(640, 480), ss=2)
```

无晶胞的 XYZ、ExtXYZ 和全非周期 ASE Atoms 直接使用笛卡尔坐标。分子默认关闭晶胞和坐标轴，`axes=True` 显示 xyz 方向。top、side、end 分别对应 xy、xz、yz 平面。有真空盒时保留晶胞，可用 `cell=True` 显示。非周期方向不能扩胞或增加非零镜像。单图沿用 ASE 默认的最后一帧。

| 字段 | 含义 |
|---|---|
| `scene.source_ids` | 输入 ASE 的 `id` 或 `ids` 数组，可用 `id_key` 指定其他唯一整数或字符串数组。缺省时回退到从 0 开始的行号 |
| `scene.source_positions` | 扩胞、折回、格点原点平移和轨迹展开前的输入坐标，单位 Å |
| `scene.repeat_offsets` | 扩胞产生的复制偏移，按输入晶格计 |
| `scene.site_ids`、`scene.images` | 当前扩展晶胞中的位点和镜像平移 |
| `scene.positions` | 实际绘制坐标，单位 Å |

这些数组按当前显示顺序对齐。用 `scene.select(source_id=12)` 选择同一来源的所有副本。显示序号与 site 均不保证跨帧稳定。缺少来源记录的旧快照仍可读取，其来源字段为 `None`。

### 最终像素坐标与相机重放

```python
import json
from acoord import Camera, load, render

scene = load("examples/cumof.cif")
r = render(scene, "cu.png", size=(640, 640), ss=1, return_result=True)
atom = r.atom(site=51, image=(0, -1, 0))
print(atom.element, atom.center, atom.radius_px, atom.source_id)
xy = r.project(scene.positions)
camera = Camera(**json.loads(json.dumps(r.camera.to_dict())))
render(scene, "replay.png", camera=camera, ss=1)
```

`render` 默认仍返回 Pillow RGB 图像。`return_result=True` 返回独立的 `RenderResult`，可在原场景修改或 GL 资源释放后读取。运行 `python examples/projection.py` 可生成 CuMOF 图片、相机 JSON 和两个镜像的坐标表。

- `r.project(...)` 接受单点或一组场景坐标。最终画布原点在左上角，x 向右、y 向下，像素中心为 (i+0.5, j+0.5)。结果已计入 C1 避让、缩放与平移，无需再乘超采样倍率。投影格点绝对坐标时用 `r.project(points, space="absolute")`，程序自动减去 `r.origin`。场景坐标默认使用 `space="scene"`。
- `r.atoms` 包含所有显示实例。默认 `r.atom(site=...)` 查零镜像，未生成时抛出 KeyError。`enabled` 表示启用绘制，`in_frame` 表示球心落在取景范围内，两者都无法判断遮挡。`depth` 是相对中心平面的有符号深度，远离观察者为正，单位 Å。`r.clipped` 按可见几何边界判断是否超出相机范围。
- 相机固定方向、中心、尺寸、比例、像素偏移和深度范围。不要同时传入 `size`、`view`、`direction`、`normal`、`up`、`rotate` 或 `pixels_per_angstrom`。采样、外观与晶胞显示独立。相机 JSON 只记录变换，保留原场景和渲染选项才能复现相同图片。

### 按需读取原子数组

下列 `RenderResult` 属性在访问时生成只读 NumPy 数组，行序与 `r.atoms` 一致，包含隐藏和画外的显示实例。N 是显示实例数。反复使用时可将数组保存在局部变量中。

| 属性 | 形状与含义 |
|---|---|
| `r.positions`、`r.centers` | `(N, 3)` 场景坐标（Å）和 `(N, 2)` 最终画面球心坐标（px） |
| `r.depths`、`r.radii_px` | `(N,)` 球心深度（Å）和投影半径（px）。球心深度与逐像素表面深度 `r.depth_map` 含义不同 |
| `r.elements`、`r.site_ids`、`r.images` | `(N,)` 元素和位点编号，`(N, 3)` 整数晶格平移 |
| `r.source_ids` | `(N,)` 输入原子标识，旧场景缺少来源信息时为 `None` |
| `r.visible_mask` | `(N,)` 是否至少有一个像素中心命中该原子。未申请 ID 图时为 `None` |

### 单独导出渲染元数据

用 `r.to_metadata()` 获取轻量字典，或用 `r.save_metadata("result.json")` 写入 JSON。文件记录最终相机、图像尺寸与 DPI、坐标约定、格点原点、晶格与周期方向、绘制设置摘要、显示实例数、裁切状态和来源帧。相机可用 `Camera(**doc["camera"])` 恢复。需要完整重绘时另用 `save_scene` 保存结构、局部样式和曲面。

```python
import json
from pathlib import Path
import numpy as np
from acoord import render

r = render("examples/cumof.cif", size=(800, 640), return_result=True, depth_map=True)
path = Path("output/result.json")
r.save_metadata(path, arrays={"centers": "output/xy.npy", "depth_map": "output/depth.npy"})
doc = json.loads(path.read_text(encoding="utf8"))
depth = np.load(path.parent / doc["arrays"]["depth_map"]["path"], mmap_mode="r")
```

默认不导出任何数组。可按名称选上表的九列及 `atom_id_map`、`depth_map`，逐个保存为 NPY。文件路径按当前工作目录解释，清单记录相对 JSON 的路径、数据类型、形状和单位。跨 Windows 盘符时保留绝对路径。可用 `overwrite=False` 拒绝覆盖。Python 需要在渲染时申请相应的像素图，`visible_mask` 依赖 `atom_id_map=True`。

命令行用 `--save-metadata` 可省略 `-o`，仍执行渲染来确定最终取景。可重复传入 `--save-array`，需要的像素图会自动申请，并受 `--max-map-bytes` 限制。

```bash
acoord examples/cumof.cif --size 800 640 --save-metadata output/result.json \
  --save-array centers output/xy.npy --depth-map output/depth.npy
```

### 拾取原子与可见像素

`render` 和 `render_many` 接受 `return_result=True, atom_id_map=True`。在最后一次取景完成后，额外绘制一次输出分辨率的整数 ID 图。默认跳过这一步，此时 `r.atom_id_map`、`atom.visible` 和 `atom.visible_pixels` 均为 `None`。

```python
from math import floor
from acoord import load, render

scene = load("examples/cumof.cif")
r = render(scene, size=(640, 640), ss=1, return_result=True, atom_id_map=True)
atom = r.atom(site=51, image=(0, -1, 0))
x, y = map(floor, atom.center)
hit = r.pick(x, y)
print(hit.site, hit.image, hit.visible_pixels)  # 本视图下该镜像的球心无遮挡
print(r.atom_id_map[y, x], hit.display_index)
```

- `r.atom_id_map` 是形状为 `(height, width)` 的只读 `int32` 数组。命中原子时，值为本帧的 `display_index`，可直接索引 `r.atoms`。未命中原子时，值为 `-1`，`r.pick(x, y)` 返回 `None`。越界坐标抛出 `IndexError`。
- 每个输出像素取中心点，按深度保留最近的不透明表面。键、晶胞前景和完全不透明的等值面可以遮挡原子。忽略半透明曲面、坐标轴和后加的文字。超采样后的 RGB 边缘可能混入相邻颜色，ID 保持离散。
- `visible_pixels` 统计整个原子露出的像素数。只要大于零，`visible` 就为真，球心可以被挡住或在画外。跨帧追踪应使用 `source_id`。命令行可同时导出 ID 图与编号对照表。

```bash
acoord examples/cumof.cif -o cu.png --atom-id-map ids.npy --list-atoms
```

### 表面深度与合成

`render` 和 `render_many` 在 `return_result=True` 时支持 `depth_map=True`。深度图和原子 ID 图可以独立请求，均默认关闭。同时请求时共用一次绘制，两张图使用相同的像素中心和遮挡规则。原子、键、晶胞和完全不透明的等值面都写入深度。半透明曲面、坐标轴和文字不写入深度。

| 接口 | 含义 |
|---|---|
| `r.depth_map[y, x]` | 只读 `float32` 数组，形状为 `(height, width)`。最近表面相对于相机中心平面的有符号距离，单位 Å。远离观察者为正，背景为 `+inf` |
| `r.depth_at(x, y)`、`r.position_at(x, y)` | 查询整数像素的表面深度或三维场景坐标，背景返回 `None`。`r.position_at(x, y, space="absolute")` 返回已加回格点原点的绝对坐标 |
| `r.camera.unproject(xy, depth)` | 将连续像素坐标与有限深度反投影到场景空间，支持 NumPy 广播。像素中心为 `(x + 0.5, y + 0.5)` |
| `r.depth_mask(depth)` | 用标量平面或同尺寸深度数组测试遮挡，严格更近的位置为真。数组中的非有限值不参与合成 |
| `r.composite(layer, depth)` | 按深度叠加同尺寸的 RGB 或 RGBA Pillow 图像，通过深度测试后按透明度混合，返回与底图同模式的新图像 |
| `r.composite(other)` | 叠加同一相机、同一原点的 `RenderResult`。两者都要请求深度图，深度相同保留底图。原点不同须指定 `space` |
| `r.camera_for_origin(origin)` | 为具有另一个原点的格点换算相机，保持绝对空间的视角、中心与比例 |

跨原点比较局部形状时，用同一相机渲染，选择 `space="scene"` 对齐各自的局部原点。按真实空间位置合成时，推荐给第二个格点使用 `camera=r.camera_for_origin(grid.origin)`，再用 `r.composite(other, space="absolute")`。如果两图已经渲染，绝对对齐可修正整像素平移和视线方向的深度差。像素网格有小数偏移时会提示重新渲染，避免取整错位。已经被裁切的内容无法通过平移恢复。

深度精度受几何网格和相机裁剪范围影响。`r.composite` 适合复用已有结果。它按输出像素中心的深度合成，超采样边缘可能与一次性绘制产生差异。半透明曲面不写入深度图。

需要精确的轮廓和半透明曲面遮挡时，可直接用 `render_layers` 合成多个 `Scene`。所有层共用一套超采样颜色和深度缓冲，先绘制不透明几何，再统一处理等值面，最后仅降采样一次。它直接返回 Pillow 图像，无需申请 ID 图或深度图。

```python
from ase import Atoms
from acoord import load, render_layers

front = load(Atoms("He", positions=[[-0.2, 0, 1]]))
back = load(Atoms("Ne", positions=[[0.2, 0, -1]]))
render_layers([front, back], "layers.png", size=(480, 360), ss=3, transparent=True)
```

第一层提供观察方向、晶胞线、坐标轴、背景和采样默认值。多层按联合边界取景，可用 `camera=` 固定相机。相同不透明深度优先保留先绘制的层。每层独立成键和计算环境光遮蔽。不同格点原点仍须指定 `space="scene"` 或 `space="absolute"`，后者在绘制前按三维位移对齐，支持小数像素偏移。相机以第一层的原点为参照。

`max_map_bytes` 限制每帧返回的深度图和原子 ID 图的合计字节数，默认不设上限。每张图每个输出像素占 4 字节，实际合计可读 `r.map_nbytes`。预算独立于超采样倍率，不包含 RGB/RGBA 图像、按需查询的原子数组、临时缓冲、显存和调用者保留的其他帧。超限时绘制前抛出 `ValueError`。命令行可与 `-o` 一起使用 `--depth-map depth.npy`、`--atom-id-map ids.npy` 和 `--max-map-bytes`。

### 三维测量与轻量标注

```python
from acoord import annotate, distance, load, render, save_image

scene = load("examples/cumof.cif")
n = (51, (0, -1, 0))
print(distance(scene, 43, 51))            # 零镜像，约 14.502 Å
print(distance(scene, 43, n))             # 指定镜像，约 1.956 Å
print(distance(scene, 43, 51, mic=True))  # 本例最小镜像也是 1.956 Å
r = render(scene, size=(940, 940), return_result=True, atom_id_map=True)
labels = [(43, "Cu", (-98, -76)), (n, f"Cu-N  {distance(scene, 43, n):.3f} Å", (180, 20))]
save_image(annotate(r, labels=labels, scale_bar=2), "cu-labeled.tif")
```

测量使用场景中的三维坐标。整数表示扩胞后 site 的零镜像，`(site, (a, b, c))` 表示已生成的指定镜像，缺失时可先调用 `scene.add_image`。`angle(scene, a, b, c)` 以 b 为顶点。`dihedral(scene, a, b, c, d)` 绕 b → c，范围为 (−180°, 180°]。三项测量都可对整数 site 指定 `mic=True`，仅在周期方向逐段取最小镜像。显式镜像和最小镜像互斥。

`annotate` 返回 Pillow 图像副本。每条标签提供锚点、文字和相对球心的像素偏移，距离足够时绘制引线。禁用、球心在画外或已知完全遮挡的标签会跳过。比例尺长度以 Å 指定，按最终像素/Å 换算。可用 `font=` 指定支持目标文字的 Pillow 字体。文字位置由脚本控制，边缘自动限制在画布内。运行 `python examples/annotations.py` 查看水分子的键长、角度弧线及 CuMOF 跨胞标注。

### 等比例比较与批量渲染

```python
from ase.build import molecule
from acoord import Camera, load, render_many, save_image

scenes = [load(molecule(name)) for name in ("H2O", "C6H6")]
for i, image in enumerate(render_many(scenes, camera="shared", size=(640, 480), ss=2)):
    save_image(image, f"panel-{i}.png")

camera = Camera.fit(scenes, size=(640, 480), view="top")
for result in render_many(scenes, camera=camera, ss=2, return_result=True):
    print(result.camera.pixels_per_angstrom, result.clipped)
```

| 相机策略 | 行为 |
|---|---|
| `independent` | 每张独立取景，`render_many` 的默认行为 |
| `shared` | 所有面板共用像素/Å，每张独立居中。只比较平行于画面的投影长度 |
| `locked` | 使用首个场景的观察方向，扫描所有选中帧的联合边界，固定相机。适用于已经对齐的构型和变胞轨迹 |
| `first` | 锁定首张图的实际相机，后续越界时警告并报告帧号 |
| `Camera` 实例 | 使用明确指定的相机，可直接传入前一次的 `r.camera` |

`Camera.fit` 和 `Camera.shared_scale` 可离线计算联合相机和共享像素/Å。自动共享比例与联合取景需要可重复读取的序列或每次返回新迭代器的无参函数。一次性输入的 `locked` 自动使用首帧，`shared` 则要求提供可重读输入。批量调用复用 GL 上下文、程序、实例几何和目标缓冲，逐张产出。提前中止时用 `contextlib.closing(render_many(...))` 或显式调用迭代器的 `close()`。

组图放在独立脚本中，直接组合已有图片。运行 `python examples/panels.py` 生成等比例的水与苯、锁定相机的 CuMOF 三预设，以及合成水分子旋转的第 0、3、6、9 帧。脚本中的 `grid` 支持标题、留空、间距、背景和比例尺，保留每张原图的像素尺寸。另可安装 Matplotlib 后运行 `python examples/slice_panels.py`，比较合成高斯场的两张 (001) 切片。只有物理量、已知单位、色图和数值范围均一致时才共用色标。

### 轨迹与跨胞运动

```python
from acoord import iter_frames, render_frames

for index, scene in iter_frames("XDATCAR", stop=100, step=5, coordinates="unwrap"):
    print(index, scene.positions[0])

count = render_frames("XDATCAR", "frames", start=0, stop=100, step=5,
                      coordinates="unwrap", size=(800, 600), ss=2)
```

`render_frames` 默认使用 `locked`，返回保存张数。按源帧编号生成 `frame_0000.png`、`frame_0005.png` 等，终点不包含在内。默认拒绝覆盖已有图片，Python 可显式传入 `overwrite=True`。帧编号不代表物理时间。标准未压缩 XYZ、ExtXYZ 和 VASP 5 Direct XDATCAR 按帧交给 ASE 解码。ASE traj 等其他格式使用 `ase.io.iread`，实际缓存由对应读取器决定。也可传入 ASE Atoms 迭代器或工厂函数。

逐帧格式由 `render_frames(..., frame_format="tiff", dpi=300)` 或 `--frames frames --frame-format tiff --dpi 300` 指定，可选 `png`（默认）、`tif`、`tiff`、`pdf`。每帧生成一个独立文件。GIF 和 MP4 使用像素尺寸和帧率，无需设置打印分辨率。

- `wrapped` 默认折回周期方向，沿用 `boundary` 的晶胞补全规则。
- `input` 保留文件坐标，适用于已经展开的轨迹。单图也可用 `load(..., wrap=False)`。
- `unwrap` 在当前周期晶格中用上一帧沿周期方向的分数坐标作参考，按最小镜像连续展开。跳帧输出仍读取中间帧。后两种模式只按实际显示位置成键，关闭自动周期补全。

测量和展开共用最小镜像计算。计算仅在周期矢量张成的空间内约化晶格和搜索相邻镜像，保留绘图晶胞及开放方向的位移。仅改变非周期真空矢量的倾角不会平移原子。

`iter_frames` 生成的场景随 JSON 保存源帧信息。通过 `render` 或 `render_many` 获取结果时，`r.frame.index` 是从零开始的源帧号，裁切警告也使用该编号。`r.frame.step`、`r.frame.time`、`r.frame.time_unit` 分别保留 ASE `Atoms.info` 中同名的原始模拟步数、时间值和单位，缺项为 `None`。它们独立于抽帧间隔和视频帧率。普通场景的 `r.frame` 为 `None`。

有稳定 ID 时按 ID 匹配，缺失时要求原子数和元素顺序不变，无法检测同元素互换。仅有折回坐标时无法唯一确定大步长运动，半胞附近应检查采样间隔。展开追踪单个原子的位移，不自动拼合首帧中已被晶界切开的分子。

```bash
acoord water.xyz --view end --axes -o water.png
acoord examples/cumof.cif --save-camera camera.json -o cu.png
acoord examples/cumof.cif --load-camera camera.json -o replay.png
acoord XDATCAR --frames frames --start 0 --stop 100 --step 5 --coordinates unwrap --camera locked
```

用 `python examples/benchmark_frames.py 100` 和 `python examples/benchmark_frames.py 1000` 分别在新进程中测量合成水分子序列。结果包含预扫描、首帧、后续平均时间及 Linux、macOS、Windows 的进程峰值内存。加 `--maps` 同时回读深度与原子 ID，加 `--json` 输出可比较的数值。可用 `--backend` 选择要测试的后端。

### GIF 与 MP4

```bash
acoord trajectory.extxyz --video preview.gif --fps 12 --step 5 --size 640 480 --ss 1
acoord XDATCAR --video motion.mp4 --fps 24 --coordinates unwrap --camera locked
python examples/torsion.py output/ethane.gif
```

```python
from acoord import encode_video, render_many, render_video

render_video("trajectory.xyz", "motion.gif", stop=100, step=2, fps=12, size=(640, 480))
# 也可传入等尺寸的 Pillow 图像迭代器，便于在编码前逐帧添加标注
images = render_many(["initial.cif", "final.cif"], camera="locked", size=(640, 480))
encode_video(images, "compare.gif", fps=1)
```

- `render_video` 和 `render_frames` 的选帧、跨胞、相机参数一致。命令行每次选择 `--frames` 或 `--video`。播放速率默认 12 帧/秒，独立于模拟时间步长。两个编码函数均返回写入帧数，逐帧消费并关闭输入迭代器，默认拒绝覆盖已有文件。Python 可显式传入 `overwrite=True`。
- GIF 只需 Pillow，循环播放，延时按累计时间取整到 0.01 秒。MP4 需要带 libx264 的 FFmpeg，可以指定 `--ffmpeg` 或 `ffmpeg=` 路径。为兼容 yuv420p，奇数宽高在右侧或下侧补一个像素。PNG 和 GIF 均可在没有 FFmpeg 时输出。
- `examples/torsion.py` 使用 ASE 构造乙烷，刚性转动一个甲基，以两颗着色的氢标识所测的二面角。脚本将三维测量值逐帧写入 GIF 或 MP4。这是合成构象扫描，帧号没有对应的物理时间。

### 等值面

| 预设 | 正值 / 负值 | 材质 | 默认 opacity | 混合 |
|---|---|---|---|---|
| ACoord | `#9766E8` / `#22C99A` | M5e 均衡玻璃 | 0.40 | P2，每层直接使用输入值 |
| VESTA、Jmol | 黄 / 青 | VESTA | 0.49 | P1，按前面或背面模式进行指数换算 |

`acoord density.cube --iso 0.02 -o density.png` 使用默认方案。可通过 `--opacity` 或 Python 的 `opacity` 覆盖预设。手动指定的颜色和按势能映射的颜色在切换预设时保留。旧 JSON 中已保存的颜色和不透明度优先。默认背面模式从远到近逐层绘制，到没有可见片元时停止。前面模式仅保留最近的可见面。

### 晶胞和坐标轴

对于周期晶体，Python API 和命令行的所有预设均默认显示 C1 坐标轴，并共用相同的尺寸与避让规则。各预设保留自身的基础取景、晶胞和材质。旧场景未指定 `axes` 时也会显示坐标轴。

C1 坐标轴固定在左下角，边距为画布短边的 3%，字母使用粗斜体并按字形居中。以短边 724 px 为例，轴长 60 px，字号 23 px，安全间距 12 px。短边小于 240 px 时，图标最大尺寸限制为短边的三分之一。自动取景先将主体向右或向上轻移，空间不足时每次将主体缩小初始尺寸的 1/45，最多缩小 20 次。指定固定像素比例时不自动移动或缩放主体，因此坐标轴可能与结构重叠。晶胞和左下角的 a、b、c 坐标轴可以独立控制。关闭坐标轴后无需为其避让。`acoord` 预设继续使用 E4 晶胞和 C+ 构图，初始目标填充率为 90%。

```sh
acoord examples/cumof.cif --preset acoord --no-axes -o cell.png
acoord examples/cumof.cif --preset acoord --no-cell --axes -o axes.png
```

```python
from acoord import load, render

scene = load("examples/cumof.cif", preset="acoord")
render(scene, "cell.png", axes=False)  # 仅本次关闭坐标轴
scene.configure(axes=False)          # 保存为场景默认设置
scene.save("figure.json")
render(scene, "atoms.png", cell=False)
```


`render` 默认返回 Pillow RGB 图像，启用透明背景时返回 RGBA。省略输出路径时只返回内存图像。`load` 负责读取、边界和等值面，可复用场景。可用自己的结构文件替换 structure.cif，或运行 `python examples/render.py examples/1527821.cif` 试用附带的公开样例。

## 任意角度与局部样式

先用 --list-atoms 查看编号，再用一个或多个 --set 指定局部样式。下面的命令会在空间填充图中将第一个晶胞位点及其周期像改成蓝色球棍，并把球半径提高 20%。

```bash
acoord structure.cif --list-atoms
acoord structure.cif --style spacefill --rotate 25 -20 10 \
  --set '{"site":0,"style":"ball-stick","scale":1.2,"color":"#3485be"}' \
  --save-scene figure.json -o figure.png
acoord figure.json -o replay.png
acoord figure.json --rotate 0 45 30 --no-cell -o alternate.png
```

先应用 view 基准视角，再绕晶胞中心按固定画面 X、Y、Z 顺序作右手旋转，单位为度。X 向右、Y 向上、Z 朝向观察者。正的 Z 角使画面逆时针旋转。新角度覆盖旧角度。原子、晶胞、键和等值面同步旋转，光源在画面中固定。

| 选择参数 | 含义 |
|---|---|
| element | 元素符号或符号列表 |
| site | 对称展开后的晶胞位点编号，包含它的周期像 |
| index | 单独的显示原子编号，允许精确指定某个边界像 |
| image | 相对当前晶胞的整数平移 (a, b, c)，可与 site 组合定位一个镜像 |
| frac | 分数坐标范围，例如 `{"c":[0.5,1.2]}`，包含端点且不折回晶胞 |
| cart | 场景笛卡尔坐标范围，单位 Å。例如 `{"x":[-1,2],"z":[0,4]}`，包含端点 |
| within | `(中心, 距离上限)`，单位 Å，包含中心和边界。例如 `within=(43, 2.1)` |
| bonded_to | 与给定端点直接相连的显示实例，包含虚线和手动键，按当前连接关系选择 |
| fragment | 从指定端点沿键可达的整个片段，包含中心和隐藏原子，独立区分周期镜像 |
| coordination | 可绘制的键数，例如 `3` 或闭区间 `(2, 4)`。只匹配启用显示的原子 |
| source_id | 原始输入的原子标识或标识列表 |

编号从 0 开始，site 和 index 均可传列表。同一规则中不同条件取交集，省略全部选择条件代表所有原子。style 可选 ball-stick 或 spacefill，color 支持十六进制或 0 到 1 的 RGB，radius 是显示半径（Å），scale 是对当前画法默认半径的倍率，两者只能选一个。visible 控制原子及其相连键。两端均可见且至少一端为球棍时显示键。规则按顺序应用，后面的同类属性覆盖前面的设置。

`within`、`bonded_to` 和 `fragment` 的中心可用整数 site 指定零镜像，或用 `(site, (a, b, c))` 定位一个已显示的镜像。默认距离按实际场景坐标计算。只对 `within` 可配合整数中心使用 `mic=True`，在周期方向取最短距离，保留所有满足条件的显示副本。若每个位点只希望返回零镜像，再加 `image=(0, 0, 0)`。

`fragment` 按当前有限场景中的全部连接查找。`coordination` 按选择当时的显示设置统计键，计入可见的虚线和手动键，排除隐藏的键、连接隐藏原子的键和两端均为空间填充的键。相机遮挡不影响计数，边界处的结果取决于已补全的镜像。两项均先在全场景中计算，再与元素等条件取交集。通过 `scene.style` 或 `--set` 应用时固定本次命中的实例。

```python
from acoord import load

scene = load("examples/cumof.cif")
print(scene.select(element="N", within=(43, 2.1), mic=True, image=(0, 0, 0)))
print(scene.select(fragment=(51, (0, -1, 0)), element="Cu"))
print(scene.select(element="Cu", coordination=(2, 4)))
scene.style(bonded_to=43, color="#147d89")
```

### 自定义成键与手动增删

```python
from acoord import load

rules = {("Cu", "N"): {"max_distance": 2.4}, ("H", "H"): {"enabled": False}}
scene = load("examples/cumof.cif", bond_rules=rules)
scene.bond_rule("Cu", "N", min_distance=1.5, max_distance=2.3)
n = (51, (0, -1, 0))
scene.remove_bond(43, n)
scene.add_bond(43, n, dashed=True)
```

- 每对元素的规则不分顺序。自动键满足 `min_distance < d <= max_distance`，单位 Å，下限默认 0。`enabled=False` 禁用该对元素的自动键。规则独立于球半径与配色。
- `load(..., bond_rules=...)` 在周期补全前应用规则。轨迹也可传入相同参数，逐帧计算。`scene.bond_rule(...)` 只重算当前显示实例之间的键，对今后 `add_image` 的镜像也生效，已有原子和显示序号保持不变。
- 手动键使用和测量相同的端点写法。缺少镜像时先用 `add_image`。重复添加同一对端点可切换实线与虚线，移除后保持排除。手动增删优先于自动规则，连同元素对规则一起写入场景 JSON。

### 独立控制周期镜像

从 0.2.2 起，`scene.images[i]` 是显示原子 i 的晶格平移，原始位点对应 (0, 0, 0)。例如下面的 YVO₄ 示例只隐藏左侧的一个氧镜像，并在右侧手动增加一个镜像。

```python
from acoord import load, render

scene = load("examples/1527821.cif")
scene.add_image(site=15, image=(2, 0, 0))
scene.style(site=15, image=(-1, 0, 0), visible=False)
scene.style(site=15, image=(2, 0, 0), color="#ef553b", scale=1.2)
print(scene.select(site=15, image=(0, 0, 0)))
scene.save("images.json")
render(scene, "images.png")
```

命令行的 `--list-atoms` 最后三列显示平移量。可多次指定 `--add-image SITE A B C`，这些操作会先于所有 `--set` 执行。

```bash
acoord examples/1527821.cif --add-image 15 2 0 0 --list-atoms \
  --set '{"site":15,"image":[-1,0,0],"visible":false}' \
  --set '{"site":15,"image":[2,0,0],"color":"#ef553b","scale":1.2}' -o images.png
```

- 新位置为该位点的零镜像位置加上 `image @ scene.cell`。使用 `repeat` 后按扩展后的晶胞和位点编号解释。开放格点轴不允许非零平移。旧场景若未记录周期性，按三轴周期处理。
- `add_image` 只追加缺失的显示原子，已有镜像不重复创建。按实际距离连接已显示的邻居，不递归扩展，不修改晶胞、源文件或等值面。隐藏镜像时同时隐藏相连的键。
- `select` 对不存在的平移返回空数组，`style` 未选中原子时会报错。样式在调用时确定目标，建议先添加镜像再设置样式。重新显示已有镜像请用 `visible=True`。


```python
from acoord import load, render

scene = load("structure.cif")
scene.configure(view="top", rotate=(25, -20, 10), style="spacefill")
print(scene.select(site=0))
scene.style(site=0, style="ball-stick", color="#3485be", scale=1.2)
scene.style(index=0, radius=0.6)
# 含氧结构可进一步选择上半晶胞的氧
# scene.style(element="O", frac={"c": [0.5, 1]}, color="#ce8195")
scene.save("figure.json")
render("figure.json", "replay.png")
render(scene, "variant.png", rotate=(0, 45, 30), save_scene="variant.json")
```

## JSON 场景

JSON 内嵌保存时的配色、显示半径和材质，默认按原样加载，不依赖当前的内置预设。可显式指定 `load("figure.json", preset="jmol")` 或 `--preset jmol` 重新设置全局风格。局部规则优先，旧版场景保留原有显示值。

`scene.save(path)` 保存场景自身设置。`render(..., save_scene=path)` 和同时使用 `-o`、`--save-scene` 的命令还会保存最终相机和背景，包括取景中心、旋转、物理比例、像素偏移及坐标轴开关。加载后默认复用这些设置，单独改变背景保留取景。指定新的相机、视角、旋转、尺寸或像素比例时，改用新取景。调用 `scene.configure` 持久更改视角、旋转或尺寸会解除已保存的相机锁定。旧文件缺少相机时仍可自动取景。省略 `-o` 单独导出场景无需 OpenGL。

快照已包含显示几何。要改变扩胞、周期补全、通道或等值面阈值，请重新读取原始结构或格点。Python 和命令行会拒绝对快照使用这些输入参数。加载后仍可追加局部样式，或用 `scene.rules.clear()` 清除全部局部规则。渲染和命令行导出会预检传入的输入、输出路径，避免多个文件名、软链接或硬链接指向同一文件而覆盖输入。已有的独立输出文件仍按各导出接口的覆盖规则处理。

渲染场景兼容旧版 `crystalrender/1`。新场景使用 `acoord/1` 格式，使用 .json 扩展名，独立于桌面端 .acoord 文件。该格式内嵌晶格、坐标、元素、位点映射、半径、颜色、键、局部规则、视角与输出参数。局部选择转为显示编号。等值面的顶点和法线用小端浮点 64 位三元组，面索引用小端整数 32 位三元组，均以 Base64 保存。JSON 不依赖原结构路径、元素表或 VTK，分享文件也会分享其中的结构。密度场景包含已提取的网格，重新设定等值面阈值需要原始体数据。重新搜索边界需要重新加载原结构。不同显卡和驱动可能造成细微的像素差异。

## 结构与显示

- ASE 按 CIF 对称操作展开常规晶胞，保留原晶胞。部分占位只显示主元素。示例来自 COD 1527821，原始来源和文献见 CIF 文件头。
- cell 采用半开区间 [0,1)，closed 保留 [0,1] 对面、棱、角的周期像。默认 complete 在 closed 上按内置的距离规则和搜索方向补一层配位原子，再补外侧配体相连的氢。两种画法共用这批原子。不会无限延伸网络，复杂边界可能与 VESTA 的递归搜索不同。counts 依次为展开晶胞数、补配位前的显示数和最终显示数。
- top、side、end 分别正对 ab、ac、bc 面，第一条晶轴向右，第二条晶轴在画面上指向上半平面。默认使用 top 正交投影，1920 × 1920，三倍超采样，Lanczos 缩小，600 DPI。显存不足时先降低 --ss。
- VESTA 和 Jmol 风格下，空间填充采用预设显示半径，球棍采用其 0.4 倍，双色键半径 0.10 Å，分色位置从中点沿键方向偏移 0.5 倍球半径之差。晶胞线为黑色，半径 0.011 Å。
- VESTA 预设使用环境项 0.30、漫反射 0.70、球高光 0.80、指数 25.6，键高光 0.90、指数 108。以最长晶格矢量的长度 L 归一化相对晶胞中心的观察坐标，高光半程向量为 normalize(−0.148 x/L, −0.148 y/L, 1)，雾化权重为 clamp(0.30 × (0.428 − z/L), 0, 1)。这些参数由参考图估计。体数据场景沿用 0.012 × (0.50 − z)。
- 在 Python 中使用 `render(scene, size=(3543, 2952), pixels_per_angstrom=117.2)` 固定输出比例。切换球棍和空间填充时，晶胞位置与大小保持一致。省略该参数可自动适应画布，手动指定过大的比例可能导致裁切。
- VASP 等值面默认以 e/Bohr³ 输入密度阈值，使用 --unit angstrom 可改用 e/Å³。LOCPOT 使用 eV，ELFCAR 使用无量纲值，Cube 采用原始标量。


## 组合风格与本地覆盖

Python 的 `appearance` 接受一套 `Style`。用 `style` 选择球棍或空间填充，`preset` 和 `appearance` 二选一。成键规则、晶胞边界、等值面阈值、相机姿态和输出尺寸独立于外观。

```python
from acoord import Style, load, render

paper = Style("acoord", name="Paper")
paper.atoms.colors = "vesta"
paper.atoms.colors.elements["O"] = "#D63F40"
paper.atoms.radii.scale = 1.05
paper.atoms.spacefill = "ase"
paper.bonds.radius = 0.08
paper.lighting.use("acoord")
paper.lighting.ambient = 0.48
paper.lighting.direction = [-0.4, 0.5, 1]
paper.cell.node_size = 4
paper.axes.scale = 0.85
paper.camera.fit = 0.88
paper.override(element="Y", scale=1.15)

scene = load("examples/1527821.cif")
render(scene, "paper.png", appearance=paper, rotate=(20, -15, 0))
paper.save("paper.acoord-style.json")
paper.save("fixed.acoord-style.json", frozen=True)
scene.configure(appearance=Style.load("fixed.acoord-style.json"))
scene.save("paper-scene.json")
```

`Style.components()` 列出可选子方案。可用 `paper.diff()` 查看显式改动，`paper.resolve()` 查看完整参数。`paper.lighting.reset()` 只重置灯光，`paper.reset()` 重置所有改动。列表通过整体赋值、`override()` 或 `layer()` 更新。

- 配色支持 `jmol`、`vesta`、`scientific`、`nature`、`mineral`。球棍半径可选 `acoord` 或 `vesta`，空间填充半径可选 `ase` 或 `vesta`。各自的 `elements` 表以元素符号索引，半径单位为 Å。
- `lighting.ao` 和 `lighting.spacefill_ao` 分别控制两种模型的环境光遮蔽。VESTA 默认使用正面光，启用遮蔽或改变光向会使用方向光着色。`cell` 的 `screen` 模式用像素线宽，`world` 模式用 Å 表示圆柱半径。`axes.visible = False` 可关闭坐标轴。
- 原子覆盖按元素、位点、周期镜像、显示索引依次生效。同级后写的字段优先，已有的 `scene.style(...)` 最后应用。索引从 0 开始。可用 `scene.add_image(0, (2,0,0))` 添加周期像，再用 `paper.override(site=0, image=[2,0,0], visible=False)` 单独隐藏。用 `paper.override(bond=0, color="#406080", radius=0.12)` 设置指定键。依赖索引的规则只适合对应结构。
- `acoord.style/2` 的 Linked 保存基准预设和显式配置，Frozen 保存解析后的 118 元素表、模型标识和参数。加载 Frozen 后重置会回到冻结值。场景 `acoord/1` 内嵌冻结外观。旧 `acoord.style/1` 可用 `Style.load` 提取可复用外观，用 `load_figure` 还原原来的边界和视角。Desktop 和 VS Code 当前仍使用旧版风格文件。

### 独立设置雾化

ACoord 默认采用 `depth`（D5d）。以当前显示的最近原子中心为起点，以显示原子中心的最大间距为尺度。前 15% 保持原色，之后按深度线性混入白色。正视单层结构时所有原子都保持清晰。每个球使用一个权重，实线键在两端原子间连续过渡。晶胞、坐标轴和等值面本身不参与雾化。

```python
paper = Style("vesta")
paper.fog.use("depth")       # 保留 VESTA 的配色和灯光
paper.fog.strength = 0.50    # 非负，控制保护区之后的淡化速度
paper.fog.clear_zone = 0.15  # 取值 0 到 1
render(scene, "depth.png", appearance=paper)
paper.fog.mode = "none"      # 关闭雾化
paper.fog.reset()            # 恢复当前预设的雾化
```

VESTA 和 Jmol 默认使用 `classic`，按片元深度计算。普通场景的 `strength` 和 `start` 为 0.30 和 0.428，包含等值面时使用 `volume_strength` 和 `volume_start`，分别为 0.012 和 0.5。用 `Style("acoord", fog="classic")` 可单独切换到这套参数。旧冻结配置和旧场景沿用原有雾化。

### 独立设置多个等值面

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

## 开发与验证

在仓库根目录运行 `python packages/acoord-style/build.py` 生成共享的 `styles.json` 和 `style.schema.json`。Python 和命令行共享预设表。成键启发式规则在 `bonds.py`，使用元素对的距离上限或共价半径之和的 1.15 倍，混合体系会抑制金属之间的连线。显示键仅供绘图，特殊配位环境请核对距离。运行 `python -m unittest discover -s tests` 验证预设和场景兼容性。

## 在 Desktop、VS Code 和 Python 中复用 VESTA 风格

在桌面端的「显示样式 → VESTA 绘图」或 VS Code 工具栏的 VESTA 窗口中保存风格，使用同一份 `.acoord-style.json` 绘制其他晶体。下面的示例将 V 设为蓝色，Y 放大 1.75 倍。

```bash
acoord examples/1527821.cif --config examples/yvo4.acoord-style.json --size 1440 1440 --ss 3 -o yvo4.png
```

```python
from acoord import load_figure, render

scene = load_figure("examples/1527821.cif", "examples/yvo4.acoord-style.json")
render(scene, "yvo4.png", size=(1440, 1440), ss=3)
```

`acoord.style/1` 要求指定 preset（vesta）、boundary（cell、closed、complete）、style（ball-stick、spacefill）、view（top、side、end）、cell（布尔值）和 rotate（三个角度，单位为度，范围为 ±360）。可选的 elements 按元素覆盖 color（#RRGGBB）和 scale（大于 0 且不超过 100）。缺席元素的规则保留供其他晶体使用。完整场景仍使用 `acoord/1`，包含坐标和显示位置。

三端共用本包中的 vesta.json、geometry.json 及共享 GLSL 着色器。颜色表来自 pymatgen v2025.6.14，见 LICENSE-pymatgen.txt。共价半径固定为 ASE 3.29.0 的数据，避免不同环境改变边界成键。跨端对照步骤见仓库 docs/vesta.md。

### 体数据和切片

```bash
python -m pip install "acoord[grids,iso]"
acoord CHGCAR --channel spin --convert spin.xsf
acoord CHGCAR --subtract CHGCAR.ref --resample 80 80 80 --convert diff.cube
acoord LOCPOT --miller 1 1 0 --offset 1 --levels -1 0 1 -o plane.png
acoord CHGCAR --iso .001 --potential LOCPOT --limit 5 --sign positive -o surface.png
```

`read_grids(path)` 返回通道字典。Grid 的 values 按三个晶格方向索引，origin 和 steps 的行向量以 Å 计。sample 插值笛卡尔坐标，开放边界外返回 NaN。combine 要求单位和网格一致。resample 逐层插值。miller 在另外两个分数坐标的单位正方形上求 h·x+k·y+l·z=offset，周期轴自动回绕。势能着色从负蓝经白到正红，limit 为对称截断值。等值面的 `--potential` 和 `--colors` 二选一。切片和体渲染使用各自的视图参数，传入结构渲染专用的相机、旋转或超采样参数会报错。无原子的网格同样可绘制等值面、切片和体渲染。

- VASP 单结构 CHG、CHGCAR、PARCHG、AECCAR、DELTA_CHG 支持 1、2、4 块，首块 total，后续 spin 或 mx/my/mz。LOCPOT 读取电势，ELFCAR 支持一或两个通道。跳过 PAW augmentation。参照 ASE VaspChargeDensity.read。未解析多步轨迹。
- Cube 支持多轨道编号，DX 为规则 ASCII 数组，XSF 为 DATAGRID_3D。输出 .cube、.dx、.xsf 时保留原始采样点数和值，通过 ACoord 注释保留单位和三轴周期标志。本包仅 Cube 写出原子。自有 .h5 格式在三维数据集上保存 steps、origin、periodic、unit 属性。MRC/CCP4 使用 mrcfile 内存映射，按轴映射读取。
- 可选适配器限定于 [CASTEP 格式化网格](https://castep-docs.github.io/castep-docs/file-formats/fmt/) .den_fmt/.pot_fmt（1 起始索引）、[ABINIT](https://discourse.abinit.org/t/partial-charge-density/3320) .nc 实数密度（component,z,y,x,1，可省略尾维）、通过 ASE ULM 读取 .gpw 中的 density.density 伪密度，以及 --format vasp_h5 指定的 HDF5 布局（vaspwave.h5 的 charge/charge 和同目录 vaspout.h5 的 intermediate/ion_dynamics 或 results/positions 下的 lattice_vectors、scale，假定按体积放大）。CASTEP 和 NC 保留原值，通道从 0 编号。vaspout.h5 默认读取 results/potential/total（eV）。--dataset 选择 NC 或 VASP HDF5 数据集，通用 HDF5 选择组。原生适配器需要匹配文件布局。
- --format qe 或 pp、rho 或 siesta 可显式选择额外读取器。大网格仍需容纳通道数组和等值面，建议先降采样后转换。

```bash
acoord CHGCAR --levels 0.001 0.002 --repeat 2 1 1 -o signed.png
acoord LOCPOT --average c --window 5 --csv profile.csv
acoord charge.dx --volume --opacity 0.15 --limit 1 --size 800 800 -o ray.png
acoord CHGCAR --add CHGCAR.ref --convert sum.h5
```

--levels 在切片模式指定等高线，在三维模式指定多个等值面幅度。--repeat 按三个晶格方向扩展结构和等值面。--average 沿晶面法向输出相对距离（Å）、平面平均、滑动平均，窗口单位为采样点，周期边界循环，开放边界按有效样本计数。--volume 使用带 EGL 的 VTK 9.4+ 离屏 CPU 光线投射，显示单个网格的标量场，阈值范围默认为最大绝对值。QE 与 SIESTA 密度读取时转换为 e/Å³。VASP HDF5 按 py4vasp 0.11.3 的 _raw/definition.py 和 _calculation/density.py 处理通道及轴顺序。
