<script setup lang="ts">
import { withBase } from 'vitepress'
import Crystal from './Crystal.vue'

const page = (path:string) => withBase(path + '.html')
const repo = 'https://github.com/wxia529/acoord'
const products = [
  { name:'Desktop', version:'0.2.0', path:'M2 4h20v14H2z M8 22h8 M12 18v4', text:'Preview surface terminations, place adsorbates and compare models side by side.', guide:'/desktop', action:'Releases', url:repo+'/releases' },
  { name:'VS Code', version:'0.6.1', path:'M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18', text:'Edit inputs, measure bonds and step through a relaxation in your project folder.', guide:'/guide/getting-started', action:'Marketplace', url:'https://marketplace.visualstudio.com/items?itemName=wxia529.acoord' },
  { name:'Python', version:'0.2.2', path:'M3 5l7 7-7 7 M12 19h9', text:'Calculate planar averages and automate consistent figures from ASE structures and scalar fields.', guide:'/python', action:'PyPI', url:'https://pypi.org/project/acoord/' }
]
</script>

<template>
  <div class="site">
    <header>
      <div class="wrap bar">
        <a class="brand" :href="withBase('/')"><img :src="withBase('/logo-light.svg')" alt="">ACoord</a>
        <nav>
          <a href="#products">Products</a>
          <a href="#workflows">Workflows</a>
          <a :href="page('/overview')">Docs</a>
          <a :href="repo">GitHub ↗</a>
        </nav>
      </div>
    </header>
    <main>
      <section class="hero">
        <div class="wrap split">
          <div>
            <div class="eyebrow">Open-source materials science</div>
            <h1>From atoms<br>to <em>insight.</em></h1>
            <p>Build crystal structures, explore simulation data and create scientific figures across Desktop, VS Code and Python.</p>
            <div class="actions">
              <a href="#products">Get ACoord ↓</a>
              <a :href="page('/overview')">Read the docs →</a>
            </div>
          </div>
          <figure>
            <Crystal/>
            <figcaption>Zinc blende · Drag to rotate</figcaption>
          </figure>
        </div>
      </section>
      <section class="wrap block" id="products">
        <div class="eyebrow">Products</div>
        <h2>Choose your workspace</h2>
        <div class="cards">
          <article v-for="p in products" :key="p.name">
            <div class="row">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#2866dd" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path :d="p.path"/></svg>
              <h3>{{p.name}}</h3><small>v{{p.version}}</small>
            </div>
            <p>{{p.text}}</p>
            <div class="row"><a :href="p.url">{{p.action}} ↗</a><a :href="page(p.guide)">Guide →</a></div>
          </article>
        </div>
      </section>
      <section id="workflows" class="wrap block">
        <div class="eyebrow">Workflows</div>
        <h2>Study a crystal surface</h2>
        <a v-for="([title,text,url],i) in [
          ['Prepare a slab','Set Miller indices, termination and vacuum.','/desktop'],
          ['Inspect a relaxation','Review the trajectory from your simulation code.','/tutorials/working-with-trajectories'],
          ['Analyze a field','Compare charge densities and export potential profiles.','/volumes'],
          ['Reproduce a figure','Share VESTA settings across clients.','/vesta']
        ]" :key="url" class="step" :href="page(url)">
          <small>0{{i+1}}</small><strong>{{title}}</strong><span>{{text}}</span>↗
        </a>
      </section>
    </main>
    <footer class="wrap bar"><span>ACoord · MIT License</span><a :href="repo+'/issues'">Report an issue ↗</a></footer>
  </div>
</template>

<style scoped>
.site{background:white;color:#102342;font:16px/1.55 Inter,system-ui,sans-serif;--blue:#215fdb}
.wrap{width:min(1160px,90%);margin:auto}
.bar,.brand,nav,.actions,.row{display:flex;align-items:center}
.bar{justify-content:space-between;height:78px}
.brand{font-weight:730;font-size:25px;letter-spacing:-1px;gap:8px}
.brand img{width:36px}
nav{gap:34px;font-size:15px;font-weight:550}
a:hover{color:var(--blue)}
.hero{background:linear-gradient(95deg,#f7faff 30%,transparent),radial-gradient(#d4dfef 1px,transparent 1px) 0 0/20px 20px,#f2f7ff;border-block:1px solid #e1e9f5}
.split{display:grid;grid-template-columns:48% 52%;align-items:center;padding-block:24px 34px}
.eyebrow,small,figcaption{font:600 12px/1.5 ui-monospace,monospace;color:var(--blue)}
.eyebrow{text-transform:uppercase;letter-spacing:1.6px}
h1,h2,h3{font-weight:670;line-height:1.05;letter-spacing:-.055em}
h1{font-size:clamp(58px,7.2vw,100px);margin:22px 0}
em{color:var(--blue);font-style:normal}
p,span,figcaption{color:#516480}
.hero p{font-size:clamp(17px,1.45vw,21px);max-width:490px}
.actions{margin-top:32px;gap:14px;font-size:15px;font-weight:600}
.actions a{padding:13px 20px;border:1px solid #cbd8ee;border-radius:9px;background:white}
.actions a:first-child{background:var(--blue);color:white;border-color:transparent}
.actions a:hover{box-shadow:0 4px 14px #17478526}
figure{margin:0}
figcaption{text-align:center;margin-top:12px;font-weight:400}
.block{padding:72px 0}
h2{font-size:clamp(32px,3.5vw,46px);margin:12px 0 34px}
.cards{display:grid;grid-template-columns:repeat(3,1fr);gap:20px}
article{border:1px solid #dae4f2;border-radius:16px;padding:28px;display:flex;flex-direction:column}
article p{margin:22px 0 32px;flex:1}
.row{gap:14px;font-size:14px;font-weight:600;color:var(--blue)}
.row :last-child{margin-left:auto;color:#556986}
.row a:hover{text-decoration:underline}
h3{font-size:24px;color:#102342}
.step{display:grid;align-items:center;grid-template-columns:6% 32% 1fr auto;border-top:1px solid #dee6f3;padding:26px 0;font-size:20px}
.step span{font-size:16px}
footer{border-top:1px solid #dee6f3;font-size:14px}
@media(max-width:900px){
.cards{grid-template-columns:1fr}
.split{grid-template-columns:1fr;padding-top:60px}
figure{width:min(100%,480px);margin:auto}
.step{grid-template-columns:40px 1fr auto}
.step span{grid-area:2/2}
nav{gap:14px;font-size:13px}
}
@media(max-width:560px){
nav a:nth-child(2){display:none}
.brand{font-size:20px;gap:3px}
.brand img{width:28px}
.actions a{padding:12px;font-size:14px}
.block{padding:44px 0}
.bar{height:64px}
}
</style>
