# Mouse controls and display

## Navigation

In the Desktop and VS Code structure editors, hold the modifier keys before pressing the mouse button.

| Action | Gesture |
|---|---|
| Select an atom | Left-click |
| Select a region | Choose Box and left-drag |
| Add to the selection | Shift or Ctrl/Cmd + left-click or left-drag |
| Subtract a region | Shift + Alt + left-drag |
| Pan the view | Alt + left-drag |
| Rotate the view | Shift + right-drag |
| Zoom | Scroll |
| Move atoms in the view plane | Shift + Alt + right-drag |

## Moving atoms

Start on an atom to move it. To move a group, [select the atoms](/features/atom-selection) first, then start the drag in empty space. Release to commit the move or press Escape to cancel.

## Atom Rendering

Choose element colors in [Color Schemes](/features/color-schemes) and adjust radius in **Size & Style**.

## Bond Rendering

### Automatic Detection

Bonds are automatically calculated based on interatomic distance and element types.

### Bond Operations

- **Create bond:** Select two atoms → Right-click → Create Bond
- **Delete bond:** Click on bond → Press Delete
- **Recalculate:** Click Calculate Bonds in toolbar
- **Clear all:** Right-click → Clear All Bonds
- **Adjust thickness:** Use bond thickness slider in **Size & Style** panel

See [Bond Measurement](/features/bond-measurement) for details.

## Lighting

ACoord supports multiple light types:

| Type | Description |
|------|-------------|
| Ambient | Uniform base illumination |
| Key | Main directional light |
| Fill | Secondary light to fill shadows |
| Rim | Edge highlighting from behind |

### Adjusting Lighting

1. Open the **Lighting** panel
2. Adjust individual light intensity and color
3. Click **Pick in Canvas** to set light direction by dragging in 3D view

## Background

Change background color in the **Colors** panel using the Background color picker.

## Export images

Choose **Export** to save a PNG. You can use a transparent background and select 2× or 4× viewport resolution or a long edge of 3840 or 7680 pixels, subject to GPU limits.
