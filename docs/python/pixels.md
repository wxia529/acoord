# 像素坐标、拾取与合成

在 `render` 中传入 `return_result=True` 获取相机和投影信息。需要逐像素判断遮挡时再启用原子编号图或深度图。

[安装与第一张图](/python) · 示例中的 `examples/` 位于[仓库的 Python 目录](https://github.com/wxia529/acoord/tree/main/packages/acoord-python)。

## 最终像素坐标与相机重放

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

## 按需读取原子数组

下列 `RenderResult` 属性在访问时生成只读 NumPy 数组，行序与 `r.atoms` 一致，包含隐藏和画外的显示实例。N 是显示实例数。反复使用时可将数组保存在局部变量中。

| 属性 | 形状与含义 |
|---|---|
| `r.positions`、`r.centers` | `(N, 3)` 场景坐标（Å）和 `(N, 2)` 最终画面球心坐标（px） |
| `r.depths`、`r.radii_px` | `(N,)` 球心深度（Å）和投影半径（px）。球心深度与逐像素表面深度 `r.depth_map` 含义不同 |
| `r.elements`、`r.site_ids`、`r.images` | `(N,)` 元素和位点编号，`(N, 3)` 整数晶格平移 |
| `r.source_ids` | `(N,)` 输入原子标识，旧场景缺少来源信息时为 `None` |
| `r.visible_mask` | `(N,)` 是否至少有一个像素中心命中该原子。未申请 ID 图时为 `None` |

## 单独导出渲染元数据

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

## 拾取原子与可见像素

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

## 独立曲面、线段与向量

`Scene.from_surface` 可直接绘制三角网格，无需原子、晶胞或 VTK。坐标单位为 Å，三角索引从零开始。可用 `normals=` 提供法线，省略时按三角形绕序生成。独立曲面默认不透明，使用笛卡尔坐标并隐藏坐标轴。

```python
import numpy as np
from acoord import Scene, render

p = np.array([[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]])
s = Scene.from_surface(p, [[0, 1, 2], [0, 2, 3]], colors=(0.3, 0.7, 1), opacity=0.25)
s.add_segments(p, np.roll(p, -1, axis=0), radius=0.025, colors=(0.2, 0.3, 0.5))
s.add_vectors(p, [[0, 0, 1], [0, 0, 0.5], [0, 0, -1], [0, 0, -0.5]],
              scale=0.8, colors=[(1, 0.3, 0.1)] * 2 + [(0.1, 0.4, 1)] * 2)
render(s, "vectors.png", rotate=(55, 0, 20), projection="perspective")
```

两个方法也适用于 `load` 得到的场景。传入单个三元组或成对的 N×3 数组，使用场景局部坐标。颜色可为统一 RGB 或逐行 RGB，分量范围为 0 到 1。箭头终点为 `origins + scale * vectors`，默认倍率 1，杆半径默认 0.04 Å，短箭头会自动缩细。零长度行会跳过，其余行保留对应颜色。

每次调用返回一张可用 `set_colors` 换色的批量曲面，全零时返回 `None`。这些几何不影响配位和成键。与分子叠加可用 `render_layers([molecule, s])`，不同原点按绝对位置对齐时指定 `space="absolute"`。需要深度或拾取图时，把几何添加到同一场景再调用 `render`。不透明面、线段和箭头写入深度，命中它们时原子编号为 −1，半透明面不阻挡拾取。

## 表面深度与合成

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
