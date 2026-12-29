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
      { text: 'Gallery', link: '/gallery/' },
      { text: 'Python', link: '/python' },
      { text: 'Desktop', link: '/desktop' },
      { text: 'VS Code', link: '/guide/' },
      {
        text: 'Guides',
        items: [
          { text: 'Overview', link: '/overview' },
          { text: 'Volume Explorer', link: '/volumes' },
          { text: 'VESTA', link: '/vesta' },
          { text: 'Tutorials', link: '/tutorials/' },
          { text: 'Features', link: '/features/' },
        ],
      },
    ],

    sidebar: {
      '/guide/': [
        {
          text: 'Guide',
          items: [
            { text: 'Introduction', link: '/guide/' },
            { text: 'Getting Started', link: '/guide/getting-started' },
            { text: 'Installation', link: '/guide/installation' },
            { text: 'File Formats', link: '/guide/file-formats' },
            { text: 'ABACUS BSSE & Relaxation', link: '/guide/abacus-workflows' },
          ],
        },
      ],
      '/tutorials/': [
        {
          text: 'Tutorials',
          items: [
            { text: 'Overview', link: '/tutorials/' },
            { text: 'Viewing Structures', link: '/tutorials/viewing-structures' },
            { text: 'Editing Atoms', link: '/tutorials/editing-atoms' },
            { text: 'Working with Trajectories', link: '/tutorials/working-with-trajectories' },
          ],
        },
      ],
      '/features/': [
        {
          text: 'Features',
          items: [
            { text: 'Overview', link: '/features/' },
            { text: '3D Visualization', link: '/features/3d-visualization' },
            { text: 'Atom Selection', link: '/features/atom-selection' },
            { text: 'Bond Measurement', link: '/features/bond-measurement' },
            { text: 'Unit Cell Editor', link: '/features/unit-cell' },
            { text: 'Color Schemes', link: '/features/color-schemes' },
          ],
        },
      ],
    },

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
