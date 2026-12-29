# 取景与图片导出

默认沿晶胞 ab 面法向正交观察。先确定方向、晶胞和坐标轴，再指定输出像素与打印尺寸。

[安装与第一张图](/python) · 示例中的 `examples/` 位于[仓库的 Python 目录](https://github.com/wxia529/acoord/tree/main/packages/acoord-python)。

## 透明背景与晶向取景

top、side、end 分别正对 ab、ac、bc 面，第一条晶轴向右，第二条晶轴在画面上指向上半平面。默认使用 top 正交投影，1920 × 1920，三倍超采样，Lanczos 缩小，600 DPI。显存不足时先降低 --ss。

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

## 正交与透视相机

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

[碳纳米管示例](https://github.com/wxia529/acoord/blob/main/packages/acoord-python/examples/nanotube.py) 生成斜视图、管口视图和可重放的场景 JSON。橙色标出两端仅有两根显示键的碳原子。相机 JSON 保存投影和视场角，缺少这些字段的旧文件沿用正交投影。

- 透视图的 `pixels_per_angstrom` 是相机中心平面的比例，`r.radii_px` 按各个球心所在深度换算。需要全图统一的比例尺时请使用正交投影。
- 拾取、深度图、`project` 和 `unproject` 使用同一投影。深度仍以 Å 表示，相对中心平面向远处为正。位于透视相机视点或其后方的点投影为 NaN。
- 使用 `render_many` 或轨迹导出时，`camera="locked"` 保持相机不动，`camera="shared"` 共享中心平面比例。跨格点原点合成透视图时，先用 `base.camera_for_origin(origin)` 固定同一视点。

## 晶胞和坐标轴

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

## PNG、TIFF、PDF 与打印尺寸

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


在 Python 中使用 `render(scene, size=(3543, 2952), pixels_per_angstrom=117.2)` 固定输出比例。切换球棍和空间填充时，晶胞位置与大小保持一致。省略该参数可自动适应画布，手动指定过大的比例可能导致裁切。

## 保存和重放相机

```bash
acoord water.xyz --view end --axes -o water.png
acoord examples/cumof.cif --save-camera camera.json -o cu.png
acoord examples/cumof.cif --load-camera camera.json -o replay.png
```

## JSON 场景

JSON 内嵌保存时的配色、显示半径和材质，默认按原样加载，不依赖当前的内置预设。可显式指定 `load("figure.json", preset="jmol")` 或 `--preset jmol` 重新设置全局风格。局部规则优先，旧版场景保留原有显示值。

`scene.save(path)` 保存场景自身设置。`render(..., save_scene=path)` 和同时使用 `-o`、`--save-scene` 的命令还会保存最终相机和背景，包括取景中心、旋转、物理比例、像素偏移及坐标轴开关。加载后默认复用这些设置，单独改变背景保留取景。指定新的相机、视角、旋转、尺寸或像素比例时，改用新取景。调用 `scene.configure` 持久更改视角、旋转或尺寸会解除已保存的相机锁定。旧文件缺少相机时仍可自动取景。省略 `-o` 单独导出场景无需 OpenGL。

快照已包含显示几何。要改变扩胞、周期补全、通道或等值面阈值，请重新读取原始结构或格点。Python 和命令行会拒绝对快照使用这些输入参数。加载后仍可追加局部样式，或用 `scene.rules.clear()` 清除全部局部规则。渲染和命令行导出会预检传入的输入、输出路径，避免多个文件名、软链接或硬链接指向同一文件而覆盖输入。已有的独立输出文件仍按各导出接口的覆盖规则处理。

渲染场景兼容旧版 `crystalrender/1`。新场景使用 `acoord/1` 格式，使用 .json 扩展名，独立于桌面端 .acoord 文件。该格式内嵌晶格、坐标、元素、位点映射、半径、颜色、键、局部规则、视角与输出参数。局部选择转为显示编号。等值面的顶点和法线用小端浮点 64 位三元组，面索引用小端整数 32 位三元组，均以 Base64 保存。JSON 不依赖原结构路径、元素表或 VTK，分享文件也会分享其中的结构。密度场景包含已提取的网格，重新设定等值面阈值需要原始体数据。重新搜索边界需要重新加载原结构。不同显卡和驱动可能造成细微的像素差异。
