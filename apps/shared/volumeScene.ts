import surfaceColor from '../../packages/acoord-python/src/acoord/isosurface.glsl?raw';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { VolumeResponse } from 'acoord-core/shared/protocol.js';
import { isosurface } from '../../packages/acoord-python/src/acoord/vesta.json';

type View = Extract<VolumeResponse, { command: 'gridView' }>;
// Intersect a view ray with the unit cube in fractional space. The mesh's
// affine transform carries the physical cell including tilt and handedness.
function volumeObject(field: NonNullable<View['volume']>, style: Style): THREE.Mesh {
  const map = new THREE.Data3DTexture(field.pixels, ...field.shape);
  map.format = THREE.RedFormat;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  [map.wrapS, map.wrapT, map.wrapR] = field.periodic.map((p) =>
    p ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
  );
  map.needsUpdate = true;
  const color = (hex: string): THREE.Color => new THREE.Color().setStyle(hex, THREE.LinearSRGBColorSpace);
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    uniforms: {
      field: { value: map },
      positive: { value: color(style.positive) },
      negative: { value: color(style.negative) },
      threshold: { value: field.threshold },
      opacity: { value: style.opacity },
      openAxis: { value: field.periodic.map((p) => (p ? 0 : 1)) },
    },
    vertexShader: `
      varying vec3 endPoint;
      varying vec3 towardCamera;
      void main(){
        endPoint=position;
        towardCamera=(inverse(modelViewMatrix)*vec4(0.,0.,1.,0.)).xyz;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      precision highp sampler3D;
      uniform sampler3D field;
      uniform vec3 positive, negative, openAxis;
      uniform float threshold, opacity;
      varying vec3 endPoint;
      varying vec3 towardCamera;
      void main(){
        vec3 dir=normalize(towardCamera);
        vec3 limits=mix(endPoint,1.-endPoint,step(vec3(0.),dir))/max(abs(dir),vec3(1e-7));
        limits=mix(vec3(2.),limits,step(vec3(1e-7),abs(dir)));
        float len=min(limits.x,min(limits.y,limits.z));
        vec3 size=vec3(textureSize(field,0));
        vec4 sum=vec4(0.);
        for(int i=0;i<192;i++){
          vec3 p=endPoint+dir*(len*(float(i)+.5)/192.);
          float v=(texture(field,(p*(size-openAxis)+.5)/size).r*255.-128.)/127.;
          float a=1.-exp(-max(abs(v)-threshold,0.)*opacity*len*.6);
          sum.rgb=mix(sum.rgb,v>0.?positive:negative,a);
          sum.a=mix(sum.a,1.,a);
        }
        if(sum.a<.001)discard;
        gl_FragColor=vec4(sum.rgb/sum.a,sum.a);
      }`,
  });
  material.addEventListener('dispose', () => map.dispose());
  const mesh = new THREE.Mesh(new THREE.BoxGeometry().translate(0.5, 0.5, 0.5), material);
  mesh.matrixAutoUpdate = false;
  const [x, y, z] = field.axes.map((axis) => new THREE.Vector3(...axis));
  mesh.matrix.makeBasis(x, y, z).setPosition(...field.origin);
  mesh.matrixWorldNeedsUpdate = true;
  return mesh;
}
interface Style {
  positive: string;
  negative: string;
  opacity: number;
  back: boolean;
  atoms: boolean;
  bonds: boolean;
  cell: boolean;
}

const vertexShader = `
  varying vec3 n;
  varying vec3 tint;
  uniform vec3 base;
  void main(){
    n=normalMatrix*normal;
    tint=base;
    #ifdef USE_COLOR
      tint=color;
    #endif
    gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  }`;
const fragmentShader = `${surfaceColor}
  varying vec3 n;
  varying vec3 tint;
  uniform float alpha;
  uniform bool back;
  uniform sampler2D previous;
  uniform bool firstLayer;
  void main(){
    float depth=texelFetch(previous,ivec2(gl_FragCoord.xy),0).r;
    if(gl_FragCoord.z >= (firstLayer ? depth : 1.-depth)-.0000002)discard;
    gl_FragDepth=back ? 1.-gl_FragCoord.z : gl_FragCoord.z;
    gl_FragColor=vec4(surfaceColor(n,tint,back),alpha);
  }`;

