# ACoord 0.2.2

ACoord Python 用于批量处理周期结构和三维标量场。可以从 ASE 创建场景，读取电荷密度和静电势，计算格点差值、晶面切片与平面平均，导出 CSV 或绘制结构和等值面。命令行和 Python API 共用场景构建器，VESTA 风格可与 Desktop 和 VS Code 共享。

## 从 PyPI 安装

需要 Python 3.10 或更高版本。建议在新虚拟环境中安装。只使用 Python 时无需 Node.js、Rust、VS Code 或桌面应用。

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install acoord==0.2.2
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

输入需要非空的三维周期晶胞。仓库内的示例命令从 `packages/acoord-python` 目录运行。通过 PyPI 安装后可单独下载 [YVO₄ 示例 CIF](https://raw.githubusercontent.com/wxia529/acoord/main/packages/acoord-python/examples/1527821.cif) 和 [共享风格](https://raw.githubusercontent.com/wxia529/acoord/main/packages/acoord-python/examples/yvo4.acoord-style.json)。

### 渲染环境与可选依赖

- 结构和等值面 PNG 需要 OpenGL 3.3。命令行默认使用 `--backend auto`，Python 默认使用 `render(scene, backend="auto")`。Windows 使用 WGL，macOS 使用系统原生后端，Linux 先尝试 EGL，创建上下文失败时尝试 X11。该选项不控制独立的 VTK 体渲染 `--volume`。
- `acoord doctor` 或 `python -m acoord doctor` 会报告平台、依赖版本、所选后端、驱动和纹理上限，编译结构、等值面和合成着色器，检查离屏像素回读。失败时退出码为 1。
- 可用 `--backend default` 强制使用系统默认后端，或用 `--backend egl` 强制使用 EGL。手动指定时不会自动回退。Linux 无显示器环境应安装 EGL 和 OpenGL 驱动，使用 Mesa 软件渲染时可设置 `LIBGL_ALWAYS_SOFTWARE=1`。X11 需要可用的 DISPLAY。
- 开发者可安装 `.[iso,grids]` 并设置环境变量 `ACOORD_RENDER_TESTS=1` 后运行 `python -m unittest discover -s tests`，将结构和两种等值面渲染结果与 `tests/reference` 中的 Linux Mesa 基准图对比。
- 仅检查解析和配位时可运行 `python -m acoord CONTCAR --save-scene scene.json`，这一步不会创建 OpenGL 上下文。
- 绘制等值面和体渲染需要 VTK。安装包含等值面支持的版本：

```bash
python -m pip install "acoord[iso]==0.2.2"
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
# 单次调用也可以直接输入路径或三维周期 ASE Atoms
render("structure.cif", "output/ball.png", size=(1600, 1600))
```

### 等值面

| 预设 | 正值 / 负值 | 材质 | 默认 opacity | 混合 |
|---|---|---|---|---|
| ACoord | `#9766E8` / `#22C99A` | M5e 均衡玻璃 | 0.40 | P2，每层直接使用输入值 |
| VESTA、Jmol | 黄 / 青 | VESTA | 0.49 | P1，按前面或背面模式进行指数换算 |

`acoord density.cube --iso 0.02 -o density.png` 使用默认方案。可通过 `--opacity` 或 Python 的 `opacity` 覆盖预设。手动指定的颜色和按势能映射的颜色在切换预设时保留。旧 JSON 中已保存的颜色和不透明度优先。默认背面模式从远到近逐层绘制，到没有可见片元时停止。前面模式仅保留最近的可见面。

### 晶胞和坐标轴

Python API 和命令行的所有预设均默认显示 C1 坐标轴，并共用相同的尺寸与避让规则。各预设保留自身的基础取景、晶胞和材质。旧场景未指定 `axes` 时也会显示坐标轴。

C1 坐标轴固定在左下角，边距为画布短边的 3%，字母使用粗斜体并按字形居中。以短边 724 px 为例，轴长 60 px，字号 23 px，安全间距 12 px。自动取景先将主体向右或向上轻移，空间不足时每次将主体缩小初始尺寸的 1/45，最多缩小 20 次。指定固定像素比例时不自动移动或缩放主体，因此坐标轴可能与结构重叠。晶胞和左下角的 a、b、c 坐标轴可以独立控制。关闭坐标轴后无需为其避让。`acoord` 预设继续使用 E4 晶胞和 C+ 构图，初始目标填充率为 90%。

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


render 返回 Pillow RGB 图像。省略输出路径时只返回内存图像。load 负责读取、边界和等值面，可复用场景。可用自己的结构文件替换 structure.cif，或运行 `python examples/render.py examples/1527821.cif` 试用附带的公开样例。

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

编号从 0 开始，site 和 index 均可传列表。同一规则中不同条件取交集，省略全部选择条件代表所有原子。style 可选 ball-stick 或 spacefill，color 支持十六进制或 0 到 1 的 RGB，radius 是显示半径（Å），scale 是对当前画法默认半径的倍率，两者只能选一个。visible 控制原子及其相连键。两端均可见且至少一端为球棍时显示键。规则按顺序应用，后面的同类属性覆盖前面的设置。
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

configure 和 style 修改场景，render 的显示参数仅覆盖当次调用。用 save_scene 保存本次实际出图设置，或用 scene.save 保存场景自身设置。CLI 允许省略 -o 单独导出 JSON。加载已保存的场景后，可添加局部规则或更改视角。Python 中可用 scene.rules.clear() 清除全部局部样式。

渲染场景兼容旧版 `crystalrender/1`。新场景使用 `acoord/1` 格式，使用 .json 扩展名，独立于桌面端 .acoord 文件。该格式内嵌晶格、坐标、元素、位点映射、半径、颜色、键、局部规则、视角与输出参数。局部选择转为显示编号。等值面的顶点和法线用小端浮点 64 位三元组，面索引用小端整数 32 位三元组，均以 Base64 保存。JSON 不依赖原结构路径、元素表或 VTK，分享文件也会分享其中的结构。密度场景包含已提取的网格，重新设定等值面阈值需要原始体数据。重新搜索边界需要重新加载原结构。不同显卡和驱动可能造成细微的像素差异。

## 结构与显示

- ASE 按 CIF 对称操作展开常规晶胞，保留原晶胞。部分占位只显示主元素。示例来自 COD 1527821，原始来源和文献见 CIF 文件头。
- cell 采用半开区间 [0,1)，closed 保留 [0,1] 对面、棱、角的周期像。默认 complete 在 closed 上按内置的距离规则和搜索方向补一层配位原子，再补外侧配体相连的氢。两种画法共用这批原子。不会无限延伸网络，复杂边界可能与 VESTA 的递归搜索不同。counts 依次为展开晶胞数、补配位前的显示数和最终显示数。
- top、side、end 分别正对 ab、ac、bc 面，第一条晶轴向右，第二条晶轴在画面上指向上半平面。正交投影，默认 1920 × 1920，三倍超采样，Lanczos 缩小，PNG 标注 600 dpi。显存不足时先降低 --ss。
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
python -m pip install "acoord[grids,iso]==0.2.2"
acoord CHGCAR --channel spin --convert spin.xsf
acoord CHGCAR --subtract CHGCAR.ref --resample 80 80 80 --convert diff.cube
acoord LOCPOT --miller 1 1 0 --offset 1 --levels -1 0 1 -o plane.png
acoord CHGCAR --iso .001 --potential LOCPOT --limit 5 --sign positive --colors '{"positive":"#ffff00"}' -o surface.png
```

`read_grids(path)` 返回通道字典。Grid 的 values 按三个晶格方向索引，origin 和 steps 的行向量以 Å 计。sample 插值笛卡尔坐标，开放边界外返回 NaN。combine 要求单位和网格一致。resample 逐层插值。miller 在另外两个分数坐标的单位正方形上求 h·x+k·y+l·z=offset，周期轴自动回绕。势能着色从负蓝经白到正红，limit 为对称截断值。无原子的网格同样可绘制等值面、切片和体渲染。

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
