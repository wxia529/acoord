# ACoord 0.4.0

用 Python 或命令行把分子、晶体、轨迹与三维格点数据绘制成图。可直接传入 ASE Atoms，也可以读取结构文件。

[七个渲染示例](https://wxia529.github.io/acoord/gallery/) · [命令行与安装指南](https://wxia529.github.io/acoord/python.html) · [源码](https://github.com/wxia529/acoord/tree/main/packages/acoord-python)

## 从 PyPI 安装

需要 Python 3.10 或更高版本。建议在新虚拟环境中安装。只使用 Python 时无需 Node.js、Rust、VS Code 或桌面应用。

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install acoord
python -m acoord --list-presets
```

Windows PowerShell 用 `.\.venv\Scripts\Activate.ps1` 替换 `source` 那一行。预设列表应包含 `acoord`、`vesta` 和 `jmol`。

渲染结构和等值面需要 OpenGL 3.3。遇到驱动或后端问题，先运行 `python -m acoord doctor`。只解析结构或计算配位时无需 OpenGL。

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

仓库内以 `examples/` 开头的路径相对于 `packages/acoord-python`。通过 PyPI 安装后可单独下载 [YVO₄ 示例 CIF](https://raw.githubusercontent.com/wxia529/acoord/main/packages/acoord-python/examples/1527821.cif) 和 [共享风格](https://raw.githubusercontent.com/wxia529/acoord/main/packages/acoord-python/examples/yvo4.acoord-style.json)。

## 按任务查找

| 任务 | 详细指南 |
|---|---|
| 结构与周期边界 | [扩胞、选取镜像、手动成键](https://wxia529.github.io/acoord/python/structures.html) |
| 配色、半径与雾化 | [更换预设、覆盖局部样式、关闭雾化](https://wxia529.github.io/acoord/python/style.html) |
| 取景与图片导出 | [透视相机、坐标轴、TIFF、PDF、DPI](https://wxia529.github.io/acoord/python/camera.html) |
| 测量、标注与组图 | [测量跨胞距离、等比例比较](https://wxia529.github.io/acoord/python/figures.html) |
| 轨迹与动画 | [处理跨胞运动、导出 GIF 或 MP4](https://wxia529.github.io/acoord/python/trajectory.html) |
| 等值面、波函数相位与切片 | [相位着色、读取通道、计算差分、导出平面平均](https://wxia529.github.io/acoord/python/fields.html) |
| 像素坐标、拾取与合成 | [相机重放、元数据、遮挡判断](https://wxia529.github.io/acoord/python/pixels.html) |

## 切换显示方案

`preset` 指定外观，支持 `acoord`（默认）、`vesta` 和 `jmol`。`style` 指定模型，支持 `ball-stick`（默认）和 `spacefill`。两者可独立组合。

沿用上面创建的硅晶体，试着导出两张图。

```python
render(scene, "jmol.png", preset="jmol")
render(scene, "vesta.png", preset="vesta", style="spacefill")
```

## 波函数相位

安装 `python -m pip install "acoord[iso]==0.4.0"`。实部和虚部使用相同网格时，可直接绘制振幅等值面。

```bash
python -m acoord real.cube --phase --imag imag.cube --iso 0.02 -o phase.png
```

Python 中可直接使用 `render(Grid(psi, steps, origin), "phase.png", phase=True, iso=0.02)`，其中 `psi` 为三维复数数组。阈值按原始振幅指定。颜色使用 E3 循环色标，默认不透明度为 75%，可用 `--opacity` 或 `opacity=` 覆盖。

可用 `phase_cmap=fn` 自定义相位颜色，函数接收一维弧度数组，返回 N×3 RGB。已有曲面可直接换色，无需重新提取网格。

```python
from acoord import load, render

scene = load(grid, phase=True, iso=0.02)
surface = scene.surfaces[0]
surface.set_colors((0.25, 0.6, 0.9))
render(scene, "blue.png")
```

`surface.sample(other_grid)` 在每个顶点的绝对位置采样。已有三角网格可用 `scene.add_surface(vertices, faces, colors=rgb)` 加入场景。

## 复现仓库中的示例

ACoord 0.4.0 默认开启与 Gallery 一致的深度雾化。要匹配预览图，在包含这些示例的仓库根目录运行以下命令。

```bash
python -m pip install "./packages/acoord-python[iso,grids]"
```

开发和测试见[贡献指南](https://github.com/wxia529/acoord/blob/main/CONTRIBUTING.md)。