// Read opaque depth first, then select exactly one fragment per pixel per
// layer. Reversing the depth written by the shader peels farthest first.
function depthLayers(renderer: THREE.WebGLRenderer) {
  const size = new THREE.Vector2();
  const layers = [0, 1].map(
    () =>
      new THREE.WebGLRenderTarget(1, 1, {
        depthTexture: new THREE.DepthTexture(1, 1),
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      }),
  );
  const previous = { value: layers[0].depthTexture };
  const firstLayer = { value: true };
  const layer = { value: layers[0].texture };
  const quad = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: { layer },
      transparent: true,
      depthTest: false,
      depthWrite: false,
      vertexShader: 'void main(){gl_Position=vec4(position.xy,0.,1.);}',
      fragmentShader:
        'uniform sampler2D layer; void main(){gl_FragColor=texelFetch(layer,ivec2(gl_FragCoord.xy),0);}',
    }),
  );
  quad.frustumCulled = false;
  function draw(scene: THREE.Scene, camera: THREE.Camera, passes: number): void {
    camera.layers.set(0);
    renderer.render(scene, camera);
    if (!passes) return;
    renderer.getDrawingBufferSize(size);
    for (const target of layers) target.setSize(size.x, size.y);
    renderer.setRenderTarget(layers[0]);
    renderer.render(scene, camera);
    camera.layers.set(1);
    renderer.setClearColor(0, 0);
    for (let i = 0; i < passes; i++) {
      previous.value = layers[i % 2].depthTexture;
      firstLayer.value = i === 0;
      const next = layers[1 - (i % 2)];
      renderer.setRenderTarget(next);
      renderer.render(scene, camera);
      layer.value = next.texture;
      renderer.setRenderTarget(null);
      renderer.autoClear = false;
      camera.layers.set(0);
      renderer.render(quad, camera);
      camera.layers.set(1);
      renderer.autoClear = true;
    }
    camera.layers.set(0);
    renderer.setClearColor(0xffffff);
  }
  return {
    draw,
    previous,
    firstLayer,
    dispose: () => {
      quad.geometry.dispose();
      quad.material.dispose();
      for (const target of layers) target.dispose();
    },
  };
}

