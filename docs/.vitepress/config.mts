import { defineConfig } from 'vitepress';

// https://vitepress.dev/reference/site-config
export default defineConfig({
  title: 'ACoord',
  description: 'Atomistic modeling, simulation data analysis and visualization',
  base: '/acoord/',

  head: [
    ['link', { rel: 'icon', href: '/acoord/favicon.ico' }],
  ],

  themeConfig: {
    logo: { light: '/logo-light.svg', dark: '/logo-dark.svg' },

    nav: [
      { text: 'Start here', link: '/overview' },
      { text: 'Gallery', link: '/gallery/' },
      { text: 'Desktop', link: '/desktop' },
      { text: 'VS Code', link: '/guide/' },
      { text: 'Python', link: '/python' },
    ],

    sidebar: [
      {
        text: 'Start here',
        items: [
          { text: 'Choose a workflow', link: '/overview' },
          { text: 'Gallery and examples', link: '/gallery/' },
          { text: 'Desktop setup and modeling', link: '/desktop' },
          { text: 'VS Code setup', link: '/guide/' },
          { text: 'Python setup', link: '/python' },
        ],
      },
      {
        text: 'Structure editor',
        collapsed: true,
        items: [
          { text: 'Open your first structure', link: '/guide/getting-started' },
          { text: 'View and style a model', link: '/tutorials/viewing-structures' },
          { text: 'Edit atoms', link: '/tutorials/editing-atoms' },
          { text: 'Inspect a trajectory', link: '/tutorials/working-with-trajectories' },
          { text: 'Prepare ABACUS inputs', link: '/guide/abacus-workflows' },
          { text: 'VS Code installation help', link: '/guide/installation' },
        ],
      },
      {
        text: 'Fields and figures',
        items: [
          { text: 'Volume Explorer · 格点分析', link: '/volumes' },
          { text: 'Share VESTA settings', link: '/vesta' },
        ],
      },
      {
        text: 'Python 指南',
        collapsed: true,
        items: [
          { text: '结构与周期边界', link: '/python/structures' },
          { text: '配色、半径与雾化', link: '/python/style' },
          { text: '取景与图片导出', link: '/python/camera' },
          { text: '测量、标注与组图', link: '/python/figures' },
          { text: '轨迹与动画', link: '/python/trajectory' },
          { text: '等值面、切片与格点运算', link: '/python/fields' },
          { text: '像素坐标、拾取与合成', link: '/python/pixels' },
        ],
      },
      {
        text: 'Editor reference',
        collapsed: true,
        items: [
          { text: 'File formats and saving', link: '/guide/file-formats' },
          { text: 'Mouse controls and lighting', link: '/features/3d-visualization' },
          { text: 'Atom selection', link: '/features/atom-selection' },
          { text: 'Bonds and measurements', link: '/features/bond-measurement' },
          { text: 'Unit cell', link: '/features/unit-cell' },
          { text: 'Color schemes', link: '/features/color-schemes' },
        ],
      },
    ],

    socialLinks: [
      { icon: 'github', link: 'https://github.com/wxia529/acoord' },
    ],

    footer: {
      message: 'Released under the MIT License.',
      copyright: 'Copyright © 2026 ACoord',
    },

    search: {
      provider: 'local',
    },
  },
});
