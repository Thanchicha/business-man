import * as THREE from 'three';

/**
 * Pre-built character meshes. Meshing the characters' signed-distance shapes is by far the slowest
 * part of starting the game (seconds per character on a laptop, much longer on a phone), and the
 * result never changes between visits, so tools/bake-meshes.mjs records every mesh once into
 * public/meshes.bin and the game loads that file instead of meshing.
 *
 * Each mesh is looked up by a fingerprint of its shape (the distance at a few hundred points in its
 * box, plus the box and grid size). Edit a shape and its fingerprint changes, so the game quietly
 * meshes it itself again until the file is re-baked: a stale file is slower, never wrong.
 */

type Sdf = (x: number, y: number, z: number) => number;
interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
}
interface Baked {
  pos: Float32Array;
  nrm: Float32Array;
  idx: Uint16Array | Uint32Array;
}

const URL = `${import.meta.env.BASE_URL}meshes.bin`;
const MAGIC = 0x4853454d; // "MESH"
const baked = new Map<string, Baked>();
/** Set while baking: every mesh built is kept here for the dump. */
let recording: Map<string, THREE.BufferGeometry> | null = null;

/** Starts recording meshes for the bake tool (and skips loading the old file). */
export function startRecording(): void {
  recording = new Map();
}

const PROBES = 512;
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
/** FNV-1a over the float bits of the box, the grid size and the shape's distance at fixed points. */
export function shapeKey(f: Sdf, b: Bounds, cell: number): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const mix = (v: number) => {
    f32[0] = v;
    const x = u32[0];
    h1 = Math.imul(h1 ^ x, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((x >>> 16) | (x << 16)), 0x85ebca6b) >>> 0;
  };
  [...b.min, ...b.max, cell].forEach(mix);
  // a fixed low-discrepancy spread of points through the box, the same on every run
  for (let i = 0; i < PROBES; i++) {
    const u = (i + 0.5) / PROBES;
    const v = (i * 0.7548776662466927) % 1;
    const w = (i * 0.5698402909980532) % 1;
    mix(f(b.min[0] + (b.max[0] - b.min[0]) * u, b.min[1] + (b.max[1] - b.min[1]) * v, b.min[2] + (b.max[2] - b.min[2]) * w));
  }
  return h1.toString(36) + h2.toString(36);
}

/** A fresh geometry for a baked mesh (copies, since callers transform and skin their geometry), or null. */
export function bakedGeometry(key: string): THREE.BufferGeometry | null {
  const m = baked.get(key);
  if (!m) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(m.pos.slice(), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(m.nrm.slice(), 3));
  geo.setIndex(new THREE.BufferAttribute(m.idx.slice(), 1));
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
  return geo;
}

/** Keeps a copy of a freshly meshed geometry for the bake dump, when baking (callers go on to transform theirs). */
export function recordGeometry(key: string, geo: THREE.BufferGeometry): void {
  if (recording && !recording.has(key)) recording.set(key, geo.clone());
}

/**
 * File layout (little-endian, every part 4-byte aligned): magic, version, mesh count; then per mesh
 * the key (length + UTF-8), vertex and index counts, the box (min and size, 3 floats each), and the
 * byte lengths of three meshoptimizer-encoded streams that follow: positions as uint16 x4 across the
 * box (POS_STEPS), normals as int8 x4, and uint32 triangle indices.
 */
const VERSION = 2;
/** Position steps across each mesh's box: 12 bits is about 0.1 mm, far finer than the meshing grid. */
const POS_STEPS = 4095;

