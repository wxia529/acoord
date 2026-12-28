<script setup lang="ts">
import { computed, ref } from 'vue'

// Conventional zinc blende cell, including the shared face and corner sites.
// Integer coordinates are in quarters of a lattice vector.
const sites: number[][] = []
for (const x of [-2, 0, 2])
  for (const y of [-2, 0, 2])
    for (const z of [-2, 0, 2])
      if (Math.abs(x + y + z) % 4 === 2) sites.push([x, y, z])
sites.push([-1,-1,-1], [-1,1,1], [1,-1,1], [1,1,-1])
const yaw = ref(-0.59)
const pitch = ref(0.35)
const fill = ref(false)
const points = computed(() => sites.map(([x,y,z], id) => {
  const u = x * Math.cos(yaw.value) + z * Math.sin(yaw.value)
  const v = z * Math.cos(yaw.value) - x * Math.sin(yaw.value)
  const depth = y * Math.sin(pitch.value) + v * Math.cos(pitch.value)
  return { id, depth, x: 300 + 66*u, y: 280 + 66*(y*Math.cos(pitch.value) - v*Math.sin(pitch.value)) }
}))
const bonds = sites.flatMap((a,i) => sites.flatMap((b,j) => {
  const distance = a.reduce((sum, n, k) => sum + (n-b[k])**2, 0)
  const edge = a.every(n => n !== 0) && b.every(n => n !== 0) && distance === 16
  return i < j && (edge || distance === 3) ? [{i,j,edge}] : []
}))
function radius(id:number) { return (id<14?30:36)*(fill.value?1.68:1) }
// Split rods into short segments so far bonds pass behind nearer spheres.
const objects = computed(() => {
  const atoms = points.value.map(p => ({ ...p, depth: p.depth + radius(p.id)/66, end: p, width: 0 }))
  const rods = bonds.flatMap(({i,j,edge}) => {
    const a = points.value[i], b = points.value[j]
    const at = (t:number) => ({
      x: a.x + (b.x-a.x)*t, y: a.y + (b.y-a.y)*t, depth: a.depth + (b.depth-a.depth)*t
    })
    return Array.from({length:16}, (_,k) => ({
      ...at(k/16), end: at((k+1)/16), width: edge ? 1.7 : 12, id: -1
    }))
  })
  return [...atoms,...rods].sort((a,b) => a.depth-b.depth)
})
let last = [0,0]
function start(e:PointerEvent) {
  (e.currentTarget as SVGElement).setPointerCapture(e.pointerId)
  last = [e.clientX,e.clientY]
}
function move(e:PointerEvent) {
  if (!(e.currentTarget as SVGElement).hasPointerCapture(e.pointerId)) return
  yaw.value += (e.clientX-last[0])/130
  pitch.value -= (e.clientY-last[1])/130
  last = [e.clientX,e.clientY]
}
function reset() {
  yaw.value = -0.59
  pitch.value = 0.35
  fill.value = false
}
</script>

<template>
  <div class="model">
    <svg viewBox="0 0 600 560" tabindex="0" aria-label="Zinc blende unit cell. Drag or use arrow keys to rotate."
      @pointerdown="start" @pointermove="move" @keydown.left.prevent="yaw-=0.12" @keydown.right.prevent="yaw+=0.12"
      @keydown.up.prevent="pitch+=0.12" @keydown.down.prevent="pitch-=0.12">
      <defs>
        <radialGradient v-for="(colors, id) in [['#fff','#a9ceff','#4386ff','#154dd2','#082476'],['#fff','#fff','#e0ebfc','#a3b7d5','#536589']]" :id="'sphere'+id" cx=".34" cy=".26" r=".77">
          <stop v-for="(color,k) in colors" :offset="[0,.13,.38,.78,1][k]" :stop-color="color"/>
        </radialGradient>
      </defs>
      <template v-for="p in objects">
        <line v-if="p.width" :x1="p.x" :y1="p.y" :x2="p.end.x" :y2="p.end.y" :stroke-width="p.width" :stroke="p.width<2?'#91a8cc':'#90a6c7'" stroke-linecap="round"/>
        <circle v-else :cx="p.x" :cy="p.y" :r="radius(p.id)" :fill="p.id<14?'url(#sphere0)':'url(#sphere1)'"/>
      </template>
    </svg>
    <div class="controls">
      <span><i/> Zn <i/> S</span>
      <button @click="fill=!fill" :aria-pressed="fill">{{fill?'Ball & stick':'Spacefill'}}</button>
      <button @click="reset" aria-label="Reset crystal view" title="Reset view">↺</button>
    </div>
  </div>
</template>

<style scoped>
.model{position:relative;background:radial-gradient(ellipse,#dceaff88,transparent 68%)}
.model svg{width:100%;cursor:grab;touch-action:none;display:block}
.model svg:active{cursor:grabbing}
.controls,.controls span{display:flex;align-items:center;justify-content:center;gap:12px}
.controls{font-size:14px;color:#435472}
.controls span{gap:6px;margin-right:8px}
i{width:12px;height:12px;border-radius:50%;background:#3474ef}
i+i{background:#dfe8f8;border:1px solid #97aece;margin-left:10px}
button{background:white;border:1px solid #d3deef;border-radius:30px;padding:4px 13px}
button:last-child{font-size:20px;padding:4px 9px}
button:hover{border-color:#437ff2;color:#215ad1}
</style>
