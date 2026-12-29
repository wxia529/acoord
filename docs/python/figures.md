# 测量、标注与组图

比较周期结构时，先选定要测量的原子镜像。比较多幅图时，固定每 Å 的像素数。

[安装与第一张图](/python) · 示例中的 `examples/` 位于[仓库的 Python 目录](https://github.com/wxia529/acoord/tree/main/packages/acoord-python)。

## 三维测量与轻量标注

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

## 等比例比较与批量渲染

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