export async function loadBakedMeshes(onProgress?: (fraction: number | null, mb: number) => void): Promise<void> {
  if (recording) return;
  try {
    const res = await fetch(URL);
    if (!res.ok || !res.body) return;
    // read it in pieces so the loading screen can show the download
    const total = Number(res.headers.get('content-length')) || 0;
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.byteLength;
      // compressed responses carry no usable length, so then only the amount so far is known
      onProgress?.(total ? Math.min(1, got / total) : null, got / 1e6);
    }
    const bytes = new Uint8Array(got);
    let at = 0;
    for (const c of chunks) {
      bytes.set(c, at);
      at += c.byteLength;
    }
    const { MeshoptDecoder } = await import('three/examples/jsm/libs/meshopt_decoder.module.js');
    await MeshoptDecoder.ready;
    const buf = bytes.buffer;
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== MAGIC || dv.getUint32(4, true) !== VERSION) return;
    const count = dv.getUint32(8, true);
    let o = 12;
    const text = new TextDecoder();
    const align = () => (o = (o + 3) & ~3);
    for (let n = 0; n < count; n++) {
      const kl = dv.getUint32(o, true);
      const key = text.decode(new Uint8Array(buf, o + 4, kl));
      o += 4 + kl;
      align();
      const vc = dv.getUint32(o, true);
      const ic = dv.getUint32(o + 4, true);
      const min = [dv.getFloat32(o + 8, true), dv.getFloat32(o + 12, true), dv.getFloat32(o + 16, true)];
      const size = [dv.getFloat32(o + 20, true), dv.getFloat32(o + 24, true), dv.getFloat32(o + 28, true)];
      const lens = [dv.getUint32(o + 32, true), dv.getUint32(o + 36, true), dv.getUint32(o + 40, true)];
      o += 44;
      const stream = (len: number) => {
        const s = new Uint8Array(buf, o, len);
        o += len;
        align();
        return s;
      };
      const qp = new Uint16Array(vc * 4);
      MeshoptDecoder.decodeVertexBuffer(new Uint8Array(qp.buffer), vc, 8, stream(lens[0]));
      const qn = new Int8Array(vc * 4);
      MeshoptDecoder.decodeVertexBuffer(new Uint8Array(qn.buffer), vc, 4, stream(lens[1]));
      const idx32 = new Uint32Array(ic);
      MeshoptDecoder.decodeIndexBuffer(new Uint8Array(idx32.buffer), ic, 4, stream(lens[2]));
      const pos = new Float32Array(vc * 3);
      const nrm = new Float32Array(vc * 3);
      for (let v = 0; v < vc; v++) {
        for (let a = 0; a < 3; a++) {
          pos[v * 3 + a] = min[a] + (qp[v * 4 + a] / POS_STEPS) * size[a];
          nrm[v * 3 + a] = qn[v * 4 + a] / 127;
        }
      }
      baked.set(key, { pos, nrm, idx: vc > 65535 ? idx32 : Uint16Array.from(idx32) });
    }
  } catch (e) {
    // no file, or a broken one: the characters are meshed in the browser instead
    console.warn('pre-built meshes not loaded, building them instead', e);
    baked.clear();
  }
}

/** Every mesh recorded while baking, in the layout loadBakedMeshes() reads (dev only: needs the meshoptimizer encoder). */
export async function dumpRecorded(): Promise<Uint8Array> {
  const { MeshoptEncoder } = await import('meshoptimizer/meshopt_encoder.module.js');
  await MeshoptEncoder.ready;
  const parts: Uint8Array[] = [];
  let size = 0;
  const push = (a: ArrayBufferView) => {
    const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    parts.push(u);
    size += u.byteLength;
    const pad = (4 - (size % 4)) % 4;
    if (pad) {
      parts.push(new Uint8Array(pad));
      size += pad;
    }
  };
  const entries = [...(recording ?? new Map<string, THREE.BufferGeometry>())];
  push(new Uint32Array([MAGIC, VERSION, entries.length]));
  for (const [key, geo] of entries) {
    const kb = new TextEncoder().encode(key);
    push(new Uint32Array([kb.length]));
    push(kb);
    const p = geo.getAttribute('position').array as Float32Array;
    const nm = geo.getAttribute('normal').array as Float32Array;
    // vertex-cache order first: it is what makes the streams compress well
    const indices = Uint32Array.from(geo.getIndex()!.array);
    const [remap, vc] = MeshoptEncoder.reorderMesh(indices, true, false);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i++) {
      min[i % 3] = Math.min(min[i % 3], p[i]);
      max[i % 3] = Math.max(max[i % 3], p[i]);
    }
    const sz = max.map((m, a) => Math.max(1e-9, m - min[a]));
    const qp = new Uint16Array(vc * 4);
    const qn = new Int8Array(vc * 4);
    for (let old = 0; old < p.length / 3; old++) {
      const v = remap[old];
      if (v === 0xffffffff) continue;
      for (let a = 0; a < 3; a++) {
        qp[v * 4 + a] = Math.round(((p[old * 3 + a] - min[a]) / sz[a]) * POS_STEPS);
        qn[v * 4 + a] = Math.round(Math.max(-1, Math.min(1, nm[old * 3 + a])) * 127);
      }
    }
    const ep = MeshoptEncoder.encodeVertexBuffer(new Uint8Array(qp.buffer), vc, 8);
    const en = MeshoptEncoder.encodeVertexBuffer(new Uint8Array(qn.buffer), vc, 4);
    const ei = MeshoptEncoder.encodeIndexBuffer(new Uint8Array(indices.buffer), indices.length, 4);
    const head = new DataView(new ArrayBuffer(44));
    head.setUint32(0, vc, true);
    head.setUint32(4, indices.length, true);
    for (let a = 0; a < 3; a++) {
      head.setFloat32(8 + a * 4, min[a], true);
      head.setFloat32(20 + a * 4, sz[a], true);
    }
    head.setUint32(32, ep.byteLength, true);
    head.setUint32(36, en.byteLength, true);
    head.setUint32(40, ei.byteLength, true);
    push(head);
    push(ep);
    push(en);
    push(ei);
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (const part of parts) {
    out.set(part, o);
    o += part.byteLength;
  }
  return out;
}