/** Isolated orthographic volume scene. Only host-computed mesh buffers enter the viewer. */
export function createVolumeScene(container: HTMLElement) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.setClearColor(0xffffff);
  container.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 10000);
  const controls = new OrbitControls(camera, renderer.domElement);
  const gesture = (event: PointerEvent): void => {
    controls.mouseButtons.LEFT = event.altKey ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
    // OrbitControls reverses the right mouse action with Shift.
    controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
  };
  renderer.domElement.addEventListener('pointerdown', gesture, true);
  const group = new THREE.Group();
  const light = new THREE.DirectionalLight(0xffffff, 2.3);
  light.position.set(1, 1, 10);
  camera.add(light);
  scene.add(group, camera, new THREE.AmbientLight(0xffffff, 1.1));
  let radius = 1;
  let center = new THREE.Vector3();
  const layers = depthLayers(renderer);
  let passes = 0;
  const paint = (): void => layers.draw(scene, camera, passes);
  function resize(): void {
    const w = container.clientWidth,
      h = container.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    const scale = radius / Math.min(w, h);
    camera.left = -w * scale;
    camera.right = w * scale;
    camera.top = h * scale;
    camera.bottom = -h * scale;
    camera.updateProjectionMatrix();
    paint();
  }
  function fit(): void {
    const bounds = new THREE.Box3().setFromObject(group);
    if (bounds.isEmpty()) return;
    center = bounds.getCenter(new THREE.Vector3());
    radius = Math.max(0.01, ...bounds.getSize(new THREE.Vector3()).toArray()) * 0.57;
    camera.zoom = 1;
    camera.near = radius * 0.001;
    camera.far = radius * 30;
    camera.position.set(center.x, center.y, center.z + radius * 10);
    camera.up.set(0, 1, 0);
    controls.target.copy(center);
    controls.update();
    resize();
  }
  controls.addEventListener('change', paint);
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  function clear(): void {
    for (const object of group.children) {
      if (object instanceof THREE.Mesh || object instanceof THREE.LineSegments) {
        object.geometry.dispose();
        object.material.dispose();
        if (object instanceof THREE.InstancedMesh) object.dispose();
      }
    }
    group.clear();
  }
  function show(view: View, style: Style, reset: boolean): void {
    clear();
    passes = view.meshes.length ? (style.back ? 12 : 1) : 0;
    if (view.volume) group.add(volumeObject(view.volume, style));
    if (style.cell) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(view.lines, 3));
      group.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0x131619 })));
    }
    if (style.atoms && view.atoms.length) {
      const atoms = new THREE.InstancedMesh(
        new THREE.SphereGeometry(1, 32, 24),
        new THREE.MeshPhongMaterial({ shininess: 32, specular: 0xbbbbbb }),
        view.atoms.length,
      );
      const matrix = new THREE.Matrix4(),
        color = new THREE.Color();
      view.atoms.forEach((atom, i) => {
        const r = atom.radius;
        atoms.setMatrixAt(i, matrix.makeScale(r, r, r).setPosition(...atom.position));
        atoms.setColorAt(i, color.fromArray(atom.color));
      });
      group.add(atoms);
      if (style.bonds && view.bonds?.length) {
        const sticks = new THREE.InstancedMesh(
          new THREE.CylinderGeometry(0.09, 0.09, 1, 16),
          new THREE.MeshPhongMaterial(),
          view.bonds.length * 2,
        );
        const y = new THREE.Vector3(0, 1, 0),
          p = new THREE.Vector3(),
          delta = new THREE.Vector3(),
          scale = new THREE.Vector3(1, 1, 1);
        const rotation = new THREE.Quaternion();
        view.bonds.forEach(([a, b], i) => {
          p.fromArray(view.atoms[a].position);
          delta.fromArray(view.atoms[b].position).sub(p);
          scale.y = delta.length() / 2;
          rotation.setFromUnitVectors(y, delta.normalize());
          p.addScaledVector(delta, scale.y / 2);
          for (let j = 0; j < 2; j++) {
            sticks.setMatrixAt(2 * i + j, matrix.compose(p, rotation, scale));
            sticks.setColorAt(2 * i + j, color.fromArray(view.atoms[j ? b : a].color));
            p.addScaledVector(delta, scale.y);
          }
        });
        group.add(sticks);
      }
    }
    for (const mesh of view.meshes) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
      geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
      if (mesh.colors) geometry.setAttribute('color', new THREE.BufferAttribute(mesh.colors, 3));
      const color = new THREE.Color().setStyle(
        mesh.negative ? style.negative : style.positive,
        THREE.LinearSRGBColorSpace,
      );
      const alpha =
        1 - (1 - style.opacity) ** (style.back ? isosurface.backExponent : isosurface.frontExponent);
      const material = new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader,
        vertexColors: !!mesh.colors,
        side: THREE.DoubleSide,
        blending: THREE.NoBlending,
        uniforms: {
          previous: layers.previous,
          firstLayer: layers.firstLayer,
          base: { value: color },
          alpha: { value: alpha },
          back: { value: style.back },
        },
      });
      const object = new THREE.Mesh(geometry, material);
      object.layers.set(1);
      group.add(object);
    }
    if (reset) fit();
    paint();
  }
  return {
    show,
    fit,
    axis(lines: number[], i: number): void {
      const direction = (k: number) =>
        new THREE.Vector3()
          .fromArray(lines, k * 6 + 3)
          .sub(new THREE.Vector3().fromArray(lines, k * 6))
          .normalize();
      const normal = direction(i);
      const up = direction(i === 2 ? 1 : 2).projectOnPlane(normal);
      if (!normal.lengthSq() || up.lengthSq() < 1e-10) return;
      camera.position.copy(controls.target).addScaledVector(normal, radius * 10);
      camera.up.copy(up.normalize());
      controls.update();
      paint();
    },
    png: () => {
      paint();
      return renderer.domElement.toDataURL();
    },
    dispose: () => {
      observer.disconnect();
      controls.removeEventListener('change', paint);
      renderer.domElement.removeEventListener('pointerdown', gesture, true);
      controls.dispose();
      clear();
      layers.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
