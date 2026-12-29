<script setup lang="ts">
import { withBase } from 'vitepress'
import { ref } from 'vue'
import benzene from '../gallery/benzene.webp'
import cumof from '../gallery/cumof.webp'
import gold from '../gallery/gold.webp'
import graphene from '../gallery/graphene.webp'
import mos2 from '../gallery/mos2.webp'
import nanotube from '../gallery/nanotube.webp'
import rutile from '../gallery/rutile.webp'
import Crystal from './Crystal.vue'

const figures = [
  { src: nanotube, id: 'carbon-nanotube', title: 'Carbon nanotube', caption: 'Perspective · 38° FOV' },
  { src: benzene, id: 'benzene', title: 'Benzene', caption: 'Model π isosurfaces' },
  { src: rutile, id: 'rutile', title: 'Rutile TiO₂', caption: 'Crystal structure' },
  { src: gold, id: 'gold-cluster', title: 'Au₅₅', caption: 'Space filling' },
  { src: cumof, id: 'copper-framework', title: 'Cu-MOF', caption: 'Periodic bonds' },
  { src: mos2, id: 'molybdenum-disulfide', title: 'MoS₂', caption: 'Bilayer side view' },
  { src: graphene, id: 'graphene', title: 'Graphene', caption: '4 × 4 supercell from above' }
]
const selected = ref<typeof figures[number] | null>(figures[0])
</script>

<template>
  <figure>
    <div class="stage">
      <a v-if="selected" :href="withBase('/gallery/#' + selected.id)">
        <img :src="selected.src"
          :alt="`See the Python example for ${selected.title} · ${selected.caption}`">
      </a>
      <Crystal v-else class="crystal" />
    </div>
    <figcaption aria-live="polite">
      <template v-if="selected"><strong>{{ selected.title }}</strong> · {{ selected.caption }}</template>
      <template v-else><strong>Zinc blende</strong> · Drag to rotate</template>
    </figcaption>
    <div class="previews" role="group" aria-label="Choose a figure or interactive model">
      <button v-for="item in figures" :key="item.id" :aria-pressed="selected?.id === item.id"
        :aria-label="item.title" :title="item.title" @click="selected = item">
        <img :src="item.src" alt="">
      </button>
      <button :aria-pressed="!selected" aria-label="Interactive 3D zinc blende"
        title="Interactive 3D zinc blende" @click="selected = null">3D</button>
    </div>
  </figure>
</template>

<style scoped>
figure { width: min(100%, 540px); min-width: 0; margin: 0 auto; text-align: center; }
.stage { display: grid; place-items: center; width: 100%; aspect-ratio: 5 / 4; min-height: 270px; }
.stage a { width: 100%; }
.stage img { width: 100%; height: auto; }
.crystal { width: max(76%, 248px); }
figcaption { color: #516480; font-size: 14px; margin: 8px 0 16px; }
strong { color: #102342; }
.previews {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: clamp(3px, 1vw, 10px);
  margin: auto;
  max-width: 496px;
}
button {
  background: white;
  border: 1px solid #d5dfef;
  border-radius: 10px;
  padding: 4px;
  color: var(--blue);
  font-size: 14px;
  font-weight: 650;
  min-height: 40px;
}
button img { width: 100%; aspect-ratio: 5 / 4; object-fit: contain; }
@media (max-width: 440px) {
  .previews { grid-auto-flow: row; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; }
  button img { max-height: 42px; }
}
button:hover { border-color: #7fa8f4; }
button[aria-pressed="true"] { border-color: var(--blue); box-shadow: inset 0 0 0 1px var(--blue); }
:is(button, a):focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
</style>
